import { createHash } from 'node:crypto';
import { certifyKimiReplay, projectKimiWire } from './kimi.js';

export interface HaloSessionInput {
  format: string;
  title: string;
  notes: string;
  outcome: string;
  project: string;
  trace: string;
  detailedTrace?: string;
  sharedId: string;
  sharedUrl: string;
}

type HaloSpan = Record<string, any>;
type SessionRecord = Record<string, any>;

function stableId(sharedId: string, kind: string, value: string, length: number): string {
  return createHash('sha256').update(`${sharedId}:${kind}:${value}`).digest('hex').slice(0, length);
}

function parseJsonl(text: string): SessionRecord[] {
  return text.split(/\r?\n/).filter(Boolean).map((line) => {
    try {
      const record = JSON.parse(line);
      return record && typeof record === 'object' && !Array.isArray(record)
        ? record as SessionRecord
        : { type: 'raw', value: record };
    } catch {
      return { type: 'raw', text: line };
    }
  });
}

function seconds(value: unknown): number | undefined {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number / 1000 : undefined;
}

function contextSpans(
  records: SessionRecord[],
  input: HaloSessionInput,
  traceId: string,
  rootSpanId: string,
  sessionId: string,
): HaloSpan[] {
  const chunks: SessionRecord[][] = [];
  let current: SessionRecord[] = [];
  let currentBytes = 0;
  for (const record of records) {
    const bytes = Buffer.byteLength(JSON.stringify(record));
    if (current.length > 0 && currentBytes + bytes > 1024 * 1024) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(record);
    currentBytes += bytes;
  }
  if (current.length > 0) chunks.push(current);
  return chunks.map((records, index) => ({
    kind: 'CHAIN',
    name: 'openrind.shared.context',
    project: input.project,
    trace_id: traceId,
    span_id: stableId(input.sharedId, 'context', String(index), 16),
    parent_span_id: rootSpanId,
    session_id: sessionId,
    service_name: 'openrind-desktop',
    ok: true,
    input: { records },
    output: { record_count: records.length },
    attributes: {
      'w8.episode.id': sessionId,
      'w8.capture.state': 'complete',
      'w8.capture.boundary': 'agent_session_log',
      'openrind.capture.source': 'agent-session-transcript',
    },
  }));
}

