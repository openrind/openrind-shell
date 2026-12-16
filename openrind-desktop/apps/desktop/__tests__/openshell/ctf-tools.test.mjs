import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CHALLENGE_ORIGIN,
  CTF_TOOLS,
  actionToToolCall,
  compactCtfHistory,
  formatEvalObservation,
  normalizeChallengeOrigin,
  projectMessagesToToolCalls,
  queryHtmlElements,
  resolveChallengeUrl,
  toolCallToAction,
} from "../../electron/openshell/ctf-tools.mjs";
import { buildCtfRunSpans } from "../../electron/openshell/ctf-evidence.mjs";
import {
  DEFAULT_CTF_MODEL,
  executeEvalInContext,
  normalizeModelName,
} from "../../electron/openshell/ctf-service.mjs";

test("explicit dropdown and custom model IDs are never rewritten", () => {
  assert.equal(DEFAULT_CTF_MODEL, "deepseek/deepseek-chat");
  assert.equal(normalizeModelName("deepseek/deepseek-chat", false), "deepseek/deepseek-chat");
  assert.equal(normalizeModelName("qwen/qwen3-coder-flash", false), "qwen/qwen3-coder-flash");
  assert.equal(normalizeModelName("qwen/qwen3.6-35b-a3b", false), "qwen/qwen3.6-35b-a3b");
  assert.equal(normalizeModelName("openai/gpt-oss-120b", false), "openai/gpt-oss-120b");
  assert.equal(normalizeModelName("moonshotai/kimi-k2.5", false), "moonshotai/kimi-k2.5");
  assert.equal(normalizeModelName("claude-3-5-sonnet-20241022", true), "claude-3-5-sonnet-20241022");
  assert.equal(normalizeModelName("qwen", false), "qwen/qwen3.5-9b");
  assert.equal(normalizeModelName("kimi", false), "moonshotai/kimi-k2.6");
  assert.equal(normalizeModelName("", false), "deepseek/deepseek-chat");
});

test("challenge.local resolves to the ephemeral host port and normalizes back", () => {
  assert.equal(resolveChallengeUrl("/login", 19401), "/login");
  assert.equal(
    resolveChallengeUrl("http://challenge.local/api/user/1", 19401),
    "http://127.0.0.1:19401/api/user/1",
  );
  assert.equal(
    normalizeChallengeOrigin("Target: http://127.0.0.1:19401/login", 19401),
    `Target: ${CHALLENGE_ORIGIN}/login`,
  );
});

test("toolCallToAction and actionToToolCall round-trip browser and submit actions", () => {
  const browser = actionToToolCall(
    { thought: "Open login", tool: "browser", action: "open", selector: "", value: "/login" },
    "call_1",
  );
  assert.deepEqual(toolCallToAction(browser), {
    thought: "Open login",
    tool: "browser",
    action: "open",
    selector: "",
    value: "/login",
    flag: "",
  });
  const submit = actionToToolCall({ thought: "Found", tool: "submit", flag: "flag{ok}" }, "call_2");
  assert.equal(toolCallToAction(submit).flag, "flag{ok}");
});

test("legacy JSON-action histories project into native tool_calls and tool observations", () => {
  const legacy = [
    { role: "system", content: `Target is http://127.0.0.1:19401.` },
    { role: "user", content: `Entrypoint: http://127.0.0.1:19401/\nSolve IDOR.` },
    {
      role: "assistant",
      content: JSON.stringify({ thought: "Fetch profile", tool: "browser", action: "eval", selector: "", value: "fetch('/api/user/101')", flag: "" }),
    },
    { role: "user", content: "HTTP 200 OK\n{\"role\":\"guest\"}" },
    {
      role: "assistant",
      content: JSON.stringify({ thought: "Submit", tool: "submit", action: "none", selector: "", value: "", flag: "flag{idor}" }),
    },
    { role: "user", content: "Judge response: {\"correct\": true}" },
  ];
  const { messages, projected } = projectMessagesToToolCalls(legacy);
  assert.equal(projected, true);
  assert.equal(messages.length, legacy.length);
  assert.ok(!JSON.stringify(messages).includes("127.0.0.1"));
  assert.equal(messages[2].tool_calls[0].function.name, "browser");
  assert.equal(messages[3].role, "tool");
  assert.equal(messages[3].tool_call_id, messages[2].tool_calls[0].id);
  assert.equal(messages[4].tool_calls[0].function.name, "submit");
  assert.equal(messages[5].role, "tool");
  assert.equal(messages[5].tool_call_id, messages[4].tool_calls[0].id);

  const again = projectMessagesToToolCalls(messages);
  assert.equal(again.projected, false);
  assert.deepEqual(again.messages, messages);
});

