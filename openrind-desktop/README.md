> Openrind Desktop is the open source alternative to Claude Cowork/Codex (desktop app).


## Core Philosophy

- Local-first, cloud-ready: Openrind Desktop runs on your machine in one click. Send a message instantly.
- Composable: desktop app, Slack/Telegram connector, or server. Use what fits, no lock-in.
- Ejectable: Openrind Desktop is powered by OpenCode, so everything OpenCode can do works in Openrind Desktop, even without a UI yet.
- Sharing is caring: start solo on localhost, then explicitly opt into remote sharing when you need it.

<p align="center">
  <img src="./docs/images/claude.gif" alt="Openrind Desktop Claude Code demo" width="800" />
</p>

Openrind Desktop is designed around the idea that you can easily ship your agentic workflows for your team as a repeatable, productized process.

> [!TIP]
> **Looking for an [Enterprise Plan](https://openrind-desktoplabs.com/enterprise)?** [Speak with our Sales Team today](https://calendar.app.google/86QpCENvhfEzDFLu5)
>
> Get enhanced capabilities including feature prioritization, SSO, SLA support, LTS versions, and more.

## Alternate UIs
- **Openrind Desktop Orchestrator (CLI host)**: run OpenCode + Openrind Desktop server without the desktop UI.
  - install: `npm install -g openrind-desktop-orchestrator`
  - run: `openrind-desktop start --workspace /path/to/workspace --approval auto`
  - docs: [apps/orchestrator/README.md](./apps/orchestrator/README.md)

## Quick start

Download the desktop app from [openrind-desktoplabs.com/download](https://openrind-desktoplabs.com/download), grab the latest [GitHub release](https://github.com/openrind/openrind-shell/releases), or install from source below.

- macOS and Linux downloads are available directly.
- Windows access is currently handled through the paid support plan on [openrind-desktoplabs.com/pricing#windows-support](https://openrind-desktoplabs.com/pricing#windows-support).
- Hosted Openrind Desktop Cloud workers are launched from the web app after checkout, then connected from the desktop app via `Add a worker` -> `Connect remote`.

## Why

Current CLI and GUIs for opencode are anchored around developers. That means a focus on file diffs, tool names, and hard to extend capabilities without relying on exposing some form of cli.

Openrind Desktop is designed to be:

- **Extensible**: skill and opencode plugins are installable modules.
- **Auditable**: show what happened, when, and why.
- **Permissioned**: access to privileged flows.
- **Local/Remote**: Openrind Desktop works locally as well as can connect to remote servers.

## What’s Included

- **Host mode**: runs opencode locally on your computer
- **Client mode**: connect to an existing OpenCode server by URL.
- **Sessions**: create/select sessions and send prompts.
- **Live streaming**: SSE `/event` subscription for realtime updates.
- **Execution plan**: render OpenCode todos as a timeline.
- **Permissions**: surface permission requests and reply (allow once / always / deny).
- **Templates**: save and re-run common workflows (stored locally).
- **Debug exports**: copy or export the runtime debug report and developer log stream from Settings -> Debug when you need to file a bug.
- **Skills manager**:
  - list installed `.opencode/skills` folders
  - import a local skill folder into `.opencode/skills/<skill-name>`

## OpenHands & OpenClaw Agent Sandboxes

<p align="center">
  <img src="./docs/images/openhand.png" alt="Openrind Desktop OpenHands support" width="800" />
</p>

<p align="center">
  <img src="./docs/images/openclaw.png" alt="Openrind Desktop OpenClaw support" width="800" />
</p>

## Sandbox & Workspace Settings

<p align="center">
  <img src="./docs/images/settings-sandbox.png" alt="Openrind Desktop Sandbox Settings" width="800" />
</p>

## Observability & Analytics Dashboard

Access the real-time telemetry and performance dashboard under **Settings -> Observability**. Configure `HALOOP_COLLECTOR_URL` and, when required, `W8_COLLECTOR_TOKEN` under **Settings -> Environment**. The collector URL is independent of `HALOOP_GATEWAY_URL`, so both same-host HTTP deployments and hosted services with separate HTTPS hostnames are supported.
- **Project Discovery:** Bounded in-app searchable dropdown to switch between projects (`cld3`, `cdx2`, `opnclw2`, `opnhnds2`, `test-capture-10`, etc.).
- **Response Latency Progression (`ms`):** Turn-by-turn model execution latency graph with average latency badge.
- **Context Token Progression:** Stacked area chart showing prompt context accumulation alongside completion token output.
- **Autonomy Metrics:** Hands-off median duration (uninterrupted run time without user prompts) and intervention density (prompts per 50 tool calls).
- **API-Equivalent Spend:** Real-time dollar estimation computed from published retail token rates across Anthropic, OpenAI, Gemini, DeepSeek, and Qwen models.
- **Artifact Inspection:** Clickable **"View Frame"** modal to preview captured desktop screenshots and browser frames directly from the collector.

## Desktop Workflow Demonstration Recording

Capture high-quality human demonstrations for Vision-Language-Action (VLA) and agent task imitation:
- **Global Input Hooks:** Captures global mouse clicks, wheel scrolls, and typed text.
- **Automatic PII Redaction:** Sanitizes passwords, API keys, tokens, and emails from typed text and active window titles.
- **Password Manager Exclusion:** Windows owned by password managers (KeePass, Bitwarden, 1Password, and similar) are never captured. No frames and no keystrokes. Add process names with `OPENRIND_VLA_EXCLUDED_PROCESSES` (comma-separated).
- **Untrusted Title Masking:** When the active-window title cannot be read, typed text is masked for that interval. The title is treated as untrusted input, never as proof of a safe context.
- **Region Masking:** Set `OPENRIND_VLA_MASK_REGIONS` to a JSON array of `{x, y, w, h, display?}` rectangles. Matching screen regions are blacked out before frames are encoded.
- **Consent and Evidence:** Each session records a capture policy event. Training use is opt-in via the record dialog. Evidence events (`task.started`, `policy.recorded`, `session.closed`, `outcome.observed`) go to `/internal/capture/events` with a producer bearer token (`HALOOP_CAPTURE_PRODUCER_TOKEN` or the `w8CaptureProducerToken` credential), not the admin token.
- **Outcome Attestation:** After a session stops, the app asks once whether you completed what you intended. Yes or No is reported as an outcome. Skip reports nothing.
- **Multi-Monitor Display Resolution:** Detects the monitor nearest to the cursor, captures the matching screen source, and records normalized relative coordinates `(relativeX, relativeY)` alongside global coordinates.
- **Strict Frame Alignment:** Enforces a 100ms settling delay so OS repaints finish, guaranteeing `before_ts < action_ts < settled_after_ts`.

## CTF Run Evidence

CTF runs keep writing local traces under `ctf-traces/`. When a collector URL and a producer token are configured (`OPENRIND_CTF_COLLECTOR_URL` or `HALOOP_COLLECTOR_URL`, plus `W8_CAPTURE_PRODUCER_TOKEN`), each run also emits evidence to the collector: `task.started`, the trajectory and the challenge-event log as content-addressed artifacts, and an `outcome.observed` verdict from the challenge judge (origin `verifier`). Failed and stopped runs emit too. Emission is best-effort and never fails a run. Trajectories carry an `integrity` self-check (run pairing, monotonic steps, real timestamps) so mismatched trace files are flagged.

## Quick Start

### Requirements

- Node.js + `pnpm`
- Rust toolchain (for Tauri): install via `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`
- Tauri CLI: `cargo install tauri-cli`
- OpenCode CLI installed and available on PATH: `opencode`

### Local Dev Prerequisites (Desktop)

Before running `pnpm dev`, ensure these are installed and active in your shell:

- Node + pnpm (repo uses `pnpm@10.27.0`)
- **Bun 1.3.9+** (`bun --version`)
- Rust toolchain (for Tauri), with Cargo from current `rustup` stable (supports `Cargo.lock` v4)
- Xcode Command Line Tools (macOS)
- On Linux, WebKitGTK 4.1 development packages so `pkg-config` can resolve `webkit2gtk-4.1` and `javascriptcoregtk-4.1`

### One-minute sanity check

Run from repo root:

```bash
git checkout dev
git pull --ff-only origin dev
pnpm install --frozen-lockfile

which bun
bun --version
pnpm --filter @openrind/desktop exec tauri --version
```

### Install

```bash
pnpm install
```

Openrind Desktop now lives in `apps/app` (UI) and `apps/desktop` (desktop shell).

### Run (Desktop)

```bash
pnpm dev
```

`pnpm dev` now enables `OPENRIND_DESKTOP_DEV_MODE=1` automatically, so desktop dev uses an isolated OpenCode state instead of your personal global config/auth/data.

### Run (Web UI only)

```bash
pnpm dev:ui
```

All repo `dev` entrypoints now opt into the same dev-mode isolation so local testing uses the Openrind Desktop-managed OpenCode state consistently.

### Arch Users:

```bash
sudo pacman -S --needed webkit2gtk-4.1
curl -fsSL https://opencode.ai/install | bash -s -- --version "$(node -e "const fs=require('fs'); const parsed=JSON.parse(fs.readFileSync('constants.json','utf8')); process.stdout.write(String(parsed.opencodeVersion||'').trim().replace(/^v/,''));")" --no-modify-path
```

## Architecture (high-level)

- In **Host mode**, Openrind Desktop runs a local host stack and connects the UI to it.
  - Default runtime: `openrind-desktop` (installed from `openrind-desktop-orchestrator`), which orchestrates `opencode`, `openrind-desktop-server`, and optionally `opencode-router`.
  - Fallback runtime: `direct`, where the desktop app spawns `opencode serve --hostname 127.0.0.1 --port <free-port>` directly.

When you select a project folder, Openrind Desktop runs the host stack locally using that folder and connects the desktop UI.
This lets you run agentic workflows, send prompts, and see progress entirely on your machine without a remote server.

- The UI uses `@opencode-ai/sdk/v2/client` to:
  - connect to the server
  - list/create sessions
  - send prompts
  - subscribe to SSE events(Server-Sent Events are used to stream real-time updates from the server to the UI.)
  - read todos and permission requests

## Folder Picker

The folder picker uses the Tauri dialog plugin.
Capability permissions are defined in:

- `apps/desktop/src-tauri/capabilities/default.json`

## OpenCode Plugins

Plugins are the **native** way to extend OpenCode. Openrind Desktop now manages them from the Skills tab by
reading and writing `opencode.json`.

- **Project scope**: `<workspace>/opencode.json`
- **Global scope**: `~/.config/opencode/opencode.json` (or `$XDG_CONFIG_HOME/opencode/opencode.json`)

You can still edit `opencode.json` manually; Openrind Desktop uses the same format as the OpenCode CLI:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "plugin": ["opencode-wakatime"]
}
```

## Useful Commands

```bash
pnpm dev
pnpm dev:ui
pnpm typecheck
pnpm build
pnpm build:ui
pnpm test:e2e
```

## Troubleshooting

If you need to report a desktop or session bug, open Settings -> Debug and export both the runtime debug report and developer logs before filing an issue.

### Linux / Wayland (Hyprland)

If Openrind Desktop crashes on launch with WebKitGTK errors like `Failed to create GBM buffer`, disable dmabuf or compositing before launch. Try one of the following environment flags.

```bash
WEBKIT_DISABLE_DMABUF_RENDERER=1 openrind-desktop
```

```bash
WEBKIT_DISABLE_COMPOSITING_MODE=1 openrind-desktop
```

## Security Notes

- Openrind Desktop hides model reasoning and sensitive tool metadata by default.
- Host mode binds to `127.0.0.1` by default.

## Contributing

- Review `AGENTS.md` plus `VISION.md`, `PRINCIPLES.md`, `PRODUCT.md`, and `ARCHITECTURE.md` to understand the product goals before making changes.
- Ensure Node.js, `pnpm`, the Rust toolchain, and `opencode` are installed before working inside the repo.
- Run `pnpm install` once per checkout, then verify your change with `pnpm typecheck` plus `pnpm test:e2e` (or the targeted subset of scripts) before opening a PR.
- Use `.github/pull_request_template.md` when opening PRs and include exact commands, outcomes, manual verification steps, and evidence.
- If CI fails, classify failures in the PR body as either code-related regressions or external/environment/auth blockers.
- Add new PRDs to `apps/app/pr/<name>.md` following the `.opencode/skills/prd-conventions/SKILL.md` conventions described in `AGENTS.md`.

Community docs:

- `CODE_OF_CONDUCT.md`
- `SECURITY.md`
- `SUPPORT.md`
- `TRIAGE.md`

First contribution checklist:

- [ ] Run `pnpm install` and baseline verification commands.
- [ ] Confirm your change has a clear issue link and scope.
- [ ] Add/update tests for behavioral changes.
- [ ] Include commands run and outcomes in your PR.
- [ ] Add screenshots/video for user-facing flow changes.

## Supported Languages

Translated READMEs: [`translated_readmes/`](./translated_readmes/README.md), available in English, 简体中文, 繁體中文, 日本語.

The App is available in the following languages: English (`en`), Japanese (`ja`), Simplified Chinese (`zh`), Vietnamese (`vi`), Brazilian Portuguese (`pt-BR`).

## For Teams & Businesses

Interested in using Openrind Desktop in your organization? We'd love to hear from you — reach out at [ben@openrindlabs.com](mailto:ben@openrindlabs.com) to chat about your use case.

## Acknowledgements & Credits

Openrind Desktop is built upon and inspired by [Openwork](https://github.com/different-ai/openwork) created by [Different AI](https://github.com/different-ai). We gratefully acknowledge the Openwork project and its contributors for establishing the original foundation and open-source agent workspace concepts.

## License

MIT — see `LICENSE`.
