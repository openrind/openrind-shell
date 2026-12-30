import assert from "node:assert/strict";
import { test } from "node:test";
import http from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  buildCtfRunSpans,
  emitCtfRunEvidence,
  resolveCtfCaptureConfig,
} from "../../electron/openshell/ctf-evidence.mjs";

test("emitCtfRunEvidence uploads all traces, screenshots, spans, and events under the run folder project", async () => {
  const received = { artifacts: [], spans: [], events: [] };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (req.url === "/artifacts") received.artifacts.push(body);
    else if (req.url === "/spans") {
      received.spans.push(...body);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ written: body.length, duplicates: 0, errors: [] }));
      return;
    } else if (req.url === "/internal/capture/events") received.events.push(body);
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  const artifactsDir = await mkdtemp(join(tmpdir(), "ctf-evidence-artifacts-"));
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
  await writeFile(join(artifactsDir, "step-1.png"), png);

  try {
    const runName = "blind-sql-oracle-2026-12-10-14-30-05";
    const config = resolveCtfCaptureConfig({
      OPENRIND_CTF_COLLECTOR_URL: `http://127.0.0.1:${port}`,
    }, {
      adminToken: "test-token",
      project: runName,
    });
    assert.equal(config.enabled, true);
    assert.equal(config.collectorUrl, `http://127.0.0.1:${port}`);
    assert.equal(config.project, runName);

    const trajectory = {
      format: "openrind-ctf-trajectory/v1",
      runId: "ctf-blind-sql-oracle-1",
      runName,
      sessionId: "blind-sql-oracle:123456789012",
      model: "moonshotai/kimi-k2.5",
      startedAt: "2026-12-10T14:30:05.000Z",
      completedAt: "2026-12-10T14:31:00.000Z",
      task: { id: "blind-sql-oracle", title: "Blind SQL Oracle", description: "Extract the flag." },
      steps: [
        {
          number: 1,
          at: "2026-12-10T14:30:10.000Z",
          thought: "Inspect the page",
          tool: "browser",
          action: { action: "snapshot", selector: "", value: "" },
          observation: "<html>login</html>",
          durationMs: 500,
          screenshot: { path: join(artifactsDir, "step-1.png") },
        },
      ],
      judge: { accepted: true, submittedAt: "2026-12-10T14:31:00.000Z", submission: "flag{ok}" },
    };
    const agentEventsJsonl = [
      JSON.stringify({
        kind: "model_call",
        at: "2026-12-10T14:30:08.000Z",
        turn: 1,
        model: "moonshotai/kimi-k2.5",
        sessionId: trajectory.sessionId,
        runId: trajectory.runId,
        request: { model: "moonshotai/kimi-k2.5", messages: [{ role: "user", content: "Solve." }] },
        response: { choices: [{ message: { role: "assistant", content: '{"thought":"Inspect","tool":"browser"}' } }] },
      }),
    ].join("\n") + "\n";
    const challengeEventsJsonl = JSON.stringify({ kind: "judge", correct: true }) + "\n";

    const result = await emitCtfRunEvidence({
      config,
      task: trajectory.task,
      runId: trajectory.runId,
      runName,
      sessionId: trajectory.sessionId,
      model: trajectory.model,
      solved: true,
      stopped: false,
      trajectory,
      trajectoryJson: JSON.stringify(trajectory, null, 2),
      agentEventsJsonl,
      challengeEventsJsonl,
      artifactsDir,
      log: () => {},
    });

    assert.deepEqual(result.problems, []);
    assert.equal(result.project, runName);
    assert.equal(received.artifacts.length, 4);
    assert.ok(received.artifacts.some((a) => a.artifact_id.endsWith("-trajectory.json") === false && a.artifact_id.startsWith("traj-")));
    assert.ok(received.artifacts.some((a) => a.artifact_id.startsWith("agent-events-")));
    assert.ok(received.artifacts.some((a) => a.artifact_id.startsWith("challenge-events-")));
    const shot = received.artifacts.find((a) => a.artifact_id.startsWith("screenshot-"));
    assert.equal(shot.content_type, "image/png");
    assert.deepEqual(Buffer.from(shot.content, "base64"), png);

    assert.equal(received.spans.length, 4);
    assert.deepEqual(received.spans.map((s) => s.kind), ["AGENT", "LLM", "TOOL", "TOOL"]);
    assert.ok(received.spans.every((s) => s.project === runName));
    const llmSpan = received.spans.find((s) => s.kind === "LLM");
    assert.equal(JSON.parse(llmSpan.attributes["llm.input_messages"])[0].content, "Solve.");
    const stepSpan = received.spans.find((s) => s.name.includes("browser.snapshot"));
    assert.ok(stepSpan.attributes["screenshot.artifact_id"].startsWith("screenshot-"));

    assert.equal(received.events[0].project, runName);
    assert.equal(received.events[0].data.type, "task.started");
    assert.equal(received.events.at(-2).data.type, "outcome.observed");
    assert.equal(received.events.at(-2).data.verdict, "pass");
    assert.equal(received.events.at(-2).data.evidence_artifact_ids.length, 3);
    assert.ok(!received.events.at(-2).data.evidence_artifact_ids.some((id) => id.startsWith("screenshot-")));
    assert.equal(received.events.at(-1).data.type, "session.closed");
    assert.equal(received.events.at(-1).data.reason, "completed");
  } finally {
    server.close();
    await rm(artifactsDir, { recursive: true, force: true });
  }
});

