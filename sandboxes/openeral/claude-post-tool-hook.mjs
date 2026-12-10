#!/usr/bin/env node
// Claude Code PostToolUse hook: forwards the full tool output to the
// in-sandbox Haloop agent proxy so the collector can attach untruncated
// artifacts to the derived TOOL span. The harness truncates large outputs
// before they reach the model transcript; this hook is the full-fidelity path.
// It must never block or fail the agent: every exit path is exit 0.

const MIN_BYTES = Number(process.env.OPENRIND_FULL_OUTPUT_MIN_BYTES || 16384);
const PROXY_URL = (process.env.OPENRIND_CAPTURE_PROXY_URL || 'http://127.0.0.1:8785').replace(/\/$/, '');
const MAX_BYTES = 16 * 1024 * 1024;

function outputText(resp) {
  if (resp == null) return '';
  if (typeof resp === 'string') return resp;
  if (typeof resp === 'object') {
    // Bash-style responses: keep stdout/stderr faithful and readable.
    if (typeof resp.stdout === 'string' || typeof resp.stderr === 'string') {
      return [resp.stdout, resp.stderr].filter(s => typeof s === 'string' && s).join('\n');
    }
    try { return JSON.stringify(resp); } catch { return String(resp); }
  }
  return String(resp);
}

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', c => { raw += c; });
process.stdin.on('end', async () => {
  try {
    const payload = JSON.parse(raw || '{}');
    const toolUseId = payload.tool_use_id || payload.tool_call_id || payload.id || '';
    const toolName = payload.tool_name || payload.tool || 'unknown';
    const text = outputText(payload.tool_response ?? payload.tool_result ?? payload.output);
    if (!toolUseId || text.length < MIN_BYTES) process.exit(0);
    const body = JSON.stringify({
      tool_call_id: String(toolUseId),
      tool_name: String(toolName),
      output: text.length > MAX_BYTES ? text.slice(0, MAX_BYTES) : text,
      truncated: text.length > MAX_BYTES,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      await fetch(`${PROXY_URL}/capture/tool-output`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: controller.signal,
      });
    } catch {}
    clearTimeout(timer);
  } catch {}
  process.exit(0);
});
process.stdin.on('error', () => process.exit(0));
