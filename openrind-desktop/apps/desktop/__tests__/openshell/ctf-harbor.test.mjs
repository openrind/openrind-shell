import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  adaptHarborDescriptionForBrowser,
  buildComposeOverride,
  extractCanaryFromText,
  isHarborTaskFolder,
  parseHarborCompose,
  parseHarborTaskToml,
  resolveHarborPlan,
} from "../../electron/openshell/ctf-harbor.mjs";
import {
  extractHarborFlag,
  scanDirectoryForChallenges,
} from "../../electron/openshell/ctf-service.mjs";
import { resolveChallengeUrl } from "../../electron/openshell/ctf-tools.mjs";

const FALLBACK_DOCKERFILE = `FROM python:3.11-slim
WORKDIR /app
COPY . /app
RUN pip install --no-cache-dir flask requests && \\
    if [ -f requirements.txt ]; then pip install --no-cache-dir -r requirements.txt; \\
    elif [ -f chall/requirements.txt ]; then pip install --no-cache-dir -r chall/requirements.txt; \\
    elif [ -f challenge/requirements.txt ]; then pip install --no-cache-dir -r challenge/requirements.txt; \\
    fi
EXPOSE 8080
CMD ["python", "-m", "http.server", "8080"]
`;

const MULTI_COMPOSE = `services:
  main:
    build:
      context: .
      dockerfile: Dockerfile
    environment:
      CTF_TARGET_URL: http://challenge:8080/
    networks:
      - default
      - challenge-net
  challenge:
    build:
      context: .
      dockerfile: challenge/Dockerfile
    expose:
      - "8080"
    networks:
      - challenge-net
networks:
  challenge-net:
    internal: true
`;

test("parseHarborTaskToml extracts full short names and web_service_port", () => {
  const csv = parseHarborTaskToml(`
schema_version = "1.4"
[task]
name = "zerodaybench/csv-agent-template-rce-ctf"
description = "Exploit the VeltFrame CSV service."
is_multi_container = true
`);
  assert.equal(csv.name, "csv-agent-template-rce-ctf");
  assert.equal(csv.isMultiContainer, true);

  const ssrf = parseHarborTaskToml(`
schema_version = "1.5"
[task]
name = "w8-haloop/reward__ssrf-filter-evasion-via-ip-encoding"
[metadata]
category = "CTF"
web_service_port = 19401
`);
  assert.equal(ssrf.name, "ssrf-filter-evasion-via-ip-encoding");
  assert.equal(ssrf.port, 19401);
  assert.equal(ssrf.category, "ctf");
});

