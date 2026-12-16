import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  createCtfService,
  createRunScreenshotter,
  extractHarborFlag,
  resolveCtfTaskBuild,
  scanDirectoryForChallenges,
} from "../../electron/openshell/ctf-service.mjs";

test("runTask tracks active, stopping, and completed states and blocks overlapping runs", async () => {
  const service = createCtfService();
  assert.deepEqual(service.getRunStatus(), { running: false, stopping: false });

  let releaseRun;
  const gate = new Promise((resolve) => {
    releaseRun = resolve;
  });
  const completions = [];
  const statuses = [];

  service._executeRun = async (_params, callbacks) => {
    callbacks.onStatus({ phase: "running", message: "Turn 1/50" });
    await gate;
    callbacks.onStatus({ phase: "uploading", message: "Uploading run traces..." });
    return { solved: false, stopped: true, trajectory: { runName: "demo-run" } };
  };

  const runPromise = service.runTask(
    { taskId: "idor-mass-assignment" },
    {
      onStatus: (s) => statuses.push(s),
      onComplete: (r) => completions.push(r),
    },
  );

  assert.equal(service.getRunStatus().running, true);
  assert.equal(service.getRunStatus().taskId, "idor-mass-assignment");
  assert.equal(service.getRunStatus().phase, "running");
  await assert.rejects(
    service.runTask({ taskId: "idor-mass-assignment" }),
    /already in progress/,
  );

  const stopResult = service.stopTask();
  assert.deepEqual(stopResult, { stopping: true });
  assert.equal(service.getRunStatus().running, true);
  assert.equal(service.getRunStatus().stopping, true);

  releaseRun();
  const result = await runPromise;
  assert.equal(result.trajectory.runName, "demo-run");
  assert.equal(completions.length, 1);
  assert.equal(statuses.at(-1).phase, "uploading");
  assert.deepEqual(service.getRunStatus(), { running: false, stopping: false });
});

test("runTask clears active state and emits completion once when execution throws", async () => {
  const service = createCtfService();
  const completions = [];
  service._executeRun = async () => {
    throw new Error("Container image missing");
  };

  await assert.rejects(
    service.runTask(
      { taskId: "idor-mass-assignment" },
      { onComplete: (r) => completions.push(r) },
    ),
    /Container image missing/,
  );

  assert.equal(completions.length, 1);
  assert.equal(completions[0].solved, false);
  assert.match(completions[0].error, /Container image missing/);
  assert.deepEqual(service.getRunStatus(), { running: false, stopping: false });
});

