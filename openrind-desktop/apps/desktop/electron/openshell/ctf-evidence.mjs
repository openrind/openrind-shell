/**
 * CTF run evidence emitter and automated Haloop trace/artifact uploader.
 *
 * For each finished run (keyed by its `<ctf-name-date-time>` run folder):
 *   1. Uploads all three trace files (trajectory, agent events, challenge
 *      events) and every captured screenshot to POST /artifacts.
 *   2. Pushes AGENT / LLM / TOOL spans to POST /spans so the collector writes
 *      `data/traces/<project>.traces.jsonl` with the full run history.
 *   3. Emits task.started, artifact.recorded, and outcome.observed to
 *      POST /internal/capture/events.
 *
 * Upload is best-effort: failures are logged loudly and reported in the
 * returned problems list, but never thrown, so a collector outage cannot
 * crash a CTF run.
 *
 * Configuration (env, first match wins):
 *   collector URL: OPENRIND_CTF_COLLECTOR_URL, HALOOP_COLLECTOR_URL,
 *     W8_COLLECTOR_URL, or derived from HALOOP_GATEWAY_URL (port 8788)
 *   producer token: W8_CAPTURE_PRODUCER_TOKEN, HALOOP_CAPTURE_TOKEN,
 *     overrides.producerToken, overrides.adminToken, ADMIN_TOKEN
 *   project: OPENRIND_CTF_PROJECT, OPENRIND_CAPTURE_PROJECT, overrides.project
 *     (the per-run `<ctf-name-date-time>` folder name), or "openrind-ctf"
 */

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { CTF_HARNESS_ID, CTF_TOOLS, projectMessagesToToolCalls } from "./ctf-tools.mjs";

const CAPTURE_SCHEMA_VERSION = 1;
const PRODUCER_VERSION = "openrind-ctf-evidence/1.1.0";
// The collector rejects artifact.recorded events whose inline content exceeds
// 1 MiB. Larger artifacts are still uploaded to /artifacts; the inline
// evidence event is skipped and reported instead of silently truncated.
const MAX_INLINE_ARTIFACT_BYTES = 1024 * 1024;
const HTTP_TIMEOUT_MS = 15_000;
const SPAN_BATCH_SIZE = 50;

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function stableHexId(input, length) {
  return createHash("sha256").update(String(input)).digest("hex").slice(0, length);
}

function sanitizeIdentifier(value, fallback) {
  const cleaned = String(value || "").replace(/[^A-Za-z0-9_.:@-]/g, "-").replace(/^[^A-Za-z0-9]+/, "");
  return (cleaned || fallback).slice(0, 128);
}

export function resolveCtfCaptureConfig(env = process.env, overrides = {}) {
  let collectorUrl = (
    env.OPENRIND_CTF_COLLECTOR_URL ||
    env.HALOOP_COLLECTOR_URL ||
    env.W8_COLLECTOR_URL ||
    ""
  ).trim().replace(/\/+$/, "");

  if (!collectorUrl) {
    const gateway = (
      overrides.gatewayUrl ||
      env.HALOOP_GATEWAY_URL ||
      env.W8_GATEWAY_URL ||
      env.HALOOP_UPSTREAM_URL ||
      ""
    ).trim();
    if (gateway) {
      try {
        const u = new URL(gateway);
        if (!u.port || u.port === "80" || u.port === "443" || u.port === "8787") {
          u.port = "8788";
        }
        u.pathname = "";
        u.search = "";
        u.hash = "";
        collectorUrl = u.origin;
      } catch {}
    }
  }

  const token = (
    env.W8_CAPTURE_PRODUCER_TOKEN ||
    env.HALOOP_CAPTURE_TOKEN ||
    overrides.producerToken ||
    overrides.adminToken ||
    env.ADMIN_TOKEN ||
    ""
  ).trim();
  const project = (
    env.OPENRIND_CTF_PROJECT ||
    env.OPENRIND_CAPTURE_PROJECT ||
    overrides.project ||
    "openrind-ctf"
  ).trim();

  return { collectorUrl, token, project, enabled: Boolean(collectorUrl && token) };
}

