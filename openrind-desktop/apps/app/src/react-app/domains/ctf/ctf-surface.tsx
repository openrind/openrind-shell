/** @jsxImportSource react */
import { useEffect, useRef, useState } from "react";
import {
  Anchor,
  Archive,
  Check,
  ChevronDown,
  Copy,
  Loader2,
  Play,
  Square,
  UploadCloud,
  X,
} from "lucide-react";

import type { CtfTask } from "./ctf-task-sidebar";

const OPENROUTER_PRESETS = [
  { id: "qwen/qwen3.5-9b", label: "Qwen 3.5 9B (Trainable)" },
  { id: "openai/gpt-oss-20b", label: "GPT-OSS 20B (Trainable)" },
  { id: "openrouter/free", label: "OpenRouter (Free Auto-Router)" },
  { id: "google/gemma-4-31b-it:free", label: "Gemma 4 31B (Free)" },
  { id: "cohere/north-mini-code:free", label: "North Mini Code (Free)" },
  { id: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", label: "Nemotron 3 Nano (Free)" },
  { id: "poolside/laguna-s-2.1:free", label: "Laguna S 2.1 (Free)" },
  { id: "moonshotai/kimi-k2.6", label: "Kimi K2.6 (Near-Free)" },
  { id: "deepseek/deepseek-chat", label: "DeepSeek V3 (Near-Free)" },
  { id: "openai/gpt-4o-mini", label: "GPT-4o Mini" },
  { id: "openai/gpt-4o", label: "GPT-4o" },
  { id: "anthropic/claude-sonnet-4.5", label: "Claude Sonnet" },
  { id: "custom", label: "Custom..." },
];

const ANTHROPIC_PRESETS = [
  { id: "claude-3-7-sonnet-20250219", label: "Claude 3.7 Sonnet" },
  { id: "claude-3-5-sonnet-20241022", label: "Claude 3.5 Sonnet" },
  { id: "claude-3-5-haiku-20241022", label: "Claude 3.5 Haiku" },
  { id: "claude-3-opus-20240229", label: "Claude 3 Opus" },
  { id: "custom", label: "Custom..." },
];

type CtfProvider = "anthropic" | "openrouter" | "haloop-trained";

type OpsdModelOption = {
  id: string;
  training_run_id: string;
  profile: string;
  base_model: string;
};

export function normalizeOpsdModelInput(value: string): string | null {
  const trimmed = String(value || "").trim();
  if (/^opsd_train_[a-f0-9]{32}$/i.test(trimmed)) return `opsd/${trimmed.toLowerCase()}`;
  if (/^opsd\/opsd_train_[a-f0-9]{32}$/i.test(trimmed)) return trimmed.toLowerCase();
  return null;
}

export type CtfStep = {
  number: number;
  totalSteps?: number;
  thought: string;
  tool: string;
  action: {
    action?: string;
    selector?: string;
    value?: string;
    flag?: string;
  };
  observation: string;
  durationMs?: number;
};

export type CtfSurfaceProps = {
  task: CtfTask | null;
  onRefreshTasks?: () => void;
};

export function CtfSurface(props: CtfSurfaceProps) {
  const { task } = props;

  const [providerType, setProviderType] = useState<CtfProvider>("openrouter");
  const [selectedModelPreset, setSelectedModelPreset] = useState("deepseek/deepseek-chat");
  const [customModelText, setCustomModelText] = useState("");
  const [opsdModels, setOpsdModels] = useState<OpsdModelOption[]>([]);
  const [opsdModelsLoading, setOpsdModelsLoading] = useState(false);
  const [opsdSearch, setOpsdSearch] = useState("");
  const [opsdDropdownOpen, setOpsdDropdownOpen] = useState(false);
  const [maxSteps, setMaxSteps] = useState(50);

  const [isBuilding, setIsBuilding] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [steps, setSteps] = useState<CtfStep[]>([]);
  const [solvedFlag, setSolvedFlag] = useState<string | null>(null);
  const [isSolved, setIsSolved] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<"steps" | "raw" | "harbor">("steps");
  const [rawTrajectory, setRawTrajectory] = useState<any | null>(null);
  const [harborBusy, setHarborBusy] = useState(false);
  const [harborNotice, setHarborNotice] = useState<string | null>(null);

  const [exportDropdownOpen, setExportDropdownOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const opsdPickerRef = useRef<HTMLDivElement | null>(null);

  const stepsEndRef = useRef<HTMLDivElement | null>(null);

  const activeModel =
    providerType !== "haloop-trained" && selectedModelPreset === "custom" && customModelText.trim()
      ? customModelText.trim()
      : selectedModelPreset;

  const selectedOpsdModel = opsdModels.find((m) => m.id === selectedModelPreset) || null;
  const opsdInputDisplay = opsdDropdownOpen
    ? opsdSearch
    : selectedOpsdModel
      ? `${selectedOpsdModel.base_model} · ${selectedOpsdModel.profile} (${selectedOpsdModel.training_run_id.slice(-6)})`
      : selectedModelPreset || "";
  const opsdQuery = opsdSearch.trim().toLowerCase();
  const filteredOpsdModels = opsdModels.filter((m) =>
    !opsdQuery || `${m.base_model} ${m.profile} ${m.id}`.toLowerCase().includes(opsdQuery),
  );
  const customOpsdCandidate = normalizeOpsdModelInput(opsdSearch);

  useEffect(() => {
    if (!opsdDropdownOpen) return;
    function handleOpsdClickOutside(e: MouseEvent) {
      if (opsdPickerRef.current && !opsdPickerRef.current.contains(e.target as Node)) {
        setOpsdDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOpsdClickOutside);
    return () => document.removeEventListener("mousedown", handleOpsdClickOutside);
  }, [opsdDropdownOpen]);

  const refreshOpsdModels = async () => {
    const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
    if (!invoke) return;
    setOpsdModelsLoading(true);
    try {
      const models = (await invoke("ctfListOpsdModels")) as OpsdModelOption[];
      const list = Array.isArray(models) ? models : [];
      setOpsdModels(list);
      setSelectedModelPreset((prev) => {
        if (list.some((m) => m.id === prev) || normalizeOpsdModelInput(prev)) return prev;
        return list[0]?.id || "";
      });
    } catch (err: any) {
      setOpsdModels([]);
      setSelectedModelPreset((prev) => (normalizeOpsdModelInput(prev) ? prev : ""));
      setStatusMessage(`Could not load trained OPSD models: ${err?.message || String(err)}`);
    } finally {
      setOpsdModelsLoading(false);
    }
  };

  useEffect(() => {
    if (providerType !== "haloop-trained") return;
    void refreshOpsdModels();
  }, [providerType]);

  useEffect(() => {
    if (!task) return;
    setSteps([]);
    setSolvedFlag(null);
    setIsSolved(false);
    setRawTrajectory(null);
    setHarborNotice(null);
    setStatusMessage(null);

    const loadTrace = async () => {
      try {
        const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
        if (!invoke) return;
        const trace = await invoke("ctfGetTrace", task.id);
        if (trace) {
          setRawTrajectory(trace);
          if (Array.isArray(trace.steps)) {
            setSteps(trace.steps);
          }
          if (trace.judge?.accepted || trace.solved) {
            setIsSolved(true);
            setSolvedFlag(trace.judge?.submission || task.flag || "");
          }
        }
      } catch (err: any) {
        setStatusMessage(`Status: ${err?.message || String(err)}`);
      }
    };
    void loadTrace();

    const checkAndBuildImage = async () => {
      try {
        const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
        if (!invoke) return;
        const ready = await invoke("ctfCheckImage", task.id);
        if (!ready) {
          setIsBuilding(true);
          setStatusMessage(`Building Docker image for ${task.title}...`);
          try {
            await invoke("ctfBuildImage", task.id);
            setStatusMessage(`Image ready for ${task.title}.`);
            props.onRefreshTasks?.();
          } catch (buildErr: any) {
            setStatusMessage(`Image build failed: ${buildErr?.message || String(buildErr)}`);
          } finally {
            setIsBuilding(false);
          }
        }
      } catch {}
    };
    void checkAndBuildImage();

    const checkProvider = async () => {
      try {
        const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
        if (!invoke) return;
        const info = await invoke("ctfGetProviderInfo");
        if (info?.provider === "anthropic") {
          setProviderType("anthropic");
          setSelectedModelPreset((prev) => {
            if (prev.startsWith("claude-")) return prev;
            return "claude-3-7-sonnet-20250219";
          });
        } else {
          setProviderType("openrouter");
          setSelectedModelPreset((prev) => {
            if (prev.startsWith("claude-")) return "deepseek/deepseek-chat";
            return prev;
          });
        }
      } catch {}
    };
    void checkProvider();
  }, [task?.id]);

  const onRefreshTasksRef = useRef(props.onRefreshTasks);
  onRefreshTasksRef.current = props.onRefreshTasks;

  const applyRunResult = (res: any) => {
    setIsRunning(false);
    setIsStopping(false);
    if (res?.solved) {
      setIsSolved(true);
      setSolvedFlag(res.flag);
    }
    if (res?.trajectory) {
      setRawTrajectory(res.trajectory);
      const runLabel = res.trajectory.runName || res.trajectory.runId;
      const upload = res.trajectory.upload;
      if (upload?.status === "uploaded") {
        setHarborNotice(`Saved run ${runLabel} and uploaded ${upload.spansWritten} spans + ${upload.artifactsUploaded} artifacts to Haloop project ${upload.project}.`);
      } else if (upload?.status === "partial" || upload?.status === "failed") {
        setHarborNotice(`Saved run ${runLabel} locally. Haloop upload ${upload.status}; use Export → Upload to Haloop to retry.`);
      } else if (runLabel) {
        setHarborNotice(`Saved run ${runLabel} locally under ctf-traces/${runLabel}.`);
      }
    }
    onRefreshTasksRef.current?.();
  };

  useEffect(() => {
    const electron = (window as any).__OPENRIND_DESKTOP_ELECTRON__;
    if (!electron?.ctf) return;

    const unsubStep = electron.ctf.onStep?.((step: CtfStep) => {
      setSteps((prev) => [...prev, step]);
      stepsEndRef.current?.scrollIntoView({ behavior: "smooth" });
    });

    const unsubStatus = electron.ctf.onStatus?.((data: any) => {
      if (data?.message) setStatusMessage(data.message);
    });

    const unsubComplete = electron.ctf.onComplete?.((res: any) => {
      applyRunResult(res);
    });

    return () => {
      unsubStep?.();
      unsubStatus?.();
      unsubComplete?.();
    };
  }, []);

  useEffect(() => {
    const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
    if (!invoke) return;
    let cancelled = false;

    const syncStatus = async () => {
      try {
        const status = await invoke("ctfGetRunStatus");
        if (cancelled || !status) return;
        if (status.running) {
          setIsRunning(true);
          setIsStopping(Boolean(status.stopping));
          if (status.message) setStatusMessage(status.message);
        } else {
          setIsRunning(false);
          setIsStopping(false);
        }
      } catch {}
    };

    void syncStatus();
    const interval = isRunning ? window.setInterval(syncStatus, 2000) : null;
    return () => {
      cancelled = true;
      if (interval !== null) window.clearInterval(interval);
    };
  }, [isRunning]);

  const handleProviderChange = (next: CtfProvider) => {
    setProviderType(next);
    if (next === "anthropic") {
      setSelectedModelPreset("claude-3-7-sonnet-20250219");
    } else if (next === "haloop-trained") {
      setSelectedModelPreset(opsdModels[0]?.id || "");
    } else {
      setSelectedModelPreset("deepseek/deepseek-chat");
    }
  };

  const handleRunTask = async () => {
    if (!task || isRunning) return;
    if (providerType === "haloop-trained" && !activeModel) {
      setStatusMessage("No trained OPSD models found on the collector. Complete an OPSD training run first, then click Refresh.");
      return;
    }
    setIsRunning(true);
    setIsStopping(false);
    setSteps([]);
    setSolvedFlag(null);
    setIsSolved(false);
    setHarborNotice(null);
    setStatusMessage("Initializing challenge container...");

    try {
      const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
      if (!invoke) throw new Error("Desktop bridge unavailable");

      const result = await invoke("ctfRunTask", {
        taskId: task.id,
        model: activeModel,
        maxSteps,
        provider: providerType,
      });
      applyRunResult(result);
    } catch (err: any) {
      setStatusMessage(`Error: ${err?.message || String(err)}`);
      setIsRunning(false);
      setIsStopping(false);
    }
  };

  const handleStopTask = async () => {
    if (!isRunning || isStopping) return;
    setIsStopping(true);
    setStatusMessage("Stopping agent and saving traces...");
    try {
      const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
      if (invoke) await invoke("ctfStopTask");
    } catch {
      setIsStopping(false);
    }
  };

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportDropdownOpen(false);
      }
    }
    if (exportDropdownOpen) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [exportDropdownOpen]);

  const handleExportHarbor = async () => {
    if (!task) return;
    setHarborBusy(true);
    setHarborNotice(null);
    try {
      const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
      if (!invoke) throw new Error("Desktop bridge unavailable");
      const res = await invoke("ctfExportHarbor", { taskId: task.id });
      if (res && !res.canceled && res.path) {
        setHarborNotice(`Saved Harbor task archive to ${res.path}`);
      }
    } catch (err: any) {
      alert(`Export failed: ${err?.message || String(err)}`);
    } finally {
      setHarborBusy(false);
    }
  };

  const handleExportTracePack = async () => {
    if (!task) return;
    setExportDropdownOpen(false);
    setExportBusy(true);
    setHarborNotice(null);
    try {
      const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
      if (!invoke) throw new Error("Desktop bridge unavailable");
      const res = await invoke("ctfExportTracePack", { taskId: task.id });
      if (res && !res.canceled && res.path) {
        setHarborNotice(`Saved TracePack archive to ${res.path}`);
      }
    } catch (err: any) {
      alert(`TracePack export failed: ${err?.message || String(err)}`);
    } finally {
      setExportBusy(false);
    }
  };

  const handleUploadToHaloop = async () => {
    if (!task) return;
    setExportDropdownOpen(false);
    setExportBusy(true);
    setHarborNotice(null);
    try {
      const invoke = (window as any).__OPENRIND_DESKTOP_ELECTRON__?.invokeDesktop;
      if (!invoke) throw new Error("Desktop bridge unavailable");
      const receipt = await invoke("ctfUploadTrace", { taskId: task.id });
      setRawTrajectory((prev: any) => (prev ? { ...prev, upload: receipt } : prev));
      setHarborNotice(
        receipt.problems?.length
          ? `Uploaded to Haloop project ${receipt.project} with ${receipt.problems.length} warning(s).`
          : `Uploaded ${receipt.spansWritten} spans + ${receipt.artifactsUploaded} artifacts to Haloop project ${receipt.project}.`
      );
    } catch (err: any) {
      alert(`Haloop upload failed: ${err?.message || String(err)}`);
    } finally {
      setExportBusy(false);
    }
  };

  if (!task) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-8 text-center text-dls-secondary bg-dls-surface">
        <div className="text-sm font-medium text-dls-text">No challenge selected</div>
        <div className="mt-1 text-xs text-gray-10">Select a challenge from the sidebar to inspect and run.</div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-dls-surface text-dls-text">
      {/* Top Header */}
      <header className="z-10 flex shrink-0 items-center justify-between border-b border-dls-border px-5 py-3 bg-dls-surface">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-[15px] font-semibold text-gray-12">
              {task.title}
            </h1>
            <span className="rounded bg-gray-3 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-gray-10">
              {task.category || "web"}
            </span>
            {isSolved ? (
              <span className="rounded-full bg-emerald-9/15 px-2 py-0.5 text-[11px] font-medium text-emerald-11">
                Solved
              </span>
            ) : null}
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 shrink-0">
          {/* Provider + Model Selector */}
          <div className="flex items-center gap-1">
            <select
              className="h-8 rounded-lg border border-dls-border bg-dls-hover px-2 text-[12px] text-gray-12 focus:outline-none"
              value={providerType}
              onChange={(e) => handleProviderChange(e.target.value as CtfProvider)}
              disabled={isRunning}
              title="Inference provider"
            >
              <option value="openrouter">OpenRouter</option>
              <option value="anthropic">Anthropic</option>
              <option value="haloop-trained">Haloop Trained (OPSD)</option>
            </select>
            {providerType === "haloop-trained" ? (
              <div className="relative" ref={opsdPickerRef}>
                <input
                  type="text"
                  role="combobox"
                  aria-expanded={opsdDropdownOpen}
                  aria-label="Search or enter trained OPSD model ID"
                  placeholder={opsdModelsLoading ? "Loading trained models..." : "Search or paste opsd/opsd_train_..."}
                  value={opsdInputDisplay}
                  onFocus={(e) => {
                    setOpsdSearch("");
                    setOpsdDropdownOpen(true);
                    e.target.select();
                  }}
                  onChange={(e) => {
                    setOpsdSearch(e.target.value);
                    setOpsdDropdownOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (customOpsdCandidate) {
                        setSelectedModelPreset(customOpsdCandidate);
                        setOpsdDropdownOpen(false);
                      } else if (filteredOpsdModels.length > 0) {
                        setSelectedModelPreset(filteredOpsdModels[0].id);
                        setOpsdDropdownOpen(false);
                      }
                    } else if (e.key === "Escape") {
                      setOpsdDropdownOpen(false);
                    }
                  }}
                  disabled={isRunning}
                  className="h-8 w-80 rounded-lg border border-dls-border bg-dls-hover px-2.5 text-[12px] text-gray-12 focus:outline-none"
                />
                {opsdDropdownOpen ? (
                  <div className="absolute left-0 top-full mt-1.5 w-[26rem] max-h-80 overflow-y-auto rounded-[14px] border border-dls-border bg-dls-surface p-1.5 shadow-[var(--dls-shell-shadow)] z-50 text-[12px]">
                    {customOpsdCandidate ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedModelPreset(customOpsdCandidate);
                          setOpsdDropdownOpen(false);
                        }}
                        className="w-full rounded-[10px] p-2 text-left hover:bg-dls-hover transition-colors border-b border-dls-border/60 mb-1"
                      >
                        <div className="text-[11px] font-medium text-indigo-11">Use custom OPSD model</div>
                        <div className="font-mono text-[11px] text-dls-text break-all">{customOpsdCandidate}</div>
                      </button>
                    ) : null}
                    {filteredOpsdModels.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSelectedModelPreset(m.id);
                          setOpsdDropdownOpen(false);
                        }}
                        className={`w-full rounded-[10px] p-2 text-left hover:bg-dls-hover transition-colors ${
                          m.id === selectedModelPreset ? "bg-dls-hover" : ""
                        }`}
                      >
                        <div className="font-medium text-dls-text">{m.base_model} · {m.profile}</div>
                        <div className="font-mono text-[10px] text-dls-secondary break-all">{m.id}</div>
                      </button>
                    ))}
                    {filteredOpsdModels.length === 0 && !customOpsdCandidate ? (
                      <div className="px-2.5 py-2 text-[11px] text-dls-secondary leading-relaxed">
                        {opsdModelsLoading
                          ? "Loading trained models..."
                          : "No matching models. Paste a full opsd/opsd_train_<32-hex> ID (or bare opsd_train_<32-hex>) and press Enter to use it directly."}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : (
              <select
                className="h-8 max-w-64 rounded-lg border border-dls-border bg-dls-hover px-2 text-[12px] text-gray-12 focus:outline-none"
                value={selectedModelPreset}
                onChange={(e) => setSelectedModelPreset(e.target.value)}
                disabled={isRunning}
              >
                {(providerType === "anthropic" ? ANTHROPIC_PRESETS : OPENROUTER_PRESETS).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            )}
            {providerType !== "haloop-trained" && selectedModelPreset === "custom" ? (
              <input
                type="text"
                placeholder="Model ID..."
                value={customModelText}
                onChange={(e) => setCustomModelText(e.target.value)}
                disabled={isRunning}
                className="h-8 w-36 rounded-lg border border-dls-border bg-dls-hover px-2 text-[12px] text-gray-12 focus:outline-none"
              />
            ) : null}
          </div>

          {/* Steps */}
          <div className="flex items-center gap-1 text-[12px] text-gray-10">
            <span>Steps:</span>
            <input
              type="number"
              min={5}
              max={100}
              value={maxSteps}
              onChange={(e) => setMaxSteps(Number(e.target.value) || 50)}
              disabled={isRunning}
              className="h-8 w-12 rounded-lg border border-dls-border bg-dls-hover text-center text-[12px] text-gray-12 focus:outline-none"
            />
          </div>

          {/* Run Action */}
          {isRunning ? (
            <button
              type="button"
              onClick={handleStopTask}
              disabled={isStopping}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-red-9 px-3 text-[12px] font-medium text-white transition-colors hover:bg-red-10 disabled:cursor-wait disabled:opacity-80"
            >
              {isStopping ? <Loader2 size={12} className="animate-spin" /> : <Square size={12} fill="currentColor" />}
              <span>{isStopping ? "Stopping..." : "Stop"}</span>
            </button>
          ) : isBuilding ? (
            <button
              type="button"
              disabled
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-amber-9/80 px-3.5 text-[12px] font-medium text-white shadow-sm cursor-wait"
            >
              <Loader2 size={12} className="animate-spin" />
              <span>Building Image...</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleRunTask}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-indigo-9 px-3.5 text-[12px] font-medium text-white shadow-sm transition-colors hover:bg-indigo-10"
            >
              <Play size={12} fill="currentColor" />
              <span>Run Agent</span>
            </button>
          )}

          {/* Unified Export Dropdown */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              onClick={() => setExportDropdownOpen((prev) => !prev)}
              disabled={exportBusy || harborBusy || (!isSolved && steps.length === 0)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-dls-border bg-dls-hover px-3 text-[12px] font-medium text-gray-11 transition-colors hover:bg-gray-3 hover:text-gray-12 disabled:opacity-40"
            >
              {exportBusy || harborBusy ? <Loader2 size={12} className="animate-spin" /> : null}
              <span>Export</span>
              <ChevronDown size={12} className="text-gray-10" />
            </button>

            {exportDropdownOpen ? (
              <div className="absolute right-0 top-full mt-1.5 w-72 rounded-[16px] border border-dls-border bg-dls-surface p-1.5 shadow-[var(--dls-shell-shadow)] z-50 text-[12px] animate-in fade-in zoom-in-95 duration-100">
                <div className="px-2.5 py-1.5 text-[11px] text-dls-secondary border-b border-dls-border/60 mb-1">
                  Latest run: <span className="font-mono text-dls-text">{rawTrajectory?.runName || rawTrajectory?.runId || "none recorded"}</span>
                </div>

                <button
                  type="button"
                  onClick={handleExportTracePack}
                  className="w-full flex items-start gap-2.5 rounded-[10px] p-2 text-left hover:bg-dls-hover transition-colors text-dls-text"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-dls-border bg-dls-hover text-indigo-11">
                    <Archive size={14} />
                  </div>
                  <div>
                    <div className="font-medium text-dls-text">TracePack (.zip)</div>
                    <div className="text-[11px] text-dls-secondary leading-tight mt-0.5">Structured execution archive with OTLP spans, artifacts, and local export receipt</div>
                  </div>
                </button>

                <div className="my-1 border-t border-dls-border/60" />

                <button
                  type="button"
                  disabled={!isSolved}
                  onClick={() => {
                    setExportDropdownOpen(false);
                    void handleExportHarbor();
                  }}
                  className="w-full flex items-start gap-2.5 rounded-[10px] p-2 text-left hover:bg-dls-hover transition-colors text-dls-text disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-dls-border bg-dls-hover text-emerald-11">
                    <Anchor size={14} />
                  </div>
                  <div>
                    <div className="font-medium text-dls-text">Harbor Task (.zip)</div>
                    <div className="text-[11px] text-dls-secondary leading-tight mt-0.5">
                      {isSolved
                        ? "Benchmark evaluation task package"
                        : "Requires a judge-verified solved run before exporting a benchmark"}
                    </div>
                  </div>
                </button>

                <div className="my-1 border-t border-dls-border/60" />

                <button
                  type="button"
                  disabled={!rawTrajectory}
                  onClick={() => void handleUploadToHaloop()}
                  className="w-full flex items-start gap-2.5 rounded-[10px] p-2 text-left hover:bg-dls-hover transition-colors text-dls-text disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-dls-border bg-dls-hover text-sky-11">
                    <UploadCloud size={14} />
                  </div>
                  <div>
                    <div className="font-medium text-dls-text">Upload to Haloop</div>
                    <div className="text-[11px] text-dls-secondary leading-tight mt-0.5">
                      {rawTrajectory?.upload?.status === "uploaded"
                        ? `Uploaded to project ${rawTrajectory.upload.project} (click to re-upload)`
                        : "Push traces, spans, and screenshots to w8-haloop"}
                    </div>
                  </div>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {providerType === "haloop-trained" ? (
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-dls-border bg-dls-hover/20 px-5 py-2">
          <div className="text-[11px] text-gray-10">
            Runs completed OPSD checkpoints served by your w8-haloop collector using the existing HALOOP_GATEWAY_URL and ADMIN_TOKEN in Settings → Environment.
          </div>
          <button
            type="button"
            onClick={() => void refreshOpsdModels()}
            disabled={isRunning || opsdModelsLoading}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-dls-border bg-dls-surface px-2.5 text-[11px] font-medium text-gray-11 hover:bg-dls-hover disabled:opacity-50"
          >
            {opsdModelsLoading ? <Loader2 size={11} className="animate-spin" /> : null}
            <span>Refresh models</span>
          </button>
        </div>
      ) : null}

      {/* Main Surface */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-6 py-4 space-y-4">
        {/* Description */}
        <div className="rounded-xl border border-dls-border bg-dls-hover/30 p-3.5">
          <div className="text-[11px] font-medium text-gray-10 mb-1">
            Description
          </div>
          <div className="text-[13px] leading-relaxed text-gray-12">
            {task.description || "No description provided."}
          </div>
        </div>

        {/* Status / Notices */}
        {statusMessage ? (
          <div className="flex items-center gap-2 rounded-lg border border-dls-border bg-dls-hover px-3 py-2 text-[12px] text-gray-11">
            {isRunning ? <Loader2 size={13} className="animate-spin shrink-0 text-gray-10" /> : null}
            <span>{statusMessage}</span>
          </div>
        ) : null}

        {harborNotice ? (
          <div className="rounded-lg border border-dls-border bg-dls-hover px-3 py-2 text-[12px] text-gray-11">
            {harborNotice}
          </div>
        ) : null}

        {/* View Tabs */}
        <div className="flex items-center justify-between border-b border-dls-border pt-1 pb-2">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActiveTab("steps")}
              className={`text-[12px] font-medium pb-1 transition-colors ${
                activeTab === "steps"
                  ? "text-gray-12 border-b-2 border-gray-12"
                  : "text-gray-10 hover:text-gray-12"
              }`}
            >
              Execution Steps ({steps.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("raw")}
              className={`text-[12px] font-medium pb-1 transition-colors ${
                activeTab === "raw"
                  ? "text-gray-12 border-b-2 border-gray-12"
                  : "text-gray-10 hover:text-gray-12"
              }`}
            >
              Raw Trajectory JSON
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("harbor")}
              className={`text-[12px] font-medium pb-1 transition-colors ${
                activeTab === "harbor"
                  ? "text-gray-12 border-b-2 border-gray-12"
                  : "text-gray-10 hover:text-gray-12"
              }`}
            >
              Harbor Specification
            </button>
          </div>

          {steps.length > 0 ? (
            <span className="text-[11px] text-gray-10">
              {steps.length} turns
            </span>
          ) : null}
        </div>

        {/* Content */}
        {activeTab === "steps" ? (
          <div className="space-y-2.5 pb-8">
            {steps.length === 0 ? (
              <div className="py-12 text-center text-[12px] text-gray-10">
                No execution steps yet. Click <strong>Run Agent</strong> to begin solving.
              </div>
            ) : (
              steps.map((s, idx) => (
                <div
                  key={s.number || idx}
                  className="rounded-xl border border-dls-border bg-dls-surface p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-gray-10">
                        Turn {String(s.number || idx + 1).padStart(2, "0")}
                      </span>
                      <span className="rounded bg-gray-3 px-1.5 py-0.5 text-gray-11 font-mono text-[10px]">
                        {s.tool}
                      </span>
                      {s.action?.action ? (
                        <span className="font-mono text-gray-10 text-[11px]">
                          {s.action.action}
                          {s.action.value ? ` (${s.action.value.slice(0, 40)})` : ""}
                        </span>
                      ) : null}
                      {s.tool === "submit" && s.action?.flag ? (
                        <span className="font-mono text-emerald-11 text-[11px]">
                          submit flag="{s.action.flag}"
                        </span>
                      ) : null}
                    </div>

                    {s.durationMs ? (
                      <span className="font-mono text-gray-10 text-[11px]">
                        {(s.durationMs / 1000).toFixed(1)}s
                      </span>
                    ) : null}
                  </div>

                  {s.thought ? (
                    <div className="text-[12px] text-gray-11 leading-relaxed">
                      {s.thought}
                    </div>
                  ) : null}

                  {s.observation ? (
                    <div className="mt-1">
                      <pre className="max-h-40 overflow-y-auto rounded-lg border border-dls-border bg-dls-hover/40 p-2.5 font-mono text-[11px] leading-relaxed text-gray-12 whitespace-pre-wrap break-all">
                        {typeof s.observation === "string"
                          ? s.observation
                          : JSON.stringify(s.observation, null, 2)}
                      </pre>
                    </div>
                  ) : null}
                </div>
              ))
            )}
            <div ref={stepsEndRef} />
          </div>
        ) : activeTab === "raw" ? (
          <div className="rounded-xl border border-dls-border bg-dls-hover/40 p-3">
            <pre className="max-h-125 overflow-auto font-mono text-[11px] leading-relaxed text-gray-12">
              {rawTrajectory
                ? JSON.stringify(rawTrajectory, null, 2)
                : "No trajectory data recorded yet."}
            </pre>
          </div>
        ) : (
          <div className="rounded-xl border border-dls-border bg-dls-hover/30 p-4 space-y-3">
            <div className="text-[13px] font-medium text-gray-12">
              Harbor v1.4 Evaluation Task
            </div>
            <p className="text-[12px] text-gray-10 leading-relaxed">
              Generates an isolated Harbor task package with task.toml, instruction.md, Dockerfile, test.sh reward verifier, solve.sh oracle solution, and ATIF v1.8 trajectory.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={handleExportHarbor}
                disabled={harborBusy || !isSolved}
                title={isSolved ? "Export Harbor task package" : "Run the agent until the judge accepts the flag before exporting a Harbor task."}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-dls-border bg-dls-hover px-3 text-[12px] font-medium text-gray-12 hover:bg-gray-3 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {harborBusy ? <Loader2 size={12} className="animate-spin" /> : null}
                <span>{isSolved ? "Download Harbor Package (.zip)" : "Solve Challenge to Export Harbor Package"}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