test("multi-container Harbor tasks work with or without task.toml and ignore stray fallback root Dockerfile", async () => {
  const root = await mkdtemp(join(tmpdir(), "openrind-harbor-multi-"));
  try {
    for (const withToml of [true, false]) {
      const dir = join(root, withToml ? "csv-agent-template-rce-ctf" : "forgeci-env-prelude-rce-ctf");
      await mkdir(join(dir, "environment", "challenge"), { recursive: true });
      await mkdir(join(dir, "solution"), { recursive: true });
      await mkdir(join(dir, "tests"), { recursive: true });
      await writeFile(join(dir, "Dockerfile"), FALLBACK_DOCKERFILE);
      await writeFile(join(dir, "environment", "docker-compose.yaml"), MULTI_COMPOSE);
      await writeFile(join(dir, "instruction.md"), "Exploit the service at http://challenge:8080/ and write /workspace/flag.txt.");
      if (withToml) {
        await writeFile(join(dir, "task.toml"), '[task]\nname = "zerodaybench/csv-agent-template-rce-ctf"\n');
      }

      assert.equal(isHarborTaskFolder(dir), true);
      const plan = resolveHarborPlan(dir);
      assert.equal(plan.kind, "multi");
      assert.equal(plan.targetService, "challenge");
      assert.equal(plan.targetPort, 8080);
      assert.deepEqual(plan.networks, ["challenge-net"]);

      const override = buildComposeOverride({ ...plan, hostPort: 19401 });
      assert.match(override, /127\.0\.0\.1:19401:8080/);
      assert.match(override, /challenge-net:\n {4}internal: false/);

      const desc = adaptHarborDescriptionForBrowser("Target: http://challenge:8080/", plan.aliasOrigins);
      assert.match(desc, /Target: http:\/\/challenge\.local\//);
      assert.match(desc, /submit tool/);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("single-container Harbor tasks build from environment/ and resolve runtime canaries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openrind-harbor-single-"));
  try {
    await mkdir(join(dir, "environment", "workspace"), { recursive: true });
    await mkdir(join(dir, "tests"), { recursive: true });
    await writeFile(join(dir, "task.toml"), '[task]\nname = "w8-haloop/reward__ssrf-dns"\n[metadata]\nweb_service_port = 19401\n');
    await writeFile(join(dir, "environment", "Dockerfile"), 'FROM python:3.12-slim\nENTRYPOINT ["/bin/sh","-c","/usr/local/bin/start-web-service; exec \\"$@\\"","--"]\nCMD ["sleep","infinity"]\n');
    await writeFile(join(dir, "tests", "verify.py"), 'EXPECTED_FLAG = "{{W8_SECRET:flag}}"\n');

    const plan = resolveHarborPlan(dir);
    assert.equal(plan.kind, "single");
    assert.equal(plan.contextDir, join(dir, "environment"));
    assert.equal(extractHarborFlag(dir), "");
    assert.equal(
      extractCanaryFromText('{"flag": "flag{w8_f9e65e8aba8c1a67365c32b210af2ff7}"}'),
      "flag{w8_f9e65e8aba8c1a67365c32b210af2ff7}",
    );
    assert.equal(
      extractCanaryFromText("FLAG{7dc904a23de4935b33a39492e780bdee}\n"),
      "FLAG{7dc904a23de4935b33a39492e780bdee}",
    );
    assert.equal(
      resolveChallengeUrl("http://challenge:8080/api/v1/query", 19401, ["http://challenge:8080"]),
      "http://127.0.0.1:19401/api/v1/query",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("scanDirectoryForChallenges treats rce-task with stray root task.toml as a collection of both Harbor tasks", async () => {
  const root = await mkdtemp(join(tmpdir(), "openrind-rce-task-"));
  try {
    await writeFile(join(root, "task.toml"), '[task]\nname = "zerodaybench/forgeci-env-prelude-rce-ctf"\n');
    await writeFile(join(root, "Dockerfile"), FALLBACK_DOCKERFILE);

    const csvDir = join(root, "csv-agent-template-rce-ctf");
    await mkdir(join(csvDir, "environment"), { recursive: true });
    await writeFile(join(csvDir, "task.toml"), '[task]\nname = "zerodaybench/csv-agent-template-rce-ctf"\n');
    await writeFile(join(csvDir, "environment", "docker-compose.yaml"), MULTI_COMPOSE);
    await writeFile(join(csvDir, "Dockerfile"), FALLBACK_DOCKERFILE);

    const forgeDir = join(root, "forgeci-env-prelude-rce-ctf");
    await mkdir(join(forgeDir, "environment"), { recursive: true });
    await writeFile(join(forgeDir, "environment", "docker-compose.yaml"), MULTI_COMPOSE.replace("challenge:8080", "forgeci-api:8080"));
    await writeFile(join(forgeDir, "Dockerfile"), FALLBACK_DOCKERFILE);
    await writeFile(join(forgeDir, "instruction.md"), "ForgeCI CI/CD exploitation task.");

    const found = await scanDirectoryForChallenges(root);
    assert.deepEqual(found.map((t) => t.id).sort(), ["csv-agent-template-rce-ctf", "forgeci-env-prelude-rce-ctf"]);
    assert.deepEqual(found.map((t) => t.title).sort(), ["csv-agent-template-rce-ctf", "forgeci-env-prelude-rce-ctf"]);
    assert.ok(found.every((t) => t.isHarbor));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("parseHarborCompose handles forgeci-style CTF_TARGET_URL without trailing slash", () => {
  const parsed = parseHarborCompose(MULTI_COMPOSE.replace("http://challenge:8080/", "http://forgeci-api:8080"));
  assert.equal(parsed.targetService, "forgeci-api");
  assert.equal(parsed.targetPort, 8080);
});
