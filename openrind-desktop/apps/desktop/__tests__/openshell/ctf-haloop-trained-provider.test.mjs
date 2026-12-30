import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import {
  setCredential,
} from "../../electron/openshell/openrind-shell-credentials.mjs";
import {
  callLlmInference,
  createCtfService,
  getCtfApiKeyInfo,
  parseOpsdModelRunId,
} from "../../electron/openshell/ctf-service.mjs";
import { toolCallToAction } from "../../electron/openshell/ctf-tools.mjs";

const RUN_ID = "opsd_train_8cb80253efa14426af25c24ca53b36a6";
const ENV_KEYS = [
  "OPENRIND_DESKTOP_TEST_CREDENTIALS_DIR",
  "OPENRIND_CTF_COLLECTOR_URL",
  "HALOOP_COLLECTOR_URL",
  "HALOOP_GATEWAY_URL",
  "W8_GATEWAY_URL",
  "W8_ADMIN_TOKEN",
  "W8_CAPTURE_PRODUCER_TOKEN",
  "ADMIN_TOKEN",
  "OPENROUTER_API_KEY",
];

let tempDir = "";
const savedEnv = {};

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "openrind-ctf-haloop-trained-"));
  for (const key of ENV_KEYS) {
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

test("tinkerApiKey is no longer a client credential and haloop-trained uses Haloop admin settings", async () => {
  await assert.rejects(() => setCredential("tinkerApiKey", "tml-should-not-be-accepted"), /Unknown Openrind Shell credential key/);

  await setCredential("haloopGatewayUrl", "http://127.0.0.1:18787");
  await setCredential("haloopCollectorUrl", "http://127.0.0.1:18888");
  await setCredential("w8AdminToken", "w8-admin-secret");
  process.env.W8_CAPTURE_PRODUCER_TOKEN = "producer-token-must-not-be-used-for-admin-api";

  const info = await getCtfApiKeyInfo({ provider: "haloop-trained" });
  assert.equal(info.provider, "haloop-trained");
  assert.equal(info.isHaloopTrained, true);
  assert.equal(info.isAnthropic, false);
  assert.equal(info.baseUrl, "http://127.0.0.1:18888");
  assert.equal(info.apiKey, "w8-admin-secret");
});

test("parseOpsdModelRunId accepts only opsd/<training_run_id> identifiers", () => {
  assert.equal(parseOpsdModelRunId(`opsd/${RUN_ID}`), RUN_ID);
  assert.equal(parseOpsdModelRunId(RUN_ID), RUN_ID);
  assert.equal(parseOpsdModelRunId("tinker://442a166b:train:0/sampler_weights/final"), null);
  assert.equal(parseOpsdModelRunId("Qwen/Qwen3.5-9B"), null);
});

test("listOpsdModels and callLlmInference talk to the collector with the Haloop admin token", async () => {
  const received = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    received.push({ method: req.method, url: req.url, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });

    if (req.method === "GET" && req.url === "/v1/opsd/models") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        object: "list",
        data: [{
          id: `opsd/${RUN_ID}`,
          object: "model",
          training_run_id: RUN_ID,
          profile: "qwen3.5-9b-opsd",
          base_model: "Qwen/Qwen3.5-9B",
        }],
      }));
      return;
    }
    if (req.method === "POST" && req.url === `/v1/opsd/models/${RUN_ID}/chat/completions`) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        id: "chatcmpl-test",
        object: "chat.completion",
        created: 1,
        model: `opsd/${RUN_ID}`,
        choices: [{
          index: 0,
          finish_reason: "tool_calls",
          message: {
            role: "assistant",
            content: null,
            tool_calls: [{
              id: "call_1",
              type: "function",
              function: {
                name: "browser",
                arguments: JSON.stringify({ action: "eval", selector: "", value: "fetch('/api/login', {method:'POST'})" }),
              },
            }],
          },
        }],
      }));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: "not found" } }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  process.env.OPENRIND_CTF_COLLECTOR_URL = `http://127.0.0.1:${port}`;
  process.env.W8_ADMIN_TOKEN = "collector-admin-token";

  try {
    const service = createCtfService();
    const models = await service.listOpsdModels();
    assert.equal(models.length, 1);
    assert.equal(models[0].id, `opsd/${RUN_ID}`);

    const keyInfo = await getCtfApiKeyInfo({ provider: "haloop-trained" });
    const result = await callLlmInference({
      apiKey: keyInfo.apiKey,
      isAnthropic: false,
      isHaloopTrained: true,
      baseUrl: keyInfo.baseUrl,
      model: models[0].id,
      history: [{ role: "user", content: "Solve the challenge." }],
      useNativeTools: true,
    });

    assert.equal(result.usedNativeTools, true);
    assert.equal(result.toolCalls.length, 1);
    const action = toolCallToAction(result.toolCalls[0]);
    assert.equal(action.tool, "browser");
    assert.equal(action.action, "eval");
    assert.match(action.value, /\/api\/login/);

    assert.equal(received.length, 2);
    assert.equal(received[0].auth, "Bearer collector-admin-token");
    assert.equal(received[1].auth, "Bearer collector-admin-token");
    assert.equal(received[1].body.model, `opsd/${RUN_ID}`);
    assert.equal("reasoning_effort" in received[1].body, false);
    assert.equal(JSON.stringify(received[1].body).includes("tinker://"), false);
  } finally {
    server.close();
  }
});

test("callLlmInference rejects non-OPSD model identifiers for haloop-trained", async () => {
  await assert.rejects(
    () => callLlmInference({
      apiKey: "token",
      isAnthropic: false,
      isHaloopTrained: true,
      baseUrl: "http://127.0.0.1:8788",
      model: "tinker://442a166b:train:0/sampler_weights/final",
      history: [{ role: "user", content: "hi" }],
    }),
    /Select a trained OPSD model/,
  );
});
