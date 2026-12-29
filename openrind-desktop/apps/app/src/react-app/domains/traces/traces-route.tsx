/** @jsxImportSource react */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  EyeOff,
  FolderClosed,
  Loader2,
  ScanSearch,
  Search,
  ShieldCheck,
  UploadCloud,
  X,
} from "lucide-react";
import { Button } from "../../design-system/button";
import { TextInput } from "../../design-system/text-input";

/**
 * Share Traces — content view for sharing agent sessions (see
 * TRACE-SHARE-UI-PLAN.md). Rendered by SessionRoute as a
 * `sessionSurfaceOverride`, so it fills the session shell's main panel: no
 * own window frame, no outer padding — just a column of header + content.
 *
 * All heavy lifting runs on the host through the built openrind-shell traces
 * CLI; this component only drives sequencing.
 */

interface TraceSession {
  id: string;
  agent: string;
  path: string;
  folder: string;
  firstMessage: string;
  messageCount: number;
  sizeBytes: number;
  mtimeMs: number;
  tooLarge: boolean;
}

interface ScanResult {
  scannedAt: string;
  durationMs: number;
  scannedRoots: string[];
  totalSessions: number;
  agents: Array<{ agent: string; sessions: TraceSession[] }>;
  unreadableRoots: string[];
}

interface PrepReplacement {
  kind: string;
  placeholder: string;
  original: string;
  count: number;
}

interface PrepResult {
  id: string;
  source: { agent: string; path: string; folder: string };
  cleanedPath: string;
  detailedPath: string;
  reviewPath: string;
  lineCount: number;
  counts: Record<string, number>;
  replacements: PrepReplacement[];
  unsure: Array<{ text: string; line: number }>;
  blocked: Array<{ line: number; preview: string }>;
}

interface TraceUploadProgress {
  phase: "shared" | "preparing" | "spans" | "complete";
  uploadedSpans: number;
  totalSpans: number;
  uploadedBytes: number;
  totalBytes: number;
  attempt?: number;
}

interface PublishEntry {
  id: string;
  uploadId?: string;
  title: string;
  agent: string;
  folder: string;
  status?: "queued" | "uploading" | "done" | "error";
  progress?: TraceUploadProgress;
  startedAt?: number;
  endedAt?: number;
  project?: string;
  spanCount?: number;
  sessionCapture?: "complete";
  replayEvidence?: "verified-reconstruction" | "insufficient-evidence" | "not-available";
  replayEligible?: boolean;
  replayReasons?: string[];
  projectError?: string;
  url?: string;
  error?: string;
  published: boolean;
}

interface TraceInspectLine {
  role: string;
  text: string;
}

interface TraceInspectResult {
  path: string;
  agent: string;
  lineCount: number;
  truncated: boolean;
  lines: TraceInspectLine[];
}

interface CleanedPreview {
  loading: boolean;
  lines?: string[];
  error?: string;
}

type Step =
  | "intro"
  | "scanning"
  | "select"
  | "cleaning"
  | "review"
  | "consent"
  | "publishing"
  | "done";

type CleanStatus = "queued" | "cleaning" | "done" | "error";

interface CleanEntry {
  status: CleanStatus;
  prep?: PrepResult;
  error?: string;
}

const EXCLUDED_FOLDERS_KEY = "openrind.traces.excluded-folders";
const INSPECTOR_WIDTH_KEY = "openrind.traces.inspector-width";
const PLACEHOLDER_PATTERN = /(\[[A-Z][A-Z_]*_\d+\])/g;
const PLACEHOLDER_PART_PATTERN = /^\[[A-Z][A-Z_]*_\d+\]$/;
const INSPECTOR_MIN_WIDTH = 340;
const INSPECTOR_MAX_WIDTH = 860;
const AGENT_LABELS: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  "kimi-code": "Kimi Code",
  opencode: "OpenCode",
  "gemini-cli": "Gemini CLI",
  unknown: "Other sessions",
};

