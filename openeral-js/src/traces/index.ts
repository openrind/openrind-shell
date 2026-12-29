export {
  parseSessionText,
  summarizeSessionText,
  type ParsedSessionLine,
} from './parse.js';
export {
  redactText,
  redactExactText,
  restoreRedactedText,
  maxPlaceholderIndex,
  escapeRegExp,
  REDACTION_RULES,
  type RedactionRule,
  type RedactionResult,
  type RedactionReplacement,
  type RedactTextOptions,
} from './redact.js';
export {
  scanTraceSessions,
  sessionIdForPath,
  parseSinceCutoff,
  detectAgentFromPath,
  DEFAULT_MAX_FILE_BYTES,
  CREDENTIAL_NAME_PATTERN,
  type ScanOptions,
} from './scan.js';
export {
  prepTraceSession,
  recordManualRedaction,
  redactPreparedTrace,
  unredactPreparedTrace,
  detailedTracePath,
  tracesWorkDir,
  TRACE_FORMAT,
  type PrepOptions,
} from './prep.js';
export {
  buildHaloSessionSpans,
  type HaloSessionInput,
} from './haloop.js';
export {
  resolveCollector,
  requireCollector,
  normalizeTraceProjectName,
  uploadTrace,
  deleteTrace,
  type CollectorResolution,
  type TraceUploadPayload,
  type UploadOptions,
  type DeleteOptions,
} from './upload.js';
export type {
  TraceAgent,
  TraceSession,
  TraceScanAgentGroup,
  TraceScanResult,
  TracePrepResult,
  TracePrepReplacement,
  TracePrepUnsure,
  TracePrepBlocked,
  TraceOutcome,
  TraceUploadResult,
  TraceInspectLine,
  TraceInspectResult,
} from './types.js';
