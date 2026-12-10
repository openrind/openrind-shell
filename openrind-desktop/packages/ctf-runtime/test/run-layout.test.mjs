import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  allocateRunDirectory,
  createRunFolderName,
  findLatestTraceInRoot,
  slugifyTaskId,
} from '../src/run-layout.mjs';

test('createRunFolderName produces Windows- and Haloop-safe ctf-name-date-time names', () => {
  const date = new Date(2026, 11, 10, 14, 5, 9);
  assert.equal(createRunFolderName('Blind SQL Oracle!', date), 'blind-sql-oracle-2026-12-10-14-05-09');
  assert.match(createRunFolderName('Blind SQL Oracle!', date), /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/);
  assert.equal(slugifyTaskId('---'), 'ctf-task');
});

test('allocateRunDirectory never overwrites a previous run of the same CTF', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ctf-run-layout-'));
  try {
    const date = new Date(2026, 11, 10, 14, 5, 9);
    const first = await allocateRunDirectory(root, 'jwt-key-confusion', date);
    const second = await allocateRunDirectory(root, 'jwt-key-confusion', date);

    assert.equal(first.runName, 'jwt-key-confusion-2026-12-10-14-05-09');
    assert.equal(second.runName, 'jwt-key-confusion-2026-12-10-14-05-09-2');
    assert.notEqual(first.runDir, second.runDir);

    await writeFile(join(first.runDir, 'jwt-key-confusion-trajectory.json'), JSON.stringify({ run: 1 }));
    await writeFile(join(second.runDir, 'jwt-key-confusion-trajectory.json'), JSON.stringify({ run: 2 }));

    const firstRead = JSON.parse(await readFile(join(first.runDir, 'jwt-key-confusion-trajectory.json'), 'utf8'));
    const secondRead = JSON.parse(await readFile(join(second.runDir, 'jwt-key-confusion-trajectory.json'), 'utf8'));
    assert.equal(firstRead.run, 1);
    assert.equal(secondRead.run, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('findLatestTraceInRoot finds the newest per-run trace and falls back to legacy flat traces', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ctf-run-lookup-'));
  try {
    await writeFile(join(root, 'web-ctf-trajectory.json'), JSON.stringify({ run: 'legacy' }));
    const legacy = await findLatestTraceInRoot(root, 'web-ctf');
    assert.equal(legacy.runName, null);

    const run = await allocateRunDirectory(root, 'web-ctf', new Date(2026, 11, 10, 15, 0, 0));
    await mkdir(join(run.runDir, 'artifacts'), { recursive: true });
    const future = new Date(Date.now() + 10_000);
    await writeFile(join(run.runDir, 'web-ctf-trajectory.json'), JSON.stringify({ run: 'foldered' }));
    const { utimes } = await import('node:fs/promises');
    await utimes(join(run.runDir, 'web-ctf-trajectory.json'), future, future);

    const latest = await findLatestTraceInRoot(root, 'web-ctf');
    assert.equal(latest.runName, 'web-ctf-2026-12-10-15-00-00');
    assert.equal(JSON.parse(await readFile(latest.trajectoryPath, 'utf8')).run, 'foldered');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
