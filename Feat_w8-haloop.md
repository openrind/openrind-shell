# W8-Haloop: Trace Capture, Task Generation & OPSD Training

## 1. What is W8-Haloop?

W8-Haloop is our model-improvement control plane. It connects three jobs in one place:

1. **Capture traces:** Records real agent sessions (LLM calls, tool calls, latency, tokens, and outcomes) through the gateway or the Openrind desktop app.
2. **Generate & improve tasks:** Turns those traces into runnable Harbor benchmark tasks, checks task quality, and tunes difficulty until the target model sits in the golden pass-rate band (**20%–40%**).
3. **Train better models (OPSD):** Uses failed and successful recorded turns to train a LoRA adapter on Tinker, then serves the trained model back to Openrind as `opsd/opsd_train_<id>`.

Everything can be operated visually from the web cockpit:

- **Local Docker Compose:** `http://localhost:3000`
- **GKE deployment:** `http://136.112.93.84:3000` (shares the gateway IP on port `3000`)

| Cockpit Tab | What you do there |
|---|---|
| **Traces** | Browse projects, inspect the 5-level trace tree (Project → Session → Span → Evaluator → Source Row), and send a trace to Harbor. |
| **Harbor** | Configure task generation, pick any generation/candidate model with separate API keys, set attempts and hardening rounds, and launch the flywheel. |
| **Evals** | Inspect generated task files, live leg-by-leg status, the Bayesian calibration gauge, NOP/ORACLE/leak gates, and rollout history. |
| **OPSD** | Run the 5-step distillation wizard: draft hints, validate, seal dataset, train on Tinker, and test the new checkpoint. |

---

## 2. Real Examples of Success

### Task Generation & Calibration Pipeline

| Rollout | Candidate Model | Result | Proof |
|---|---|---|---|
| `rr_fe27933c5b4b4ff19dc3bc32a1d9ffce` | `deepseek/deepseek-chat` | **IN_BAND → BAND_MET** (40% pass rate, 4/10) | Generated `repository-security-audit-and-sanitization`. NOP scored `0.0`, ORACLE scored `1.0`, zero solution leaks, verifier ran with `no-network`. Landed directly inside the `[0.20 – 0.40]` target band. |
| `rr_ea08b1eadbfd41b7bc410c3f34fdedee` | `deepseek/deepseek-chat` | **BAND_MET** (20% pass rate) | Went through multiple calibration rounds (`IN_BAND` → `TOO_HARD` → `IN_BAND`) before settling at the 20% lower bound. |

### OPSD Self-Distillation & Openrind Re-Run

| Metric | Base `qwen/qwen3.5-9b` | Trained `opsd/opsd_train_7632b7d473954468bc5692d2f3d276ad` |
|---|---|---|
| Task | `opsd-gateway-injection` (v5.1) | Same task (`opsd-gateway-injection-2026-12-16-11-44-21`) |
| Outcome | Solved, but with heavy guessing | **Solved cleanly** |
| Turns used | **40 turns** | **11 turns** (-72%) |
| Wall-clock time | **157 seconds** | **57 seconds** (-64%) |
| Behavior | Guessed weak passwords, looped on `/etc/flag` and `/etc/passwd`, hit wrong vault endpoints | Used the trained `' OR 1=1--` login bypass and `/%66lag.txt` WAF bypass on the first try |

---

## 3. Multi-Step Task Generation & Betterment Features

### A. Multi-Agent Task Creation (`task_synthesis/pipeline.py`)
No single model writes and grades its own work unchecked:
- **Stage 0 — Classify:** Reads the trace and detects the domain (web security/CTF, Python bug fix, Linux config, etc.).
- **Stage 1 — Ideator (`A2`):** Brainstorms 5 task ideas and selects the best 2.
- **Stage 2 — Builder (`A3`):** Writes `instruction.md`, starter workspace files, `solution/solve.sh`, and the automated verifier (`tests/verify.py`).
- **Stage 3 — Reviewer (`A4`):** An independent model checks that the verifier tests only what the instructions ask, with no leaked answers. Repairs up to `max_review_rounds`.
- **Near-Miss Synthesis (`A5`):** Writes plausible but wrong solutions to confirm the verifier rejects them.

### B. Deterministic Preflight Gate
Before spending money on candidate models, every task must pass:
- **NOP control = `0.0`:** Doing nothing must fail.
- **ORACLE control = `1.0`:** The reference solution (`solve.sh`) must pass.
- **Static leak probe:** Candidate-visible files must not contain the flag or reference solution.

