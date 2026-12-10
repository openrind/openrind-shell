import { existsSync } from 'node:fs';
import { mkdir, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export function slugifyTaskId(value, fallback = 'ctf-task') {
  const slug = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[-_]+$/, '')
    .slice(0, 64)
    .replace(/[-_]+$/, '');
  return slug || fallback;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function formatRunTimestamp(date = new Date()) {
  const parsed = date instanceof Date ? date : new Date(date);
  const d = Number.isFinite(parsed.getTime()) ? parsed : new Date();
  const day = [d.getFullYear(), pad2(d.getMonth() + 1), pad2(d.getDate())].join('-');
  const time = [pad2(d.getHours()), pad2(d.getMinutes()), pad2(d.getSeconds())].join('-');
  return `${day}-${time}`;
}

export function createRunFolderName(taskId, date = new Date()) {
  return `${slugifyTaskId(taskId)}-${formatRunTimestamp(date)}`;
}

export async function allocateRunDirectory(tracesRoot, taskId, date = new Date()) {
  await mkdir(tracesRoot, { recursive: true });
  const baseName = createRunFolderName(taskId, date);
  for (let attempt = 0; attempt < 1000; attempt++) {
    const runName = attempt === 0 ? baseName : `${baseName}-${attempt + 1}`;
    const runDir = join(tracesRoot, runName);
    try {
      await mkdir(runDir);
      const artifactsDir = join(runDir, 'artifacts');
      await mkdir(artifactsDir);
      return { runName, runDir, artifactsDir };
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
  }
  throw new Error(`Could not allocate a unique CTF run folder for ${taskId}`);
}

export async function findLatestTraceInRoot(tracesRoot, taskId) {
  if (!tracesRoot || !existsSync(tracesRoot)) return null;
  const fileName = `${taskId}-trajectory.json`;
  const candidates = [];

  const legacyFile = join(tracesRoot, fileName);
  if (existsSync(legacyFile)) {
    const info = await stat(legacyFile).catch(() => null);
    if (info?.isFile()) {
      candidates.push({ trajectoryPath: legacyFile, runDir: tracesRoot, runName: null, mtimeMs: info.mtimeMs });
    }
  }

  const entries = await readdir(tracesRoot, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === 'artifacts') continue;
    const runDir = join(tracesRoot, entry.name);
    const trajectoryPath = join(runDir, fileName);
    if (!existsSync(trajectoryPath)) continue;
    const info = await stat(trajectoryPath).catch(() => null);
    if (info?.isFile()) {
      candidates.push({ trajectoryPath, runDir, runName: entry.name, mtimeMs: info.mtimeMs });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => (b.mtimeMs - a.mtimeMs) || String(b.runName || '').localeCompare(String(a.runName || '')));
  return candidates[0];
}
