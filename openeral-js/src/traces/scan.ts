/**
 * Discovery of agent session transcripts under the user home directory.
 *
 * The scan is deliberately narrow: it walks only known agent session stores
 * (plus explicitly configured extra roots such as mounted sandbox volumes),
 * never arbitrary drives. These stores hold small JSONL files, so a scan
 * completes in seconds.
 *
 * Safety: files and directories whose names look like credential stores
 * (oauth_creds.json, credentials/, ...) are never read or listed, and each
 * agent store points at its session subtree rather than the agent's whole
 * config home.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import os from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { summarizeSessionText } from './parse.js';
import type {
  TraceAgent,
  TraceScanAgentGroup,
  TraceScanResult,
  TraceSession,
} from './types.js';

export const DEFAULT_MAX_FILE_BYTES = 256 * 1024 * 1024;
const MAX_FILES_PER_ROOT = 5_000;
const SUMMARY_READ_BYTES = 256 * 1024;

/**
 * Credential-shaped names are excluded everywhere — sessions only. This is
 * what keeps ~/.gemini/oauth_creds.json or ~/.kimi-code/credentials/ out of
 * the scan entirely.
 */
export const CREDENTIAL_NAME_PATTERN =
  /oauth|credential|creds?|secret|token|api[-_]?key|passwd|password|authenticator|private|\.env/i;

interface AgentStore {
  agent: TraceAgent;
  roots: (home: string) => string[];
  filePattern: RegExp;
  /** Maximum directory depth walked below a root. */
  maxDepth: number;
  folderFor: (root: string, file: string) => string;
}

function decodeClaudeFolder(root: string, file: string): string {
  // Claude Code encodes the project path into the directory name with '-'
  // separators (e.g. `-Users-dines-work` or `C--Users-dines-work`). Decode
  // heuristically; undecodable names are shown as-is.
  const encoded = relative(root, dirname(file)).split(sep)[0] ?? '';
  if (!encoded) return 'claude-code';
  let decoded = encoded.replace(/^-+/, '').replace(/-/g, '/');
  const drive = decoded.match(/^([A-Za-z])\//);
  if (drive) return `${drive[1]}:/${decoded.slice(3)}`;
  return decoded ? `/${decoded}` : encoded;
}

/**
 * Kimi Code stores sessions as
 *   ~/.kimi-code/sessions/wd_<workdir>_<hash>/session_<uuid>/agents/main/wire.jsonl
 * The working directory is encoded in the first segment.
 */
function decodeKimiFolder(root: string, file: string): string {
  const first = relative(root, dirname(file)).split(sep)[0] ?? '';
  const match = first.match(/^wd_(.+?)_[0-9a-f]{8,}$/);
  if (match) return match[1].replace(/_/g, '/');
  return first || 'kimi-code';
}

function relativeFolder(root: string, file: string): string {
  const rel = relative(root, dirname(file)).split(sep).join('/');
  return rel || 'sessions';
}

const AGENT_STORES: AgentStore[] = [
  {
    agent: 'claude-code',
    roots: (home) => [join(home, '.claude', 'projects')],
    filePattern: /\.jsonl$/,
    maxDepth: 2,
    folderFor: decodeClaudeFolder,
  },
  {
    agent: 'codex',
    roots: (home) => [join(home, '.codex', 'sessions')],
    filePattern: /\.jsonl$/,
    maxDepth: 5,
    folderFor: relativeFolder,
  },
  {
    agent: 'kimi-code',
    roots: (home) => [
      // Real Kimi Code CLI layout (v2.x): per-working-directory wire logs.
      join(home, '.kimi-code', 'sessions'),
      // Older/alternate layout.
      join(home, '.kimi'),
    ],
    // wire.jsonl only — never the index caches, credentials, or history.
    filePattern: /^wire\.jsonl$/,
    maxDepth: 6,
    folderFor: decodeKimiFolder,
  },
  {
    agent: 'opencode',
    roots: (home) => [
      join(home, '.local', 'share', 'opencode'),
      join(home, 'AppData', 'Local', 'opencode'),
    ],
    filePattern: /\.(?:json|jsonl)$/,
    maxDepth: 6,
    folderFor: relativeFolder,
  },
];

const EXTRA_ROOT_STORE: AgentStore = {
  agent: 'unknown',
  roots: () => [],
  filePattern: /\.(?:json|jsonl)$/,
  maxDepth: 5,
  folderFor: relativeFolder,
};

export function sessionIdForPath(filePath: string): string {
  return createHash('sha1').update(filePath).digest('hex').slice(0, 12);
}

/** Parse a `--since` value like `6mo`, `30d`, `1y` into a cutoff timestamp. */
export function parseSinceCutoff(since: string | undefined, now = Date.now()): number {
  if (!since) return 0;
  const match = since.trim().match(/^(\d+)(mo|[dwmy])$/);
  if (!match) return 0;
  const amount = parseInt(match[1], 10);
  const unitDays = match[2] === 'd' ? 1 : match[2] === 'w' ? 7 : match[2] === 'mo' ? 30 : 365;
  return now - amount * unitDays * 24 * 60 * 60 * 1000;
}

export interface ScanOptions {
  since?: string;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  extraRoots?: string[];
  maxFileBytes?: number;
}

function walkFiles(root: string, store: AgentStore): string[] {
  const files: string[] = [];
  const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  while (stack.length > 0 && files.length < MAX_FILES_PER_ROOT) {
    const { dir, depth } = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      try {
        if (entry.isDirectory()) {
          if (
            depth < store.maxDepth &&
            !entry.name.startsWith('.') &&
            !CREDENTIAL_NAME_PATTERN.test(entry.name)
          ) {
            stack.push({ dir: full, depth: depth + 1 });
          }
        } else if (entry.isFile() && !entry.name.startsWith('.')) {
          if (CREDENTIAL_NAME_PATTERN.test(entry.name)) continue;
          if (store.filePattern.test(entry.name)) {
            files.push(full);
          }
        }
      } catch {
        // Unreadable entry — skip it.
      }
    }
  }
  return files;
}

