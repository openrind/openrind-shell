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
  /** Kept only in the local review state to support undo. */
  original: string;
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
  detailedPath: string;
  reviewPath: string;
  lineCount: number;
  counts: Record<string, number>;
  replacements: TracePrepReplacement[];
  unsure: TracePrepUnsure[];
  blocked: TracePrepBlocked[];
}

export type TraceOutcome = 'worked' | 'partly' | 'failed' | 'unknown';

export type TraceReplayEvidence = 'verified-reconstruction' | 'insufficient-evidence' | 'not-available';

export type TraceUploadProgressPhase = 'shared' | 'preparing' | 'spans' | 'complete';

export interface TraceUploadProgress {
  phase: TraceUploadProgressPhase;
  uploadedSpans: number;
  totalSpans: number;
  uploadedBytes: number;
  totalBytes: number;
  attempt?: number;
}

export interface TraceUploadResult {
  id: string;
  url: string;
  published: boolean;
  sessionCapture?: 'complete';
  replayEvidence?: TraceReplayEvidence;
  replayEligible?: boolean;
  replayReasons?: string[];
  /** Number of HALO spans written or confirmed as idempotent duplicates. */
  spanCount?: number;
  /** Present when Cockpit confirms the public HALO session span. */
  project?: string;
  /** The shared trace exists, but its Cockpit project capture failed. */
  projectError?: string;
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
