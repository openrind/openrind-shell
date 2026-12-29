/** @jsxImportSource react */
import { useState } from "react";
import { Loader2, Monitor, Play, X } from "lucide-react";
import { Button } from "../../design-system/button";
import { TextInput } from "../../design-system/text-input";

export type DemonstrationModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onStart: (opts: { taskTitle: string; scrubPii: boolean; captureIntervalMs: number; trainingConsent: boolean }) => Promise<void>;
};

function PreferenceToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-5 py-3">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-dls-text">{label}</div>
        <div className="mt-0.5 text-xs leading-5 text-dls-secondary">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-[rgba(var(--dls-accent-rgb),0.2)] ${
          checked ? "bg-dls-accent" : "bg-gray-6"
        }`}
      >
        <span
          className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${
            checked ? "translate-x-5" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}

export function DemonstrationModal({ isOpen, onClose, onStart }: DemonstrationModalProps) {
  const [taskTitle, setTaskTitle] = useState("");
  const [scrubPii, setScrubPii] = useState(true);
  const [trainingConsent, setTrainingConsent] = useState(false);
  const [intervalSec, setIntervalSec] = useState("1.5");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleStart = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!taskTitle.trim()) {
      setError("Enter a task title.");
      return;
    }
    setError(null);
    setLoading(true);
    try {
      await onStart({
        taskTitle: taskTitle.trim(),
        scrubPii,
        captureIntervalMs: Math.round(parseFloat(intervalSec) * 1000) || 1500,
        trainingConsent,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gray-1/70 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="record-task-title"
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-gray-6/70 bg-gray-2 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-dls-border px-5 py-4">
          <div className="flex items-center gap-3">
            <Monitor className="h-5 w-5 shrink-0 text-dls-secondary" />
            <div>
              <h2 id="record-task-title" className="text-base font-semibold text-dls-text">Record a task</h2>
              <p className="mt-0.5 text-xs text-dls-secondary">Capture your screen and actions as a task demonstration.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            aria-label="Close recording setup"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-dls-secondary transition-colors hover:bg-dls-hover hover:text-dls-text disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleStart}>
          <div className="space-y-5 px-5 py-5">
            <TextInput
              label="Task title"
              type="text"
              required
              autoFocus
              value={taskTitle}
              onChange={(event) => setTaskTitle(event.target.value)}
              placeholder="What are you going to do?"
            />

            <div className="divide-y divide-dls-border border-y border-dls-border">
              <PreferenceToggle
                label="Remove private information"
                description="Redact API keys, tokens, and email addresses."
                checked={scrubPii}
                onChange={setScrubPii}
              />
              <PreferenceToggle
                label="Allow use for model training"
                description="Leave off to record a training opt-out for this session."
                checked={trainingConsent}
                onChange={setTrainingConsent}
              />
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <label htmlFor="record-interval" className="text-[13px] font-medium text-dls-text">Snapshot interval</label>
                <p className="mt-0.5 text-xs text-dls-secondary">Duplicate static frames are skipped.</p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="record-interval"
                  type="number"
                  step="0.5"
                  min="0.5"
                  max="5"
                  value={intervalSec}
                  onChange={(event) => setIntervalSec(event.target.value)}
                  className="h-9 w-20 rounded-lg border border-dls-border bg-dls-surface px-2 text-center font-mono text-xs text-dls-text focus:outline-none focus:ring-2 focus:ring-[rgba(var(--dls-accent-rgb),0.2)]"
                />
                <span className="text-xs text-dls-secondary">seconds</span>
              </div>
            </div>

            <p className="text-xs leading-5 text-dls-secondary">
              The app minimizes during capture. Use the floating controls to pause or finish.
            </p>

            {error ? (
              <div role="alert" className="rounded-xl border border-red-7/30 bg-red-1/40 px-3 py-2 text-xs text-red-11">
                {error}
              </div>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-dls-border bg-dls-hover/20 px-5 py-4">
            <Button type="button" variant="ghost" onClick={onClose} disabled={loading}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
              {loading ? "Starting…" : "Start recording"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