### C. Sandboxed Execution (`harbor_adapter.py`)
- Runs each candidate attempt inside an isolated Harbor/Daytona container.
- Auto-selects the harness (`swe-agent v1.1.0`, `qwen-code`, or `mini-swe-agent`).
- Extracts the ATIF `trajectory.json` with token and cost usage.

### D. Bayesian Difficulty Calibration (`calibration.py`)
Instead of guessing from one run, `decide(passes, n)` computes a Beta posterior over pass rate:
- Target golden band: **20% – 40%** (tolerance band 15% – 50%).
- **≥90% confidence above band:** `TOO_EASY` → triggers hardening.
- **≥90% confidence below band:** `TOO_HARD` → triggers softening.
- **Inside band:** `IN_BAND` → confirms and marks `BAND_MET`.
- Separates real model failures from infrastructure errors (Docker/Daytona crashes, HTTP 429).

### E. Automatic Hardening & Softening (`difficulty.py` + `reward_runner.py`)
- **If `TOO_EASY` (Hardening):** Finds the fastest winning trajectory and closes the shortcut. Uses mathematical **binary search (bisection)** on numeric knobs (`{{W8_PARAM:...}}`) first; if structure must change, an LLM rewrites the task (`_hardening_prompt`).
- **If `TOO_HARD` (Softening):** Classifies failures (Ideation vs. Mechanics vs. Submission), relaxes numeric knobs, or uses `_softening_prompt` to improve hints/error messages without giving away the answer.
- Every changed task becomes a tracked child rollout (up to 5 rounds).

```
Traces ──► Multi-Agent Triad ──► NOP/ORACLE/Leak Gate ──► Candidate Attempts
                                                              │
                                                              ▼
                                               Bayesian Calibration (20%–40%)
                                                   │          │          │
                                                IN_BAND   TOO_EASY   TOO_HARD
                                                   │          │          │
                                               BAND_MET   Hardening   Softening
                                                              └────┬─────┘
                                                                   ▼
                                                            Re-evaluate
```

---

## 4. How OPSD Training Works

OPSD (Offline Policy Self-Distillation) is independent of Harbor and Daytona. It trains directly on recorded sessions in **5 steps**:

| Step | Action | What happens |
|---|---|---|
| **1. Batch Draft** | `POST /v1/opsd/annotation-batches` | Select a project and profile (e.g. `qwen3.5-9b-opsd`). The judge proposes bad turns and grounded hints. You can review/edit hints before continuing. |
| **2. Paired Validation** | `POST .../validate` | Compares the frozen student model (no hint) against the hinted teacher. Only turns that flip **fail → pass** count as validated targets. |
| **3. Seal Dataset (Free)** | `POST .../seal` | Freezes an immutable `dataset.v2.json` with a SHA-256 hash. No model calls. |
| **4. Paid Tinker Training** | `POST .../training-runs` | Requires the exact dataset SHA-256 + `acknowledge_paid: true`. Trains at most **5 optimizer steps** (safe turns get Cross-Entropy; validated bad turns get top-K Forward-KL on the same recorded tokens). |
| **5. Checkpoint** | `GET .../training-runs/{id}` | Produces a servable model ID: **`opsd/opsd_train_<32-hex>`**. Raw `tinker://` paths and Tinker keys stay on the server. |

---

## 5. Re-Running the Task in Openrind After Training

Once Step 5 completes, you can test the updated model in the Openrind desktop app without handling any Tinker credentials:

1. **Copy the model ID:** In OPSD Step 5, copy `opsd/opsd_train_<id>` (or click **Evaluate This Checkpoint in Harbor** for a sandbox run).
2. **Select the provider in Openrind:** In the CTF agent model dropdown, choose **Haloop Trained (OPSD)**.
3. **Pick or paste the model:** Search the dropdown or paste `opsd/opsd_train_<id>` (or the bare `opsd_train_<id>`). The list comes from `GET /v1/opsd/models` on the collector.
4. **Run the same CTF task:** Start the run. Openrind sends requests to the collector (`/v1/opsd/models/{run_id}/chat/completions`), which loads the trained adapter on `opsd-worker`.
5. **Compare:** Check whether the agent avoids the earlier mistake, finishes in fewer turns, and stops repeating failed tool calls.

> **Note:** Passing the same task proves the adapter learned that workflow. To prove it learned a general skill, also test one held-out task with different endpoint names that requires the same technique.