function readExcludedFolders(): string[] {
  try {
    const raw = window.localStorage.getItem(EXCLUDED_FOLDERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function writeExcludedFolders(folders: string[]): void {
  try {
    window.localStorage.setItem(EXCLUDED_FOLDERS_KEY, JSON.stringify(folders));
  } catch {
    // ignore
  }
}

function readInspectorWidth(): number {
  try {
    const value = parseInt(window.localStorage.getItem(INSPECTOR_WIDTH_KEY) ?? "", 10);
    if (value >= INSPECTOR_MIN_WIDTH && value <= INSPECTOR_MAX_WIDTH) return value;
  } catch {
    // ignore
  }
  return 400;
}

function bridge() {
  return (window as any).__OPENRIND_DESKTOP_ELECTRON__ ?? null;
}

async function invokeTraces(command: string, args: Record<string, unknown> = {}): Promise<any> {
  const b = bridge();
  if (!b?.invokeDesktop) {
    throw new Error("The traces backend is only available inside Openrind Desktop.");
  }
  return b.invokeDesktop(command, args);
}

function errorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "");
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function formatDuration(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

function publishStatusText(entry: PublishEntry | undefined, now: number): string {
  if (!entry) return "Waiting…";
  if (entry.error) return entry.error;
  if (entry.status === "queued") return "Waiting…";
  if (entry.status === "done") return entry.url || "Upload complete";
  const elapsed = formatDuration(now - (entry.startedAt ?? now));
  const progress = entry.progress;
  if (!progress || progress.phase === "shared") return `Saving cleaned trace · ${elapsed} elapsed`;
  if (progress.phase === "preparing") return `Preparing HALO spans · ${elapsed} elapsed`;
  if (progress.phase === "complete") return "Finishing…";
  const left = Math.max(0, progress.totalSpans - progress.uploadedSpans);
  const elapsedMs = now - (entry.startedAt ?? now);
  const estimate = progress.uploadedBytes > 0 && progress.uploadedBytes < progress.totalBytes
    ? ` · ~${formatDuration(elapsedMs * (progress.totalBytes - progress.uploadedBytes) / progress.uploadedBytes)} remaining`
    : "";
  const retry = progress.attempt ? ` · retry ${progress.attempt}` : "";
  return `${progress.uploadedSpans}/${progress.totalSpans} spans · ${left} left · ${elapsed} elapsed${estimate}${retry}`;
}

function normalizeProjectName(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[-_]+$/, "")
    .slice(0, 64)
    .replace(/[-_]+$/, "");
  return slug || "shared-traces";
}

function projectSuggestion(folder: string): string {
  const parts = folder.replace(/\\/g, "/").replace(/\/+$/, "").split("/").filter(Boolean);
  return normalizeProjectName(parts[parts.length - 1] ?? "shared-traces");
}

function sessionDate(mtimeMs: number): string {
  try {
    return new Date(mtimeMs).toLocaleDateString(undefined, {
      month: "short",
      day: "2-digit",
    });
  } catch {
    return "";
  }
}

/** Placeholder kind for a manual redaction, guessed from the text shape. */
function kindForText(text: string): string {
  if (text.includes("@")) return "EMAIL";
  if (/^\+\d[\d\s-]*$/.test(text)) return "PHONE";
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(text)) return "IP";
  if (/^[A-Z][a-z]+\s+[A-Z][a-z]+$/.test(text)) return "NAME";
  return "PRIVATE";
}

const STEP_LABELS: Record<Exclude<Step, "intro" | "done">, string> = {
  scanning: "Scan",
  select: "Select",
  cleaning: "Clean",
  review: "Review",
  consent: "Publish",
  publishing: "Publish",
};

export function TracesRoute() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("intro");
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [query, setQuery] = useState("");
  const [excludedFolders, setExcludedFolders] = useState<string[]>(readExcludedFolders);
  const [collapsedAgents, setCollapsedAgents] = useState<Record<string, boolean>>({});
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [inspectorWidth, setInspectorWidth] = useState<number>(readInspectorWidth);
  const [cleaning, setCleaning] = useState<Record<string, CleanEntry>>({});
  const cleaningRunRef = useRef(0);
  const [reviewIndex, setReviewIndex] = useState(0);
  const [approved, setApproved] = useState<Record<string, boolean>>({});
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [dismissedUnsure, setDismissedUnsure] = useState<Record<string, string[]>>({});
  const [meta, setMeta] = useState<Record<string, string>>({});
  const [projectName, setProjectName] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [consent, setConsent] = useState(false);
  const [publishEntries, setPublishEntries] = useState<PublishEntry[]>([]);
  const [publishNow, setPublishNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);
  const [inspect, setInspect] = useState<{
    id: string;
    loading: boolean;
    error?: string;
    data?: TraceInspectResult;
  } | null>(null);
  const [cleanedPreviews, setCleanedPreviews] = useState<Record<string, CleanedPreview>>({});

  const allSessions = useMemo(
    () => (scan?.agents ?? []).flatMap((group) => group.sessions),
    [scan],
  );

  useEffect(() => {
    const unsubscribe = bridge()?.traces?.onUploadProgress?.((event: TraceUploadProgress & { uploadId: string }) => {
      setPublishEntries((current) => current.map((entry) => (
        entry.uploadId === event.uploadId ? { ...entry, progress: event } : entry
      )));
      setPublishNow(Date.now());
    });
    return () => unsubscribe?.();
  }, []);

  useEffect(() => {
    if (step !== "publishing") return;
    setPublishNow(Date.now());
    const timer = window.setInterval(() => setPublishNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [step]);

  const availableSessions = useMemo(
    () => allSessions.filter((session) => !excludedFolders.includes(session.folder)),
    [allSessions, excludedFolders],
  );

  const visibleSessions = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return availableSessions;
    return availableSessions.filter((session) =>
      `${session.firstMessage} ${session.folder} ${session.agent}`.toLocaleLowerCase().includes(needle),
    );
  }, [availableSessions, query]);

  const selectedIds = useMemo(
    () =>
      availableSessions
        .filter((session) => selected[session.id] && !session.tooLarge)
        .map((session) => session.id),
    [availableSessions, selected],
  );

  const requestInspect = useCallback((session: TraceSession | undefined | null) => {
    if (!session) return;
    setPreviewId(session.id);
    setInspect({ id: session.id, loading: true });
    invokeTraces("tracesInspect", { path: session.path })
      .then((data: TraceInspectResult) => {
        setInspect((current) => (current?.id === session.id ? { id: session.id, loading: false, data } : current));
      })
      .catch((err) => {
        setInspect((current) =>
          current?.id === session.id
            ? { id: session.id, loading: false, error: err instanceof Error ? err.message : String(err) }
            : current,
        );
      });
  }, []);

  const runScan = async () => {
    cleaningRunRef.current += 1;
    setStep("scanning");
    setScanError(null);
    setBusy(true);
    setQuery("");
    try {
      const result = await invokeTraces("tracesScan", { since: "6mo" });
      setScan(result);
      const initial: Record<string, boolean> = {};
      const agentFolds: Record<string, boolean> = {};
      const folderFolds: Record<string, boolean> = {};
      const flat = (result.agents ?? []).flatMap((group: any) => group.sessions ?? []);
      const first = flat.find((session: TraceSession) => !session.tooLarge) ?? flat[0];
      for (const group of result.agents ?? []) {
        agentFolds[group.agent] = !first || !group.sessions.some((session: TraceSession) => session.id === first.id);
        for (const session of group.sessions ?? []) {
          initial[session.id] = false;
          folderFolds[`${session.agent}:${session.folder}`] = session.folder !== first?.folder;
        }
      }
      setSelected(initial);
      setApproved({});
      setCleaning({});
      setCleanedPreviews({});
      setCollapsedAgents(agentFolds);
      setCollapsedFolders(folderFolds);
      requestInspect(first);
      setStep("select");
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
      setStep("intro");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => () => {
    cleaningRunRef.current += 1;
  }, []);

  const startCleaning = async () => {
    const ids = [...selectedIds];
    if (ids.length === 0) return;
    const run = ++cleaningRunRef.current;
    const entries: Record<string, CleanEntry> = {};
    for (const id of ids) entries[id] = { status: "queued" };
    setCleaning(entries);
    setApproved({});
    setReviewError(null);
    setDismissedUnsure({});
    setReviewIndex(0);
    setStep("cleaning");

    const reviewable: string[] = [];
    for (const id of ids) {
      if (cleaningRunRef.current !== run) return;
      const session = allSessions.find((item) => item.id === id);
      if (!session) {
        setCleaning((current) => ({
          ...current,
          [id]: { status: "error", error: "The session is no longer available. Rescan and try again." },
        }));
        continue;
      }
      setCleaning((current) => ({ ...current, [id]: { status: "cleaning" } }));
      try {
        const prep: PrepResult = await invokeTraces("tracesPrep", { path: session.path });
        if (cleaningRunRef.current !== run) return;
        setCleaning((current) => ({ ...current, [id]: { status: "done", prep } }));
        if (prep.blocked.length === 0) reviewable.push(id);
      } catch (err) {
        if (cleaningRunRef.current !== run) return;
        setCleaning((current) => ({
          ...current,
          [id]: { status: "error", error: err instanceof Error ? err.message : String(err) },
        }));
      }
    }

    if (cleaningRunRef.current === run && reviewable.length > 0) {
      setReviewIndex(0);
      setStep("review");
    }
  };

  const cancelCleaning = () => {
    cleaningRunRef.current += 1;
    setStep("select");
  };

  const reviewableIds = useMemo(
    () =>
      selectedIds.filter((id) => {
        const entry = cleaning[id];
        return entry?.status === "done" && entry.prep && entry.prep.blocked.length === 0;
      }),
    [selectedIds, cleaning],
  );

  const failedIds = useMemo(
    () => selectedIds.filter((id) => cleaning[id]?.status === "error"),
    [selectedIds, cleaning],
  );

  const currentReviewId = reviewableIds[reviewIndex] ?? null;
  const currentReview = currentReviewId ? cleaning[currentReviewId] : null;

  const goToReview = (index: number) => {
    setReviewError(null);
    setReviewIndex(index);
  };

  const reviewSessionTitle = (id: string) => {
    const session = allSessions.find((s) => s.id === id);
    return meta[id] ?? (session?.firstMessage ?? "").slice(0, 90);
  };

  const redactUnsure = async (text: string) => {
    if (!currentReviewId || !currentReview?.prep) return;
    const id = currentReviewId;
    const kind = kindForText(text);
    setReviewError(null);
    try {
      const result = await invokeTraces("tracesRedact", {
        file: currentReview.prep.cleanedPath,
        text,
        kind,
      });
      setCleaning((current) => {
        const prep = current[id]?.prep;
        if (!prep) return current;
        return {
          ...current,
          [id]: {
            ...current[id],
            prep: {
              ...prep,
              replacements: [
                ...prep.replacements,
                { kind, placeholder: result.placeholder, original: text, count: result.count },
              ],
              counts: { ...prep.counts, [kind]: (prep.counts[kind] ?? 0) + result.count },
            },
          },
        };
      });
      setDismissedUnsure((current) => ({
        ...current,
        [id]: [...(current[id] ?? []), text],
      }));
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : String(err));
    }
  };

  const unredact = async (replacement: PrepReplacement) => {
    if (!currentReviewId || !currentReview?.prep) return;
    const id = currentReviewId;
    setReviewError(null);
    try {
      const result = await invokeTraces("tracesUnredact", {
        file: currentReview.prep.cleanedPath,
        placeholder: replacement.placeholder,
      });
      setCleaning((current) => {
        const prep = current[id]?.prep;
        if (!prep) return current;
        const counts = { ...prep.counts };
        const remaining = Math.max(0, (counts[replacement.kind] ?? 0) - result.count);
        if (remaining === 0) delete counts[replacement.kind];
        else counts[replacement.kind] = remaining;
        return {
          ...current,
          [id]: {
            ...current[id],
            prep: {
              ...prep,
              replacements: prep.replacements.filter((item) => item.placeholder !== replacement.placeholder),
              counts,
            },
          },
        };
      });
      setDismissedUnsure((current) => ({
        ...current,
        [id]: (current[id] ?? []).filter((text) => text !== result.original),
      }));
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : String(err));
    }
  };

  const advanceReview = () => {
    if (reviewIndex + 1 >= reviewableIds.length) {
      setStep("consent");
    } else {
      goToReview(reviewIndex + 1);
    }
  };

  const approveCurrent = () => {
    const id = currentReviewId;
    if (!id) return;
    setMeta((current) => ({ ...current, [id]: reviewSessionTitle(id) }));
    setApproved((current) => ({ ...current, [id]: true }));
    advanceReview();
  };

  const skipCurrent = () => {
    const id = currentReviewId;
    if (!id) return;
    setApproved((current) => ({ ...current, [id]: false }));
    advanceReview();
  };

  const approvedIds = useMemo(
    () => reviewableIds.filter((id) => approved[id]),
    [reviewableIds, approved],
  );
  const suggestedProjectName = useMemo(() => {
    const folders = new Set(
      approvedIds
        .map((id) => allSessions.find((session) => session.id === id)?.folder ?? "")
        .filter(Boolean),
    );
    return folders.size === 1
      ? projectSuggestion([...folders][0])
      : "shared-traces";
  }, [allSessions, approvedIds]);
  const resolvedProjectName = normalizeProjectName(projectName || suggestedProjectName);

  const cleaningInProgress =
    step === "cleaning" && selectedIds.some((id) => ["queued", "cleaning"].includes(cleaning[id]?.status ?? ""));

  const runUpload = async (publish: boolean) => {
    setStep("publishing");
    setPublishNow(Date.now());
    const entries: PublishEntry[] = approvedIds.map((id) => {
      const prep = cleaning[id]?.prep;
      const session = allSessions.find((item) => item.id === id);
      return {
        id,
        title: reviewSessionTitle(id) || "untitled trace",
        agent: session?.agent ?? prep?.source.agent ?? "unknown",
        folder: session?.folder ?? prep?.source.folder ?? "",
        status: "queued",
        published: publish,
      };
    });
    setPublishEntries(entries);
    for (const [index, id] of approvedIds.entries()) {
      const prep = cleaning[id]?.prep;
      const uploadId = `${id}:${Date.now()}:${index}`;
      entries[index] = {
        ...entries[index],
        uploadId,
        status: prep ? "uploading" : "error",
        error: prep ? undefined : "Cleaned trace data is missing",
        startedAt: Date.now(),
      };
      setPublishEntries([...entries]);
      if (!prep) continue;
      try {
        const result = await invokeTraces("tracesUpload", {
          file: prep.cleanedPath,
          title: entries[index].title,
          project: resolvedProjectName,
          publish,
          anonymous,
          uploadId,
        });
        entries[index] = {
          ...entries[index],
          project: result.project,
          spanCount: result.spanCount,
          sessionCapture: result.sessionCapture,
          replayEvidence: result.replayEvidence,
          replayEligible: result.replayEligible,
          replayReasons: result.replayReasons,
          projectError: result.projectError,
          url: result.url,
          status: "done",
          endedAt: Date.now(),
        };
      } catch (err) {
        entries[index] = {
          ...entries[index],
          error: errorMessage(err),
          status: "error",
          endedAt: Date.now(),
        };
      }
      setPublishNow(Date.now());
      setPublishEntries([...entries]);
    }
    setStep("done");
  };

  const openExternal = (url: string) => {
    void bridge()?.shell?.openExternal?.(url);
  };

  const excludeFolder = (folder: string) => {
    const next = [...excludedFolders, folder];
    setExcludedFolders(next);
    writeExcludedFolders(next);
    setSelected((current) => {
      const updated = { ...current };
      for (const session of allSessions) {
        if (session.folder === folder) updated[session.id] = false;
      }
      return updated;
    });
  };

  const restoreFolder = (folder: string) => {
    const next = excludedFolders.filter((f) => f !== folder);
    setExcludedFolders(next);
    writeExcludedFolders(next);
  };

  /** Loads (once per session) the cleaned preview produced by `traces prep`. */
  const loadCleanedPreview = (id: string) => {
    if (cleanedPreviews[id]?.lines || cleanedPreviews[id]?.loading) return;
    const session = allSessions.find((s) => s.id === id);
    if (!session) return;
    setCleanedPreviews((current) => ({ ...current, [id]: { loading: true } }));
    invokeTraces("tracesPrep", { path: session.path })
      .then((prep: PrepResult) => invokeTraces("tracesReadCleaned", { file: prep.cleanedPath }))
      .then((result: { content: string }) => {
        setCleanedPreviews((current) => ({
          ...current,
          [id]: { loading: false, lines: result.content.split("\n").filter(Boolean) },
        }));
      })
      .catch((err) => {
        setCleanedPreviews((current) => ({
          ...current,
          [id]: { loading: false, error: err instanceof Error ? err.message : String(err) },
        }));
      });
  };

  const startInspectorResize = (event: React.PointerEvent) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = inspectorWidth;
    const onMove = (ev: PointerEvent) => {
      const next = Math.min(
        INSPECTOR_MAX_WIDTH,
        Math.max(INSPECTOR_MIN_WIDTH, startWidth + (startX - ev.clientX)),
      );
      setInspectorWidth(next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setInspectorWidth((current) => {
        try {
          window.localStorage.setItem(INSPECTOR_WIDTH_KEY, String(current));
        } catch {
          // ignore
        }
        return current;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const inspectorData = {
    session: allSessions.find((s) => s.id === previewId) ?? null,
    inspect,
    cleanedPreview: previewId ? cleanedPreviews[previewId] : undefined,
    onLoadCleaned: () => {
      if (previewId) loadCleanedPreview(previewId);
    },
  };

  const stepLabel = step === "intro" || step === "done" ? null : STEP_LABELS[step];

  const renderSelectList = () => (
    <div>
      {scan?.agents.map((group) => {
        const sessions = group.sessions.filter((session) => visibleSessions.includes(session));
        if (sessions.length === 0) return null;
        const agentCollapsed = Boolean(collapsedAgents[group.agent]) && !query;
        return (
          <section key={group.agent} className="border-b border-dls-border last:border-b-0">
            <button
              type="button"
              onClick={() =>
                setCollapsedAgents((current) => ({ ...current, [group.agent]: !agentCollapsed }))
              }
              className="flex h-11 w-full items-center gap-2 px-3 text-left transition-colors hover:bg-dls-hover/40"
              aria-expanded={!agentCollapsed}
            >
              <ChevronRight
                className={`h-4 w-4 text-dls-secondary transition-transform ${agentCollapsed ? "" : "rotate-90"}`}
              />
              <span className="flex-1 text-[13px] font-medium text-dls-text">
                {AGENT_LABELS[group.agent] ?? group.agent}
              </span>
              <span className="text-xs tabular-nums text-dls-secondary">{sessions.length}</span>
            </button>

            {!agentCollapsed
              ? [...new Set(sessions.map((session) => session.folder))].map((folder) => {
                  const folderSessions = sessions.filter((session) => session.folder === folder);
                  const selectable = folderSessions.filter((session) => !session.tooLarge);
                  const allChecked = selectable.length > 0 && selectable.every((session) => selected[session.id]);
                  const folderKey = `${group.agent}:${folder}`;
                  const folderCollapsed = Boolean(collapsedFolders[folderKey]) && !query;
                  return (
                    <div key={folderKey} className="border-t border-dls-border/60">
                      <div className="flex min-h-10 items-center gap-2 bg-dls-hover/20 py-1.5 pl-3 pr-2">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedFolders((current) => ({
                              ...current,
                              [folderKey]: !folderCollapsed,
                            }))
                          }
                          title={folderCollapsed ? "Expand folder" : "Collapse folder"}
                          aria-label={folderCollapsed ? `Expand ${folder}` : `Collapse ${folder}`}
                          className="flex h-6 w-5 shrink-0 items-center justify-center rounded text-dls-secondary hover:text-dls-text"
                        >
                          <ChevronRight className={`h-3.5 w-3.5 transition-transform ${folderCollapsed ? "" : "rotate-90"}`} />
                        </button>
                        <FolderClosed className="h-4 w-4 shrink-0 text-dls-secondary" />
                        <input
                          type="checkbox"
                          checked={allChecked}
                          disabled={selectable.length === 0}
                          aria-label={`Select all sessions in ${folder}`}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setSelected((current) => {
                              const updated = { ...current };
                              for (const session of selectable) updated[session.id] = checked;
                              return updated;
                            });
                          }}
                          className="h-3.5 w-3.5 shrink-0 accent-dls-text"
                        />
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-dls-text" title={folder}>
                          {folder}
                        </span>
                        <span className="text-[11px] tabular-nums text-dls-secondary">{folderSessions.length}</span>
                        <button
                          type="button"
                          onClick={() => excludeFolder(folder)}
                          title="Hide this folder"
                          aria-label={`Hide ${folder}`}
                          className="flex h-7 w-7 items-center justify-center rounded-md text-dls-secondary hover:bg-dls-hover hover:text-dls-text"
                        >
                          <EyeOff className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {!folderCollapsed
                        ? folderSessions.map((session) => (
                            <div
                              key={session.id}
                              className={`flex items-center gap-3 border-t border-dls-border/40 px-3 py-2.5 pl-10 transition-colors ${
                                previewId === session.id ? "bg-dls-hover/60" : "hover:bg-dls-hover/30"
                              }`}
                            >
                              <input
                                type="checkbox"
                                disabled={session.tooLarge}
                                checked={Boolean(selected[session.id])}
                                aria-label={`Select ${session.firstMessage || session.id}`}
                                onChange={(event) =>
                                  setSelected((current) => ({ ...current, [session.id]: event.target.checked }))
                                }
                                className="h-3.5 w-3.5 shrink-0 accent-dls-text"
                              />
                              <button
                                type="button"
                                onClick={() => requestInspect(session)}
                                className="min-w-0 flex-1 text-left"
                                title={session.path}
                              >
                                <span className="flex items-center gap-2">
                                  <span className="min-w-0 truncate text-[13px] text-dls-text">
                                    {session.firstMessage || "Untitled session"}
                                  </span>
                                  {session.tooLarge ? (
                                    <span className="shrink-0 text-[11px] text-amber-500">Too large</span>
                                  ) : null}
                                </span>
                                <span className="mt-0.5 block text-[11px] text-dls-secondary">
                                  {sessionDate(session.mtimeMs)} · {session.messageCount} messages · {formatBytes(session.sizeBytes)}
                                </span>
                              </button>
                              <ChevronRight className={`h-3.5 w-3.5 shrink-0 ${previewId === session.id ? "text-dls-text" : "text-dls-secondary/50"}`} />
                            </div>
                          ))
                        : null}
                    </div>
                  );
                })
              : null}
          </section>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-dls-surface">
      <header className="z-10 flex h-12 shrink-0 items-center justify-between border-b border-dls-border px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <UploadCloud className="h-4 w-4 shrink-0 text-dls-secondary" />
          <h1 className="truncate text-[15px] font-semibold text-dls-text">Share traces</h1>
          {stepLabel ? <span className="text-xs text-dls-secondary">{stepLabel}</span> : null}
        </div>
        <button
          type="button"
          onClick={() => navigate("/session")}
          disabled={step === "publishing"}
          title={step === "publishing" ? "Publishing is in progress" : "Close"}
          aria-label="Close Share Traces"
          className="flex h-8 w-8 items-center justify-center rounded-md text-dls-secondary transition-colors hover:bg-dls-hover hover:text-dls-text disabled:cursor-not-allowed disabled:opacity-50"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      {step === "select" && scan ? (
        <>
          <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
            <section className="flex min-h-[320px] min-w-0 flex-1 flex-col">
              <div className="shrink-0 space-y-3 border-b border-dls-border px-4 py-4 md:px-6">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-dls-text">Choose sessions</h2>
                    <p className="mt-0.5 text-xs text-dls-secondary">
                      {availableSessions.length} sessions from {scan.agents.length} agents
                    </p>
                  </div>
                  <Button variant="ghost" className="h-8 px-3 text-xs" onClick={() => void runScan()}>
                    <ScanSearch className="h-3.5 w-3.5" />
                    Rescan
                  </Button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-48 flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-dls-secondary" />
                    <input
                      type="search"
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Filter by task or folder"
                      aria-label="Filter sessions"
                      className="h-9 w-full rounded-lg border border-dls-border bg-dls-surface pl-9 pr-3 text-xs text-dls-text placeholder:text-dls-secondary focus:outline-none focus:ring-2 focus:ring-[rgba(var(--dls-accent-rgb),0.2)]"
                    />
                  </div>
                  <Button
                    variant="ghost"
                    className="h-8 px-2 text-xs"
                    disabled={visibleSessions.every((session) => session.tooLarge || selected[session.id])}
                    onClick={() =>
                      setSelected((current) => {
                        const next = { ...current };
                        for (const session of visibleSessions) if (!session.tooLarge) next[session.id] = true;
                        return next;
                      })
                    }
                  >
                    Select visible
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 px-2 text-xs"
                    disabled={selectedIds.length === 0}
                    onClick={() => setSelected({})}
                  >
                    Clear
                  </Button>
                </div>
                {excludedFolders.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-dls-secondary">
                    <span>Hidden:</span>
                    {excludedFolders.map((folder) => (
                      <button
                        key={folder}
                        type="button"
                        onClick={() => restoreFolder(folder)}
                        title="Show this folder again"
                        className="max-w-56 truncate rounded-lg border border-dls-border bg-dls-surface px-2.5 py-1 hover:bg-dls-hover hover:text-dls-text"
                      >
                        {folder} ×
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto">
                {visibleSessions.length === 0 ? (
                  <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 px-6 text-center">
                    <p className="text-sm font-medium text-dls-text">No matching sessions</p>
                    <p className="text-xs text-dls-secondary">
                      {query ? "Try a different task or folder name." : "No sessions are available in the scanned folders."}
                    </p>
                  </div>
                ) : (
                  renderSelectList()
                )}
              </div>
            </section>

            {previewId ? (
              <aside className="flex max-h-[42vh] min-h-64 shrink-0 flex-col border-t border-dls-border lg:hidden">
                <SessionInspector key={`mobile-${previewId}`} {...inspectorData} />
              </aside>
            ) : null}
            <div
              onPointerDown={startInspectorResize}
              title="Drag to resize transcript"
              className="hidden w-1 shrink-0 cursor-col-resize transition-colors hover:bg-dls-border lg:block"
            />
            <aside
              className="hidden min-h-0 shrink-0 border-l border-dls-border lg:flex lg:flex-col"
              style={{ width: inspectorWidth }}
            >
              <SessionInspector key={previewId ?? "none"} {...inspectorData} />
            </aside>
          </div>

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-dls-border px-4 py-3 md:px-6">
            <span className="text-xs text-dls-secondary">
              {selectedIds.length === 0 ? "Select sessions to clean locally" : `${selectedIds.length} selected · local cleaning only`}
            </span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => setStep("intro")}>Cancel</Button>
              <Button variant="primary" onClick={() => void startCleaning()} disabled={selectedIds.length === 0}>
                Clean selected
                <span className="text-xs opacity-70">{selectedIds.length}</span>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8 md:py-8">
            {step === "intro" ? (
              <section>
                <div className="max-w-2xl border-b border-dls-border pb-6">
                  <h2 className="text-lg font-semibold tracking-tight text-dls-text">Share agent sessions</h2>
                  <p className="mt-2 text-sm leading-6 text-dls-secondary">
                    Find Claude Code, Kimi Code, and other agent sessions. Choose what to clean,
                    inspect the result, and approve it before sharing.
                  </p>
                </div>

                <div className="grid gap-6 border-b border-dls-border py-6 sm:grid-cols-3">
                  <div>
                    <p className="text-sm font-medium text-dls-text">1. Choose</p>
                    <p className="mt-1 text-xs leading-5 text-dls-secondary">Find sessions in known agent folders.</p>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-dls-text">2. Clean</p>
                    <p className="mt-1 text-xs leading-5 text-dls-secondary">Replace secrets and personal details on this device.</p>
                  </div>
                  <div>
                    <p className="text-sm font-medium text-dls-text">3. Share</p>
                    <p className="mt-1 text-xs leading-5 text-dls-secondary">Approve the result and confirm public CC0 sharing.</p>
                  </div>
                </div>

                {scanError ? (
                  <div className="mb-4 flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="break-words">{scanError}</span>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-4 pt-6">
                  <Button variant="primary" onClick={() => void runScan()} disabled={busy}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanSearch className="h-4 w-4" />}
                    Find agent sessions
                  </Button>
                  <p className="flex items-center gap-1.5 text-xs text-dls-secondary">
                    <ShieldCheck className="h-3.5 w-3.5 text-green-500" />
                    Nothing uploads without your approval
                  </p>
                </div>
              </section>
            ) : null}

            {step === "scanning" ? (
              <div className="flex flex-col items-center gap-3 py-24 text-sm text-dls-secondary">
                <Loader2 className="h-6 w-6 animate-spin" />
                Scanning known agent session stores…
              </div>
            ) : null}

            {step === "cleaning" ? (
              <section className="overflow-hidden rounded-[28px] border border-dls-border bg-dls-surface">
                <div className="border-b border-dls-border px-5 py-5 md:px-6">
                  <h2 className="text-base font-semibold text-dls-text">
                    {cleaningInProgress ? "Cleaning selected sessions" : "Cleaning finished"}
                  </h2>
                  <p className="mt-1 text-xs text-dls-secondary">
                    Processing stays on this device. Nothing has been uploaded.
                  </p>
                </div>
                <div>
                  {selectedIds.map((id) => {
                    const session = allSessions.find((s) => s.id === id);
                    const entry = cleaning[id];
                    return (
                      <div key={id} className="flex items-start gap-3 border-b border-dls-border/60 px-5 py-3 last:border-b-0 md:px-6">
                        {entry?.status === "cleaning" || entry?.status === "queued" ? (
                          <Loader2 className={`mt-0.5 h-4 w-4 shrink-0 text-dls-secondary ${entry.status === "cleaning" ? "animate-spin" : ""}`} />
                        ) : entry?.status === "done" ? (
                          <Check className="mt-0.5 h-4 w-4 shrink-0 text-green-500" />
                        ) : (
                          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium text-dls-text">{session?.firstMessage || id}</p>
                          <p className={`mt-0.5 text-xs ${entry?.status === "error" ? "break-words text-red-500" : "text-dls-secondary"}`}>
                            {entry?.status === "done" && entry.prep
                              ? `${entry.prep.lineCount} lines · ${Object.values(entry.prep.counts).reduce((a, b) => a + b, 0)} replacements`
                              : entry?.status === "error"
                                ? entry.error
                                : entry?.status === "cleaning"
                                  ? "Checking transcript and replacing sensitive values…"
                                  : "Waiting"}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {!cleaningInProgress ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-dls-border bg-dls-hover/20 px-5 py-4 md:px-6">
                    <p className="text-xs text-dls-secondary">
                      {failedIds.length > 0
                        ? `${failedIds.length} session${failedIds.length === 1 ? "" : "s"} failed. Read the errors above, then adjust your selection.`
                        : "No sessions are ready for review. Return to selection and choose another session."}
                    </p>
                    <Button variant="outline" onClick={cancelCleaning}>Back to selection</Button>
                  </div>
                ) : (
                  <div className="border-t border-dls-border px-5 py-4 md:px-6">
                    <Button variant="ghost" onClick={cancelCleaning}>Cancel</Button>
                  </div>
                )}
              </section>
            ) : null}

            {step === "review" && currentReviewId && currentReview?.prep ? (
              <div className="space-y-4 py-6">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-dls-secondary">
                    Review {reviewIndex + 1} of {reviewableIds.length}
                  </p>
                  <span className="rounded-md border border-gray-6/70 bg-gray-2/40 px-2 py-0.5 text-[11px] text-dls-secondary">
                    {AGENT_LABELS[currentReview.prep.source.agent] ?? currentReview.prep.source.agent}
                  </span>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-1" aria-label="Sessions to review">
                  {reviewableIds.map((id, index) => {
                    const session = allSessions.find((item) => item.id === id);
                    const active = id === currentReviewId;
                    const decision = approved[id];
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => goToReview(index)}
                        aria-current={active ? "step" : undefined}
                        title={session?.firstMessage || id}
                        className={`min-w-44 flex-1 rounded-lg border px-3 py-2 text-left transition-colors sm:max-w-64 ${
                          active
                            ? "border-gray-7 bg-dls-hover/50"
                            : "border-gray-6/60 bg-gray-2/30 hover:bg-dls-hover/30"
                        }`}
                      >
                        <span className="flex items-center justify-between gap-2 text-[11px] text-dls-secondary">
                          <span>Session {index + 1}</span>
                          {decision === true ? (
                            <Check className="h-3.5 w-3.5 text-green-500" aria-label="Approved" />
                          ) : decision === false ? (
                            <X className="h-3.5 w-3.5 text-dls-secondary" aria-label="Not shared" />
                          ) : null}
                        </span>
                        <span className={`mt-1 block truncate text-xs ${active ? "font-medium text-dls-text" : "text-dls-secondary"}`}>
                          {session?.firstMessage || "Untitled session"}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="overflow-hidden rounded-[28px] border border-dls-border">
                  <div className="border-b border-dls-border px-4 py-3">
                    <p className="truncate text-sm font-medium text-dls-text">
                      {allSessions.find((s) => s.id === currentReviewId)?.firstMessage ||
                        currentReviewId}
                    </p>
                    <p className="mt-1 text-xs text-dls-secondary">
                      {currentReview.prep.lineCount} lines cleaned ·{" "}
                      {Object.values(currentReview.prep.counts).reduce((a, b) => a + b, 0)}{" "}
                      placeholder(s) inserted
                    </p>
                  </div>

                  <div className="space-y-3 px-4 py-3">
                    <div>
                      <p className="mb-1 text-xs font-medium text-dls-text">Replaced</p>
                      <div className="flex flex-wrap gap-1.5">
                        {currentReview.prep.replacements.map((replacement) => (
                          <span
                            key={replacement.placeholder}
                            className="inline-flex items-center gap-1 rounded-md border border-gray-6/70 bg-gray-2/40 py-0.5 pl-2 pr-1 font-mono text-[11px] text-dls-secondary"
                          >
                            <span>{replacement.placeholder}{replacement.count > 1 ? ` ×${replacement.count}` : ""}</span>
                            <button
                              type="button"
                              onClick={() => void unredact(replacement)}
                              title={`Undo ${replacement.placeholder}`}
                              aria-label={`Undo ${replacement.placeholder}`}
                              className="flex h-5 w-5 items-center justify-center rounded text-dls-secondary hover:bg-dls-hover hover:text-dls-text"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </span>
                        ))}
                        {currentReview.prep.replacements.length === 0 ? (
                          <span className="text-[11px] text-dls-secondary">
                            nothing matched the rules
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div>
                      <p className="mb-1 text-xs font-medium text-dls-text">
                        Unsure — kept in the text, click to redact
                      </p>
                      {(currentReview.prep.unsure ?? [])
                        .filter((item) => !(dismissedUnsure[currentReviewId] ?? []).includes(item.text))
                        .slice(0, 12)
                        .map((item) => (
                          <button
                            key={`${item.text}-${item.line}`}
                            type="button"
                            onClick={() => void redactUnsure(item.text)}
                            title={`Appears on line ${item.line}`}
                            className="mr-1.5 mb-1.5 inline-flex items-center gap-1 rounded-md border border-gray-6/70 bg-gray-2/40 px-2 py-1 text-[11px] text-dls-secondary hover:bg-dls-hover hover:text-dls-text"
                          >
                            {item.text}
                            <span className="opacity-60">L{item.line}</span>
                          </button>
                        ))}
                      {(currentReview.prep.unsure ?? []).filter(
                        (item) => !(dismissedUnsure[currentReviewId] ?? []).includes(item.text),
                      ).length === 0 ? (
                        <span className="text-[11px] text-dls-secondary">nothing flagged</span>
                      ) : null}
                    </div>

                    {currentReview.prep.blocked.length > 0 ? (
                      <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-500">
                        Secret-like content remains on lines:{" "}
                        {currentReview.prep.blocked.map((b) => b.line).join(", ")}. Redact it before
                        approving.
                      </div>
                    ) : null}

                    <ManualRedactInput onRedact={(text) => void redactUnsure(text)} />

                    {reviewError ? (
                      <p role="alert" className="break-words text-xs text-red-500">{reviewError}</p>
                    ) : null}

                    <CleanedPreviewPanel
                      key={`${currentReview.prep.cleanedPath}:${currentReview.prep.replacements.map((item) => item.placeholder).join(",")}`}
                      file={currentReview.prep.cleanedPath}
                      detailFile={currentReview.prep.detailedPath}
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <Button variant="ghost" onClick={skipCurrent}>
                    Don’t share
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      onClick={() =>
                        reviewIndex > 0 ? goToReview(reviewIndex - 1) : setStep("select")
                      }
                    >
                      <ChevronLeft className="h-4 w-4" />
                      Back
                    </Button>
                    <Button
                      variant="primary"
                      onClick={approveCurrent}
                      disabled={currentReview.prep.blocked.length > 0}
                    >
                      {reviewIndex + 1 >= reviewableIds.length ? "Continue to publish" : "Approve & continue"}
                      <ChevronRight className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}

            {step === "review" && !currentReviewId ? (
              <div className="flex flex-col items-center gap-4 py-16 text-center">
                <CircleAlert className="h-8 w-8 text-amber-500" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-dls-text">Nothing ready to review</p>
                  <p className="max-w-md text-sm text-dls-secondary">
                    {failedIds.length > 0
                      ? `${failedIds.length} session(s) could not be cleaned. Check the errors in the previous step and try again.`
                      : "All sessions were skipped or blocked."}
                  </p>
                </div>
                <Button variant="outline" onClick={() => setStep("select")}>
                  Back to selection
                </Button>
              </div>
            ) : null}

            {step === "consent" ? (
              <div className="space-y-4 py-6">
                <h2 className="text-base font-semibold text-dls-text">
                  Ready to publish — {approvedIds.length} of {selectedIds.length} sessions approved
                </h2>

                <div className="space-y-2">
                  <label htmlFor="trace-project-name" className="text-sm font-medium text-dls-text">
                    Project name
                  </label>
                  <TextInput
                    id="trace-project-name"
                    value={projectName}
                    placeholder={suggestedProjectName}
                    maxLength={64}
                    onChange={(event) => setProjectName(event.target.value)}
                  />
                  <p className="text-xs text-dls-secondary">
                    Public traces join the Cockpit project <span className="font-medium text-dls-text">{resolvedProjectName}</span>. Private drafts use direct links and stay out of Projects.
                  </p>
                </div>

                <div className="space-y-3">
                  {approvedIds.map((id) => {
                    const session = allSessions.find((s) => s.id === id);
                    const title = reviewSessionTitle(id);
                    return (
                      <div
                        key={id}
                        className="space-y-2 rounded-xl border border-dls-border px-4 py-3"
                      >
                        <p className="truncate text-[13px] text-dls-text">
                          {session?.firstMessage || id}
                        </p>
                        <TextInput
                          value={title}
                          placeholder="Title: what was the agent asked to do"
                          onChange={(event) =>
                            setMeta((current) => ({
                              ...current,
                              [id]: event.target.value,
                            }))
                          }
                        />
                      </div>
                    );
                  })}
                </div>

                <label className="flex items-start gap-2.5 text-sm text-dls-secondary">
                  <input
                    type="checkbox"
                    checked={anonymous}
                    onChange={(event) => setAnonymous(event.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-dls-text"
                  />
                  <span>
                    Publish anonymously — no account is recorded against these traces, and you
                    cannot delete them afterwards.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-sm text-dls-secondary">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(event) => setConsent(event.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-dls-text"
                  />
                  <span>
                    I understand these traces become PUBLIC DOMAIN (CC0) and cannot be recalled once
                    downloaded.
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dls-border pt-4">
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setReviewIndex(Math.max(0, reviewableIds.length - 1));
                      setStep("review");
                    }}
                  >
                    <ChevronLeft className="h-4 w-4" />
                    Back to review
                  </Button>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" onClick={() => void runUpload(false)} disabled={approvedIds.length === 0}>
                      Save drafts only
                    </Button>
                    <Button
                      variant="primary"
                      onClick={() => void runUpload(true)}
                      disabled={!consent || approvedIds.length === 0}
                    >
                      Publish {approvedIds.length} {approvedIds.length === 1 ? "trace" : "traces"}
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}

            {step === "publishing" ? (
              <div className="space-y-3 py-8">
                <p className="text-sm text-dls-secondary">
                  {publishEntries.every((entry) => !entry.error)
                    ? "Publishing… · no fixed time limit"
                    : "Publishing (some failed)… · no fixed time limit"}
                </p>
                {approvedIds.map((id, index) => {
                  const entry = publishEntries[index];
                  const title = reviewSessionTitle(id);
                  return (
                    <div
                      key={id}
                      className="flex items-center gap-3 rounded-lg border border-dls-border px-3 py-2"
                    >
                      {entry?.error ? (
                        <CircleAlert className="h-4 w-4 shrink-0 text-red-500" />
                      ) : entry?.status === "done" ? (
                        <Check className="h-4 w-4 shrink-0 text-green-500" />
                      ) : (
                        <Loader2 className={`h-4 w-4 shrink-0 text-dls-secondary ${entry?.status === "uploading" ? "animate-spin" : ""}`} />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] text-dls-text">{title || id}</p>
                        <p className="truncate text-[11px] text-dls-secondary">
                          {publishStatusText(entry, publishNow)}
                        </p>
                        {entry?.status === "uploading" && entry.progress && entry.progress.totalSpans > 0 ? (
                          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-dls-hover">
                            <div
                              className="h-full rounded-full bg-blue-500 transition-[width] duration-300"
                              style={{ width: `${Math.min(100, entry.progress.uploadedSpans / entry.progress.totalSpans * 100)}%` }}
                            />
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {step === "done" ? (
              <div className="space-y-5 py-6">
                <div className="space-y-1">
                  <h2 className="text-base font-semibold text-dls-text">
                    {publishEntries.every((entry) => entry.error)
                      ? publishEntries[0]?.published ? "No traces published" : "No drafts saved"
                      : `${publishEntries.filter((entry) => !entry.error).length} of ${publishEntries.length} traces ${publishEntries[0]?.published ? "published" : "saved as drafts"}`}
                  </h2>
                  <p className="text-xs text-dls-secondary">
                    {publishEntries.every((entry) => entry.error)
                      ? "Nothing was stored. Read the error below, then return to the publish step to retry."
                      : publishEntries[0]?.published
                        ? "Published traces are public CC0 and cannot be recalled. Use the links below to inspect them."
                        : "Private drafts were stored in the trace collector. Use the links below to inspect them."}
                  </p>
                  {publishEntries.some((entry) => !entry.error && entry.project) ? (
                    <p className="text-xs text-dls-secondary">
                      Cockpit project: <span className="font-medium text-dls-text">{publishEntries.find((entry) => !entry.error && entry.project)?.project}</span>
                    </p>
                  ) : publishEntries.some((entry) => !entry.error) ? (
                    <p className="text-xs text-dls-secondary">
                      {publishEntries[0]?.published
                        ? "The shared traces were published, but Cockpit project capture was not confirmed. Use the direct links below."
                        : "Private drafts stay out of Cockpit Projects. Use the direct links below to inspect them."}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-2">
                  {publishEntries.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center gap-3 rounded-lg border border-dls-border px-3 py-2.5"
                    >
                      {entry.error ? (
                        <CircleAlert className="h-4 w-4 shrink-0 text-red-500" />
                      ) : (
                        <Check className="h-4 w-4 shrink-0 text-green-500" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-[13px] text-dls-text">{entry.title}</p>
                          <span className="rounded-md border border-gray-6/70 bg-gray-2/40 px-1.5 py-px text-[10px] text-dls-secondary">
                            {entry.agent}
                          </span>
                          {entry.spanCount !== undefined ? (
                            <span className="rounded-md border border-gray-6/70 bg-gray-2/40 px-1.5 py-px text-[10px] text-dls-secondary">
                              {entry.spanCount} HALO spans
                            </span>
                          ) : null}
                          {entry.sessionCapture === "complete" ? (
                            <span className="rounded-md border border-gray-6/70 bg-gray-2/40 px-1.5 py-px text-[10px] text-dls-secondary">
                              Session complete
                            </span>
                          ) : null}
                          {entry.replayEligible ? (
                            <span className="rounded-md border border-gray-6/70 bg-gray-2/40 px-1.5 py-px text-[10px] text-dls-secondary">
                              Replay ready
                            </span>
                          ) : null}
                          {entry.folder ? (
                            <span
                              className="max-w-40 truncate rounded-md border border-gray-6/70 bg-gray-2/40 px-1.5 py-px text-[10px] text-dls-secondary"
                              title={entry.folder}
                            >
                              {entry.folder}
                            </span>
                          ) : null}
                          <span
                            className={`rounded-full px-1.5 py-px text-[10px] ${
                              entry.error
                                ? "bg-red-500/10 text-red-500"
                                : entry.published
                                  ? "bg-green-500/10 text-green-500"
                                  : "bg-amber-500/10 text-amber-500"
                            }`}
                          >
                            {entry.error ? "Failed" : entry.published ? "Published" : "Draft"}
                          </span>
                        </div>
                        {entry.url ? (
                          <button
                            type="button"
                            onClick={() => openExternal(entry.url!)}
                            className="mt-0.5 block truncate text-left text-[11px] text-dls-secondary underline-offset-2 hover:text-dls-text hover:underline"
                          >
                            {entry.url}
                          </button>
                        ) : (
                          <p className="mt-1 break-words text-xs leading-5 text-red-500">{entry.error}</p>
                        )}
                        {entry.projectError ? (
                          <p className="mt-1 break-words text-xs leading-5 text-amber-500">{entry.projectError}</p>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-dls-border pt-4">
                  {publishEntries.some((entry) => entry.error) ? (
                    <Button variant="outline" onClick={() => setStep("consent")}>Back to publish</Button>
                  ) : null}
                  <Button variant="ghost" onClick={() => setStep("select")}>
                    Share more
                  </Button>
                  <Button variant="primary" onClick={() => navigate("/session")}>
                    Close
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function ManualRedactInput({ onRedact }: { onRedact: (text: string) => void }) {
  const [value, setValue] = useState("");
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <TextInput
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder="Redact exact text, e.g. a company or internal project name"
        className="flex-1"
      />
      <Button
        variant="outline"
        disabled={!value.trim()}
        onClick={() => {
          onRedact(value.trim());
          setValue("");
        }}
      >
        Redact
      </Button>
    </div>
  );
}

/** Renders text with [KIND_n] placeholders highlighted. */
function PlaceholderText({ text }: { text: string }) {
  const parts = text.split(PLACEHOLDER_PATTERN);
  return (
    <>
      {parts.map((part, index) =>
        PLACEHOLDER_PART_PATTERN.test(part) ? (
          <span
            key={index}
            className="rounded bg-green-500/15 px-1 font-mono text-[11px] text-green-500"
          >
            {part}
          </span>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

function RoleBadge({ role }: { role: string }) {
  const style =
    role === "user"
      ? "bg-dls-text text-dls-surface"
      : role === "assistant"
        ? "border border-dls-border text-dls-text"
        : "text-dls-secondary";
  return (
    <span
      className={`inline-block w-16 shrink-0 rounded px-1 py-0.5 text-center text-[10px] font-medium uppercase ${style}`}
    >
      {role.slice(0, 8)}
    </span>
  );
}

/** Key the inspector by session id so each transcript opens in raw mode. */
function SessionInspector({
  session,
  inspect,
  cleanedPreview,
  onLoadCleaned,
}: {
  session: TraceSession | null;
  inspect: { id: string; loading: boolean; error?: string; data?: TraceInspectResult } | null;
  cleanedPreview?: CleanedPreview;
  onLoadCleaned: () => void;
}) {
  const [mode, setMode] = useState<"raw" | "cleaned">("raw");

  if (!session) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-xs text-dls-secondary">
        Choose a session to read its transcript.
      </div>
    );
  }

  const showCleaned = mode === "cleaned";
  const cleanedReady = Boolean(cleanedPreview?.lines);
  const cleanedLines = (cleanedPreview?.lines ?? []).map((line): TraceInspectLine => {
    try {
      const record = JSON.parse(line);
      return { role: String(record.role ?? "unknown"), text: String(record.text ?? "") };
    } catch {
      return { role: "unknown", text: line };
    }
  });
  const lines = showCleaned ? cleanedLines : (inspect?.data?.lines ?? []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-3 border-b border-dls-border px-4 py-4">
        <div title={session.path}>
          <p className="truncate text-[13px] font-medium text-dls-text">
            {session.firstMessage || "Untitled session"}
          </p>
          <p className="mt-1 truncate text-[11px] text-dls-secondary">
            {AGENT_LABELS[session.agent] ?? session.agent} · {session.folder}
          </p>
        </div>
        <div className="flex w-fit rounded-lg bg-dls-hover/50 p-1">
          <button
            type="button"
            onClick={() => setMode("raw")}
            className={`rounded-md px-3 py-1.5 text-[11px] transition-colors ${
              !showCleaned ? "bg-dls-surface text-dls-text shadow-sm" : "text-dls-secondary hover:text-dls-text"
            }`}
          >
            Transcript
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("cleaned");
              if (!cleanedReady) onLoadCleaned();
            }}
            className={`rounded-md px-3 py-1.5 text-[11px] transition-colors ${
              showCleaned ? "bg-dls-surface text-dls-text shadow-sm" : "text-dls-secondary hover:text-dls-text"
            }`}
          >
            Cleaned preview
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {showCleaned && cleanedPreview?.loading ? (
          <div className="flex items-center gap-2 py-6 text-xs text-dls-secondary">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Cleaning on this device…
          </div>
        ) : showCleaned && cleanedPreview?.error ? (
          <p className="break-words py-4 text-xs text-red-500">{cleanedPreview.error}</p>
        ) : !showCleaned && inspect?.loading ? (
          <div className="flex items-center gap-2 py-6 text-xs text-dls-secondary">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading transcript…
          </div>
        ) : !showCleaned && inspect?.error ? (
          <p className="break-words py-4 text-xs text-red-500">{inspect.error}</p>
        ) : lines.length > 0 ? (
          <div>
            <p className="mb-4 text-[11px] text-dls-secondary">
              {showCleaned
                ? "Preview of the local cleaned transcript"
                : `${inspect?.data?.lineCount ?? lines.length} messages${inspect?.data?.truncated ? " · first 400 shown" : ""}`}
            </p>
            <div className="space-y-4">
              {lines.map((line, index) => (
                <div key={index}>
                  <RoleBadge role={line.role} />
                  <p className="mt-1.5 whitespace-pre-wrap break-words text-[12px] leading-5 text-dls-text">
                    <PlaceholderText text={line.text} />
                  </p>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <p className="py-4 text-xs text-dls-secondary">No conversation messages found in this session.</p>
        )}
      </div>
    </div>
  );
}

/** Expandable viewer for the normalized and detailed redacted files. */
function CleanedPreviewPanel({ file, detailFile }: { file: string; detailFile?: string }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"conversation" | "details">("conversation");
  const [state, setState] = useState<CleanedPreview>({ loading: false });
  const activeFile = mode === "details" && detailFile ? detailFile : file;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setState({ loading: true });
    invokeTraces("tracesReadCleaned", { file: activeFile })
      .then((result: { content: string }) => {
        if (!cancelled) {
          setState({ loading: false, lines: result.content.split("\n").filter(Boolean) });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setState({ loading: false, error: err instanceof Error ? err.message : String(err) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeFile, open]);

  return (
    <div>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          className="flex items-center gap-1.5 text-xs text-dls-secondary underline-offset-2 hover:text-dls-text hover:underline"
        >
          <ChevronRight className={`h-3.5 w-3.5 ${open ? "rotate-90" : ""}`} />
          View cleaned content
        </button>
        {open && detailFile ? (
          <div className="flex rounded-lg bg-dls-hover/50 p-0.5">
            <button
              type="button"
              onClick={() => setMode("conversation")}
              className={`rounded-md px-2 py-1 text-[11px] ${mode === "conversation" ? "bg-dls-surface text-dls-text" : "text-dls-secondary"}`}
            >
              Conversation
            </button>
            <button
              type="button"
              onClick={() => setMode("details")}
              className={`rounded-md px-2 py-1 text-[11px] ${mode === "details" ? "bg-dls-surface text-dls-text" : "text-dls-secondary"}`}
            >
              Full details
            </button>
          </div>
        ) : null}
      </div>
      {open ? (
        <div className="mt-2 max-h-72 overflow-y-auto rounded-lg border border-dls-border bg-dls-hover/20 p-3">
          {state.loading ? (
            <div className="flex items-center gap-2 text-xs text-dls-secondary">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
            </div>
          ) : state.error ? (
            <p className="text-xs text-red-500">{state.error}</p>
          ) : (
            <div className="space-y-1.5">
              {(state.lines ?? []).map((line, index) => (
                <p
                  key={index}
                  className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-dls-text"
                >
                  <PlaceholderText text={line} />
                </p>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