async function postJson(url, body, headers = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} from ${url}: ${text.slice(0, 300)}`);
  }
  return res;
}

function evidenceEnvelope({ project, sessionId, eventId, data }) {
  return {
    schema_version: CAPTURE_SCHEMA_VERSION,
    project,
    session_id: sessionId,
    event_id: eventId,
    occurred_at: new Date().toISOString(),
    producer_version: PRODUCER_VERSION,
    data,
  };
}

/**
 * Verify that a trajectory and its agent-events JSONL describe the same run.
 * Returns { ok, problems[] }; never throws.
 */
export function checkTrajectoryIntegrity(trajectory, agentEvents = []) {
  const problems = [];
  const sessionId = trajectory?.sessionId;
  const runId = trajectory?.runId;

  const eventSessionIds = new Set();
  const eventRunIds = new Set();
  const eventModels = new Set();
  for (const event of agentEvents) {
    if (!event || typeof event !== "object") continue;
    if (event.sessionId) eventSessionIds.add(event.sessionId);
    if (event.runId) eventRunIds.add(event.runId);
    if (event.kind === "model_call" && event.model) eventModels.add(event.model);
  }
  for (const value of eventSessionIds) {
    if (value !== sessionId) {
      problems.push(`agent-events sessionId "${value}" != trajectory sessionId "${sessionId}"`);
    }
  }
  for (const value of eventRunIds) {
    if (value !== runId) {
      problems.push(`agent-events runId "${value}" != trajectory runId "${runId}"`);
    }
  }
  if (trajectory?.model) {
    for (const value of eventModels) {
      if (value !== trajectory.model) {
        problems.push(`agent-events model "${value}" != trajectory model "${trajectory.model}"`);
      }
    }
  }

  let previousStep = 0;
  for (const step of trajectory?.steps || []) {
    if (typeof step?.number !== "number" || step.number <= previousStep) {
      problems.push(`non-monotonic step number ${step?.number} after ${previousStep}`);
    }
    previousStep = typeof step?.number === "number" ? step.number : previousStep;
  }

  const started = Date.parse(trajectory?.startedAt || "");
  const submitted = Date.parse(trajectory?.judge?.submittedAt || "");
  if (Number.isFinite(started) && Number.isFinite(submitted) && !(started < submitted)) {
    problems.push("startedAt is not strictly before judge.submittedAt");
  }

  return { ok: problems.length === 0, problems };
}

function toEpochSeconds(value, fallback) {
  const ms = Date.parse(value || "");
  return Number.isFinite(ms) ? ms / 1000 : fallback;
}

function recoverTurnPrefix(modelCalls, index, recoveredCursor) {
  const call = modelCalls[index];
  const reqMessages = call.request?.messages || call.messages || [];
  const rawOutput = call.response?.choices?.[0]?.message;
  if (!rawOutput || reqMessages.length <= 2) {
    return { reqMessages, rawOutput, cursor: recoveredCursor };
  }
  const prevReq = index > 0
    ? (modelCalls[index - 1].request?.messages || modelCalls[index - 1].messages)
    : null;
  const nextReq = index + 1 < modelCalls.length
    ? (modelCalls[index + 1].request?.messages || modelCalls[index + 1].messages)
    : null;
  const serialized = JSON.stringify(reqMessages);
  const sharedMutableHistory =
    (prevReq && JSON.stringify(prevReq) === serialized) ||
    (nextReq && JSON.stringify(nextReq) === serialized);
  if (!sharedMutableHistory) {
    return { reqMessages, rawOutput, cursor: recoveredCursor };
  }
  const target = JSON.stringify({ role: rawOutput.role, content: rawOutput.content ?? null });
  for (let j = Math.max(2, recoveredCursor); j < reqMessages.length; j++) {
    const candidate = reqMessages[j];
    if (
      candidate?.role === "assistant" &&
      JSON.stringify({ role: candidate.role, content: candidate.content ?? null }) === target
    ) {
      return { reqMessages: reqMessages.slice(0, j), rawOutput, cursor: j + 1 };
    }
  }
  return { reqMessages, rawOutput, cursor: recoveredCursor };
}

/**
 * Build collector /spans payloads for one CTF run. Includes an AGENT root
 * span, LLM spans for observed model calls (OPSD-compatible message shape),
 * TOOL spans for browser/judge steps with screenshot artifact links, and a
 * challenge-server span for verifier events.
 */
export function buildCtfRunSpans({
  project,
  task,
  runId,
  runName,
  sessionId,
  model,
  trajectory,
  agentEvents = [],
  challengeEvents = [],
  artifacts = [],
}) {
  const startedAt = trajectory?.startedAt || new Date().toISOString();
  const startSec = toEpochSeconds(startedAt, Date.now() / 1000);
  const endSec = toEpochSeconds(
    trajectory?.completedAt || trajectory?.judge?.submittedAt,
    Math.max(startSec, Date.now() / 1000),
  );
  const traceId = stableHexId(`ctf-trace:${runId}`, 32);
  const rootSpanId = stableHexId(`ctf-root:${runId}`, 16);
  const accepted = Boolean(trajectory?.judge?.accepted ?? trajectory?.solved);
  const artifactByName = new Map(artifacts.map((a) => [a.name, a]));
  const steps = Array.isArray(trajectory?.steps) ? trajectory.steps : [];

  /** @type {Array<Record<string, any>>} */
  const spans = [{
    kind: "AGENT",
    name: "openrind-ctf.run",
    project,
    trace_id: traceId,
    span_id: rootSpanId,
    session_id: sessionId,
    service_name: "openrind-ctf",
    start: startSec,
    end: endSec,
    ok: accepted,
    status_message: accepted ? "flag accepted" : (trajectory?.error || "run finished without accepted flag"),
    input: {
      task: {
        id: task?.id,
        title: task?.title,
        description: task?.description,
        category: task?.category || "web",
        sitePath: task?.sitePath || "/",
      },
      model,
      run_name: runName,
    },
    output: {
      solved: accepted,
      stopped: Boolean(trajectory?.stopped),
      steps: Array.isArray(trajectory?.steps) ? trajectory.steps.length : 0,
      integrity: trajectory?.integrity || null,
      artifacts: artifacts.map((a) => ({ name: a.name, artifact_id: a.artifactId, sha256: a.sha256, url: a.url })),
    },
    attributes: {
      "w8.episode.id": sessionId,
      "w8.episode.generation_ordinal": 0,
      "openrind.run_id": runId,
      "openrind.run_name": runName,
      "openrind.task.id": task?.id || "challenge",
      "openrind.harness": trajectory?.harness || CTF_HARNESS_ID,
      "openrind.solved": accepted,
      "outcome.origin": "verifier",
      "outcome.verdict": accepted ? "pass" : "fail",
      "judge.accepted": accepted,
      ...(trajectory?.contextCompacted ? { "context_compaction": true } : {}),
    },
  }];

  const modelCalls = (Array.isArray(agentEvents) ? agentEvents : [])
    .filter((e) => (e.kind === "model_call" || e.kind === "model_request") && (e.request?.messages || e.messages));

  let recoveredCursor = 0;
  for (let i = 0; i < modelCalls.length; i++) {
    const call = modelCalls[i];
    const recovered = recoverTurnPrefix(modelCalls, i, recoveredCursor);
    recoveredCursor = recovered.cursor;
    const reqMessages = recovered.reqMessages;
    const rawOutput = recovered.rawOutput;
    const outputMessages = rawOutput
      ? [rawOutput]
      : (call.response ? [{ role: "assistant", content: typeof call.response === "string" ? call.response : JSON.stringify(call.response) }] : []);
    const combined = projectMessagesToToolCalls([...reqMessages, ...outputMessages]);
    const projectedInputMessages = combined.messages.slice(0, reqMessages.length);
    const projectedOutput = combined.messages.slice(reqMessages.length);
    const requestTools = Array.isArray(call.request?.tools) && call.request.tools.length > 0
      ? call.request.tools
      : CTF_TOOLS;
    const callEnd = toEpochSeconds(call.at, startSec);
    const callDurationMs = Math.max(0, Number(call.durationMs) || 0);
    const callStart = call.startedAt
      ? Math.min(callEnd, toEpochSeconds(call.startedAt, callEnd))
      : Math.max(startSec, callEnd - callDurationMs / 1000);
    const usage = call.response?.usage && typeof call.response.usage === "object" ? call.response.usage : {};
    const promptTokens = Number(usage.prompt_tokens ?? usage.input_tokens);
    const completionTokens = Number(usage.completion_tokens ?? usage.output_tokens);
    const totalTokens = Number(usage.total_tokens ?? (Number.isFinite(promptTokens) && Number.isFinite(completionTokens) ? promptTokens + completionTokens : NaN));
    const latencyMs = Math.max(0, Math.round((callEnd - callStart) * 1000));
    spans.push({
      kind: "LLM",
      name: `openrind-ctf.llm.turn-${call.turn ?? i + 1}`,
      project,
      trace_id: traceId,
      span_id: stableHexId(`ctf-llm:${runId}:${i}`, 16),
      parent_span_id: rootSpanId,
      session_id: sessionId,
      service_name: "openrind-ctf",
      start: callStart,
      end: callEnd,
      ok: call.outcome !== "transport_error" && call.outcome !== "http_or_transport_error",
      attributes: {
        "llm.model_name": call.model || model,
        "inference.llm.model_name": call.model || model,
        "llm.provider": "openrind-ctf",
        "inference.llm.provider": "openrind-ctf",
        "llm.input_messages": JSON.stringify(projectedInputMessages),
        "llm.output_messages": JSON.stringify(projectedOutput),
        "llm.invocation_parameters": JSON.stringify({
          ...(call.request
            ? { model: call.request.model || model, temperature: call.request.temperature ?? 0, max_tokens: call.request.max_tokens ?? 2048 }
            : { model }),
          tools: requestTools,
          ...(call.request?.tool_choice ? { tool_choice: call.request.tool_choice } : {}),
        }),
        ...(latencyMs > 0 ? { "w8.latency_ms": latencyMs } : {}),
        ...(Number.isFinite(promptTokens) && promptTokens >= 0 ? { "llm.token_count.prompt": promptTokens } : {}),
        ...(Number.isFinite(completionTokens) && completionTokens >= 0 ? { "llm.token_count.completion": completionTokens } : {}),
        ...(Number.isFinite(totalTokens) && totalTokens >= 0 ? { "llm.token_count.total": totalTokens } : {}),
        "inference.session_id": sessionId,
        "w8.episode.id": sessionId,
        "w8.episode.generation_ordinal": i + 1,
        "openrind.run_id": runId,
        "openrind.harness": trajectory?.harness || CTF_HARNESS_ID,
        "w8.opsd.action_encoding": combined.projected ? "json_action_projected" : "native_tool_calls",
        ...(!accepted && !trajectory?.stopped ? {
          "w8.openrind.verified_failure": true,
          "w8.openrind.failure_reason": `Challenge verifier did not accept a flag within ${steps.length} steps (reward=0).`,
        } : {}),
      },
    });
  }

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    const stepStart = toEpochSeconds(step.at, startSec);
    const durationSec = Math.max(0, Number(step.durationMs) || 0) / 1000;
    const screenshotArtifact = step.screenshot?.artifact_id
      ? artifacts.find((a) => a.artifactId === step.screenshot.artifact_id)
      : (step.screenshot?.path ? artifactByName.get(String(step.screenshot.path).split(/[\\/]/).pop()) : null);
    spans.push({
      kind: "TOOL",
      name: step.tool === "submit" ? "openrind-ctf.submit" : `openrind-ctf.browser.${step.action?.action || "action"}`,
      project,
      trace_id: traceId,
      span_id: stableHexId(`ctf-step:${runId}:${step.number ?? i + 1}`, 16),
      parent_span_id: rootSpanId,
      session_id: sessionId,
      service_name: "openrind-ctf",
      start: stepStart,
      end: stepStart + durationSec,
      ok: step.tool !== "error",
      input: {
        thought: step.thought || "",
        tool: step.tool,
        action: step.action || {},
      },
      output: step.observation ?? "",
      attributes: {
        "tool.name": step.tool === "submit" ? "submit_flag" : `browser_${step.action?.action || "action"}`,
        "openrind.step.number": step.number ?? i + 1,
        "openrind.run_id": runId,
        ...(screenshotArtifact ? {
          "screenshot.artifact_id": screenshotArtifact.artifactId,
          "screenshot.sha256": screenshotArtifact.sha256,
          "screenshot.url": screenshotArtifact.url,
        } : {}),
      },
    });
  }

  if (Array.isArray(challengeEvents) && challengeEvents.length > 0) {
    const challengeArtifact = artifacts.find((a) => a.name.endsWith("-challenge-events.jsonl"));
    spans.push({
      kind: "TOOL",
      name: "openrind-ctf.challenge-events",
      project,
      trace_id: traceId,
      span_id: stableHexId(`ctf-challenge:${runId}`, 16),
      parent_span_id: rootSpanId,
      session_id: sessionId,
      service_name: "openrind-ctf",
      start: startSec,
      end: endSec,
      ok: true,
      input: { run_id: runId, task_id: task?.id },
      output: {
        event_count: challengeEvents.length,
        judge_events: challengeEvents.filter((e) => e.kind === "judge"),
        artifact_id: challengeArtifact?.artifactId || null,
      },
      attributes: {
        "tool.name": "challenge_server_log",
        "openrind.run_id": runId,
        "openrind.challenge_events": JSON.stringify(challengeEvents),
      },
    });
  }

  return spans;
}

/**
 * Upload all run traces, screenshots, spans, and evidence events for one
 * finished CTF run. Never throws.
 */
export async function emitCtfRunEvidence({
  config,
  task,
  runId,
  runName,
  sessionId,
  model,
  solved,
  stopped,
  trajectory,
  trajectoryJson,
  agentEventsJsonl = "",
  challengeEventsJsonl,
  artifactsDir,
  verifierName = "challenge-server.mjs",
  verifierVersion = "1",
  log = console.error,
}) {
  const problems = [];
  if (!config?.enabled) {
    return { emitted: false, project: config?.project || null, spansWritten: 0, artifactsUploaded: 0, problems };
  }

  const auth = { authorization: `Bearer ${config.token}` };
  const taskId = sanitizeIdentifier(task?.id, "ctf-task");
  const attemptId = sanitizeIdentifier(runName || runId, `run-${Date.now()}`);
  const accepted = Boolean(solved ?? trajectory?.judge?.accepted);

  /** @type {Array<{ name: string, artifactId: string, content: string | Buffer, contentType: string, kind: string, boundary: string, binary?: boolean }>} */
  const uploads = [
    {
      name: `${taskId}-trajectory.json`,
      artifactId: sanitizeIdentifier(`traj-${attemptId}.json`, `traj-${Date.now()}.json`),
      content: trajectoryJson,
      contentType: "application/json",
      kind: "other",
      boundary: "final",
      binary: false,
    },
  ];
  if (typeof agentEventsJsonl === "string" && agentEventsJsonl.length > 0) {
    uploads.push({
      name: `${taskId}-agent-events.jsonl`,
      artifactId: sanitizeIdentifier(`agent-events-${attemptId}.jsonl`, `agent-events-${Date.now()}.jsonl`),
      content: agentEventsJsonl,
      contentType: "application/x-ndjson",
      kind: "other",
      boundary: "observation",
      binary: false,
    });
  }
  uploads.push({
    name: `${taskId}-challenge-events.jsonl`,
    artifactId: sanitizeIdentifier(`challenge-events-${attemptId}.jsonl`, `challenge-events-${Date.now()}.jsonl`),
    content: challengeEventsJsonl,
    contentType: "application/x-ndjson",
    kind: "verifier_log",
    boundary: "observation",
    binary: false,
  });

  if (artifactsDir && existsSync(artifactsDir)) {
    const entries = await readdir(artifactsDir).catch(() => []);
    for (const entry of entries.filter((name) => /\.(?:png|jpe?g|webp)$/i.test(name)).sort()) {
      try {
        const buf = await readFile(join(artifactsDir, entry));
        uploads.push({
          name: entry,
          artifactId: sanitizeIdentifier(`screenshot-${attemptId}-${entry}`, `screenshot-${Date.now()}.png`),
          content: buf,
          contentType: entry.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg",
          kind: "other",
          binary: true,
          boundary: "observation",
        });
      } catch (err) {
        problems.push(`screenshot read ${entry} failed: ${err.message}`);
      }
    }
  }

  const uploadedArtifacts = [];
  let artifactsUploaded = 0;
  for (const item of uploads) {
    const raw = Buffer.isBuffer(item.content) ? item.content : Buffer.from(String(item.content ?? ""), "utf8");
    const sha256 = createHash("sha256").update(raw).digest("hex");
    try {
      await postJson(`${config.collectorUrl}/artifacts`, {
        artifact_id: item.artifactId,
        sha256,
        content: raw.toString("base64"),
        content_type: item.contentType,
      }, auth);
      artifactsUploaded += 1;
      uploadedArtifacts.push({
        ...item,
        raw,
        sha256,
        url: `${config.collectorUrl}/artifacts/${encodeURIComponent(item.artifactId)}`,
      });
    } catch (err) {
      const problem = `artifact upload ${item.artifactId} failed: ${err.message}`;
      problems.push(problem);
      log(`[CTF evidence] ${problem}`);
    }
  }

  // Push spans so data/traces/<project>.traces.jsonl receives the full run.
  let agentEvents = [];
  if (typeof agentEventsJsonl === "string" && agentEventsJsonl.trim()) {
    agentEvents = agentEventsJsonl.split("\n").filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  }
  let challengeEvents = [];
  if (typeof challengeEventsJsonl === "string" && challengeEventsJsonl.trim()) {
    challengeEvents = challengeEventsJsonl.split("\n").filter(Boolean).map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    }).filter(Boolean);
  }
  const parsedTrajectory = trajectory || (() => {
    try { return JSON.parse(trajectoryJson); } catch { return {}; }
  })();

  const spans = buildCtfRunSpans({
    project: config.project,
    task,
    runId,
    runName: attemptId,
    sessionId,
    model: model || parsedTrajectory.model,
    trajectory: parsedTrajectory,
    agentEvents,
    challengeEvents,
    artifacts: uploadedArtifacts,
  });

  let spansWritten = 0;
  for (let offset = 0; offset < spans.length; offset += SPAN_BATCH_SIZE) {
    const batch = spans.slice(offset, offset + SPAN_BATCH_SIZE);
    try {
      const res = await postJson(`${config.collectorUrl}/spans`, batch, auth);
      const body = await res.json().catch(() => ({}));
      spansWritten += Number(body.written || 0) + Number(body.duplicates || 0);
      if (Array.isArray(body.errors) && body.errors.length > 0) {
        problems.push(`span ingestion errors: ${body.errors.slice(0, 3).join("; ")}`);
      }
    } catch (err) {
      const problem = `span batch ${offset / SPAN_BATCH_SIZE + 1} failed: ${err.message}`;
      problems.push(problem);
      log(`[CTF evidence] ${problem}`);
    }
  }

  // Evidence events, in dependency order: task, artifacts, outcome.
  const events = [];
  events.push({
    eventId: sanitizeIdentifier(`evt-${attemptId}-task-started`, `evt-${Date.now()}-start`),
    data: {
      type: "task.started",
      task_id: taskId,
      attempt_id: attemptId,
      domain: "browser",
      instruction: `${task?.title || taskId}\n${task?.description || ""}`.trim().slice(0, 262144),
      harness: { name: "openrind-ctf-agent", version: PRODUCER_VERSION },
    },
  });

  for (const artifact of uploadedArtifacts) {
    if (artifact.binary) continue;
    if (artifact.raw.byteLength > MAX_INLINE_ARTIFACT_BYTES) {
      const problem = `artifact.recorded ${artifact.artifactId} skipped inline: content exceeds 1 MiB (uploaded to /artifacts only)`;
      problems.push(problem);
      log(`[CTF evidence] ${problem}`);
      continue;
    }
    events.push({
      eventId: sanitizeIdentifier(`evt-${attemptId}-${artifact.artifactId}`, `evt-${Date.now()}-art`),
      data: {
        type: "artifact.recorded",
        artifact_id: artifact.artifactId,
        kind: artifact.kind,
        content: artifact.raw.toString("utf8"),
        content_type: artifact.contentType,
        sha256: artifact.sha256,
        boundary: artifact.boundary,
      },
    });
  }

  const recordedEvidenceIds = [];
  const sendEvent = async (event) => {
    try {
      await postJson(
        `${config.collectorUrl}/internal/capture/events`,
        evidenceEnvelope({ project: config.project, sessionId, eventId: event.eventId, data: event.data }),
        auth,
      );
      if (event.data.type === "artifact.recorded") {
        recordedEvidenceIds.push(event.data.artifact_id);
      }
    } catch (err) {
      const problem = `event ${event.data.type} (${event.eventId}) failed: ${err.message}`;
      problems.push(problem);
      log(`[CTF evidence] ${problem}`);
    }
  };

  for (const event of events) {
    await sendEvent(event);
  }

  if (recordedEvidenceIds.length === 0) {
    const summary = JSON.stringify({
      run_id: runId,
      task_id: taskId,
      model: model || parsedTrajectory.model,
      solved: accepted,
      stopped: Boolean(stopped),
      steps: Array.isArray(parsedTrajectory.steps) ? parsedTrajectory.steps.length : 0,
    });
    const summaryBuf = Buffer.from(summary, "utf8");
    const summarySha = createHash("sha256").update(summaryBuf).digest("hex");
    const summaryArtifactId = sanitizeIdentifier(`summary-${attemptId}.json`, `summary-${Date.now()}.json`);
    await sendEvent({
      eventId: sanitizeIdentifier(`evt-${attemptId}-${summaryArtifactId}`, `evt-${Date.now()}-sum`),
      data: {
        type: "artifact.recorded",
        artifact_id: summaryArtifactId,
        kind: "other",
        content: summary,
        content_type: "application/json",
        sha256: summarySha,
        boundary: "final",
      },
    });
  }

  const verdict = stopped ? "unknown" : accepted ? "pass" : "fail";
  const trajectorySha = uploadedArtifacts.find((a) => a.name.endsWith("-trajectory.json"))?.sha256
    || sha256Hex(trajectoryJson);
  await sendEvent({
    eventId: sanitizeIdentifier(`evt-${attemptId}-outcome`, `evt-${Date.now()}-outcome`),
    data: {
      type: "outcome.observed",
      task_id: taskId,
      attempt_id: attemptId,
      origin: "verifier",
      verdict,
      subject_sha256: trajectorySha,
      verifier_name: verifierName,
      verifier_version: verifierVersion,
      evidence_artifact_ids: [...recordedEvidenceIds],
      ...(verdict === "unknown" ? {} : {
        reward: accepted ? 1 : 0,
        reward_definition: "challenge judge flag acceptance (1 = flag accepted, 0 = run finished without acceptance)",
      }),
    },
  });

  const captureGaps = uploads
    .filter((u) => !u.binary && Buffer.byteLength(String(u.content ?? ""), "utf8") > MAX_INLINE_ARTIFACT_BYTES)
    .map((u) => `${u.name} exceeds 1 MiB inline limit; stored in /artifacts only`);
  await sendEvent({
    eventId: sanitizeIdentifier(`evt-${attemptId}-session-closed`, `evt-${Date.now()}-closed`),
    data: {
      type: "session.closed",
      reason: stopped ? "cancelled" : accepted ? "completed" : "failed",
      expected_request_ids: [],
      capture_gaps: captureGaps,
    },
  });

  if (problems.length === 0) {
    log(`[CTF evidence] project ${config.project}: recorded ${events.length + 2} events, ${spansWritten} spans, ${artifactsUploaded} artifacts (verdict: ${verdict})`);
  }
  return {
    emitted: true,
    project: config.project,
    spansWritten,
    artifactsUploaded,
    artifactIds: uploadedArtifacts.map((a) => a.artifactId),
    problems,
  };
}
