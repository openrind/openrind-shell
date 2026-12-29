/**
 * `openrind-shell traces` sub-CLI.
 *
 * Commands (all support --json for machine output):
 *   traces scan [--since 6mo] [--root <dir>]...
 *   traces prep <session-path>
 *   traces redact <cleaned-file> <exact-text> [--as KIND]
 *   traces unredact <cleaned-file> <placeholder>
 *   traces upload <cleaned-file> --title T [--project P] [--notes N] [--outcome worked|partly|failed|unknown]
 *               [--publish] [--anonymous]
 *   traces delete <id> [--yes]
 *   traces status
 */

import { readFileSync } from 'node:fs';
import { prepTraceSession, redactPreparedTrace, tracesWorkDir, unredactPreparedTrace } from './prep.js';
import { parseSessionText } from './parse.js';
import { detectAgentFromPath, scanTraceSessions } from './scan.js';
import { deleteTrace, resolveCollector, uploadTrace } from './upload.js';
import type { TraceOutcome, TraceUploadProgress } from './types.js';

const TRACE_PROGRESS_PREFIX = 'OPENRIND_TRACE_PROGRESS:';

const INSPECT_READ_BYTES = 2 * 1024 * 1024;
const INSPECT_MAX_LINES = 400;
const INSPECT_MAX_LINE_TEXT = 2_000;

const USAGE = `Usage:
  openrind-shell traces scan [--since 6mo] [--root <dir>]... [--json]
  openrind-shell traces prep <session-path> [--json]
  openrind-shell traces inspect <session-path> [--json]
  openrind-shell traces redact <cleaned-file> <exact-text> [--as KIND] [--json]
  openrind-shell traces unredact <cleaned-file> <placeholder> [--json]
  openrind-shell traces upload <cleaned-file> --title <t> [--project <name>] [--notes <n>]
                           [--outcome worked|partly|failed|unknown]
                           [--publish] [--anonymous] [--yes] [--json]
  openrind-shell traces delete <id> [--yes] [--json]
  openrind-shell traces status [--json]
`;

interface ParsedArgs {
  positional: string[];
  flags: Map<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--json') {
      flags.set('json', true);
    } else if (arg === '--yes') {
      flags.set('yes', true);
    } else if (arg === '--publish') {
      flags.set('publish', true);
    } else if (arg === '--anonymous') {
      flags.set('anonymous', true);
    } else if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags.set(key, next);
        i++;
      } else {
        flags.set(key, true);
      }
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags };
}

function emit(value: unknown, json: boolean, human: () => string): void {
  if (json) {
    process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
  } else {
    process.stdout.write(`${human()}\n`);
  }
}

function flagString(flags: Map<string, string | boolean>, key: string): string {
  const value = flags.get(key);
  return typeof value === 'string' ? value : '';
}

function fail(message: string): never {
  process.stderr.write(`\x1b[31mopenrind-shell traces: ${message}\x1b[0m\n`);
  process.exit(1);
}

const OUTCOMES = new Set(['worked', 'partly', 'failed', 'unknown']);