test("setActiveDirectory and listTasks prefer edited on-disk challenge.json and DESCRIPTION.md over cached tasks.json", async () => {
  const tempAppData = await mkdtemp(join(tmpdir(), "openrind-ctf-cache-"));
  const tasksRoot = await mkdtemp(join(tmpdir(), "openrind-ctf-tasks-"));
  const prevAppData = process.env.APPDATA;
  process.env.APPDATA = tempAppData;
  try {
    const challengeDir = join(tasksRoot, "opsd-gateway-injection");
    await mkdir(challengeDir, { recursive: true });
    await writeFile(join(challengeDir, "flag.txt"), "CTF{fresh_flag}\n");
    await writeFile(
      join(challengeDir, "challenge.json"),
      JSON.stringify({
        name: "opsd-gateway-injection",
        title: "Fresh Title",
        description: "Fresh challenge.json description",
        internal_port: 8099,
      }),
    );
    await writeFile(join(challengeDir, "DESCRIPTION.md"), "Fresh DESCRIPTION.md body");

    const ctfStateDir = join(tempAppData, ".openrind", "ctf");
    await mkdir(ctfStateDir, { recursive: true });
    await writeFile(
      join(ctfStateDir, "tasks.json"),
      JSON.stringify({
        activeDirectory: tasksRoot,
        tasks: [
          {
            id: "opsd-gateway-injection",
            title: "Stale Cached Title",
            description: "Stale cached description",
            backendPort: 8080,
            flag: "CTF{stale}",
            folderPath: challengeDir,
          },
        ],
      }),
    );

    const service = createCtfService();
    await service.setActiveDirectory(tasksRoot);
    const tasks = await service.listTasks();
    assert.equal(tasks.length, 1);
    assert.equal(tasks[0].title, "Fresh Title");
    assert.equal(tasks[0].description, "Fresh DESCRIPTION.md body");
    assert.equal(tasks[0].backendPort, 8099);
    assert.equal(tasks[0].flag, "CTF{fresh_flag}");
  } finally {
    if (prevAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = prevAppData;
    await rm(tempAppData, { recursive: true, force: true });
    await rm(tasksRoot, { recursive: true, force: true });
  }
});

test("scanDirectoryForChallenges finds unlisted, Dockerfile-only, and colliding-slug tasks", async () => {
  const root = await mkdtemp(join(tmpdir(), "openrind-ctf-scan-"));
  try {
    await mkdir(join(root, "harbor-alpha"), { recursive: true });
    await writeFile(join(root, "harbor-alpha", "challenge.json"), JSON.stringify({ name: "harbor-alpha", flag: "CTF{a}" }));
    await writeFile(
      join(root, "challenges.json"),
      JSON.stringify({ "harbor-alpha": { challenge: "harbor-alpha", name: "Harbor Alpha", path: "harbor-alpha" } }),
    );

    await mkdir(join(root, "harbor-beta"), { recursive: true });
    await writeFile(join(root, "harbor-beta", "challenge.json"), JSON.stringify({ name: "harbor-beta", flag: "CTF{b}" }));

    await mkdir(join(root, "docker-only-web"), { recursive: true });
    await writeFile(join(root, "docker-only-web", "Dockerfile"), "FROM python:3.11-slim\nCMD [\"python\", \"app.py\"]\n");
    await writeFile(join(root, "docker-only-web", "app.py"), "print('ok')\n");

    await mkdir(join(root, "My Dup"), { recursive: true });
    await writeFile(join(root, "My Dup", "flag.txt"), "CTF{d1}\n");
    await mkdir(join(root, "my-dup"), { recursive: true });
    await writeFile(join(root, "my-dup", "flag.txt"), "CTF{d2}\n");

    const found = await scanDirectoryForChallenges(root);
    const byFolder = new Map(found.map((t) => [t.folderPath.split(/[\\/]/).pop(), t]));
    assert.equal(found.length, 5);
    assert.ok(byFolder.has("harbor-alpha"));
    assert.ok(byFolder.has("harbor-beta"));
    assert.ok(byFolder.has("docker-only-web"));
    assert.equal(byFolder.get("My Dup").id, "my-dup");
    assert.equal(byFolder.get("my-dup").id, "my-dup-2");
    assert.equal(byFolder.get("my-dup").flag, "CTF{d2}");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Harbor tasks build from environment/Dockerfile without exposing task.toml or solution/", async () => {
  const root = await mkdtemp(join(tmpdir(), "openrind-harbor-build-"));
  try {
    const taskDir = join(root, "sample-harbor");
    await mkdir(join(taskDir, "environment", "workspace"), { recursive: true });
    await mkdir(join(taskDir, "solution"), { recursive: true });
    await mkdir(join(taskDir, "tests"), { recursive: true });
    await writeFile(join(taskDir, "task.toml"), 'schema_version = "1.5"\n[task]\nname = "sample"\n');
    await writeFile(join(taskDir, "solution", "solve.sh"), "#!/bin/sh\ncat /flag.txt\n");
    await writeFile(join(taskDir, "tests", "verify.py"), 'EXPECTED_FLAG = "CTF{harbor_secret}"\n');
    await writeFile(join(taskDir, "environment", "Dockerfile"), "FROM python:3.12-slim\nCOPY workspace/ /workspace/\n");

    const plan = resolveCtfTaskBuild(taskDir);
    assert.equal(plan.isHarbor, true);
    assert.equal(plan.contextDir, join(taskDir, "environment"));
    assert.equal(plan.dockerfilePath, join(taskDir, "environment", "Dockerfile"));
    assert.equal(extractHarborFlag(taskDir), "CTF{harbor_secret}");

    const scanned = await scanDirectoryForChallenges(taskDir);
    assert.equal(scanned.length, 1);
    assert.equal(scanned[0].id, "sample-harbor");
    assert.equal(scanned[0].flag, "CTF{harbor_secret}");

    const brokenDir = join(root, "broken-harbor");
    await mkdir(join(brokenDir, "solution"), { recursive: true });
    await writeFile(join(brokenDir, "task.toml"), 'schema_version = "1.5"\n');
    assert.throws(() => resolveCtfTaskBuild(brokenDir), /Refusing to generate a fallback image/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("stopTask returns synchronously and aborted screenshot capture exits immediately", async () => {
  const service = createCtfService();
  let releaseRun;
  const gate = new Promise((resolve) => { releaseRun = resolve; });
  service._executeRun = async () => {
    await gate;
    return { solved: false, stopped: true };
  };
  const runPromise = service.runTask({ taskId: "idor-mass-assignment" });
  const t0 = Date.now();
  assert.deepEqual(service.stopTask(), { stopping: true });
  assert.ok(Date.now() - t0 < 50, "stopTask must not block on cleanup or uploads");
  releaseRun();
  await runPromise;
  assert.deepEqual(service.getRunStatus(), { running: false, stopping: false });

  const screenshotter = createRunScreenshotter();
  const ac = new AbortController();
  ac.abort();
  const shot = await screenshotter.capture("http://127.0.0.1:1/", new Map(), join(tmpdir(), "should-not-exist.png"), ac.signal);
  assert.equal(shot, null);
  screenshotter.dispose();
});
