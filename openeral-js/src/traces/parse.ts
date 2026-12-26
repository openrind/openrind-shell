/**
 * Best-effort parsing of agent session transcripts (JSONL) into a normalized
 * { role, text } line shape shared by scan summaries and trace prep.
 *
 * Handles the common shapes without depending on any agent's internals:
 *  - Claude Code: { type, message: { content } }
 *  - Codex: { type: "response_item", payload: { role, content } }
 *  - Kimi Code / others: { role, text|content } style records
 * Anything unrecognized is kept as a raw record so review can still see it.
 */

export interface ParsedSessionLine {
  role: string;
  text: string;
}

const MAX_LINE_TEXT = 4_000;

function textFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part: any) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          if (typeof part.text === 'string') return part.text;
          if (typeof part.content === 'string') return part.content;
          if (typeof part.type === 'string') return `[${part.type}]`;
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function extractRecordText(record: any): string {
  const candidates = [
    // Kimi Code wire protocol: { message: { message: { role, content } } }
    record?.message?.message?.content,
    record?.message?.content,
    record?.payload?.content,
    record?.payload?.message,
    record?.content,
    record?.text,
  ];
  for (const candidate of candidates) {
    const text = textFromContent(candidate);
    if (text) return text.slice(0, MAX_LINE_TEXT);
  }
  try {
    return JSON.stringify(record)?.slice(0, MAX_LINE_TEXT) ?? '';
  } catch {
    return '';
  }
}

function roleOf(record: any): string {
  const wireRole = record?.message?.message?.role ?? record?.message?.role;
  if (wireRole === 'user' || wireRole === 'assistant' || wireRole === 'system' || wireRole === 'tool') {
    return wireRole;
  }
  const type = typeof record?.type === 'string' ? record.type : '';
  if (type === 'user' || type === 'assistant') return type;
  const payloadType = typeof record?.payload?.type === 'string' ? record.payload.type : '';
  if (payloadType === 'message') {
    const role = typeof record?.payload?.role === 'string' ? record.payload.role : '';
    if (role) return role;
  }
  if (payloadType === 'function_call' || payloadType === 'tool_call') return 'tool_call';
  if (type === 'response_item' && payloadType) return payloadType;
  const role = typeof record?.role === 'string' ? record.role : '';
  if (role) return role;
  return type || 'unknown';
}

export interface ParseOptions {
  /** Stop after this many source lines (scan summaries bound their reads). */
  maxLines?: number;
}

export function parseSessionText(text: string, options: ParseOptions = {}): ParsedSessionLine[] {
  const lines: ParsedSessionLine[] = [];
  const sourceLines = text.split(/\r?\n/);
  const limit = options.maxLines ?? sourceLines.length;

  for (let i = 0; i < sourceLines.length && i < limit; i++) {
    const raw = sourceLines[i].trim();
    if (!raw) continue;
    let record: any = null;
    try {
      record = JSON.parse(raw);
    } catch {
      record = null;
    }
    if (!record || typeof record !== 'object') {
      lines.push({ role: 'unknown', text: raw.slice(0, MAX_LINE_TEXT) });
      continue;
    }
    // Wire-protocol bookkeeping records (Kimi Code and similar agents emit
    // `<domain>.<event>` types like usage.record or context.append_loop_event)
    // are not conversation content — skip them so system prompts, tool
    // schemas, and usage metadata never enter the trace. Records carrying a
    // message payload (context.append_message, agent.message.appended, plain
    // user/assistant records) are exempt.
    if (
      typeof record.type === 'string' &&
      !record.message &&
      (WIRE_SKIP_PATTERN.test(record.type) || record.type === 'metadata')
    ) {
      continue;
    }
    const content = extractRecordText(record);
    lines.push({ role: roleOf(record), text: content });
  }
  return lines;
}

const WIRE_SKIP_PATTERN = /^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/i;

export interface SessionSummary {
  firstMessage: string;
  messageCount: number;
}

export function summarizeSessionText(text: string): SessionSummary {
  const lines = parseSessionText(text, { maxLines: 500 });
  const first = lines.find((line) => line.role === 'user' && line.text.trim());
  const firstMessage = first
    ? first.text.replace(/\s+/g, ' ').trim().slice(0, 140)
    : '';
  return { firstMessage, messageCount: lines.length };
}
