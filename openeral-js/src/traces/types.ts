/**
 * Shared types for the trace-sharing backend (`openrind-shell traces`).
 *
 * The flow mirrors commontraces.org: discover agent sessions on this machine,
 * clean them locally, review, then publish to a collector. Nothing leaves the
 * device before the user approves a cleaned file.
 */

export type TraceAgent =
  | 'claude-code'
  | 'codex'
  | 'kimi-code'
  | 'gemini-cli'
  | 'opencode'
  | 'unknown';

export interface TraceSession {
  /** Stable id: sha1 of the resolved session path. */
  id: string;
  agent: TraceAgent;
  /** Absolute path to the session transcript file. */
  path: string;
  /** Project folder the session belongs to (best effort, agent-specific). */
  folder: string;
  /** Truncated first user message, for the selection list. */
  firstMessage: string;
  messageCount: number;
  sizeBytes: number;
  mtimeMs: number;
  /** True when the file exceeds the publishable size budget. */
  tooLarge: boolean;
}

export interface TraceScanAgentGroup {
  agent: TraceAgent;
  sessions: TraceSession[];
}

export interface TraceScanResult {
  scannedAt: string;
  durationMs: number;
  /** Existing roots that were walked. */
  scannedRoots: string[];
  totalSessions: number;
  agents: TraceScanAgentGroup[];
  /** Roots that exist but could not be fully read. */
  unreadableRoots: string[];
}

export interface TracePrepReplacement {
  kind: string;
  placeholder: string;
  count: number;
}

export interface TracePrepUnsure {
  text: string;
  line: number;
}

export interface TracePrepBlocked {
  line: number;
  preview: string;
}

export interface TracePrepResult {
  id: string;
  source: { agent: TraceAgent; path: string; folder: string };
  cleanedPath: string;
  reviewPath: string;
  lineCount: number;
  counts: Record<string, number>;
  replacements: TracePrepReplacement[];
  unsure: TracePrepUnsure[];
  blocked: TracePrepBlocked[];
}

export type TraceOutcome = 'worked' | 'partly' | 'failed' | 'unsure';

export interface TraceUploadResult {
  id: string;
  url: string;
  published: boolean;
}

export interface TraceInspectLine {
  role: string;
  text: string;
}

export interface TraceInspectResult {
  path: string;
  agent: TraceAgent;
  lineCount: number;
  /** True when more lines exist than were returned. */
  truncated: boolean;
  lines: TraceInspectLine[];
}
