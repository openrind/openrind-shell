export interface KimiWireMessage {
  role: string;
  content: string;
  reasoning_content?: string;
  tool_calls?: Array<Record<string, unknown>>;
  tool_call_id?: string;
  name?: string;
}

export interface KimiWireStep {
  key: string;
  begin?: Record<string, any>;
  end?: Record<string, any>;
  contentParts: Array<Record<string, any>>;
  toolCalls: Array<Record<string, any>>;
  toolResults: Array<Record<string, any>>;
  inputMessages: KimiWireMessage[];
  outputMessage?: KimiWireMessage;
  toolMessages: KimiWireMessage[];
  finished?: boolean;
}

export interface KimiWireProjection {
  recognized: boolean;
  transcript: Array<{ role: string; text: string }>;
  steps: KimiWireStep[];
  contextRecords: Array<Record<string, any>>;
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => {
      if (typeof part === 'string') return part;
      if (part && typeof part === 'object') {
        const value = part as Record<string, unknown>;
        if (typeof value.text === 'string') return value.text;
        if (typeof value.content === 'string') return value.content;
        return JSON.stringify(part);
      }
      return '';
    }).filter(Boolean).join('\n');
  }
  if (content && typeof content === 'object') return JSON.stringify(content);
  return '';
}

function wireMessage(source: Record<string, any>): KimiWireMessage {
  const toolCalls = (source.toolCalls ?? source.tool_calls ?? []).map((call: Record<string, any>) => {
    if (call.function) return call;
    return {
      id: String(call.id ?? ''),
      type: String(call.type ?? 'function'),
      function: {
        name: String(call.name ?? 'tool'),
        arguments: typeof call.arguments === 'string' ? call.arguments : JSON.stringify(call.arguments ?? {}),
      },
    };
  });
  return {
    role: String(source.role ?? 'unknown'),
    content: contentText(source.content),
    ...(source.reasoning_content || source.reasoning
      ? { reasoning_content: String(source.reasoning_content ?? source.reasoning) }
      : {}),
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    ...(source.toolCallId || source.tool_call_id
      ? { tool_call_id: String(source.toolCallId ?? source.tool_call_id) }
      : {}),
    ...(source.name ? { name: String(source.name) } : {}),
  };
}

function stepKey(event: Record<string, any>): string {
  return `${event.turnId ?? ''}:${event.step ?? ''}`;
}

function resultText(result: Record<string, any>): string {
  const output = result.output;
  if (typeof output === 'string') return output;
  if (output !== undefined) return JSON.stringify(output);
  return JSON.stringify(result);
}

function outputMessage(step: KimiWireStep): KimiWireMessage | undefined {
  const text: string[] = [];
  const reasoning: string[] = [];
  for (const record of step.contentParts) {
    const part = record.event?.part ?? {};
    if (typeof part.text === 'string') text.push(part.text);
    else if (typeof part.think === 'string') reasoning.push(part.think);
    else if (part.type) text.push(`[${part.type}]\n${JSON.stringify(part)}`);
  }
  const toolCalls = step.toolCalls.map((record) => {
    const event = record.event ?? {};
    return {
      id: String(event.toolCallId ?? event.uuid ?? ''),
      type: 'function',
      function: {
        name: String(event.name ?? 'tool'),
        arguments: typeof event.argsRaw === 'string'
          ? event.argsRaw
          : JSON.stringify(event.args ?? {}),
      },
    };
  });
  if (text.length === 0 && reasoning.length === 0 && toolCalls.length === 0) return undefined;
  return {
    role: 'assistant',
    content: text.join('\n'),
    ...(reasoning.length > 0 ? { reasoning_content: reasoning.join('\n') } : {}),
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
  };
}

function transcriptAssistant(message: KimiWireMessage): string {
  const sections: string[] = [];
  if (message.reasoning_content) sections.push(`[reasoning]\n${message.reasoning_content}`);
  if (message.content) sections.push(message.content);
  for (const call of message.tool_calls ?? []) {
    const fn = call.function as Record<string, unknown> | undefined;
    sections.push(`[tool_call] ${String(fn?.name ?? 'tool')}\n${String(fn?.arguments ?? '{}')}`);
  }
  return sections.join('\n\n');
}