function describeSession(
  agent: TraceAgent,
  file: string,
  folder: string,
  mtimeMs: number,
  sizeBytes: number,
  maxFileBytes: number,
): TraceSession {
  let firstMessage = '';
  let messageCount = 0;
  const tooLarge = sizeBytes > maxFileBytes;
  if (!tooLarge && sizeBytes > 0) {
    try {
      const head = readFileSync(file, 'utf8').slice(0, SUMMARY_READ_BYTES);
      const summary = summarizeSessionText(head);
      firstMessage = summary.firstMessage;
      messageCount = summary.messageCount;
    } catch {
      // Unreadable file — still listed so the UI can show it.
    }
  }
  return {
    id: sessionIdForPath(file),
    agent,
    path: file,
    folder,
    firstMessage,
    messageCount,
    sizeBytes,
    mtimeMs,
    tooLarge,
  };
}

function collectForStore(
  store: AgentStore,
  root: string,
  cutoff: number,
  maxFileBytes: number,
  out: TraceSession[],
  unreadableRoots: string[],
): boolean {
  if (!existsSync(root)) return false;
  let files: string[];
  try {
    files = walkFiles(root, store);
  } catch {
    unreadableRoots.push(root);
    return true;
  }
  for (const file of files) {
    let stat;
    try {
      stat = statSync(file);
    } catch {
      continue;
    }
    if (!stat.isFile()) continue;
    if (stat.mtimeMs < cutoff) continue;
    out.push(
      describeSession(store.agent, file, store.folderFor(root, file), stat.mtimeMs, stat.size, maxFileBytes),
    );
  }
  return true;
}

export function scanTraceSessions(options: ScanOptions = {}): TraceScanResult {
  const started = Date.now();
  const home = options.homeDir ?? os.homedir();
  const maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
  const cutoff = parseSinceCutoff(options.since);
  const extraRoots = options.extraRoots ?? [];
  const unreadableRoots: string[] = [];
  const scannedRoots: string[] = [];

  const byAgent = new Map<TraceAgent, TraceSession[]>();
  const push = (session: TraceSession) => {
    const list = byAgent.get(session.agent) ?? [];
    list.push(session);
    byAgent.set(session.agent, list);
  };

  for (const store of AGENT_STORES) {
    for (const root of store.roots(home)) {
      const sessions: TraceSession[] = [];
      if (collectForStore(store, root, cutoff, maxFileBytes, sessions, unreadableRoots)) {
        scannedRoots.push(root);
        sessions.forEach(push);
      }
    }
  }

  for (const root of extraRoots) {
    const sessions: TraceSession[] = [];
    if (collectForStore(EXTRA_ROOT_STORE, root, cutoff, maxFileBytes, sessions, unreadableRoots)) {
      scannedRoots.push(root);
      sessions.forEach(push);
    }
  }

  const agents: TraceScanAgentGroup[] = [...byAgent.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([agent, sessions]) => ({
      agent,
      sessions: sessions.sort((a, b) => b.mtimeMs - a.mtimeMs),
    }));

  return {
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    scannedRoots,
    totalSessions: agents.reduce((total, group) => total + group.sessions.length, 0),
    agents,
    unreadableRoots,
  };
}

/** Detect the agent from a transcript path (best effort, for prep). */
export function detectAgentFromPath(filePath: string, homeDir?: string): TraceAgent {
  const home = homeDir ?? os.homedir();
  const normalized = filePath.split(sep).join('/');
  const homeNormalized = home.split(sep).join('/');
  const rel = normalized.startsWith(homeNormalized)
    ? normalized.slice(homeNormalized.length)
    : normalized;
  if (rel.includes('/.claude/')) return 'claude-code';
  if (rel.includes('/.codex/')) return 'codex';
  if (rel.includes('/.kimi-code/') || rel.includes('/.kimi/')) return 'kimi-code';
  if (rel.includes('/.gemini/')) return 'gemini-cli';
  if (rel.includes('/opencode/')) return 'opencode';
  return 'unknown';
}