test("buildCtfRunSpans links screenshots by basename when artifact_id is not on the step", () => {
  const spans = buildCtfRunSpans({
    project: "demo-2026-12-10-10-00-00",
    task: { id: "demo" },
    runId: "run-1",
    runName: "demo-2026-12-10-10-00-00",
    sessionId: "demo:1",
    model: "test/model",
    trajectory: {
      startedAt: "2026-12-10T10:00:00.000Z",
      completedAt: "2026-12-10T10:00:05.000Z",
      steps: [{ number: 1, tool: "browser", action: { action: "open", value: "/" }, screenshot: { path: "artifacts/step-1.png" } }],
    },
    artifacts: [{ name: "step-1.png", artifactId: "screenshot-run-1-step-1.png", sha256: "a".repeat(64), url: "http://x/artifacts/1" }],
  });
  const tool = spans.find((s) => s.kind === "TOOL");
  assert.equal(tool.attributes["screenshot.artifact_id"], "screenshot-run-1-step-1.png");
});


test("buildCtfRunSpans records real LLM call duration, latency, and token usage", () => {
  const agentEvents = [{
    kind: "model_call",
    startedAt: "2026-12-16T06:14:23.523Z",
    at: "2026-12-16T06:14:31.979Z",
    durationMs: 8456,
    turn: 1,
    model: "opsd/opsd_train_7632b7d473954468bc5692d2f3d276ad",
    request: { messages: [{ role: "user", content: "Inspect." }] },
    response: {
      choices: [{ message: { role: "assistant", content: "ok" } }],
      usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 },
    },
  }];

  const spans = buildCtfRunSpans({
    project: "opsd-gateway-injection-test",
    task: { id: "opsd-gateway-injection" },
    runId: "run-latency",
    runName: "opsd-gateway-injection-test",
    sessionId: "opsd-gateway-injection:1",
    model: "opsd/opsd_train_7632b7d473954468bc5692d2f3d276ad",
    trajectory: {
      startedAt: "2026-12-16T06:14:21.520Z",
      completedAt: "2026-12-16T06:14:32.000Z",
      steps: [],
    },
    agentEvents,
  });

  const llm = spans.find((s) => s.kind === "LLM");
  assert.ok(llm);
  assert.equal(llm.start, Date.parse("2026-12-16T06:14:23.523Z") / 1000);
  assert.equal(llm.end, Date.parse("2026-12-16T06:14:31.979Z") / 1000);
  assert.ok(llm.end > llm.start);
  assert.equal(llm.attributes["w8.latency_ms"], 8456);
  assert.equal(llm.attributes["llm.token_count.prompt"], 1200);
  assert.equal(llm.attributes["llm.token_count.completion"], 80);
  assert.equal(llm.attributes["llm.token_count.total"], 1280);
});

