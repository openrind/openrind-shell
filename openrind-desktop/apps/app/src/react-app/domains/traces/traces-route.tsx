/** @jsxImportSource react */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Copy,
  Eye,
  EyeOff,
  FolderClosed,
  Loader2,
  ScanSearch,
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
  count: number;
}

interface PrepResult {
  id: string;
  source: { agent: string; path: string; folder: string };
  cleanedPath: string;
  reviewPath: string;
  lineCount: number;
  counts: Record<string, number>;
  replacements: PrepReplacement[];
  unsure: Array<{ text: string; line: number }>;
  blocked: Array<{ line: number; preview: string }>;
}

interface PublishEntry {
  id: string;
  title: string;
  agent: string;
  folder: string;
  outcome: string;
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

type CleanStatus = "queued" | "cleaning" | "done" | "error" | "skipped";

interface CleanEntry {
  status: CleanStatus;
  prep?: PrepResult;
  error?: string;
}

const EXCLUDED_FOLDERS_KEY = "openrind.traces.excluded-folders";
const INSPECTOR_WIDTH_KEY = "openrind.traces.inspector-width";
const PERSONAL_FOLDER_PATTERN = /personal|private|\.ssh|id_rsa|secret/i;
const PLACEHOLDER_PATTERN = /(\[[A-Z][A-Z_]*_\d+\])/g;
const INSPECTOR_MIN_WIDTH = 300;
const INSPECTOR_MAX_WIDTH = 760;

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

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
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
  const [excludedFolders, setExcludedFolders] = useState<string[]>(readExcludedFolders);
  const [collapsedAgents, setCollapsedAgents] = useState<Record<string, boolean>>({});
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [inspectorWidth, setInspectorWidth] = useState<number>(readInspectorWidth);
  const [cleaning, setCleaning] = useState<Record<string, CleanEntry>>({});
  const [reviewIndex, setReviewIndex] = useState(0);
  const [manualRedactions, setManualRedactions] = useState<Record<string, PrepReplacement[]>>({});
  const [dismissedUnsure, setDismissedUnsure] = useState<Record<string, string[]>>({});
  const [meta, setMeta] = useState<Record<string, { title: string; notes: string; outcome: string }>>({});
  const [anonymous, setAnonymous] = useState(false);
  const [consent, setConsent] = useState(false);
  const [publishEntries, setPublishEntries] = useState<PublishEntry[]>([]);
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

  const visibleSessions = useMemo(
    () => allSessions.filter((session) => !excludedFolders.includes(session.folder)),
    [allSessions, excludedFolders],
  );

  const selectedIds = useMemo(
    () =>
      visibleSessions
        .filter((session) => selected[session.id] && !session.tooLarge)
        .map((session) => session.id),
    [visibleSessions, selected],
  );