export async function main(argv: string[]): Promise<number> {
  const command = argv[0];
  const { positional, flags } = parseArgs(argv.slice(1));
  const json = flags.get('json') === true;

  switch (command) {
    case 'scan': {
      const extraRoots: string[] = [];
      for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--root' && typeof argv[i + 1] === 'string') {
          extraRoots.push(argv[i + 1]);
          i++;
        }
      }
      const result = scanTraceSessions({
        since: flagString(flags, 'since') || undefined,
        extraRoots,
      });
      emit(result, json, () => {
        const lines = [`scanned ${result.scannedRoots.length} roots in ${result.durationMs} ms`];
        for (const group of result.agents) {
          lines.push(`${group.agent}: ${group.sessions.length} sessions`);
          for (const session of group.sessions.slice(0, 10)) {
            lines.push(`  ${session.id}  ${session.folder}  ${session.firstMessage || '(no preview)'}`);
          }
        }
        return lines.join('\n');
      });
      return 0;
    }

    case 'prep': {
      const sessionPath = positional[0];
      if (!sessionPath) fail(`prep requires a session path\n${USAGE}`);
      const result = prepTraceSession({ path: sessionPath });
      emit(result, json, () => {
        const counts = Object.entries(result.counts)
          .map(([kind, count]) => `${kind} ×${count}`)
          .join(', ');
        return [
          `cleaned ${result.lineCount} lines (${counts || 'no placeholders'})`,
          `cleaned file: ${result.cleanedPath}`,
          `review file:  ${result.reviewPath}`,
          result.unsure.length > 0 ? `unsure: ${result.unsure.length} item(s) need review` : '',
        ]
          .filter(Boolean)
          .join('\n');
      });
      return 0;
    }

    case 'inspect': {
      const sessionPath = positional[0];
      if (!sessionPath) fail(`inspect requires a session path\n${USAGE}`);
      const raw = readFileSync(sessionPath, 'utf8').slice(0, INSPECT_READ_BYTES);
      const parsed = parseSessionText(raw, { maxLines: INSPECT_MAX_LINES + 1 });
      const truncated = parsed.length > INSPECT_MAX_LINES;
      emit(
        {
          path: sessionPath,
          agent: detectAgentFromPath(sessionPath),
          lineCount: Math.min(parsed.length, INSPECT_MAX_LINES),
          truncated,
          lines: parsed
            .slice(0, INSPECT_MAX_LINES)
            .map((line) => ({ role: line.role, text: line.text.slice(0, INSPECT_MAX_LINE_TEXT) })),
        },
        json,
        () =>
          `inspected ${sessionPath}: ${Math.min(parsed.length, INSPECT_MAX_LINES)} lines${truncated ? " (truncated)" : ""}`,
      );
      return 0;
    }

    case 'redact': {
      const [file, exact] = positional;
      if (!file || exact === undefined) fail(`redact requires a cleaned file and exact text\n${USAGE}`);
      const kind = flagString(flags, 'as') || 'REDACTED';
      const result = redactPreparedTrace(file, exact, kind.toUpperCase());
      emit(
        result,
        json,
        () => `replaced ${result.count} occurrence(s) with ${result.placeholder}`,
      );
      return 0;
    }

    case 'unredact': {
      const [file, placeholder] = positional;
      if (!file || !placeholder) fail(`unredact requires a cleaned file and placeholder\n${USAGE}`);
      const result = unredactPreparedTrace(file, placeholder);
      emit(result, json, () => `restored ${result.count} occurrence(s) of ${result.placeholder}`);
      return 0;
    }

    case 'upload': {
      const file = positional[0];
      if (!file) fail(`upload requires a cleaned file\n${USAGE}`);
      if (flags.get('publish') === true && flags.get('yes') !== true) {
        fail('refusing to publish without --yes (traces become public domain)');
      }
      const outcome = flagString(flags, 'outcome') || 'unknown';
      if (!OUTCOMES.has(outcome)) fail(`--outcome must be one of: ${[...OUTCOMES].join(', ')}`);
      const result = await uploadTrace({
        file,
        title: flagString(flags, 'title'),
        project: flagString(flags, 'project') || undefined,
        notes: flagString(flags, 'notes') || undefined,
        outcome: outcome as TraceOutcome,
        publish: flags.get('publish') === true,
        anonymous: flags.get('anonymous') === true,
        onProgress: flags.get('progress') === true
          ? (progress: TraceUploadProgress) => {
              process.stderr.write(`${TRACE_PROGRESS_PREFIX}${JSON.stringify(progress)}\n`);
            }
          : undefined,
      });
      emit(result, json, () => `${result.published ? 'published' : 'draft saved'}: ${result.url}`);
      return 0;
    }

    case 'delete': {
      const id = positional[0];
      if (!id) fail(`delete requires a trace id\n${USAGE}`);
      if (flags.get('yes') !== true) fail('refusing to delete without --yes');
      const result = await deleteTrace({ id });
      emit(result, json, () => `deleted ${result.id}`);
      return 0;
    }

    case 'status': {
      const resolution = resolveCollector();
      emit(
        {
          collectorConfigured: resolution.baseUrl !== null,
          collectorSource: resolution.source,
          workDir: tracesWorkDir(),
        },
        json,
        () =>
          resolution.baseUrl
            ? `collector configured (${resolution.source}): ${resolution.baseUrl}`
            : 'collector not configured — set OPENRIND_TRACES_COLLECTOR_URL to publish',
      );
      return 0;
    }

    default:
      process.stderr.write(USAGE);
      return command ? 1 : 0;
  }
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => {
    process.stderr.write(`\x1b[31mopenrind-shell traces: ${err?.message || err}\x1b[0m\n`);
    process.exit(1);
  },
);