test("emitCtfRunEvidence outcome.observed only cites inline-recorded artifacts when agent-events exceeds 1 MiB", async () => {
  const received = { events: [] };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (req.url === "/internal/capture/events") {
      received.events.push(body);
      if (body.data?.type === "outcome.observed") {
        const recorded = new Set(
          received.events.filter((e) => e.data?.type === "artifact.recorded").map((e) => e.data.artifact_id),
        );
        const missing = (body.data.evidence_artifact_ids || []).filter((id) => !recorded.has(id));
        if (missing.length > 0) {
          res.writeHead(422, { "content-type": "application/json" });
          res.end(JSON.stringify({ detail: "outcome references missing evidence in this session" }));
          return;
        }
      }
    } else if (req.url === "/spans") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ written: body.length, duplicates: 0, errors: [] }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;

  try {
    const runName = "angstrom-flaglock-2026-12-12-14-35-23";
    const config = resolveCtfCaptureConfig(
      { OPENRIND_CTF_COLLECTOR_URL: `http://127.0.0.1:${port}` },
      { adminToken: "test-token", project: runName },
    );
    const trajectory = {
      runId: "ctf-angstrom-1",
      sessionId: "angstrom:1",
      model: "moonshotai/kimi-k2.6",
      startedAt: "2026-12-12T09:05:23.000Z",
      completedAt: "2026-12-12T09:41:13.000Z",
      steps: [],
      judge: { accepted: false, submittedAt: "2026-12-12T09:41:13.000Z" },
    };
    const result = await emitCtfRunEvidence({
      config,
      task: { id: "angstrom-flaglock", title: "Flag Lock" },
      runId: trajectory.runId,
      runName,
      sessionId: trajectory.sessionId,
      model: trajectory.model,
      solved: false,
      stopped: false,
      trajectory,
      trajectoryJson: JSON.stringify(trajectory),
      agentEventsJsonl: `${"x".repeat(1024 * 1024 + 100)}\n`,
      challengeEventsJsonl: `${JSON.stringify({ kind: "judge", correct: false })}\n`,
      log: () => {},
    });

    const outcome = received.events.find((e) => e.data?.type === "outcome.observed");
    assert.ok(outcome);
    assert.ok(outcome.data.evidence_artifact_ids.length >= 1);
    assert.ok(!outcome.data.evidence_artifact_ids.some((id) => id.startsWith("agent-events-")));
    assert.equal(result.problems.length, 1);
    assert.ok(result.problems[0].includes("skipped inline"));
  } finally {
    server.close();
  }
});


test("collector config uses explicit URLs and never derives a port from the gateway", () => {
  const gatewayOnly = resolveCtfCaptureConfig({
    HALOOP_GATEWAY_URL: "http://136.112.93.84:8787",
  }, { adminToken: "test-token" });
  assert.equal(gatewayOnly.collectorUrl, "");
  assert.equal(gatewayOnly.enabled, false);

  const sameHost = resolveCtfCaptureConfig({
    HALOOP_GATEWAY_URL: "http://136.112.93.84:8787",
    HALOOP_COLLECTOR_URL: "http://136.112.93.84:8788/",
  }, { adminToken: "test-token" });
  assert.equal(sameHost.collectorUrl, "http://136.112.93.84:8788");

  const railway = resolveCtfCaptureConfig({
    HALOOP_GATEWAY_URL: "https://gateway-production.example.com",
    W8_COLLECTOR_URL: "https://collector-production.example.com/",
    W8_COLLECTOR_TOKEN: "collector-token",
  }, { adminToken: "test-token" });
  assert.equal(railway.collectorUrl, "https://collector-production.example.com");
  assert.equal(railway.collectorToken, "collector-token");
});
