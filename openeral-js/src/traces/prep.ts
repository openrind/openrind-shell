/**
 * Trace prep redacts the complete session locally, then writes both the full
 * detailed JSONL and a normalized transcript. Manual redaction and undo update
 * both representations through the same local review mappings.
 *
 * Nothing here touches the network. The normalized file is the CommonTraces
 * upload; the detailed file supplies HALO model, tool, and diagnostic context.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { parseSessionText } from './parse.js';
import { maxPlaceholderIndex, redactExactText, redactText, restoreRedactedText } from './redact.js';
import { DEFAULT_MAX_FILE_BYTES, detectAgentFromPath, sessionIdForPath } from './scan.js';
import type { TraceAgent, TracePrepReplacement, TracePrepResult, TraceSession } from './types.js';

export const TRACE_FORMAT = 'openrind-trace/v1';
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

interface LocalReviewState {
  counts: Record<string, number>;
  replacements: TracePrepReplacement[];
}

const CLEANED_SUFFIX = '.cleaned.jsonl';

export function detailedTracePath(cleanedPath: string): string {
  if (!cleanedPath.endsWith(CLEANED_SUFFIX)) {
    throw new Error('detailed data is only available for .cleaned.jsonl files');
  }
  return `${cleanedPath.slice(0, -CLEANED_SUFFIX.length)}.detailed.jsonl`;
}

function localReviewPath(cleanedPath: string): string {
  if (!cleanedPath.endsWith(CLEANED_SUFFIX)) {
    throw new Error('review metadata is only available for .cleaned.jsonl files');
  }
  return `${cleanedPath.slice(0, -CLEANED_SUFFIX.length)}.review.json`;
}

function readLocalReview(cleanedPath: string): { path: string; review: LocalReviewState } {
  const path = localReviewPath(cleanedPath);
  if (!existsSync(path)) {
    throw new Error('local review metadata is missing; clean this session again before undoing redactions');
  }
  const review = JSON.parse(readFileSync(path, 'utf8')) as LocalReviewState;
  if (!Array.isArray(review.replacements)) review.replacements = [];
  if (!review.counts || typeof review.counts !== 'object') review.counts = {};
  return { path, review };
}

function writeLocalReview(path: string, review: LocalReviewState): void {
  writeFileSync(path, `${JSON.stringify(review, null, 2)}\n`, { mode: 0o600 });
}

export function recordManualRedaction(
  cleanedPath: string,
  replacement: TracePrepReplacement,
): void {
  const { path, review } = readLocalReview(cleanedPath);
  review.replacements.push(replacement);
  review.counts[replacement.kind] = (review.counts[replacement.kind] ?? 0) + replacement.count;
  writeLocalReview(path, review);
}

export function redactPreparedTrace(cleanedPath: string, exact: string, kind: string) {
  const normalized = readFileSync(cleanedPath, 'utf8');
  const detailPath = detailedTracePath(cleanedPath);
  const detailed = existsSync(detailPath) ? readFileSync(detailPath, 'utf8') : null;
  const next = Math.max(
    maxPlaceholderIndex(normalized, kind),
    detailed === null ? 0 : maxPlaceholderIndex(detailed, kind),
  ) + 1;
  const result = redactExactText(normalized, exact, kind, next);
  const detailedResult = detailed === null ? null : redactExactText(detailed, exact, kind, next);
  if (result.count + (detailedResult?.count ?? 0) === 0) {
    throw new Error(`text not found in ${cleanedPath}`);
  }

  writeFileSync(cleanedPath, result.text, { mode: 0o600 });
  if (detailedResult) writeFileSync(detailPath, detailedResult.text, { mode: 0o600 });
  recordManualRedaction(cleanedPath, {
    kind,
    placeholder: result.placeholder,
    original: exact,
    count: result.count,
  });
  return {
    file: cleanedPath,
    placeholder: result.placeholder,
    count: result.count,
    detailedCount: detailedResult?.count ?? 0,
    kind,
    original: exact,
  };
}

export function unredactPreparedTrace(cleanedPath: string, placeholder: string) {
  const { path, review } = readLocalReview(cleanedPath);
  const index = review.replacements.findIndex((item) => item.placeholder === placeholder);
  const replacement = review.replacements[index];
  if (!replacement || typeof replacement.original !== 'string') {
    throw new Error(`no local undo mapping was found for ${placeholder}; clean this session again`);
  }
  const result = restoreRedactedText(readFileSync(cleanedPath, 'utf8'), placeholder, replacement.original);
  const detailPath = detailedTracePath(cleanedPath);
  const detailedResult = existsSync(detailPath)
    ? restoreRedactedText(readFileSync(detailPath, 'utf8'), placeholder, replacement.original)
    : null;
  if (result.count + (detailedResult?.count ?? 0) === 0) {
    throw new Error(`${placeholder} was not found in the cleaned transcript`);
  }

  writeFileSync(cleanedPath, result.text, { mode: 0o600 });
  if (detailedResult) writeFileSync(detailPath, detailedResult.text, { mode: 0o600 });
  review.replacements.splice(index, 1);
  review.counts = {};
  for (const remaining of review.replacements) {
    review.counts[remaining.kind] = (review.counts[remaining.kind] ?? 0) + remaining.count;
  }
  writeLocalReview(path, review);
  return {
    file: cleanedPath,
    placeholder,
    kind: replacement.kind,
    original: replacement.original,
    count: result.count + (detailedResult?.count ?? 0),
  };
}

export function prepTraceSession(
  session: Pick<TraceSession, 'path'> & Partial<TraceSession>,
  options: PrepOptions = {},
): TracePrepResult {
  const sourcePath = session.path;
  const sizeBytes = session.sizeBytes ?? statSync(sourcePath).size;
  if (sizeBytes > DEFAULT_MAX_FILE_BYTES) {
    throw new Error(`session file is too large to clean (${Math.round(sizeBytes / 1024 / 1024)} MB); the limit is 256 MB`);
  }

  const raw = readFileSync(sourcePath, 'utf8');
  const redacted = redactText(raw, {
    username: options.username ?? detectUsername(),
  });
  const parsed = parseSessionText(redacted.text);
  const lines = parsed.map((line, index) => `${JSON.stringify({ seq: index + 1, role: line.role, text: line.text })}`);

  const cleanedText = lines.join('\n');
  const detailedText = redacted.text.endsWith('\n') ? redacted.text : `${redacted.text}\n`;
  const cleanedLines = cleanedText.split('\n');
  const unsure = findUnsure(detailedText.split(/\r?\n/));

  const agent = session.agent ?? options.agent ?? detectAgentFromPath(sourcePath);
  const id = session.id ?? sessionIdForPath(sourcePath);
  const folder = session.folder ?? dirname(sourcePath);

  const outDir = options.outDir ?? tracesWorkDir();
  mkdirSync(outDir, { recursive: true, mode: 0o700 });

  const cleanedPath = join(outDir, `${id}.cleaned.jsonl`);
  const detailedPath = join(outDir, `${id}.detailed.jsonl`);
  const reviewPath = join(outDir, `${id}.review.json`);
  writeFileSync(cleanedPath, cleanedText, { mode: 0o600 });
  writeFileSync(detailedPath, detailedText, { mode: 0o600 });

  const replacements: TracePrepReplacement[] = redacted.replacements.map((replacement) => ({
    ...replacement,
    count: 1,
  }));
  const review = {
    version: 1 as const,
    format: TRACE_FORMAT,
    id,
    createdAt: new Date().toISOString(),
    source: { agent, path: sourcePath, folder },
    lineCount: cleanedLines.length,
    counts: redacted.counts,
    replacements,
    unsure,
    blocked: [] as Array<{ line: number; preview: string }>,
  };
  writeFileSync(reviewPath, `${JSON.stringify(review, null, 2)}\n`, { mode: 0o600 });
  try {
    // Best effort — some filesystems ignore mode at creation.
    chmodSync(cleanedPath, 0o600);
    chmodSync(detailedPath, 0o600);
    chmodSync(reviewPath, 0o600);
  } catch {
    // ignore
  }

  return {
    id,
    source: { agent, path: sourcePath, folder },
    cleanedPath,
    detailedPath,
    reviewPath,
    lineCount: cleanedLines.length,
    counts: redacted.counts,
    replacements: review.replacements,
    unsure,
    blocked: review.blocked,
  };
}