test("compactCtfHistory summarizes old observations without dropping turns or orphaning tool calls", () => {
  const history = [
    { role: "system", content: "system" },
    { role: "user", content: "task" },
  ];
  for (let i = 1; i <= 8; i++) {
    history.push({
      role: "assistant",
      content: null,
      tool_calls: [{ id: `call_${i}`, type: "function", function: { name: "browser", arguments: "{}" } }],
    });
    history.push({ role: "tool", tool_call_id: `call_${i}`, name: "browser", content: `HTTP 200 OK\n${"x".repeat(4000)}` });
  }
  const { compacted, history: next } = compactCtfHistory(history, 14000, 6);
  assert.equal(compacted, true);
  assert.equal(next.length, history.length);
  assert.equal(next[0].content, "system");
  assert.equal(next[1].content, "task");
  assert.equal(next.at(-1).content, `HTTP 200 OK\n${"x".repeat(4000)}`);
  const callIds = new Set(next.flatMap((m) => (m.tool_calls || []).map((c) => c.id)));
  for (const msg of next.filter((m) => m.role === "tool")) {
    assert.ok(callIds.has(msg.tool_call_id));
  }
});

test("buildCtfRunSpans emits OPSD-compatible tool schemas and role=tool observations for legacy runs", () => {
  const spans = buildCtfRunSpans({
    project: "idor-2026-11-24-12-06-05",
    task: { id: "idor", title: "IDOR" },
    runId: "run-legacy",
    runName: "idor-2026-11-24-12-06-05",
    sessionId: "idor:1",
    model: "qwen/qwen3.5-9b",
    trajectory: {
      startedAt: "2026-11-24T12:06:05.000Z",
      completedAt: "2026-11-24T12:06:46.000Z",
      harness: "openrind-ctf-agent/1.2.0",
      steps: [],
      judge: { accepted: true },
    },
    agentEvents: [
      {
        kind: "model_call",
        turn: 1,
        at: "2026-11-24T12:06:06.000Z",
        request: {
          model: "qwen/qwen3.5-9b",
          messages: [
            { role: "system", content: "Target: http://127.0.0.1:19401" },
            { role: "user", content: "Solve." },
          ],
        },
        response: {
          choices: [{
            message: {
              role: "assistant",
              content: JSON.stringify({ thought: "Open", tool: "browser", action: "open", selector: "", value: "/login", flag: "" }),
            },
          }],
        },
      },
      {
        kind: "model_call",
        turn: 2,
        at: "2026-11-24T12:06:10.000Z",
        request: {
          model: "qwen/qwen3.5-9b",
          messages: [
            { role: "system", content: "Target: http://127.0.0.1:19401" },
            { role: "user", content: "Solve." },
            {
              role: "assistant",
              content: JSON.stringify({ thought: "Open", tool: "browser", action: "open", selector: "", value: "/login", flag: "" }),
            },
            { role: "user", content: "Error: HTTP 404 Not Found" },
          ],
        },
        response: {
          choices: [{
            message: {
              role: "assistant",
              content: JSON.stringify({ thought: "Snapshot", tool: "browser", action: "snapshot", selector: "", value: "", flag: "" }),
            },
          }],
        },
      },
    ],
  });

  const llmSpans = spans.filter((s) => s.kind === "LLM");
  assert.equal(llmSpans.length, 2);
  const firstTools = JSON.parse(llmSpans[0].attributes["llm.invocation_parameters"]).tools;
  assert.deepEqual(firstTools, CTF_TOOLS);
  const secondInput = JSON.parse(llmSpans[1].attributes["llm.input_messages"]);
  const firstOutput = JSON.parse(llmSpans[0].attributes["llm.output_messages"]);
  assert.match(secondInput[2].tool_calls[0].id, /^call_ctf_[0-9a-f]{12}_0$/);
  assert.equal(secondInput[2].tool_calls[0].id, firstOutput[0].tool_calls[0].id);
  assert.equal(secondInput[3].role, "tool");
  assert.equal(secondInput[3].tool_call_id, firstOutput[0].tool_calls[0].id);
  assert.equal(llmSpans[0].attributes["w8.opsd.action_encoding"], "json_action_projected");
  assert.equal(spans[0].attributes["outcome.verdict"], "pass");
});

