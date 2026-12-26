/**
 * Trace prep: normalize a session transcript, redact it locally, and write
 * the cleaned file plus a review file for the human/agent check step.
 *
 * Nothing here touches the network. The cleaned file is what an upload would
 * send; the review file lists every placeholder and everything the heuristics
 * flagged but left in place.
 */

import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { parseSessionText } from './parse.js';
import { redactText } from './redact.js';
import { detectAgentFromPath, sessionIdForPath } from './scan.js';
import type { TraceAgent, TracePrepResult, TraceSession } from './types.js';

export const TRACE_FORMAT = 'openrind-trace/v1';
const MAX_SOURCE_BYTES = 64 * 1024 * 1024;
const MAX_UNSURE = 50;

/** Working directory for cleaned traces; mode 0700, files mode 0600. */
export function tracesWorkDir(): string {
  const configured = process.env.OPENRIND_TRACES_DIR?.trim();
  return configured || join(os.homedir(), '.openrind', 'traces');
}

function detectUsername(): string {
  try {
    return os.userInfo().username ?? '';
  } catch {
    return '';
  }
}

const UNSURE_NAME_PATTERN = /\b[A-Z][a-z]{2,}\s+[A-Z][a-z]{2,}\b/g;

function findUnsure(cleanedLines: string[]): Array<{ text: string; line: number }> {
  const seen = new Set<string>();
  const unsure: Array<{ text: string; line: number }> = [];
  for (let i = 0; i < cleanedLines.length && unsure.length < MAX_UNSURE; i++) {
    UNSURE_NAME_PATTERN.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = UNSURE_NAME_PATTERN.exec(cleanedLines[i])) !== null) {
      const text = match[0];
      if (seen.has(text)) continue;
      seen.add(text);
      unsure.push({ text, line: i + 1 });
      break;
    }
  }
  return unsure;
}

export interface PrepOptions {
  outDir?: string;
  username?: string;
  agent?: TraceAgent;
}

export function prepTraceSession(
  session: Pick<TraceSession, 'path'> & Partial<TraceSession>,
  options: PrepOptions = {},
): TracePrepResult {
  const sourcePath = session.path;
  const sizeBytes = session.sizeBytes ?? 0;
  if (sizeBytes > MAX_SOURCE_BYTES) {
    throw new Error(`session file is too large to clean (${Math.round(sizeBytes / 1024 / 1024)} MB)`);
  }

  const raw = readFileSync(sourcePath, 'utf8');
  const parsed = parseSessionText(raw);
  const lines = parsed.map((line, index) => `${JSON.stringify({ seq: index + 1, role: line.role, text: line.text })}`);

  const redacted = redactText(lines.join('\n'), {
    username: options.username ?? detectUsername(),
  });

  const cleanedLines = redacted.text.split('\n');
  const unsure = findUnsure(cleanedLines);

  const agent = session.agent ?? options.agent ?? detectAgentFromPath(sourcePath);
  const id = session.id ?? sessionIdForPath(sourcePath);
  const folder = session.folder ?? dirname(sourcePath);

  const outDir = options.outDir ?? tracesWorkDir();
  mkdirSync(outDir, { recursive: true, mode: 0o700 });

  const cleanedPath = join(outDir, `${id}.cleaned.jsonl`);
  const reviewPath = join(outDir, `${id}.review.json`);
  writeFileSync(cleanedPath, redacted.text, { mode: 0o600 });

  const review = {
    version: 1 as const,
    format: TRACE_FORMAT,
    id,
    createdAt: new Date().toISOString(),
    source: { agent, path: sourcePath, folder },
    lineCount: cleanedLines.length,
    counts: redacted.counts,
    replacements: Object.entries(redacted.counts).map(([kind, count]) => {
      const placeholder = redacted.replacements.find((r) => r.kind === kind)?.placeholder;
      return { kind, placeholder: placeholder ?? `[${kind}_1]`, count };
    }),
    unsure,
    blocked: [] as Array<{ line: number; preview: string }>,
  };
  writeFileSync(reviewPath, `${JSON.stringify(review, null, 2)}\n`, { mode: 0o600 });
  try {
    // Best effort — some filesystems ignore mode at creation.
    chmodSync(cleanedPath, 0o600);
    chmodSync(reviewPath, 0o600);
  } catch {
    // ignore
  }

  return {
    id,
    source: { agent, path: sourcePath, folder },
    cleanedPath,
    reviewPath,
    lineCount: cleanedLines.length,
    counts: redacted.counts,
    replacements: review.replacements,
    unsure,
    blocked: review.blocked,
  };
}