export function projectKimiWire(records: Array<Record<string, any>>): KimiWireProjection {
  const projection: KimiWireProjection = {
    recognized: false,
    transcript: [],
    steps: [],
    contextRecords: [],
  };
  const steps = new Map<string, KimiWireStep>();
  const toolSteps = new Map<string, string>();
  const history: KimiWireMessage[] = [];
  let systemMessage: KimiWireMessage | undefined;
  const contextUserIds = new Set<string>();
  const stepAssistantIds = new Set<string>();
  const stepToolIds = new Set<string>();

  for (const record of records) {
    if (record.type === 'context.append_message') {
      const source = record.message?.message ?? record.message ?? {};
      if (source.id) contextUserIds.add(String(source.id));
    } else if (record.type === 'context.append_loop_event') {
      const event = record.event ?? {};
      if (event.type === 'step.end' && event.messageId) stepAssistantIds.add(String(event.messageId));
      if (event.type === 'tool.result' && event.toolCallId) stepToolIds.add(String(event.toolCallId));
    }
  }

  const appendMessage = (message: KimiWireMessage) => {
    if (!message.content && !message.reasoning_content && !message.tool_calls?.length) return;
    projection.transcript.push({
      role: message.role,
      text: message.role === 'assistant' ? transcriptAssistant(message) : message.content,
    });
    history.push(message);
  };

  const ensureStep = (key: string): KimiWireStep => {
    let step = steps.get(key);
    if (!step) {
      step = {
        key,
        contentParts: [],
        toolCalls: [],
        toolResults: [],
        toolMessages: [],
        inputMessages: history.map((message) => ({ ...message })),
      };
      steps.set(key, step);
      projection.steps.push(step);
    }
    return step;
  };

  const resolveStepKey = (event: Record<string, any>): string => {
    const key = stepKey(event);
    if (event.turnId !== undefined || event.step === undefined || steps.has(key)) return key;
    const suffix = `:${String(event.step)}`;
    return [...projection.steps].reverse().find((step) => step.key.endsWith(suffix))?.key ?? key;
  };

  const finishStep = (step: KimiWireStep) => {
    if (step.finished) return;
    step.finished = true;
    const output = outputMessage(step);
    step.outputMessage = output;
    if (output) {
      projection.transcript.push({ role: 'assistant', text: transcriptAssistant(output) });
      history.push(output);
    }
    for (const record of step.toolResults) {
      const event = record.event ?? {};
      const result = event.result ?? {};
      const call = step.toolCalls.find((item) => item.event?.toolCallId === event.toolCallId)?.event;
      const text = resultText(result);
      const message: KimiWireMessage = {
        role: 'tool',
        tool_call_id: String(event.toolCallId ?? ''),
        name: String(call?.name ?? 'tool'),
        content: text,
      };
      projection.transcript.push({
        role: 'tool',
        text: `${message.name}${result.isError ? ' (error)' : ''}\n${text}`,
      });
      step.toolMessages.push(message);
      history.push(message);
    }
  };

  for (const record of records) {
    const type = String(record.type ?? '');
    if (type === 'profile.bind') {
      projection.recognized = true;
      projection.contextRecords.push(record);
      if (typeof record.systemPrompt === 'string' && record.systemPrompt) {
        systemMessage = { role: 'system', content: record.systemPrompt };
        if (history[0]?.role === 'system') history[0] = systemMessage;
        else history.unshift(systemMessage);
      }
      continue;
    }
    if (type === 'context.append_message') {
      projection.recognized = true;
      projection.contextRecords.push(record);
      appendMessage(wireMessage(record.message?.message ?? record.message ?? {}));
      continue;
    }
    if (type === 'agent.message.appended') {
      projection.recognized = true;
      projection.contextRecords.push(record);
      const outer = record.message ?? {};
      const source = outer.message ?? outer;
      const meta = outer.meta ?? {};
      const role = String(source.role ?? 'unknown');
      const userId = meta.promptId ?? meta.userMessageId;
      const assistantId = meta.messageId;
      const toolId = source.toolCallId ?? source.tool_call_id;
      const duplicate = role === 'user'
        ? Boolean(userId && contextUserIds.has(String(userId)))
        : role === 'assistant'
          ? Boolean(assistantId && stepAssistantIds.has(String(assistantId)))
          : role === 'tool'
            ? Boolean(toolId && stepToolIds.has(String(toolId)))
            : false;
      if (!duplicate) appendMessage(wireMessage(source));
      continue;
    }
    if (type === 'context.apply_compaction') {
      projection.recognized = true;
      projection.contextRecords.push(record);
      if (typeof record.summary === 'string' && record.summary) {
        projection.transcript.push({ role: 'system', text: `[context_compaction]\n${record.summary}` });
      }
      continue;
    }
    if (type === 'context.append_loop_event') {
      projection.recognized = true;
      const event = record.event ?? {};
      const key = resolveStepKey(event);
      if (event.type === 'step.begin') {
        const step = ensureStep(key);
        step.begin = record;
        step.inputMessages = history.map((message) => ({ ...message }));
      } else if (event.type === 'step.end') {
        const step = ensureStep(key);
        step.end = record;
        finishStep(step);
      } else if (event.type === 'content.part') {
        ensureStep(key).contentParts.push(record);
      } else if (event.type === 'tool.call') {
        ensureStep(key).toolCalls.push(record);
        if (event.toolCallId) toolSteps.set(String(event.toolCallId), key);
      } else if (event.type === 'tool.result') {
        const resultKey = toolSteps.get(String(event.toolCallId ?? '')) ?? key;
        ensureStep(resultKey).toolResults.push(record);
      } else {
        projection.contextRecords.push(record);
      }
      continue;
    }
    if (type === 'raw') {
      projection.transcript.push({ role: 'unknown', text: String(record.text ?? record.value ?? '') });
      projection.contextRecords.push(record);
      continue;
    }
    projection.contextRecords.push(record);
    if (type.startsWith('turn.') || type.startsWith('prompt.') || type.includes('.')) {
      projection.recognized = true;
    }
  }

  for (const step of projection.steps) finishStep(step);
  return projection;
}

