import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
  clearCredential,
  setCredential,
} from "../../electron/openshell/openrind-shell-credentials.mjs";
import {
  TINKER_OPENAI_BASE_URL,
  callLlmInference,
  getCtfApiKeyInfo,
  normalizeModelName,
} from "../../electron/openshell/ctf-service.mjs";
import { toolCallToAction } from "../../electron/openshell/ctf-tools.mjs";

let tempDir = "";
const savedEnv = {};

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "openrind-ctf-tinker-"));
  for (const key of ["OPENRIND_DESKTOP_TEST_CREDENTIALS_DIR", "TINKER_API_KEY", "TINKER_OPENAI_BASE_URL", "OPENROUTER_API_KEY"]) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env.OPENRIND_DESKTOP_TEST_CREDENTIALS_DIR = tempDir;
});

afterEach(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(tempDir, { recursive: true, force: true });
});

test("tinker provider resolves stored tinkerApiKey without disturbing OpenRouter", async () => {
  await setCredential("openRouterApiKey", "sk-or-test-openrouter");
  await setCredential("tinkerApiKey", "tml-test-tinker-key");

  const tinker = await getCtfApiKeyInfo({ provider: "tinker" });
  assert.equal(tinker.provider, "tinker");
  assert.equal(tinker.isTinker, true);
  assert.equal(tinker.isAnthropic, false);
  assert.equal(tinker.isOpenRouter, false);
  assert.equal(tinker.apiKey, "tml-test-tinker-key");
  assert.equal(tinker.baseUrl, TINKER_OPENAI_BASE_URL);

  await clearCredential("tinkerApiKey");
  process.env.OPENROUTER_API_KEY = "sk-or-test-openrouter";
  const fallback = await getCtfApiKeyInfo();
  assert.equal(fallback.provider, "openrouter");
  assert.equal(fallback.isTinker, false);
  assert.equal(fallback.apiKey, "sk-or-test-openrouter");
});

test("tinker provider supports env key, base URL override, and empty-key detection", async () => {
  const missing = await getCtfApiKeyInfo({ provider: "tinker" });
  assert.equal(missing.apiKey, "");

  process.env.TINKER_API_KEY = "tml-env-key";
  process.env.TINKER_OPENAI_BASE_URL = "http://127.0.0.1:8789/oai/api/v1";
  const fromEnv = await getCtfApiKeyInfo({ provider: "tinker" });
  assert.equal(fromEnv.apiKey, "tml-env-key");
  assert.equal(fromEnv.baseUrl, "http://127.0.0.1:8789/oai/api/v1");

  const explicit = await getCtfApiKeyInfo({
    provider: "tinker",
    baseUrl: "https://tinker.thinkingmachines.dev/services/tinker-prod/oai/api/v1/",
  });
  assert.equal(explicit.baseUrl, "https://tinker.thinkingmachines.dev/services/tinker-prod/oai/api/v1/");
});

test("tinker sampler_path and base model IDs pass through model normalization unchanged", () => {
  const samplerPath = "tinker://9200b85d-82d4-5cd0-8f8c-50ab546d1ffd:train:0/sampler_weights/final";
  assert.equal(normalizeModelName(samplerPath, false), samplerPath);
  assert.equal(normalizeModelName("Qwen/Qwen3.5-9B", false), "Qwen/Qwen3.5-9B");
  assert.equal(normalizeModelName("moonshotai/Kimi-K2.6", false), "moonshotai/Kimi-K2.6");
});


test("callLlmInference sends Tinker tools with reasoning disabled and parses native tool_calls", async () => {
  const received = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    received.push({ url: req.url, auth: req.headers.authorization, body });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1797233676,
      model: body.model,
      choices: [{
        index: 0,
        message: {
          role: "assistant",
          content: null,
          reasoning_content: null,
          tool_calls: [{
            id: "functions.browser:0",
            type: "function",
            function: { name: "browser", arguments: JSON.stringify({ thought: "Open login", action: "open", selector: "", value: "/login" }) },
          }],
        },
        finish_reason: "tool_calls",
      }],
      usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const samplerPath = "tinker://9200b85d-82d4-5cd0-8f8c-50ab546d1ffd:train:0/sampler_weights/final";
    const result = await callLlmInference({
      apiKey: "tml-test",
      isAnthropic: false,
      isTinker: true,
      baseUrl: `http://127.0.0.1:${port}/oai/api/v1`,
      model: samplerPath,
      history: [{ role: "user", content: "Navigate to /login." }],
      signal: AbortSignal.timeout(5000),
    });

    assert.equal(received.length, 1);
    assert.equal(received[0].url, "/oai/api/v1/chat/completions");
    assert.equal(received[0].auth, "Bearer tml-test");
    assert.equal(received[0].body.model, samplerPath);
    assert.equal(received[0].body.reasoning_effort, "none");
    assert.equal(received[0].body.tool_choice, "auto");
    assert.deepEqual(received[0].body.tools.map((t) => t.function.name), ["browser", "submit"]);
    assert.equal(result.usedNativeTools, true);
    assert.equal(result.toolsUnsupported, false);
    assert.deepEqual(toolCallToAction(result.toolCalls[0]), {
      thought: "Open login",
      tool: "browser",
      action: "open",
      selector: "",
      value: "/login",
      flag: "",
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("callLlmInference retries without reasoning_effort when a Tinker model rejects it", async () => {
  const bodies = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    bodies.push(body);
    if (bodies.length === 1) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "reasoning_effort is not supported for this model" } }));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({
      choices: [{ index: 0, message: { role: "assistant", content: "OK", tool_calls: null }, finish_reason: "stop" }],
    }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    const result = await callLlmInference({
      apiKey: "tml-test",
      isAnthropic: false,
      isTinker: true,
      baseUrl: `http://127.0.0.1:${port}/oai/api/v1`,
      model: "moonshotai/Kimi-K2.6",
      history: [{ role: "user", content: "Say OK." }],
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].reasoning_effort, "none");
    assert.equal("reasoning_effort" in bodies[1], false);
    assert.equal(result.text, "OK");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
