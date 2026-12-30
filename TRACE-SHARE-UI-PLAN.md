# Trace Share UI/UX Plan

Date: 2026-12-26
Status: approved, in implementation
Scope: Openrind Desktop (`openrind-desktop`) + `openrind-shell traces` backend
Reference: commontraces.org upload flow ([skill.md](https://commontraces.org/skill.md))

---

## 1. Goal

Let users discover agent sessions from any supported agent (Claude Code, Codex,
Kimi Code, etc.), clean them on-device, review them, and publish them as
public-domain (CC0) traces — without leaving the Desktop app.

Design source: the commontraces upload CLI. The UI must keep its three hard
rules:

1. **Redaction happens on the user's machine. Nothing leaves the device before review.**
2. **Explicit consent before anything is published.** A published trace is public domain and cannot be recalled.
3. **The user can always skip.** Any session can be left out at any step.

---

## 2. UI cleanups (do these first)

### 2.1 Remove the File / Edit / View / Window / Help menu bar

The menu is built natively in Electron:

- `openrind-desktop/apps/desktop/electron/main.mjs` — `buildApplicationMenu()`

Change: on Windows/Linux set `Menu.setApplicationMenu(null)`. On macOS keep a
minimal menu (appMenu + editMenu roles only) because macOS needs the Edit menu
for clipboard shortcuts. Copy/paste/cut/select-all keep working on
Windows/Linux without a menu — Chromium handles them in text fields.

DevTools: with no View menu there is no Toggle DevTools item. Register an
`F12` global accelerator manually when devtools are enabled
(`!app.isPackaged || process.env.OPENRIND_DESKTOP_DEVTOOLS === "1"`).

The window controls (minimize/maximize/close) are frame controls, not menu
items. They stay.

### 2.2 Remove the Revert / Redo buttons in the chat header

- `openrind-desktop/apps/app/src/react-app/domains/session/chat/session-page.tsx` — the `props.history ? (<>…</>)` block renders both buttons.

The prop passed at `shell/session-route.tsx` is already a non-functional stub
(`canRedo: false`, `onUndo: () => {}`), so removing the buttons loses nothing.

Change: delete the block and the plumbing:

- `history` prop and `SessionPageHistoryControls` in `session-page.tsx`, plus the `Undo2`/`Redo2` imports.
- The `history={{ … }}` stub in `shell/session-route.tsx`.
- i18n keys used only by the buttons: `session.undo_title`, `session.undo_label`, `session.revert_label`, `session.redo_title`, `session.redo_aria_label`, `session.redo_label` — in every locale file. (The `failed_to_undo` / `nothing_to_redo` family stays; other code paths still use it.)

---

## 3. Where the upload option lives

### 3.1 Status bar, next to "Record Task"

Add a **"Share Traces"** button in `status-bar.tsx` (right side, before Record
Task), same size and style, with an `UploadCloud` icon (lucide). It navigates
to a new full-view route, `/traces` — the same way the settings gear navigates
to `/settings/*`.

```
Openrind Desktop Ready · Ready for new tasks        [⬆ Share Traces] [⏺ Record Task] [⚙]
```

Why here:

- **Same mental model as Record Task.** Record Task contributes screen
  demonstrations to a dataset. Share Traces contributes agent sessions to a
  dataset. They are siblings and sit together.
- **It is app-global, not session-scoped.** The scan covers every agent and
  every sandbox, not just the open session. The status bar is the app's global
  action zone. The top navbar is session-scoped and is hidden entirely when
  the sandbox terminal surface override is showing.
- **Discoverability.** A primary data-contribution feature cannot live in
  Settings.

### 3.2 The view itself: a full panel, not a popup

Per the adopted suggestion: the flow renders inside the main window area, like
the Settings view does — not as a centered modal.

- Route: `/traces`, sibling of `/settings/*`.
- Header: "Share Traces" title on the left, an **✕ close button top-right**
  that navigates back to `/session` — exactly like the settings shell's close.
- No left settings tab rail; the view owns its whole content width.
- **Responsive:** content in a `max-w-5xl` centered column; the select step
  uses one full-width list on narrow windows and a two-pane layout
  (list + preview) from `lg` up; all grids collapse to a single column on
  small widths; the status bar button keeps icon+label down to small sizes.

### 3.3 Rejected options

- **Settings page**: buries the feature. Consent flows need visible entry.
- **New sidebar tab next to "CTF Agent" / "Sandboxes"**: the upload flow is a
  task, not a place. A tab implies a persistent view; this flow is transient.
  Revisit only if we later add a "my published traces" manager.
- **Modal/popup**: competes with the session view, breaks on small window
  sizes, and cannot show long session lists + previews comfortably.

---

## 4. The flow, screen by screen

Follows the Settings full-view pattern: one step visible at a time inside the
panel, back/close available until publish starts.

### Step 0 — Entry

User clicks **Share Traces**. The `/traces` view opens with an intro panel and
a primary action.

```
┌──────────────────────────────────────────────────────────────┐
│  Share Traces                                           ✕    │
│                                                              │
│  Contribute cleaned agent sessions to the public trace       │
│  dataset. Redaction happens on this device. Published        │
│  traces are public domain (CC0) and cannot be recalled.      │
│                                                              │
│              [ Scan for sessions ]                           │
│                                                              │
│  No account or login is needed. Scanning and cleaning are    │
│  local. Uploading requires a collector URL, configured in    │
│  Settings → Environment or the HALOOP_COLLECTOR_URL env var; │
│  if none is set, you can still scan and clean — publishing   │
│  will explain what is missing.                               │
└──────────────────────────────────────────────────────────────┘
```

No login, ever (review decision): the app is open-source, the dataset accepts
contributions without identity, and anonymous publish covers the rest. The
only hard requirement is the collector endpoint at publish time.

### Step 1 — Scan

After pressing **Scan for sessions**, the view shows a progress line while the
backend (`openrind-shell traces scan --json`) searches known session stores.

**What it scans (review decision — no whole-disk search):** only fixed,
known agent session stores under the user home directory, with bounded
recursion depth:

| Agent | Location scanned |
|---|---|
| Claude Code | `~/.claude/projects/**/*.jsonl` |
| Codex | `~/.codex/sessions/**/*.jsonl` |
| Kimi Code | `~/.kimi-code/sessions/**/agents/main/wire.jsonl` (conversation records only — wire bookkeeping like `usage.record`/`profile.bind` is skipped) |
| OpenCode | `~/.local/share/opencode/` (and `%LOCALAPPDATA%/opencode` on Windows) |
| Extra roots | `OPENRIND_TRACES_EXTRA_ROOTS` (semicolon-separated) — covers sandbox `claude-home` volume mounts when Desktop configures them |

**Credential safety (hard rule):** files or directories whose names look like
credential stores — `oauth_creds.json`, `credentials/`, anything matching
`oauth|credential|token|secret|apikey|password|...` — are never read or listed,
in any store including extra roots. Each agent store also points at its
session subtree only (e.g. Kimi's `sessions/`, never `~/.kimi-code/credentials/`).
Gemini CLI is intentionally not a default store: its home mixes session files
with OAuth credentials, so it stays out until it gets a dedicated safe subtree.

It never walks arbitrary drives (no full "C:" scan). These stores hold
thousands of small files at most, so a scan completes in **under a few
seconds** (measured: 109 sessions across Claude + Kimi in ~4.4 s); the UI
shows the elapsed time after it finishes.

The result is data-driven: the backend returns `{ agent, sessions[] }` and the
UI renders agent badges. An unknown agent with a discovered store shows a
generic badge.

### Step 2 — Select

Scan results render grouped by **agent → project folder** (mirrors
`commontraces list --by-folder`):

```
┌──────────────────────────────────────────────────────────────┐
│  Share Traces — select sessions                         ✕    │
│  Found 38 sessions across 3 agents in 1.8 s.                 │
│  ┌───────────────────────────────────┬─────────────────────┐ │
│  │ 🔍 [filter…                   ]   │  Preview            │ │
│  │                                   │  fix fuse mount …   │ │
│  │ ◻ Claude Code — work/openeral(12) │  ───────────────    │ │
│  │   ◽ 12-21 fix fuse mount 84 msg   │  You: fix the fuse  │ │
│  │   ◽ 12-20 browser pod test 41 msg │  mount failure…     │ │
│  │ ◼ Codex — work/stringcost (8)     │                     │ │
│  │   ◾ 12-19 migrate billing 120 msg │                     │ │
│  │ ◻ Kimi Code — personal/notes (3)  │                     │ │
│  │     ↑ unchecked: personal folder  │                     │ │
│  │                                   │                     │ │
│  │ Right-click folder → Exclude      │                     │ │
│  │ (never listed again)              │                     │ │
│  └───────────────────────────────────┴─────────────────────┘ │
│  8 selected · est. 3 min to clean                            │
│                                    [ Cancel ] [ Clean selected → ] │
└──────────────────────────────────────────────────────────────┘
```

Behavior:

- Pre-check recommendations: folders that look personal or like employer work
  start **unchecked**, with the reason shown. The exclusion list is honored —
  excluded folders never appear.
- Each row shows: first user message (truncated), date, message count, token
  estimate (cross-checked against gateway metering where available).
- Each row has an **Inspect** button: a right-hand pane reads the transcript
  locally and shows it line by line (role badges, scrollable), with a
  **Cleaning preview** toggle that runs the redaction rules and shows the
  cleaned result with `[KIND_n]` placeholders highlighted — so the user can
  verify what cleaning does before selecting anything. Nothing is uploaded in
  this step.
- **Confirm action:** **Clean selected**. No upload happens here.

### Step 3 — Clean (on-device)

The view switches to a progress list while the backend runs
`openrind-shell traces prep` per session (sequentially; the view updates as
each finishes):

```
Cleaning on this device — nothing is uploaded yet.

Claude Code  work/openeral
  ✓ fix fuse mount …        14 placeholders, 0 secrets flagged
  ⠿ browser pod test …      scanning…
Codex  work/stringcost
  … queued
```

Cleaning pipeline per session (same as the commontraces CLI):

1. Pattern rules: keys, tokens, emails, phones, public IPs, local username → placeholders like `[EMAIL_1]`.
2. Secret scan; flagged values replaced, unreplaceable matches block upload and name the lines. (Uses gitleaks when the commontraces CLI is installed; built-in rules always run.)
3. Optional local privacy model (~300 MB, one-time install): names and addresses it is sure of are replaced; unsure items are kept but listed for review.

User can **Cancel**; partial output is discarded.

### Step 4 — Review

Per session, a review pane:

```
┌──────────────────────────────────────────────────────────────┐
│  Review — 1 of 8                                        ✕    │
│  ◼ fix fuse mount … (cleaned)                                │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ Replaced: [EMAIL_1] ×2  [API_KEY_1] ×1  10.0.0.x ×3    │  │
│  │ ⚠ Unsure — kept in text, click to redact:              │  │
│  │   · "Dinesh Kumar" (line 212)        [Redact]          │  │
│  │   · "sandbox-ad3ff350" (line 98)     [Redact]          │  │
│  │                                                        │  │
│  │ Redact manually: [ exact text … ]  [ Add ]             │  │
│  │                                                        │  │
│  │ Attached images: 2 — [view] (delete to exclude)        │  │
│  └────────────────────────────────────────────────────────┘  │
│  [ Skip session ]                        [ ← Back ] [ Approve → ] │
└──────────────────────────────────────────────────────────────┘
```

- **Approve** confirms the session for publishing. **Skip** leaves it out
  without penalty. **Redact** inserts a numbered placeholder everywhere the
  exact text appears, then returns to this pane.
- Secret-blocked sessions show the named lines here with instructions to
  redact each value; they cannot be approved until clean.

### Step 5 — Metadata and consent

After all reviews, a final list with pre-filled metadata:

```
┌──────────────────────────────────────────────────────────────┐
│  Ready to publish — 6 of 8 sessions approved            ✕    │
│  Project name: [openeral                              ]      │
│  Public traces join this Cockpit project.                    │
│  ┌────────────────────────────────────────────────────────┐  │
│  │ ◼ fix fuse mount …                                     │  │
│  │   Title:  [Fix FUSE mount failing after lease loss]    │  │
│  └────────────────────────────────────────────────────────┘  │
│  ○ Publish anonymously (no account recorded; can't delete    │
│    afterwards)                                               │
│                                                              │
│  ☐ I understand these traces become PUBLIC DOMAIN (CC0)      │
│    and cannot be recalled once downloaded.                   │
│                                                              │
│  [ Save drafts only ]                [ Publish 6 traces ]    │
└──────────────────────────────────────────────────────────────┘
```

- One project name applies to the whole batch. It defaults to the common
  session-folder name, or `shared-traces` for a mixed batch, and follows the CTF
  task slug format: lowercase letters, digits, `_`, and `-`, limited to 64
  characters. The title is pre-filled from each session and must stay free of
  private names. Outcome and notes are not requested in this w8-haloop flow;
  uploads use the collector's `unknown` outcome and empty notes defaults.
- **Two confirm actions, deliberately different:**
  - **Save drafts only** — uploads as private drafts (visible only to the
    user, auto-deleted in 7 days). For "let me check them on the site first".
  - **Publish N traces** — the final action. Disabled until the consent
    checkbox is ticked.

### Step 6 — Upload progress

```
Publishing… · no fixed time limit
✓ fix fuse mount …       /t/abc123
⠿ browser pod test…      42/112 spans · 70 left · 18s elapsed · ~25s remaining
○ migrate billing…       Waiting…
```

Each row has a byte-throughput-based progress bar. The backend reports shared
trace storage, span preparation, every confirmed batch, retries, and completion.
Electron does not impose an upload deadline. Selected sessions are processed
sequentially, so selecting multiple sessions does not create an aggregate size
limit beyond the collector's per-trace limit.

### Step 7 — Done

```
Published 6 traces
  ✓ fix fuse mount …        /t/abc123
  ✓ browser pod test …      /t/def456
Skipped 2
  ✗ refactor notes …        you skipped it
  ✗ deploy script …         secret flag not resolved
Saved 0 drafts              [ Close ]
```

**Close** (or the ✕) returns to `/session`.

---

## 5. Edge states

| State | UI |
|---|---|
| No sessions found | "No agent sessions found on this device." + paths scanned + Close |
| No agents installed | same, plus "Install an agent and come back" |
| Privacy model not installed | One-time inline notice during Step 3: "Install the on-device privacy model (~300 MB)? [Install] [Clean without it]" |
| Session too large | Row marked "too large", excluded with reason |
| Upload fails mid-batch | Failed rows named; Retry failed / Save the rest as drafts |
| Network offline | Blocked before Step 6 with "You are offline"; nothing partial is published |
| Session still running | Marked "in progress", excluded from selection until finished |
| `openrind-shell` CLI not found | "The traces backend is not installed. Build it with `pnpm build` in `openeral-js`." |
| Collector URL not configured (review decision) | Step 0 explains it; Step 5 blocks publish with the exact env var / settings path to fix. Scan and clean always work offline. |

---

## 6. Backend mapping

Every UI step maps to an `openrind-shell traces` subcommand (new, in
`openeral-js/src/traces/`), which wraps the commontraces CLI where installed:

| UI step | Command |
|---|---|
| Scan | `openrind-shell traces scan [--since 6mo] --json` |
| Clean | `openrind-shell traces prep <id> --json` writes normalized `.cleaned.jsonl` plus complete redacted `.detailed.jsonl` (one call per session) |
| Manual redact | `openrind-shell traces redact <file> "text" --as KIND --json` |
| Drafts | `openrind-shell traces upload <file> --json` (no `--publish`) |
| Publish | `openrind-shell traces upload <file> --publish --yes --title … --project … [--notes … --outcome …] [--anonymous] --json` |
| Delete | `openrind-shell traces delete <id> --yes --json` |

Collector URL resolution (matches the existing Haloop collector logic in
Electron main): `OPENRIND_TRACES_COLLECTOR_URL` → stored `haloopCollectorUrl`
credential → `HALOOP_COLLECTOR_URL` / `W8_COLLECTOR_URL` → hard error naming the
setting to configure. Gateway URLs are independent and are never rewritten into
collector URLs. Scan, prep, and redact never touch the network.

Desktop bridge: new IPC channels next to `demonstrationStart` in
`apps/desktop/electron/main.mjs`, dispatched by spawning the built traces CLI
directly (`openeral-js/dist/traces/cli.js`; resolved via `OPENRIND_SHELL_JS_DIST`
→ packaged `process.resourcesPath` → sibling source checkout → cwd) with
`ELECTRON_RUN_AS_NODE=1` and `windowsHide: true` so no console window flashes
on Windows. Channels: `tracesScan`, `tracesPrep`, `tracesInspect`,
`tracesRedact`, `tracesUpload`, `tracesDelete`, and `tracesReadCleaned` (the
last confined to the traces work dir). Web/Tauri runtimes (no Electron bridge)
get the "CLI not found" state.

Security: scan/prep run on the **host**, reading session files from known host
stores. Upload happens from the host only. No network egress is added inside
sandboxes.

---

## 7. Implementation order

1. UI cleanups (section 2) — independent, ship immediately. ✅ this change
2. Status bar button + `/traces` route + view shell (steps 0–2, scan+select) with real backend scan. ✅ this change
3. Clean + review (steps 3–4). ✅ this change
4. Consent + publish + done (steps 5–7), drafts first, `--publish` after. ✅ this change
5. Privacy-model installer hook (delegates to the commontraces CLI when present). ✅ basic wiring
6. Per-session header share icon (3.2), publish-history badge — v2.

---

## 8. UI refinement — 2026-12-28

The implemented flow now follows the visual rules used by Settings: neutral
colors, standard inputs and buttons, restrained borders, and sentence-case
labels. This section records the final interaction details.

### Trace selection

- The status-bar actions are **Share traces** and **Record task**.
- The intro uses the same flat content layout as session selection, with three
  short stages: Choose, Clean, Share. **Find agent sessions** starts the scan.
- The selection view uses the full main panel. A fixed toolbar contains the
  result count, a task/folder filter, **Select visible**, **Clear**, and
  **Rescan**.
- Sessions start unchecked. The first session opens in the preview
  automatically, in **Transcript** mode.
- Agent and folder groups are collapsible. Only the first session's agent and
  folder start expanded; filtering temporarily expands matching groups.
- Folder rows use a folder icon, bold label, and group checkbox. Session rows
  show the task, date, message count, and size. Selecting a row opens its
  transcript; there is no separate Inspect button.
- The preview has no close button or nested card. Its header stays fixed and
  only its transcript body scrolls. The desktop divider remains draggable.
- **Clean selected** is always visible in the bottom action bar.
- Sessions up to **256 MB** are selectable. Scan and prep use the same limit;
  prep also checks the actual source-file size.

### Cleaning and approval

- One asynchronous run cleans selected sessions sequentially. Progress updates
  do not cancel the active child process, and the run waits for every selected
  session before advancing.
- Errors remain on the cleaning screen with their session names. If nothing is
  reviewable, the UI stays there and offers **Back to selection**.
- Cancel stops the remaining queue. Files already cleaned remain local.
- Review keeps a stable session queue. A clickable session strip shows every
  session and its approval state. **Don't share** and **Approve & continue**
  move through that queue without reindexing it.
- Every automatic and manual replacement has an **×** action. The mode-0600
  local review file stores the original-to-placeholder mapping; undo restores
  only that placeholder and never sends the mapping to the collector. Redaction
  and undo update both the normalized transcript and the detailed record file.
- Review provides **Conversation** and **Full details** views. Full details is
  the complete redacted source record stream used for HALO projection, including
  model/tool diagnostics omitted from the normalized conversation.
- Only explicitly approved sessions appear in publishing. Saving drafts is also
  disabled when no sessions are approved.
- Publishing uses `OPENRIND_TRACES_TOKEN` when explicitly set, otherwise the
  stored `w8AdminToken` / `W8_ADMIN_TOKEN` / `ADMIN_TOKEN`. The capture producer
  token is reserved for `/internal/capture/events` and is not used here.
- The publish screen collects one project name for the batch and only a title
  for each trace. Public uploads create an AGENT session span in that Cockpit
  project. Private drafts stay out of the public project store. The done screen
  preserves direct links and reports any project-capture failure separately.
- A 405 response explains that w8-haloop needs its trace-ingestion route. Failed
  results say that nothing was stored and provide **Back to publish**.

### Task recording

- Recording setup uses the standard application dialog, input, toggle, and
  button styles. Its primary action is **Start recording**.
- The active and saved states use the same neutral panel style. Red remains
  limited to the recording indicator.
- The saved state reports **Uploaded to Haloop** only when transmission
  succeeded; otherwise it reports **Saved locally**.

---

## 9. HALO capture and replay contract

No additional w8-haloop endpoints are required for Cockpit project visibility.
Prep redacts the complete source JSONL before deriving the normalized
`{seq, role, text}` transcript. It no longer truncates messages at 4,000
characters. Public upload sends the normalized transcript to `POST /traces` and
projects the detailed redacted records through the existing `POST /spans` in
sequential batches bounded to 4 MiB or 20 spans. Single larger spans remain
intact. Transient network and gateway failures retry the same stable,
idempotent span batch; upload requests have no fixed client deadline. Private
drafts never enter the public HALO span store.

Every public session has one stable AGENT root and a stable trace/session
identity derived from the shared trace id. Kimi `step.end` events produce LLM
spans with actual request ids, model/provider, token usage, content parts, and
observed timing. The normalized transcript now includes user messages,
assistant text and reasoning, tool calls, and tool results in execution order.
Duplicate `turn.prompt` records are omitted. Overlapping
`agent.message.appended` records are deduplicated against context and loop
records by user `promptId`, assistant `messageId`, and tool `toolCallId`;
repeated text with distinct ids remains preserved. Tool calls/results produce
TOOL spans with their original arguments, output, ids, and timing, linked to
the LLM step that requested them. All remaining records are preserved in CHAIN context
spans of at most 1 MiB. Other agents retain their complete source records
through the same context path. The AGENT root reports `session_capture:
complete` independently of replay status. The done screen reports the confirmed
span count, shows **Session complete** and **Replay ready** badges when their
respective checks pass, and preserves direct links if capture fails partway.

Each Kimi LLM span exposes `llm.input_messages` and `llm.output_messages` for
Cockpit inspection and task generation. Input history is reconstructed from the
recorded system prompt, user context messages, prior assistant steps, and tool
results. The original user task is therefore available on every model step. The
AGENT root also carries the full normalized transcript. One uploaded session
remains one Cockpit trace/episode; its model, tool, and context rows are spans
within that trace.

These sessions support Cockpit project/session counts, trace inspection, HALO
task analysis, and evidence-gated replay. Session completeness describes
preservation of the source work session; it is independent of model-capture
certification and task outcome. The replay compiler requires at least five LLM
calls with request/response messages, unique identities, token usage, complete
capture, positive sequential timing, and coding-tool evidence.

Kimi reconstruction uses `w8.capture.boundary:
agent_session_log_reconstructed`. A certification gate checks matching step
boundaries, system/model/tool definitions, continuous request history, unique
request or response ids, positive usage and timing, matched tool calls/results,
and the absence of compaction, undo, clearing, cancellation, or changing tool
definitions. Passing calls use `w8.capture.state: complete`; failed checks keep
`partial` and machine-readable reasons. The root separately exposes
`openrind.replay.evidence`, `openrind.replay.eligible`, and replay reasons.

The real 15-step investigation and 19-step laptop sessions both pass the
certification gate. The investigation also passes the actual replay compiler
with `accepted: true`, 15 calls, and no rejection reasons. The 49-step
`share-trace-feature` session is reduced from 251 overlapping normalized
messages to 134 unique messages and still passes the compiler with 49 calls, no
reasons, and no continuity notes. No w8-haloop endpoint changes are required.