export interface KimiReplayCertification {
  captureComplete: boolean;
  replayEligible: boolean;
  captureReasons: string[];
  replayReasons: string[];
  evidence: {
    modelSteps: number;
    toolCalls: number;
    toolResults: number;
    identitySource: 'request_id' | 'message_id' | 'none';
  };
}

const CONTEXT_BREAKS = new Set([
  'context.apply_compaction',
  'context.undo',
  'context.clear',
  'full_compaction.begin',
  'full_compaction.complete',
  'turn.cancel',
  'prompt.aborted',
  'raw',
]);
const CODING_TOOL_HINTS = [
  'bash', 'shell', 'exec', 'write', 'edit', 'str_replace', 'patch',
  'file', 'notebook', 'apply_patch', 'create', 'multi_edit',
];

function usageFor(step: KimiWireStep): { prompt: number; completion: number } {
  const usage = step.end?.event?.usage ?? {};
  return {
    prompt: Number(usage.inputOther || 0) + Number(usage.inputCacheRead || 0) + Number(usage.inputCacheCreation || 0),
    completion: Number(usage.output || 0),
  };
}

function stepIdentity(step: KimiWireStep): { id: string; source: 'request_id' | 'message_id' | 'none' } {
  const event = step.end?.event ?? {};
  if (event.requestId) return { id: String(event.requestId), source: 'request_id' };
  if (event.messageId) return { id: String(event.messageId), source: 'message_id' };
  return { id: '', source: 'none' };
}

