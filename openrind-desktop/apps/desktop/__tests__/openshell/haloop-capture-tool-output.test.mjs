import assert from 'node:assert/strict';
import { test } from 'node:test';
import http from 'node:http';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHaloopAgentProxy } from '../../../../../sandboxes/openeral/haloop-agent-proxy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOOK_PATH = path.resolve(__dirname, '../../../../../sandboxes/openeral/claude-post-tool-hook.mjs');

function startStub(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise(res => server.close(res)),
      });
    });
    server.on('error', reject);
  });
}

function startProxy(options) {
  return new Promise((resolve, reject) => {
    const server = createHaloopAgentProxy(options);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        url: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise(res => server.close(res)),
      });
    });
    server.on('error', reject);
  });
}

function postJson(baseUrl, route, body) {
  return new Promise((resolve, reject) => {
    const data = Buffer.from(JSON.stringify(body));
    const u = new URL(baseUrl);
    const req = http.request({
      hostname: u.hostname,
      port: u.port,
      path: route,
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': data.length },
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed;
        try { parsed = JSON.parse(raw); } catch { parsed = raw; }
        resolve({ status: res.statusCode, body: parsed });
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

function collectBody(req) {
  return new Promise(resolve => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => resolve(body));
  });
}

test('proxy forwards hook tool output to collector with producer token', async () => {
  const received = [];
  const collector = await startStub(async (req, res) => {
    const body = await collectBody(req);
    received.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
    res.writeHead(201, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, artifact_id: 'a1', sha256: 's1', artifact_url: '/artifacts/s1', size: 5 }));
  });
  process.env.HALOOP_COLLECTOR_URL = collector.url;
  process.env.W8_CAPTURE_PRODUCER_TOKEN = 'test-producer-token';
  process.env.OPENRIND_SHELL_WORKSPACE_ID = 'or-unittest';
  const proxy = await startProxy({ targetBase: collector.url });
  try {
    const big = 'x'.repeat(20000);
    const res = await postJson(proxy.url, '/capture/tool-output', {
      tool_call_id: 'toolu_123',
      tool_name: 'Bash',
      output: big,
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.artifact_url, '/artifacts/s1');
    assert.equal(received.length, 1);
    assert.equal(received[0].url, '/internal/capture/tool-output');
    assert.equal(received[0].auth, 'Bearer test-producer-token');
    assert.equal(received[0].body.project, 'unittest');
    assert.equal(received[0].body.tool_call_id, 'toolu_123');
    assert.equal(received[0].body.tool_name, 'Bash');
    assert.equal(received[0].body.output, big);
  } finally {
    await proxy.close();
    await collector.close();
    delete process.env.HALOOP_COLLECTOR_URL;
    delete process.env.W8_CAPTURE_PRODUCER_TOKEN;
    delete process.env.OPENRIND_SHELL_WORKSPACE_ID;
  }
});

test('proxy route validates payload and reports when capture is disabled', async () => {
  delete process.env.W8_CAPTURE_PRODUCER_TOKEN;
  delete process.env.HALOOP_CAPTURE_TOKEN;
  delete process.env.ADMIN_TOKEN;
  delete process.env.W8_ADMIN_TOKEN;
  delete process.env.W8_BYOH_ADMIN_TOKEN;
  delete process.env.HALOOP_COLLECTOR_URL;
  const proxy = await startProxy({ targetBase: 'http://127.0.0.1:9' });
  try {
    const bad = await postJson(proxy.url, '/capture/tool-output', { output: 'x'.repeat(100) });
    assert.equal(bad.status, 422);
    const disabled = await postJson(proxy.url, '/capture/tool-output', {
      tool_call_id: 'c1',
      output: 'x'.repeat(100),
    });
    assert.equal(disabled.status, 202);
    assert.equal(disabled.body.enabled, false);
  } finally {
    await proxy.close();
  }
});

test('claude post-tool hook forwards large outputs and skips small ones', async () => {
  const received = [];
  const proxyStub = await startStub(async (req, res) => {
    const body = await collectBody(req);
    received.push(JSON.parse(body));
    res.writeHead(201, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  });

  function runHook(payload) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [HOOK_PATH], {
        env: { ...process.env, OPENRIND_CAPTURE_PROXY_URL: proxyStub.url },
      });
      child.on('close', code => resolve(code));
      child.on('error', reject);
      child.stdin.write(JSON.stringify(payload));
      child.stdin.end();
    });
  }

  try {
    const big = 'y'.repeat(20000);
    const code1 = await runHook({
      tool_use_id: 'toolu_1',
      tool_name: 'Bash',
      tool_response: { stdout: big, stderr: '' },
    });
    assert.equal(code1, 0);
    assert.equal(received.length, 1);
    assert.equal(received[0].tool_call_id, 'toolu_1');
    assert.equal(received[0].tool_name, 'Bash');
    assert.equal(received[0].output, big);

    const code2 = await runHook({
      tool_use_id: 'toolu_2',
      tool_name: 'Bash',
      tool_response: 'small output',
    });
    assert.equal(code2, 0);
    assert.equal(received.length, 1); // below threshold: nothing forwarded

    const code3 = await runHook({ tool_name: 'Bash', tool_response: big });
    assert.equal(code3, 0);
    assert.equal(received.length, 1); // no tool_use_id: nothing forwarded
  } finally {
    await proxyStub.close();
  }
});