export function buildHaloSessionSpans(input: HaloSessionInput): HaloSpan[] {
  const traceId = stableId(input.sharedId, 'trace', 'root', 32);
  const rootSpanId = stableId(input.sharedId, 'span', 'root', 16);
  const sessionId = `openrind-${input.sharedId}`;
  const root: HaloSpan = {
    kind: 'AGENT',
    name: 'openrind.shared.session',
    project: input.project,
    trace_id: traceId,
    span_id: rootSpanId,
    session_id: sessionId,
    service_name: 'openrind-desktop',
    ok: true,
    status_message: 'Complete source session capture',
    input: { title: input.title, format: input.format },
    output: {
      outcome: input.outcome,
      notes: input.notes,
      shared_trace_id: input.sharedId,
      shared_trace_url: input.sharedUrl,
      session_capture: 'complete',
      replay_evidence: 'not-available',
      replay_eligible: false,
      replay_reasons: ['unsupported_session_format'],
    },
    attributes: {
      'w8.episode.id': sessionId,
      'w8.episode.generation_ordinal': 0,
      'w8.capture.state': 'complete',
      'w8.capture.boundary': 'agent_session_log',
      'openrind.trace.id': input.sharedId,
      'openrind.trace.url': input.sharedUrl,
      'openrind.trace.format': input.format,
      'openrind.capture.source': 'agent-session-transcript',
      'openrind.session.capture': 'complete',
      'openrind.replay.evidence': 'not-available',
      'openrind.replay.eligible': false,
    },
  };

  if (!input.detailedTrace) {
    root.input.messages = parseJsonl(input.trace).map((record) => ({
      role: record.role,
      content: record.text,
    }));
    root.output.record_count = root.input.messages.length;
    return [root];
  }

  const records = parseJsonl(input.detailedTrace);
  const projected = projectKimiWire(records);
  const certification = projected.recognized ? certifyKimiReplay(projected) : null;
  root.output.replay_eligible = certification?.replayEligible ?? false;
  root.output.replay_reasons = certification?.replayReasons ?? ['unsupported_session_format'];
  root.output.replay_evidence = certification
    ? certification.captureComplete ? 'verified-reconstruction' : 'insufficient-evidence'
    : 'not-available';
  root.attributes['openrind.replay.eligible'] = certification?.replayEligible ?? false;
  root.attributes['openrind.replay.evidence'] = root.output.replay_evidence;
  root.attributes['openrind.replay.reasons'] = root.output.replay_reasons;
  const steps = projected.steps.filter((step) => step.end);
  const toolCalls = projected.steps.flatMap((step) => step.toolCalls.map((call) => ({ call, step })));
  const toolResults = new Map<string, SessionRecord>();
  for (const step of projected.steps) {
    for (const result of step.toolResults) {
      if (result.event?.toolCallId) toolResults.set(String(result.event.toolCallId), result);
    }
  }
  const profile = records.find((record) => record.type === 'profile.bind');
  const fallbackModel = typeof profile?.modelAlias === 'string'
    ? profile.modelAlias.split('/').pop()
    : undefined;

  const spans: HaloSpan[] = [root];
  const llmSpanByStep = new Map<string, string>();
  for (const [index, step] of steps.entries()) {
    const record = step.end!;
    const event = record.event;
    const begin = step.begin;
    const parts = step.contentParts;
    const usage = event.usage && typeof event.usage === 'object' ? event.usage : {};
    const promptTokens = Number(usage.inputOther || 0) + Number(usage.inputCacheRead || 0) + Number(usage.inputCacheCreation || 0);
    const identity = String(event.requestId || event.messageId || event.uuid || `${step.key}:${index}`);
    const spanId = stableId(input.sharedId, 'llm', identity, 16);
    llmSpanByStep.set(step.key, spanId);
    const inputMessages = step.inputMessages;
    const outputMessages = step.outputMessage ? [step.outputMessage] : [];
    spans.push({
      kind: 'LLM',
      name: 'chatComplete',
      project: input.project,
      trace_id: traceId,
      span_id: spanId,
      parent_span_id: rootSpanId,
      session_id: sessionId,
      service_name: 'openrind-desktop',
      start: seconds(begin?.time),
      end: seconds(record.time),
      ok: true,
      status_message: certification?.captureComplete
        ? 'Verified reconstruction from complete Kimi session events'
        : `Replay evidence incomplete: ${certification?.captureReasons.join(', ') || 'unsupported session format'}`,
      input: {
        turn_id: event.turnId,
        step: event.step,
        messages: inputMessages,
        records: [begin, record].filter(Boolean),
        content_parts: parts,
      },
      output: {
        messages: outputMessages,
        finish_reason: event.finishReason,
        provider_finish_reason: event.providerFinishReason,
        raw_finish_reason: event.rawFinishReason,
        content_parts: parts,
      },
      attributes: {
        'llm.input_messages': inputMessages,
        'llm.output_messages': outputMessages,
        'llm.model_name': event.model ?? fallbackModel,
        'inference.llm.model_name': event.model ?? fallbackModel,
        'llm.provider': event.provider,
        'inference.llm.provider': event.provider,
        'llm.token_count.prompt': promptTokens > 0 ? promptTokens : undefined,
        'llm.token_count.completion': Number(usage.output) > 0 ? Number(usage.output) : undefined,
        'llm.token_count.input_other': Number(usage.inputOther) || undefined,
        'llm.token_count.input_cache_read': Number(usage.inputCacheRead) || undefined,
        'llm.token_count.input_cache_creation': Number(usage.inputCacheCreation) || undefined,
        'llm.duration_ms': Number(event.llmStreamDurationMs) || undefined,
        'llm.time_to_first_token_ms': Number(event.llmFirstTokenLatencyMs) || undefined,
        'llm.response.id': event.messageId || undefined,
        'portkey.request_id': event.requestId || undefined,
        'openrind.request_id': event.requestId || event.messageId || undefined,
        'openrind.capture.messages': 'kimi-wire-reconstruction',
        'openrind.capture.certified': certification?.captureComplete ?? false,
        'openrind.capture.reasons': certification?.captureReasons ?? [],
        'w8.episode.id': sessionId,
        'w8.capture.state': certification?.captureComplete ? 'complete' : 'partial',
        'w8.capture.boundary': 'agent_session_log_reconstructed',
        'w8.capture.details': {
          request_transformed: false,
          response_transformed: false,
          reconstruction: 'kimi-wire-v1',
          capture_certified: certification?.captureComplete ?? false,
        },
        'openrind.capture.source': 'kimi-code-wire',
        'openrind.replay.evidence': root.output.replay_evidence,
        'openrind.replay.eligible': certification?.replayEligible ?? false,
        'openrind.replay.reasons': certification?.replayReasons ?? ['unsupported_session_format'],
      },
    });
  }

  for (const [index, item] of toolCalls.entries()) {
    const { call, step } = item;
    const event = call.event;
    const result = toolResults.get(String(event.toolCallId ?? ''));
    const identity = String(event.toolCallId || event.uuid || index);
    spans.push({
      kind: 'TOOL',
      name: String(event.name || 'tool'),
      project: input.project,
      trace_id: traceId,
      span_id: stableId(input.sharedId, 'tool', identity, 16),
      parent_span_id: llmSpanByStep.get(step.key) ?? rootSpanId,
      session_id: sessionId,
      service_name: 'openrind-desktop',
      start: seconds(call.time),
      end: seconds(result?.time),
      ok: result?.event?.result?.isError !== true,
      input: { call },
      output: { result },
      attributes: {
        'tool.name': event.name,
        'tool.call.id': event.toolCallId,
        'w8.episode.id': sessionId,
        'w8.capture.state': result ? 'complete' : 'partial',
        'w8.capture.boundary': 'agent_session_log',
        'openrind.capture.source': 'kimi-code-wire',
      },
    });
  }

  spans.push(...contextSpans(projected.contextRecords, input, traceId, rootSpanId, sessionId));
  root.input.messages = parseJsonl(input.trace).map((record) => ({
    role: record.role,
    content: record.text,
  }));
  root.output.record_count = records.length;
  root.output.message_count = root.input.messages.length;
  root.output.llm_step_count = steps.length;
  root.output.tool_call_count = toolCalls.length;
  root.output.context_span_count = spans.length - steps.length - toolCalls.length - 1;
  return spans;
}