function sameMessages(left: KimiWireMessage[], right: KimiWireMessage[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export function certifyKimiReplay(projection: KimiWireProjection): KimiReplayCertification {
  const captureReasons = new Set<string>();
  const replayReasons = new Set<string>();
  const identities = new Set<string>();
  const toolCallIds = new Set<string>();
  const profile = projection.contextRecords.find((record) => record.type === 'profile.bind');
  const hasSystemPrompt = typeof profile?.systemPrompt === 'string' && profile.systemPrompt.length > 0;
  const hasModel = typeof profile?.modelAlias === 'string' && profile.modelAlias.length > 0;
  const hasTools = projection.contextRecords.some((record) => (
    record.type === 'llm.tools_snapshot' && Array.isArray(record.tools) && record.tools.length > 0
  ));
  let identitySource: 'request_id' | 'message_id' | 'none' = 'none';
  let previousEnd = -Infinity;
  let toolCallCount = 0;
  let toolResultCount = 0;
  let hasCodingTool = false;

  if (!projection.recognized) captureReasons.add('not_kimi_wire');
  if (!hasSystemPrompt) captureReasons.add('missing_system_prompt');
  if (!hasModel) captureReasons.add('missing_model_identity');
  if (!hasTools) captureReasons.add('missing_tool_definitions');
  for (const record of projection.contextRecords) {
    if (CONTEXT_BREAKS.has(String(record.type))) captureReasons.add('context_history_discontinuity');
    if (record.type === 'tool_select.tools_changed') captureReasons.add('changing_tool_definitions');
  }

  for (const [index, step] of projection.steps.entries()) {
    const begin = step.begin?.event;
    const end = step.end?.event;
    if (!begin || !end || !begin.uuid || begin.uuid !== end.uuid) {
      captureReasons.add('missing_or_mismatched_step_boundary');
    }
    if (!step.outputMessage || step.inputMessages.length === 0) {
      captureReasons.add('missing_request_or_response_messages');
    }
    const usage = usageFor(step);
    if (usage.prompt <= 0 || usage.completion <= 0) captureReasons.add('missing_or_invalid_token_usage');
    if (usage.prompt + usage.completion > 256_000) replayReasons.add('context_limit_exceeded');

    const identity = stepIdentity(step);
    if (!identity.id || identities.has(identity.id)) captureReasons.add('missing_or_duplicate_message_ids');
    if (identity.id) identities.add(identity.id);
    if (identitySource === 'none') identitySource = identity.source;
    else if (identity.source !== identitySource) captureReasons.add('mixed_message_identity_sources');

    const start = Number(step.begin?.time);
    const finish = Number(step.end?.time);
    if (!Number.isFinite(start) || !Number.isFinite(finish) || finish <= start) {
      captureReasons.add('missing_or_zero_duration');
    }
    if (finish < start || start < previousEnd - 1) captureReasons.add('negative_pause');
    previousEnd = finish;

    const resultIds = new Set(step.toolResults.map((record) => String(record.event?.toolCallId ?? '')));
    for (const call of step.toolCalls) {
      const id = String(call.event?.toolCallId ?? '');
      toolCallCount++;
      if (!id || toolCallIds.has(id)) captureReasons.add('missing_or_duplicate_tool_call_ids');
      if (!resultIds.has(id)) captureReasons.add('unmatched_tool_results');
      toolCallIds.add(id);
      const name = String(call.event?.name ?? '').toLowerCase();
      if (CODING_TOOL_HINTS.some((hint) => name.includes(hint))) hasCodingTool = true;
    }
    toolResultCount += step.toolResults.length;
    if (step.toolMessages.length !== step.toolResults.length) captureReasons.add('unmatched_tool_results');

    if (index > 0) {
      const previous = projection.steps[index - 1];
      const expected = [
        ...previous.inputMessages,
        ...(previous.outputMessage ? [previous.outputMessage] : []),
        ...previous.toolMessages,
      ];
      if (!sameMessages(step.inputMessages.slice(0, expected.length), expected)) {
        captureReasons.add('request_history_discontinuity');
      }
    }
  }

  if (projection.steps.length < 5) replayReasons.add('fewer_than_five_calls');
  if (toolResultCount < 4 || !hasCodingTool) replayReasons.add('insufficient_coding_tooling');
  const captureComplete = captureReasons.size === 0;
  const replayEligible = captureComplete && replayReasons.size === 0;
  return {
    captureComplete,
    replayEligible,
    captureReasons: [...captureReasons].sort(),
    replayReasons: replayEligible ? [] : [...captureReasons, ...replayReasons].sort(),
    evidence: {
      modelSteps: projection.steps.length,
      toolCalls: toolCallCount,
      toolResults: toolResultCount,
      identitySource,
    },
  };
}