  const defaultChecked = useCallback((session: TraceSession) => {
    if (PERSONAL_FOLDER_PATTERN.test(session.folder)) return false;
    if (PERSONAL_FOLDER_PATTERN.test(session.path)) return false;
    return true;
  }, []);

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
    setStep("scanning");
    setScanError(null);
    setBusy(true);
    try {
      const result = await invokeTraces("tracesScan", { since: "6mo" });
      setScan(result);
      const initial: Record<string, boolean> = {};
      for (const group of result.agents ?? []) {
        for (const session of group.sessions ?? []) {
          initial[session.id] = defaultChecked(session);
        }
      }
      setSelected(initial);
      // Open the first session automatically so the pane is never empty.
      const flat = (result.agents ?? []).flatMap((group: any) => group.sessions ?? []);
      requestInspect(flat.find((s: TraceSession) => !s.tooLarge) ?? flat[0]);
      setStep("select");
    } catch (err) {
      setScanError(err instanceof Error ? err.message : String(err));
      setStep("intro");
    } finally {
      setBusy(false);
    }
  };

  const startCleaning = () => {
    const entries: Record<string, CleanEntry> = {};
    for (const id of selectedIds) entries[id] = { status: "queued" };
    setCleaning(entries);
    setManualRedactions({});
    setDismissedUnsure({});
    setReviewIndex(0);
    setStep("cleaning");
  };

  // Sequentially clean each selected session; the view updates per completion.
  useEffect(() => {
    if (step !== "cleaning") return;
    const nextId = selectedIds.find((id) => cleaning[id]?.status === "queued");
    if (!nextId) {
      const timer = window.setTimeout(() => setStep("review"), 400);
      return () => window.clearTimeout(timer);
    }
    let cancelled = false;
    const session = allSessions.find((s) => s.id === nextId);
    setCleaning((current) => ({ ...current, [nextId]: { status: "cleaning" } }));
    invokeTraces("tracesPrep", { path: session?.path })
      .then((prep: PrepResult) => {
        if (cancelled) return;
        setCleaning((current) => ({
          ...current,
          [nextId]: { status: "done", prep },
        }));
      })
      .catch((err) => {
        if (cancelled) return;
        setCleaning((current) => ({
          ...current,
          [nextId]: { status: "error", error: err instanceof Error ? err.message : String(err) },
        }));
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one pass per queued id while in the cleaning step
  }, [step, cleaning, selectedIds, allSessions]);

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

  const reviewSessionMeta = (id: string) => {
    const session = allSessions.find((s) => s.id === id);
    return (
      meta[id] ?? {
        title: (session?.firstMessage ?? "").slice(0, 90),
        notes: "",
        outcome: "unsure",
      }
    );
  };

  const redactUnsure = async (text: string) => {
    if (!currentReviewId || !currentReview?.prep) return;
    const kind = kindForText(text);
    try {
      const result = await invokeTraces("tracesRedact", {
        file: currentReview.prep.cleanedPath,
        text,
        kind,
      });
      setManualRedactions((current) => ({
        ...current,
        [currentReviewId]: [
          ...(current[currentReviewId] ?? []),
          { kind, placeholder: result.placeholder, count: result.count },
        ],
      }));
      setDismissedUnsure((current) => ({
        ...current,
        [currentReviewId]: [...(current[currentReviewId] ?? []), text],
      }));
    } catch (err) {
      window.alert?.(err instanceof Error ? err.message : String(err));
    }
  };

  const advanceReview = () => {
    if (reviewIndex + 1 >= reviewableIds.length) {
      setStep("consent");
    } else {
      setReviewIndex((i) => i + 1);
    }
  };

  const approveCurrent = () => {
    const id = currentReviewId;
    if (!id) return;
    setMeta((current) => ({ ...current, [id]: reviewSessionMeta(id) }));
    advanceReview();
  };

  const skipCurrent = () => {
    const id = currentReviewId;
    if (!id) return;
    setCleaning((current) => ({ ...current, [id]: { ...current[id], status: "skipped" } }));
    advanceReview();
  };

  const approvedIds = useMemo(
    () =>
      selectedIds.filter((id) => {
        const entry = cleaning[id];
        return entry?.status === "done" && entry.prep && entry.prep.blocked.length === 0;
      }),
    [selectedIds, cleaning],
  );

  const runUpload = async (publish: boolean) => {
    setStep("publishing");
    const entries: PublishEntry[] = [];
    setPublishEntries(entries);
    for (const id of approvedIds) {
      const prep = cleaning[id]?.prep;
      const session = allSessions.find((s) => s.id === id);
      const m = meta[id] ?? reviewSessionMeta(id);
      if (!prep) continue;
      try {
        const result = await invokeTraces("tracesUpload", {
          file: prep.cleanedPath,
          title: m.title || "untitled trace",
          notes: m.notes,
          outcome: m.outcome,
          publish,
          anonymous,
        });
        entries.push({
          id,
          title: m.title || "untitled trace",
          agent: session?.agent ?? prep.source.agent,
          folder: session?.folder ?? prep.source.folder,
          outcome: m.outcome,
          url: result.url,
          published: publish,
        });
      } catch (err) {
        entries.push({
          id,
          title: m.title || "untitled trace",
          agent: session?.agent ?? "unknown",
          folder: session?.folder ?? "",
          outcome: m.outcome,
          error: err instanceof Error ? err.message : String(err),
          published: publish,
        });
      }
      setPublishEntries([...entries]);
    }
    setStep("done");
  };

  const openExternal = (url: string) => {
    void bridge()?.shell?.openExternal?.(url);
  };

  const copyLinks = async () => {
    const links = publishEntries.filter((e) => e.url).map((e) => e.url).join("\n");
    try {
      await navigator.clipboard.writeText(links);
    } catch {
      // clipboard unavailable — leave the list visible for manual copy
    }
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
    <div className="space-y-3">
      {scan?.agents.map((group) => {
        const sessions = group.sessions.filter(
          (session) => !excludedFolders.includes(session.folder),
        );
        if (sessions.length === 0) return null;
        const agentCollapsed = Boolean(collapsedAgents[group.agent]);
        return (
          <div key={group.agent} className="overflow-hidden rounded-xl border border-dls-border">
            <button
              type="button"
              onClick={() =>
                setCollapsedAgents((current) => ({ ...current, [group.agent]: !agentCollapsed }))
              }
              className="flex w-full items-center gap-2 border-b border-dls-border bg-dls-hover/40 px-3 py-2 text-left"
            >
              {agentCollapsed ? (
                <ChevronRight className="h-3.5 w-3.5 text-dls-secondary" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 rotate-90 text-dls-secondary" />
              )}
              <span className="text-xs font-semibold uppercase tracking-wide text-dls-secondary">
                {group.agent}
              </span>
              <span className="text-[11px] text-dls-secondary">{sessions.length}</span>
            </button>

            {!agentCollapsed
              ? [...new Set(sessions.map((session) => session.folder))].map((folder) => {
                  const folderSessions = sessions.filter((session) => session.folder === folder);
                  const allChecked = folderSessions.every((session) => selected[session.id]);
                  const folderCollapsed = Boolean(collapsedFolders[folder]);
                  return (
                    <div key={folder} className="border-b border-dls-border last:border-b-0">
                      <div className="flex items-center gap-1.5 bg-dls-hover/20 py-1.5 pl-2 pr-3">
                        <button
                          type="button"
                          onClick={() =>
                            setCollapsedFolders((current) => ({
                              ...current,
                              [folder]: !folderCollapsed,
                            }))
                          }
                          title={folderCollapsed ? "Expand folder" : "Collapse folder"}
                          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-dls-secondary hover:bg-dls-hover hover:text-dls-text"
                        >
                          {folderCollapsed ? (
                            <ChevronRight className="h-3 w-3" />
                          ) : (
                            <ChevronRight className="h-3 w-3 rotate-90" />
                          )}
                        </button>
                        <FolderClosed className="h-3.5 w-3.5 shrink-0 text-dls-secondary" />
                        <input
                          type="checkbox"
                          checked={allChecked}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setSelected((current) => {
                              const updated = { ...current };
                              for (const session of folderSessions) {
                                if (!session.tooLarge) updated[session.id] = checked;
                              }
                              return updated;
                            });
                          }}
                          className="h-3.5 w-3.5 shrink-0 accent-dls-text"
                        />
                        <span
                          className="min-w-0 flex-1 truncate text-[13px] font-semibold text-dls-text"
                          title={folder}
                        >
                          {folder}
                        </span>
                        <span className="text-[11px] text-dls-secondary">{folderSessions.length}</span>
                        <button
                          type="button"
                          onClick={() => excludeFolder(folder)}
                          title="Hide this folder from future scans"
                          className="flex h-6 w-6 items-center justify-center rounded text-dls-secondary hover:bg-dls-hover hover:text-dls-text"
                        >
                          <EyeOff className="h-3 w-3" />
                        </button>
                      </div>

                      {!folderCollapsed
                        ? folderSessions.map((session) => (
                            <div
                              key={session.id}
                              className={`flex items-center gap-2.5 border-t border-dls-border/60 py-2 pl-9 pr-3 transition-colors hover:bg-dls-hover/40 ${
                                previewId === session.id ? "bg-dls-hover/40" : ""
                              }`}
                            >
                              <input
                                type="checkbox"
                                disabled={session.tooLarge}
                                checked={Boolean(selected[session.id])}
                                onChange={(event) =>
                                  setSelected((current) => ({
                                    ...current,
                                    [session.id]: event.target.checked,
                                  }))
                                }
                                className="h-3.5 w-3.5 shrink-0 accent-dls-text"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewId(previewId === session.id ? null : session.id)
                                }
                                className="min-w-0 flex-1 text-left"
                              >
                                <span className="block truncate text-[13px] text-dls-text">
                                  {session.firstMessage || "(no preview)"}
                                  {session.tooLarge ? (
                                    <span className="ml-1.5 text-[11px] text-amber-500">too large</span>
                                  ) : null}
                                </span>
                                <span className="block text-[11px] text-dls-secondary">
                                  {sessionDate(session.mtimeMs)} · {session.messageCount} msgs ·{" "}
                                  {formatBytes(session.sizeBytes)}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => requestInspect(session)}
                                title="Inspect this session's transcript"
                                className={`flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] transition-colors ${
                                  previewId === session.id && inspect?.id === session.id
                                    ? "border-dls-text text-dls-text"
                                    : "border-dls-border text-dls-secondary hover:bg-dls-hover hover:text-dls-text"
                                }`}
                              >
                                <Eye className="h-3 w-3" />
                                Inspect
                              </button>
                            </div>
                          ))
                        : null}
                    </div>
                  );
                })
              : null}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full min-h-0 flex-col bg-dls-surface">
      <header className="z-10 flex h-12 shrink-0 items-center justify-between border-b border-dls-border px-4 md:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <UploadCloud className="h-4 w-4 shrink-0 text-dls-secondary" />
          <h1 className="truncate text-[15px] font-semibold text-dls-text">Share Traces</h1>
          {stepLabel ? (
            <span className="rounded-full border border-dls-border px-2 py-0.5 text-[11px] text-dls-secondary">
              {stepLabel}
            </span>
          ) : null}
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
          <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
            {previewId ? (
              <div className="max-h-[45vh] shrink-0 overflow-y-auto border-b border-dls-border px-4 py-3 xl:hidden">
                <SessionInspector key={previewId} {...inspectorData} closable onClose={() => setPreviewId(null)} />
              </div>
            ) : null}

            <div className="min-w-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm text-dls-secondary">
                  {scan.totalSessions} sessions · {scan.agents.length} agent
                  {scan.agents.length === 1 ? "" : "s"} · {(scan.durationMs / 1000).toFixed(1)} s
                </p>
                <Button variant="ghost" onClick={() => void runScan()}>
                  Rescan
                </Button>
              </div>

              {excludedFolders.length > 0 ? (
                <div className="mb-3 flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-dls-secondary">Hidden folders:</span>
                  {excludedFolders.map((folder) => (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => restoreFolder(folder)}
                      title="Show this folder again"
                      className="rounded-full border border-dls-border px-2 py-0.5 text-[11px] text-dls-secondary hover:border-dls-text hover:text-dls-text"
                    >
                      {folder} ✕
                    </button>
                  ))}
                </div>
              ) : null}

              {visibleSessions.length === 0 ? (
                <div className="rounded-xl border border-dls-border px-4 py-12 text-center text-sm text-dls-secondary">
                  No sessions left — every folder is hidden or nothing was found in the scanned
                  stores.
                </div>
              ) : (
                renderSelectList()
              )}
            </div>

            <div
              onPointerDown={startInspectorResize}
              title="Drag to resize"
              className="hidden w-1 shrink-0 cursor-col-resize transition-colors hover:bg-dls-border xl:block"
            />
            <aside
              className="hidden shrink-0 overflow-y-auto border-l border-dls-border px-4 py-4 xl:block"
              style={{ width: inspectorWidth }}
            >
              <SessionInspector key={previewId ?? "none"} {...inspectorData} />
            </aside>
          </div>

          <div className="flex shrink-0 items-center justify-between gap-3 border-t border-dls-border px-4 py-3 md:px-6">
            <span className="text-xs text-dls-secondary">
              {selectedIds.length} selected · cleaning runs on this device
            </span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" onClick={() => setStep("intro")}>
                Cancel
              </Button>
              <Button variant="primary" onClick={startCleaning} disabled={selectedIds.length === 0}>
                Clean selected ({selectedIds.length})
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-6">
            {step === "intro" ? (
              <div className="flex flex-col items-center gap-4 py-16 text-center">
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-dls-hover">
                  <ScanSearch className="h-7 w-7 text-dls-text" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-lg font-semibold text-dls-text">Share agent sessions</h2>
                  <p className="text-sm text-dls-secondary">
                    Clean and publish your agent sessions as public-domain (CC0) traces.
                  </p>
                </div>
                {scanError ? (
                  <div className="flex w-full max-w-md items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-left text-xs text-red-500">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="break-all">{scanError}</span>
                  </div>
                ) : null}
                <Button variant="primary" onClick={() => void runScan()} disabled={busy}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanSearch className="h-4 w-4" />}
                  Scan for sessions
                </Button>
                <p className="flex items-center gap-1.5 text-[11px] text-dls-secondary">
                  <ShieldCheck className="h-3.5 w-3.5 text-green-500" />
                  Cleaning runs on this device; nothing uploads without your approval.
                </p>
              </div>
            ) : null}

            {step === "scanning" ? (
              <div className="flex flex-col items-center gap-3 py-24 text-sm text-dls-secondary">
                <Loader2 className="h-6 w-6 animate-spin" />
                Scanning known agent session stores…
              </div>
            ) : null}

            {step === "cleaning" ? (
              <div className="space-y-3 py-8">
                <p className="text-sm text-dls-secondary">
                  Cleaning on this device — nothing is uploaded yet.
                </p>
                {selectedIds.map((id) => {
                  const session = allSessions.find((s) => s.id === id);
                  const entry = cleaning[id];
                  return (
                    <div
                      key={id}
                      className="flex items-center gap-3 rounded-lg border border-dls-border px-3 py-2"
                    >
                      {entry?.status === "cleaning" || entry?.status === "queued" ? (
                        <Loader2
                          className={`h-4 w-4 text-dls-secondary ${entry.status === "cleaning" ? "animate-spin" : ""}`}
                        />
                      ) : entry?.status === "done" ? (
                        <Check className="h-4 w-4 text-green-500" />
                      ) : (
                        <CircleAlert className="h-4 w-4 text-red-500" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] text-dls-text">
                          {session?.firstMessage || id}
                        </p>
                        <p className="truncate text-[11px] text-dls-secondary">
                          {entry?.status === "done" && entry.prep
                            ? `${entry.prep.lineCount} lines · ${Object.entries(entry.prep.counts)
                                .map(([kind, count]) => `${kind} ×${count}`)
                                .join(", ") || "no placeholders"}`
                            : entry?.status === "error"
                              ? entry.error
                              : entry?.status === "cleaning"
                                ? "Scanning for secrets…"
                                : "Queued"}
                        </p>
                      </div>
                    </div>
                  );
                })}
                <Button variant="ghost" onClick={() => setStep("select")}>
                  Cancel and return to selection
                </Button>
              </div>
            ) : null}

            {step === "review" && currentReviewId && currentReview?.prep ? (
              <div className="space-y-4 py-6">
                <div className="flex items-center justify-between">
                  <p className="text-sm text-dls-secondary">
                    Review {reviewIndex + 1} of {reviewableIds.length}
                  </p>
                  <span className="rounded-full border border-dls-border px-2 py-0.5 text-[11px] text-dls-secondary">
                    {currentReview.prep.source.agent}
                  </span>
                </div>

                <div className="rounded-xl border border-dls-border">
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
                        {[
                          ...currentReview.prep.replacements,
                          ...(manualRedactions[currentReviewId] ?? []),
                        ].map((replacement, index) => (
                          <span
                            key={`${replacement.placeholder}-${index}`}
                            className="rounded-full border border-dls-border px-2 py-0.5 font-mono text-[11px] text-dls-secondary"
                          >
                            {replacement.placeholder} ×{replacement.count}
                          </span>
                        ))}
                        {currentReview.prep.replacements.length === 0 &&
                        (manualRedactions[currentReviewId] ?? []).length === 0 ? (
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
                            className="mr-1.5 mb-1.5 inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] text-amber-500 hover:bg-amber-500/20"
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

                    <CleanedPreviewPanel file={currentReview.prep.cleanedPath} />
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <Button variant="ghost" onClick={skipCurrent}>
                    Skip session
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button
                      variant="ghost"
                      onClick={() =>
                        reviewIndex > 0 ? setReviewIndex(reviewIndex - 1) : setStep("select")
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
                      Approve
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

                <div className="space-y-3">
                  {approvedIds.map((id) => {
                    const session = allSessions.find((s) => s.id === id);
                    const m = reviewSessionMeta(id);
                    return (
                      <div
                        key={id}
                        className="space-y-2 rounded-xl border border-dls-border px-4 py-3"
                      >
                        <p className="truncate text-[13px] text-dls-text">
                          {session?.firstMessage || id}
                        </p>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
                          <TextInput
                            value={m.title}
                            placeholder="Title: what was the agent asked to do"
                            onChange={(event) =>
                              setMeta((current) => ({
                                ...current,
                                [id]: { ...m, title: event.target.value },
                              }))
                            }
                          />
                          <select
                            value={m.outcome}
                            onChange={(event) =>
                              setMeta((current) => ({
                                ...current,
                                [id]: { ...m, outcome: event.target.value },
                              }))
                            }
                            className="rounded-lg border border-dls-border bg-dls-surface px-3 py-2 text-sm text-dls-text shadow-sm focus:outline-none"
                          >
                            <option value="worked">Worked</option>
                            <option value="partly">Partly</option>
                            <option value="failed">Failed</option>
                            <option value="unsure">Unsure</option>
                          </select>
                        </div>
                        <TextInput
                          value={m.notes}
                          placeholder="Notes: did it work, where did it go wrong (no private names)"
                          onChange={(event) =>
                            setMeta((current) => ({
                              ...current,
                              [id]: { ...m, notes: event.target.value },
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
                    <Button variant="outline" onClick={() => void runUpload(false)}>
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
                    ? "Publishing…"
                    : "Publishing (some failed)…"}
                </p>
                {approvedIds.map((id, index) => {
                  const entry = publishEntries[index];
                  const m = meta[id] ?? reviewSessionMeta(id);
                  return (
                    <div
                      key={id}
                      className="flex items-center gap-3 rounded-lg border border-dls-border px-3 py-2"
                    >
                      {!entry ? (
                        <Loader2 className="h-4 w-4 animate-spin text-dls-secondary" />
                      ) : entry.error ? (
                        <CircleAlert className="h-4 w-4 text-red-500" />
                      ) : (
                        <Check className="h-4 w-4 text-green-500" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] text-dls-text">{m.title || id}</p>
                        <p className="truncate text-[11px] text-dls-secondary">
                          {entry?.error ?? entry?.url ?? "Waiting…"}
                        </p>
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
                    {publishEntries.filter((entry) => !entry.error).length} of{" "}
                    {publishEntries.length} traces{" "}
                    {publishEntries[0]?.published ? "published" : "saved as drafts"}
                  </h2>
                  <p className="text-xs text-dls-secondary">
                    Stored in the trace collector — one link per trace below. Public traces are
                    CC0 and cannot be recalled.
                  </p>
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
                          <span className="rounded-full border border-dls-border px-1.5 py-px text-[10px] text-dls-secondary">
                            {entry.agent}
                          </span>
                          {entry.folder ? (
                            <span
                              className="max-w-40 truncate rounded-full border border-dls-border px-1.5 py-px text-[10px] text-dls-secondary"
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
                          <p className="mt-0.5 truncate text-[11px] text-red-500">{entry.error}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-dls-border pt-4">
                  <Button variant="outline" onClick={() => void copyLinks()}>
                    <Copy className="h-4 w-4" />
                    Copy all links
                  </Button>
                  <div className="flex items-center gap-2">
                    <Button variant="ghost" onClick={() => setStep("select")}>
                      Share more
                    </Button>
                    <Button variant="primary" onClick={() => navigate("/session")}>
                      Close
                    </Button>
                  </div>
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
        PLACEHOLDER_PATTERN.test(part) ? (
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

/**
 * Session transcript inspector. Presentational: the parent owns the data and
 * the scroll container — this component never scrolls itself. `key` it by
 * session id so the raw/cleaned toggle resets per session.
 */
function SessionInspector({
  session,
  inspect,
  cleanedPreview,
  onLoadCleaned,
  closable,
  onClose,
}: {
  session: TraceSession | null;
  inspect: { id: string; loading: boolean; error?: string; data?: TraceInspectResult } | null;
  cleanedPreview?: CleanedPreview;
  onLoadCleaned: () => void;
  closable?: boolean;
  onClose?: () => void;
}) {
  const [mode, setMode] = useState<"raw" | "cleaned">("raw");

  if (!session) {
    return (
      <div className="rounded-xl border border-dls-border px-3 py-8 text-center text-xs leading-relaxed text-dls-secondary">
        Select a session to read its transcript here before deciding. Nothing is uploaded in this
        step.
      </div>
    );
  }

  const showCleaned = mode === "cleaned";
  const cleanedReady = Boolean(cleanedPreview?.lines);

  return (
    <div className="rounded-xl border border-dls-border">
      <div className="space-y-1 border-b border-dls-border px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-[13px] font-medium text-dls-text">
            {session.firstMessage || "(no preview)"}
          </span>
          {closable && onClose ? (
            <button
              type="button"
              onClick={onClose}
              title="Close inspector"
              className="shrink-0 text-dls-secondary hover:text-dls-text"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        <p className="break-all text-[11px] leading-relaxed text-dls-secondary">{session.path}</p>
        <div className="flex items-center gap-1.5 pt-1">
          <button
            type="button"
            onClick={() => setMode("raw")}
            className={`rounded-md px-2 py-1 text-[11px] ${
              !showCleaned ? "bg-dls-text text-dls-surface" : "text-dls-secondary hover:bg-dls-hover"
            }`}
          >
            Raw transcript
          </button>
          <button
            type="button"
            onClick={() => {
              setMode("cleaned");
              if (!cleanedReady) onLoadCleaned();
            }}
            className={`rounded-md px-2 py-1 text-[11px] ${
              showCleaned ? "bg-dls-text text-dls-surface" : "text-dls-secondary hover:bg-dls-hover"
            }`}
          >
            Cleaning preview
          </button>
        </div>
      </div>

      <div className="px-3 py-2">
        {!showCleaned ? (
          inspect?.loading ? (
            <div className="flex items-center gap-2 py-6 text-xs text-dls-secondary">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading transcript…
            </div>
          ) : inspect?.error ? (
            <p className="py-4 text-xs text-red-500">{inspect.error}</p>
          ) : inspect?.data ? (
            <div className="space-y-2">
              <p className="text-[10px] uppercase tracking-wide text-dls-secondary">
                {inspect.data.agent} · {inspect.data.lineCount} lines
                {inspect.data.truncated ? " · showing first 400" : ""} · local only
              </p>
              {inspect.data.lines.map((line, index) => (
                <div key={index} className="flex items-start gap-2">
                  <RoleBadge role={line.role} />
                  <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-dls-text">
                    {line.text}
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-4 text-xs text-dls-secondary">Press Inspect on a session to load it.</p>
          )
        ) : cleanedPreview?.loading ? (
          <div className="flex items-center gap-2 py-6 text-xs text-dls-secondary">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Running local cleaning…
          </div>
        ) : cleanedPreview?.error ? (
          <p className="py-4 text-xs text-red-500">{cleanedPreview.error}</p>
        ) : cleanedPreview?.lines ? (
          <div className="space-y-2">
            <p className="text-[10px] uppercase tracking-wide text-dls-secondary">
              Cleaned preview — what would be published
            </p>
            {cleanedPreview.lines.map((line, index) => (
              <p
                key={index}
                className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-dls-text"
              >
                <PlaceholderText text={line} />
              </p>
            ))}
          </div>
        ) : (
          <p className="py-4 text-xs text-dls-secondary">Cleaning preview not loaded.</p>
        )}
      </div>
    </div>
  );
}

/** Expandable viewer for a cleaned file (used in the review step). */
function CleanedPreviewPanel({ file }: { file: string }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<CleanedPreview>({ loading: false });

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next && !state.lines && !state.loading) {
      setState({ loading: true });
      invokeTraces("tracesReadCleaned", { file })
        .then((result: { content: string }) => {
          setState({
            loading: false,
            lines: result.content.split("\n").filter(Boolean),
          });
        })
        .catch((err) => {
          setState({
            loading: false,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }
  };

  return (
    <div>
      <button
        type="button"
        onClick={toggle}
        className="flex items-center gap-1.5 text-xs text-dls-secondary underline-offset-2 hover:text-dls-text hover:underline"
      >
        {open ? (
          <ChevronRight className="h-3.5 w-3.5 rotate-90" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5" />
        )}
        View cleaned content
      </button>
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