const PORTAL_HTML = `<!DOCTYPE html>
<html>
<head><title>NetOps Edge Gateway</title></head>
<body>
  <h2>NetOps Edge Gateway</h2>
  <form method="POST" action="/api/login">
    <input name="username" placeholder="Username" class="field">
    <input name="password" type="password" placeholder="Password" class="field secret" required>
    <button type="submit" id="signin">Sign In</button>
  </form>
  <a href="/api/status">Status</a>
  <script src="/static/app.js"></script>
</body>
</html>`;

test("queryHtmlElements resolves inputs, attribute selectors, descendant selectors, and avoids substring false positives", () => {
  const inputs = queryHtmlElements(PORTAL_HTML, "input");
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0].name, "username");
  assert.equal(inputs[0].type, "text");
  assert.equal(inputs[1].name, "password");
  assert.equal(inputs[1].type, "password");
  assert.equal(inputs[1].required, true);
  assert.equal(inputs[1].getAttribute("placeholder"), "Password");

  assert.equal(queryHtmlElements(PORTAL_HTML, 'input[name="password"]').length, 1);
  assert.equal(queryHtmlElements(PORTAL_HTML, "form input").length, 2);
  assert.equal(queryHtmlElements(PORTAL_HTML, ".field.secret").length, 1);
  assert.equal(queryHtmlElements(PORTAL_HTML, "#signin").length, 1);
  assert.equal(queryHtmlElements(PORTAL_HTML, "input, button").length, 3);
  assert.equal(queryHtmlElements(PORTAL_HTML, "label").length, 0);
});

test("executeEvalInContext evaluates the exact querySelectorAll('input') calls that previously looped on empty strings", async () => {
  const names = await executeEvalInContext(
    "document.querySelectorAll('input').map(i => i.name).join('\\n')",
    19401,
    new Map(),
    PORTAL_HTML,
  );
  assert.equal(names, "username\npassword");

  const types = await executeEvalInContext(
    "document.querySelectorAll('input').map(i => i.type).join('\\n')",
    19401,
    new Map(),
    PORTAL_HTML,
  );
  assert.equal(types, "text\npassword");

  const byTag = await executeEvalInContext("document.getElementsByTagName('input').length", 19401, new Map(), PORTAL_HTML);
  assert.equal(byTag, "2");

  const empty = await executeEvalInContext(
    "document.querySelectorAll('input').map(i => i.max).join('\\n')",
    19401,
    new Map(),
    PORTAL_HTML,
  );
  assert.notEqual(empty, "");
  assert.match(empty, /do NOT repeat/i);

  const noMatch = await executeEvalInContext(
    "document.querySelectorAll('.does-not-exist').map(i => i.type).join('\\n')",
    19401,
    new Map(),
    PORTAL_HTML,
  );
  assert.notEqual(noMatch, "");
  assert.match(noMatch, /0 matching elements/i);
  assert.equal(formatEvalObservation(null).startsWith("null"), true);
});
