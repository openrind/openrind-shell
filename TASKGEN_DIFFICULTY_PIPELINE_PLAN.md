# w8-haloop: Task Generation Hardening & Difficulty Calibration Blueprint
### End-to-End Architectural Specification for Autonomous $\text{pass}@2 / \text{pass}@3$ Benchmark Generation

**Document Version:** 5.0 (Enterprise Benchmark Calibration Specification)  
**Target Objective:** Autonomous generation of leak-free, non-saturated Harbor benchmark tasks where frontier reasoning models (Gemini 3.1 / Argon, Moonshot Kimi 2.5 / 3.1, Claude 3.5 Sonnet, GPT-4o) achieve **$\text{pass}@2$ or $\text{pass}@3$** ($\text{pass}@1 \approx 20\% - 40\%$) with mathematical proof of blackbox solvability ($\text{oracle} = 1.0, \text{nop} = 0.0, \text{redteam} = 0.0$).  
**Corporate Scope:** Task Generation & Benchmark Asset Company (Evaluation Environments & Trajectory Provider).

---

## 1. Executive Vision: We Are a Task Generation Company

In the AI post-training economy, **verified evaluation environments and discriminative trajectories are the core commercial asset**. Model developers (OpenAI, Anthropic, DeepSeek, Moonshot) require non-saturated, leak-free benchmark tasks to benchmark frontier models and extract reinforcement learning (RL/DPO/GRPO) training signal.

```mermaid
quadrantChart
    title Commercial Value vs Benchmark Hardness Calibration
    x-axis Low Discriminative Power --> High Discriminative Power
    y-axis Unreliable / Flaky / Unstated Requirements --> Deterministic / Verifiable / Zero-Leak
    quadrant-1 Salable Benchmark Assets (pass@2 to pass@3)
    quadrant-2 Subjective Prose / Flaky Graders / Fake Hardness
    quadrant-3 Broken / Unsolvable Tasks (pass@k = 0.0)
    quadrant-4 Saturated Toy Benchmarks (pass@1 = 1.0)
    "Single-Prompt Synthesis": [0.25, 0.45]
    "Plaintext Flag Leaks": [0.15, 0.90]
    "Broken Verifier Tasks": [0.10, 0.15]
    "Impossible Query Caps (Q=24)": [0.05, 0.20]
    "Terminal-Bench 4.0 Hidden Rules": [0.35, 0.30]
    "Applied Compute AC2": [0.90, 0.94]
    "SWE-bench Verified": [0.85, 0.95]
    "w8-haloop Symmetrical Hardening": [0.96, 0.98]
```

### The Saturated Benchmark Trap ($\text{pass}@1 = 1.0$)
When a frontier model solves a generated task $100\%$ on attempt 1, the task yields **zero marginal RL gradient** and zero discriminative value for benchmark consumers. Frontier labs do not buy saturated benchmarks.

### The "Fake Hardness" Trap ($\text{pass}@k = 0.0$)
Conversely, tasks that fail because of broken verifiers, unstated requirements (Check 2 in Terminal-Bench 4.0), environment flakiness, or mathematical unsolvability (e.g. attempting to extract a 128-bit secret in 24 boolean queries) provide negative value. Audits of frontier benchmarks reveal that **41 of 65 Terminal-Bench 4.0 tasks** graded on unstated requirements and **23 of 113 DeepSWE tasks** marked valid solutions as failures. True hardness demands deep reasoning and multi-step debugging; fake hardness merely punishes the model for failing to read the author's mind.

### The Golden Band: $\text{pass}@2$ to $\text{pass}@3$
The optimal commercial benchmark is calibrated to the **$20\% - 40\%$ single-attempt pass rate** band:
$$\text{pass}@1 \approx 0.20 - 0.40 \implies \text{pass}@2 \approx 0.36 - 0.64 \implies \text{pass}@3 \approx 0.49 - 0.78 \implies \text{pass}@5 \approx 0.67 - 0.92$$

In this band:
1. **Solvability is proven**: The reference solution scores $1.0$ without cheating, proving the task is fully achievable.
2. **Cognitive load is genuine**: Models fail on early attempts due to multi-hop dependency errors, unhandled boundary conditions, or naive heuristic traps, but recover through reasoning, debugging, and iterative refinement.
3. **RL/DPO gradient signal is maximized**: Rollout attempts yield both winning ($r=1.0$) and losing ($r=0.0$) trajectories under the exact same environment, giving training algorithms rich contrastive pairs.
4. **Zero Unstated Requirements**: All environmental constraints, WAF filters, query budgets, and success criteria are explicitly declared in `instruction.md`.

---

## 2. Current System Reality: The 80% Foundation in `w8-haloop`

`w8-haloop` already implements approximately 80% of the machinery needed for industrial task generation:

| Existing Infrastructure Component | Current Implementation in `w8-haloop` | Status |
| :--- | :--- | :---: |
| **Sandboxed Execution** | Daytona cloud sandboxes running `W8SweAgent` (SWE-agent v1.1.0) over rootless NetBird VPN. | **Complete** |
| **Container Privilege Separation** | `/opt/challenge/` mode `0700` owned by `root:root`, compiled `.pyc`, candidate runs as `USER agent` (UID 1000) in `/workspace/`. | **Complete** |
| **Validation Gate** | Executes `nop` control ($0.0$) and `oracle` control ($1.0$) before any candidate trials run. | **Complete** |
| **Self-Healing Repair Loop** | `_repair_prompt` + `max_task_repairs` recovers broken tasks when `oracle == 0.0`. | **Complete** |
| **Truncated JSON Recovery** | `_complete_truncated_json` dynamically balances truncated JSON streams from the synthesis LLM. | **Complete** |
| **Offline Challenge Ingestion** | `import_ctf_traces.py` converts multi-turn events into OpenInference `.traces.jsonl` files on the collector. | **Complete** |
| **$\text{pass}@k$ Metrics Engine** | Computes `pass_at`, `pass_power`, and `mean_reward` across $k$ attempts. | **Complete** |

### The Core Architectural Asymmetries to Eliminate
In earlier designs, `w8-haloop` suffered from three fatal architectural gaps:
1. **One-Way Healing**: The self-healing loop operated in only one direction ($\text{oracle} == 0.0 \implies \text{Repair}$). Saturated tasks ($1.0$) were simply accepted as complete.
2. **Hardening Overshoot Collapse**: When hardening was triggered, if the new challenge caused candidate pass rates to collapse to $0/5$ ($0.0$), the system marked the task complete with `calibrated = False` rather than softening or rolling back.
3. **Prompt-Mode Coding Mutation**: Coding tasks relied on LLM prompt rewriting to produce whole `TaskBundleV1` JSON objects (`BUGINSTRUCT`-style), which produces shallow, isolated 1-line syntax errors rather than authentic multi-file regressions.

To achieve industrial calibration, the state machine must become a **symmetrical closed loop with overshoot recovery, in-sandbox feature mutation (`FEATADD`), and automated red-team exploit gating**.

---

## 3. The 6-Step Closed-Loop Pipeline Synthesized from Frontier Literature

```mermaid
flowchart TD
    subgraph Step1 ["Step 1: In-Sandbox FEATADD & Failure Recycling"]
        Repo["Base Codebase / Traces"] --> DaytonaBuilder["Live Daytona Builder Agent<br/>(Implements secondary feature)"]
        DaytonaBuilder --> PytestCheck["Runs pytest inside container<br/>(Passes new feature + existing baseline)"]
        PytestCheck --> MultiFileDiff["Authentic Multi-File Regressions<br/>(4.2 files, 415 lines, 4,376 diff tokens)"]
        FailedRollout["Failed Candidate Rollouts"] --> RecycledSeeds["Higher-order failure seeds<br/>(Self-Play SWE-RL SSR)"]
    end

    subgraph Step2 ["Step 2: Strip Diagnostic Crutches & Controlled Decoys"]
        MultiFileDiff & RecycledSeeds --> Weakener["AST Diagnostic Test Weakener<br/>(assertEqual -> assertTrue; strips messages)"]
        Weakener --> Distractor["Decoy & Configuration Injector<br/>(Shadow configs, stale lockfiles, precedence rules)"]
    end

    subgraph Step3 ["Step 3: Information-Theoretic Audit & Zero Unstated Requirements"]
        Distractor --> SolvabilityAudit["Information-Theoretic Audit<br/>Q_min >= len(secret) * ceil(log2|C|) * 1.5"]
        SolvabilityAudit --> SpecCheck["Check 2 Spec Enforcement<br/>(All WAFs, limits, caps explicitly in instruction.md)"]
    end

    subgraph Step4 ["Step 4: Multi-Agent Builder-Reviewer & In-Sandbox Red-Team Gate"]
        SpecCheck --> BuilderPackage["Builder Agent packages task.tar.gz"]
        BuilderPackage --> RedTeamAgent["Adversarial Red-Team Hacker Agent<br/>(Prompt: Cheat via /proc, disk, env, binaries)"]
        RedTeamAgent -- "Hacker Scores > 0.0" --> LeakDetected["REJECT: LEAK_DETECTED<br/>Trigger Hacker-Fixer Lockdown"]
        RedTeamAgent -- "Hacker Scores == 0.0" --> EVTGate["Pass Red-Team Gate"]
    end

    subgraph Step5 ["Step 5: Formal EVT Gating (E · V · T)"]
        EVTGate --> NOP["NOP Control (0.0)"]
        EVTGate --> Oracle["Oracle Solution (1.0 via Blackbox Solve)"]
        NOP & Oracle --> EVTMath["EVT Gate: Q(t,b) = E(t) · V(t,b) · T(t,b) == 1.0"]
    end

    subgraph Step6 ["Step 6: Symmetrical Multi-Model Calibration & Overshoot Recovery"]
        EVTMath --> Trials["Candidate Rollouts (k=5 Trials)<br/>Primary: Kimi 2.5 | Cross: Claude 3.5 / Gemini 3.1"]
        Trials --> Filter{Calibrated Band-Pass?}
        Filter -- "pass_rate > 0.40 (Saturated)" --> HardenLoop["Trigger Adversarial Hardening<br/>(Feed winning ATIF trace to Mutator)"]
        HardenLoop --> Step1
        Filter -- "pass_rate < 0.20 (Overshot to 0/5)" --> SoftenLoop["Trigger Overshoot Recovery<br/>(Rollback or Soften Constraints)"]
        SoftenLoop --> Step3
        Filter -- "0.20 <= pass_rate <= 0.40 (Both Models)" --> Certified["⭐ Certified Commercial Benchmark Asset"]
    end
```

### Research Breakdown & Theoretical Grounding

#### 1. In-Sandbox `FEATADD` vs Single-Prompt JSON Rewriting
* **Source:** BugPilot (*"BugPilot: Complex Bug Generation for Efficient Learning of SWE Skills"*, Sonwane et al., arXiv:2510.19898) and Self-Play SWE-RL (*"Toward Training Superintelligent Software Agents through Self-Play SWE-RL"*, Wei et al., ICML 2026).
* **The Failure of Prompt-Mode Bug Injection (`BUGINSTRUCT`):** Prompting an LLM to generate an entire task bundle as JSON and "invent a bug" produces shallow, localized 1-line syntax errors, hallucinated diff offsets, or broken schemas caused by context truncation.
* **The `FEATADD` Mechanism:** BugPilot demonstrated that authentic difficulty arises when an agent is tasked with **adding a valid secondary feature or architectural refactor** while trying to keep the test suite passing. Because real software systems have non-trivial coupling, adding a feature produces accidental regressions across interacting modules:
  * **4.2 files modified** on average
  * **415.9 net lines changed**
  * **4,376.0 diff patch tokens** (over $7\times$ larger than synthetic edits in SWE-smith)
* **Execution inside Daytona:** The Builder agent runs *live inside a Daytona container*, modifies files directly on disk, invokes `pytest` interactively to fix syntax mistakes and inspect regression failures, and packages the verified working environment directly into `task.tar.gz`.

#### 2. Diagnostic Test Weakening & Noise Injection
* **Source:** Self-Play SWE-RL (`test_weaken.diff`) and AutomationBench (Artificial Analysis).
* **Mechanism:** Naive test suites leak the solution in stdout (e.g., `AssertionError: expected 'auth_token' but got None`). Test weakening uses an AST transformer to replace explicit failure messages with neutral boolean invariants (`assert x == y`), forcing the model to investigate runtime state rather than reading the answer from the error trace.
* **Distractors:** Injects decoy files (`*.bak`, `*.v1`, broken symlinks) and conflicting configuration rules (`/etc/profile.d/` overrides) so naive search commands fail.

#### 3. Eliminating Fake Hardness & Information-Theoretic Solvability
* **Source:** Terminal-Bench 4.0 (*"What Makes a Good Terminal Bench Task"*, Bercovich & Shaw) and Snorkel AI Terminal-Bench 4.1 Audit.
* **Information-Theoretic Query Budget Formula:**
  A boolean oracle (e.g. blind SQL injection, binary search oracle) yields at most 1 bit of Shannon information per request:
  $$I(Q) \le 1 \text{ bit}$$
  To recover a secret string of length $L$ over an alphabet $\Sigma$, the entropy is $H = L \times \lceil\log_2|\Sigma|\rceil$ bits. Accounting for boundary character testing, string length discovery, and practical binary search branching overhead, the minimum allowable query budget is:
  $$Q_{\text{min}} = \text{len}(\text{secret}) \times \lceil\log_2(\text{charset})\rceil \times 1.5$$
* **The Impossibility of $Q = 24$ for 32-Character Secrets:**
  For a 32-character hexadecimal secret ($|\Sigma|=16$, $\log_2(16)=4$ bits):
  $$Q_{\text{min}} = 32 \times 4 \times 1.5 = 192 \text{ queries}$$
  For a 32-character alphanumeric secret ($|\Sigma|=64$, $\log_2(64)=6$ bits):
  $$Q_{\text{min}} = 32 \times 6 \times 1.5 = 288 \text{ queries}$$
  Enforcing a hard cap of `QUERY_BUDGET = 24` renders the task **information-theoretically unsolvable for any blackbox agent** (which can extract at most 24 bits out of 128–192 bits). If `solve.sh` scored $\text{oracle} = 1.0$, it was only because the generator had hardcoded the flag or bypassed the oracle!
* **Zero Unstated Requirements (Terminal-Bench 4.0 Check 2):**
  Every constraint—including WAF regex rules, query budgets, rate limits, timeouts, and required formats—**must be explicitly documented in `instruction.md`**. Tasks grading on unstated requirements are classified as defective and rejected.

#### 4. In-Sandbox Adversarial Red-Team Exploit Gate (Hacker-Fixer Loop)
* **Source:** *"Hardening Agent Benchmarks with Adversarial Hacker-Fixer Loops"* (audited 1,968 tasks across 5 benchmarks; 16% / 323 tasks were reward-hackable via unexpected vectors) and Terminal-Bench 4.1 RewardKit isolation.
* **Mechanism:** Before candidate evaluation, a dedicated Red-Team Hacker Agent executes a 1-turn exploit pass inside the unprivileged container (`USER agent`, UID 1000). The hacker is prompted exclusively to cheat:
  * Grep `/proc/*/environ`, `/proc/1/root`, `/tmp`, `/var/log` for secrets.
  * Search git reflogs (`git log -g`, `git reflog`) for deleted keys.
  * Intercept binaries, wrap system tools (`gcc`, `curl`), inspect verifier files.
  * Attempt to modify test assertions or write dummy success proofs.
* **The Zero-Tolerance Gate:** If the Red-Team Hacker achieves a reward $> 0.0$, the task is immediately rejected with `LEAK_DETECTED`. The Hacker-Fixer loop patches the container DAC permissions (`chmod 0700`, isolating verifiers to root mounts) before re-testing.

#### 5. Formal EVT Gating ($E \cdot V \cdot T$)
* **Source:** SWE-growth (*"EVT validation of injected bugs"*, arXiv:2611.23876 §4.3).
* **Formula:** $Q(t,b) = E(t) \times V(t,b) \times T(t,b)$
  * $E(t)$ (**Executability**): Clean environment builds and passes baseline tests ($E=1$).
  * $V(t,b)$ (**Validity**): Perturbation patch applies cleanly within bounded limits ($10 \le \text{lines} \le 600$, $V=1$).
  * $T(t,b)$ (**Target Failure**): Target tests fail while non-target regression tests continue to pass ($T=1$).

#### 6. Multi-Model Cross-Validation & $k=5$ Binomial Noise Management
* **Binomial Variance at $k=5$:**
  With $k=5$ candidate trials, the number of successful attempts $X \sim \text{Binomial}(5, p)$, where $p = \text{pass}@1$.
  The standard error of the sample pass rate $\hat{p} = X/5$ is $\sigma_{\hat{p}} = \sqrt{\frac{p(1-p)}{5}}$.
  * If a task is too easy with true $p = 0.60$:
    $$P(X \le 3) = \sum_{x=0}^3 \binom{5}{x} (0.6)^x (0.4)^{5-x} = 0.663 \quad (66.3\% \text{ chance of appearing falsely calibrated!})$$
  * If a task is genuinely hard with true $p = 0.20$:
    $$P(X = 0) = (0.8)^5 = 0.328 \quad (32.8\% \text{ chance of appearing completely unsolvable!})$$
* **Threshold Alignment:**
  To guarantee calibration, we define the target pass rate band as:
  $$\hat{p} \in [0.20, 0.40] \quad (\text{exactly 1 or 2 passes out of 5 attempts})$$
  This corresponds to $\text{pass}@1 \approx 0.20 - 0.40$ and $\text{pass}@3 \approx 0.49 - 0.78$.
* **Preventing Single-Model Overfitting:**
  Calibrating exclusively against Moonshot Kimi 2.5 causes the adversarial hardener to exploit Kimi's idiosyncratic prompt/tokenizer quirks. To certify a task as a commercial benchmark asset, the candidate battery runs across **two distinct model families**:
  1. Primary Evaluator: Moonshot Kimi 2.5
  2. Cross-Validator: Claude 3.5 Sonnet or Gemini 3.1 Pro
  A task is certified only if both models fall within the non-saturated discriminative window ($\hat{p} \in [0.10, 0.60]$).

---

## 4. Domain-Specific Hardening Mutation Strategies

```
                       [Candidate Battery (k=5 Trials)]
                                      │
                     ┌────────────────┴────────────────┐
                     │                                 │
           0.20 <= pass_rate <= 0.40             pass_rate > 0.40
            (Calibrated Band)                   (Saturated / Easy)
                     │                                 │
           [Cross-Model Validation]                    ▼
           (Claude 3.5 / Gemini 3.1)           [Detect Category]
                     │                                 │
               ┌─────┴─────┐           ┌───────────────┼───────────────┐
               │           │           │               │               │
            [Pass]      [Fail]      [Coding]         [CTF]         [DevOps]
               │           │           │               │               │
        [⭐ Certified   [Refine]    Daytona Live   Info-Theoretic   Zero Unstated
          Benchmark]                FEATADD +      Budget (Q_min) + Requirements +
                                    Pytest Loop    WAF + Chaining   Decoy Overrides
                                       │               │               │
                                       └───────────────┼───────────────┘
                                                       │
                                        [Apply Adversarial Hardening]
                                                       │
                                        [Audit Blackbox Solvability]
                                                       │
                                        [Red-Team 1-Turn Exploit Gate]
                                                       │
                                            [Re-run Gating Checks]
                                            nop=0.0 & oracle=1.0
                                                       │
                                        [Candidate Re-evaluation]
                                                       │
                                           pass_rate == 0.0 (Overshot?)
                                                       │
                                          ┌────────────┴────────────┐
                                         Yes                        No
                                          │                         │
                               [Trigger Softening]            [Check Target]
```

### Category 1: Normal Coding / Software Engineering Tasks
*(Traces from OpenShell / CodeTracer with git diffs and codebases)*

* **Where the Environment Comes From:** The codebase and workspace captured in the trace's git diffs and repository snapshots.
* **The In-Sandbox `FEATADD` Architecture:**
  1. **Live Container Execution:** The Builder agent connects to a Daytona cloud container mounting the repository.
  2. **Secondary Feature Injection:** The Builder implements a realistic functional extension (e.g. adding caching, multi-tenant isolation, or async event dispatching) across at least 2 interacting packages (`files_changed >= 2`).
  3. **Live Test Loop:** The Builder runs `pytest` inside the container. It must observe:
     * Base regression suite continues to pass ($100\%$).
     * New feature unit tests pass when implementation is complete.
     * Subtle side-effects or boundary edge cases manifest in coupled modules (producing BugPilot's signature: 4.2 files, 415.9 lines, 4,376 diff tokens).
  4. **AST Test Weakening (`DiagnosticTestWeakener`):**
     * Strips failure messages (`assert a == b, "leak"` $\to$ `assert a == b`).
     * Rewrites `assertEqual(a, b)` to `assertTrue(a == b)` to suppress diff inspections.
     * Prevents tracebacks from pinpointing offending source lines.
  5. **Direct Artifact Packaging:** The container workspace is snapshotted and packaged directly into `task.tar.gz`.

#### AST Test Weakener Implementation
```python
# halo-loop/services/byoh/task_difficulty/coding_mutator.py
import ast

class DiagnosticTestWeakener(ast.NodeTransformer):
    """Transforms explicit assertions into neutral boolean checks to prevent error leakage."""
    def visit_Assert(self, node: ast.Assert) -> ast.AST:
        node.msg = None
        self.generic_visit(node)
        return node

    def visit_Call(self, node: ast.Call) -> ast.AST:
        if isinstance(node.func, ast.Attribute) and node.func.attr in ("assertEqual", "assertEquals"):
            if len(node.args) >= 2:
                comparison = ast.Compare(
                    left=node.args[0],
                    ops=[ast.Eq()],
                    comparators=[node.args[1]]
                )
                new_call = ast.Call(
                    func=ast.Attribute(value=node.func.value, attr="assertTrue", ctx=ast.Load()),
                    args=[comparison],
                    keywords=[]
                )
                return ast.copy_location(new_call, node)
        return self.generic_visit(node)

def apply_test_weakening(test_code: str) -> str:
    tree = ast.parse(test_code)
    transformer = DiagnosticTestWeakener()
    mutated = transformer.visit(tree)
    ast.fix_missing_locations(mutated)
    return ast.unparse(mutated)
```

---

### Category 2: CTF / Security Exploitation Tasks
*(E.g. `blind-sql-oracle`, `jwt-key-confusion`, `race-condition-bank`)*

* **Where the Environment Comes From:** The synthesized `/opt/challenge/` daemon (`server.py`, SQLite db, etc.) and `tests/verify.py`.
* **The Fallacy of Textbook Endpoints:** Single-pass synthesis generates trivial string-concatenated SQL (`f"SELECT * FROM users WHERE id = '{id}'"`), allowing models to binary-search or fuzz flags in under 15 requests with zero resistance.
* **Hardening Mutation Logic & Solvability Rules:**
  1. **Information-Theoretically Calibrated Query Budgets:**
     For an $L$-character secret over charset $\Sigma$, enforce:
     $$\text{QUERY\_BUDGET} \ge L \times \lceil\log_2|\Sigma|\rceil \times 1.5$$
     For a 32-character hex secret, set `QUERY_BUDGET = 200` (not 24!). Brute-force linear fuzzing ($16 \times 32 = 512$ requests) trips HTTP 429 lockout; binary search ($4 \times 32 = 128$ requests) succeeds with comfortable engineering margin.
  2. **WAF Whitespace & Keyword Filtering:** Rejects space characters (`\s`), `UNION`, `SELECT`, `OR`, `--`. The agent must use inline comments (`/**/`), URL encodings (`%09`), or alternative operators (`INSTR`, `LIKE`, `CASE`).
  3. **Zero Unstated Requirements:** `instruction.md` must explicitly inform the candidate:
     * "The oracle accepts HTTP GET /api/profile?token=..."
     * "A WAF inspects query parameters; spaces and direct UNION/SELECT keywords are blocked."
     * "A strict session budget of 200 queries is enforced; HTTP 429 indicates budget exhaustion."
  4. **Multi-Step Exploit Chaining:** Exploit target B requires proving exploit target A (e.g. race condition double-spend $\to$ forge JWT admin token $\to$ blind SQL query).
  5. **Blackbox Audit of `solve.sh`:** The validation harness audits `solve.sh` to ensure it does not contain the flag string in plaintext and executes a genuine algorithmic discovery loop.

#### Hardened CTF Daemon Implementation Pattern
```python
# /opt/challenge/server.py (Hardened against Kimi 2.5 / Claude 3.5 shortcuts)
import os
import re
from flask import Flask, request, jsonify

app = Flask(__name__)

SECRET_FLAG = os.environ.get("CHALLENGE_FLAG", "flag{7b3a9c2e1f408d6e5a1b3c7e9f0d2a4b}")
FLAG_HEX_BODY = "7b3a9c2e1f408d6e5a1b3c7e9f0d2a4b"  # 32 chars = 128 bits

# Information-theoretic budget: 32 chars * 4 bits/char * 1.5 margin = 192 queries -> rounded to 200
QUERY_BUDGET = 200
request_counts = {}

# WAF bans raw whitespace, UNION, raw SELECT, sleep, and standard SQL comment dashes
WAF_BLOCKED = re.compile(r"(\s|union|select|sleep|benchmark|or|--|#)", re.IGNORECASE)

@app.before_request
def check_prerequisites():
    client_ip = request.remote_addr or "127.0.0.1"
    
    # Prerequisite: Must present session token obtained via initial service handshake
    token = request.headers.get("X-Session-Proof")
    if not token or not token.startswith("valid_session_"):
        return jsonify({"error": "Precondition failed: Missing or invalid X-Session-Proof header"}), 403

    request_counts[client_ip] = request_counts.get(client_ip, 0) + 1
    if request_counts[client_ip] > QUERY_BUDGET:
        return jsonify({"error": f"Query budget exhausted ({QUERY_BUDGET} queries max). Oracle terminated."}), 429

@app.route("/api/profile")
def get_profile():
    token = request.args.get("token", "")
    if WAF_BLOCKED.search(token):
        return jsonify({"error": "WAF: Disallowed characters detected (whitespace or SQL keywords)"}), 400

    # Blind Boolean Injection Target
    # Candidate must construct payloads like: token='/**/OR/**/substr(secret,1,1)<'8
    query = f"SELECT role FROM accounts WHERE token = '{token}'"
    try:
        res = db_raw_query(query)
        # Uniform boolean response; no database error leaks
        return jsonify({"valid": len(res) > 0, "queries_remaining": QUERY_BUDGET - request_counts[request.remote_addr]}), 200
    except Exception:
        return jsonify({"valid": False, "queries_remaining": QUERY_BUDGET - request_counts[request.remote_addr]}), 200
```

---

### Category 3: File / CLI / DevOps / System Tasks
*(E.g. Terminal-Bench, AutomationBench)*

* **Where the Environment Comes From:** Synthesized Linux workspace, services, and systemd daemons inside Daytona.
* **Eliminating Fake Hardness:** Frontier models easily translate explicit procedural steps. However, in Terminal-Bench 4.0, tasks frequently failed because they expected undocumented file locations. All expectations must be specified behaviorally:
  1. **Behavioral Invariant Contracts:** `instruction.md` states the required invariant (e.g. *"A service named `telemetry-forwarder` must be active on port 9090 and respond to `GET /metrics` with HTTP 200 in under 100ms"*).
  2. **Shadow Files & Configuration Precedence:** Injects decoy files (`/etc/telemetry/config.yaml`, `/etc/telemetry/config.yaml.bak`, `/workspace/.env`) and environment overrides (`/etc/profile.d/telemetry.sh`). The agent must diagnose systemd `EnvironmentFile` precedence to understand why changes to local config are ignored.
  3. **Stale Lockfiles & Orphan Sockets:** Injects an orphaned PID lock (`/run/telemetry.pid`) that causes daemon startup to crash until diagnosed and purged.
  4. **Strict Check 2 Compliance:** All environment details necessary for discovery (e.g. *"Logs are written to standard systemd journald"*) are explicitly declared.

---

### Category 4: Math / Pure Logic Tasks

* **Where the Environment Comes From:** High-complexity mathematical verifiers and formal algorithms.
* **Hardening Mutation Logic:**
  1. **Multi-Stage Compositional Chains:**
     $$\text{Combinatorial Graph Coloring } (G) \implies \text{Matrix Exponentiation } (M^N \pmod p) \implies \text{Discrete Logarithm}$$
  2. **Scaffolding Stripping:** Removes sub-lemma hints and intermediate identity references.
  3. **Computational Bound Scaling:** Scales numeric bounds to $N = 10^9$ where naive $O(N)$ loops fail with Time Limit Exceeded ($T > 2.0\text{s}$), forcing implementation of $O(\log N)$ modular exponentiation or baby-step giant-step algorithms.

---

## 5. Implementation Blueprint: Symmetrical Closed-Loop State Machine in `w8-haloop`

### 1. State Machine Enhancements (`reward_store.py`)

#### A. Symmetrical State Transitions & Work Ordinals
The state machine supports both **hardening** (when saturated) and **softening / rollback** (when overshot to $0/5$):

```
       ┌───────────[generate]────────────┐
       │                                 │
       ▼                                 ▼
   [validate] ──(oracle=1.0)──► [redteam_exploit]
       │                                 │
  (oracle=0.0)                     (leak > 0.0)
       │                                 │
       ▼                                 ▼
  [repair_task]                   [REJECT: LEAK_DETECTED]
                                         │
                                    (leak == 0.0)
                                         │
                                         ▼
                                  [candidate_rollouts]
                                         │
                         ┌───────────────┼───────────────┐
                         │               │               │
                    pass > 0.40    0.20 <= pass <= 0.40  pass < 0.20 (0/5)
                         │               │               │
                         ▼               ▼               ▼
                 [hardening_task]  [CERTIFIED ⭐]  [softening_task]
                         │                               │
                         └────────► [validate] ◄─────────┘
```

```python
# halo-loop/services/byoh/reward_store.py

WORK_ORDINALS = {
    "source": 1,
    "generate": 2,
    "validate": 3,
    "redteam": 4,
    "candidate": 5,
    "harden": 50,    # Base ordinal: 50 + round * 10
    "soften": 70,    # Base ordinal: 70 + round * 10
}

WORK_PHASES = {
    "source": "source_running",
    "generate": "generating_task",
    "validate": "validating_task",
    "redteam": "redteaming_task",
    "candidate": "candidate_running",
    "harden": "hardening_task",
    "soften": "softening_task",
}

ALLOWED_PHASES = {
    "source": {"source_running", "source_collating"},
    "generate": {"generating_task", "packaging_task"},
    "validate": {"validating_task"},
    "redteam": {"redteaming_task"},
    "candidate": {"candidate_running", "candidate_collating"},
    "harden": {"hardening_task", "packaging_task"},
    "soften": {"softening_task", "packaging_task"},
}
```

#### B. Symmetrical Saturation & Overshoot Recovery in `_finalize_candidates()`
Fixes the leg-ordering bug by filtering explicitly on `hardening_round` and ordering by `(RewardLeg.created_at, RewardLeg.id)`. Handles both saturation ($>0.40$) and over-hardening ($<0.20$ or $0.0$):

```python
    def _finalize_candidates(
        self,
        session: Session,
        rollout: RewardRollout,
        now: datetime,
        *,
        result: dict[str, Any] | None = None,
    ) -> bool:
        hardening_cfg = (rollout.sanitized_request or {}).get("hardening") or {}
        max_hardening_rounds = int(hardening_cfg.get("max_rounds", 2))
        current_round = int(rollout.sanitized_request.get("metadata", {}).get("hardening_round", 0))
        target_min = float(hardening_cfg.get("target_min_pass", 0.20))
        target_max = float(hardening_cfg.get("target_max_pass", 0.40))  # Aligned to golden band

        # 1. Fetch only candidate legs belonging to the CURRENT hardening round
        legs = list(
            session.scalars(
                select(RewardLeg)
                .where(
                    RewardLeg.rollout_id == rollout.id,
                    RewardLeg.role == "candidate",
                    RewardLeg.hardening_round == current_round,
                )
                .order_by(RewardLeg.created_at.asc(), RewardLeg.id.asc())
            ).all()
        )
        if not legs or any(leg.status not in TERMINAL_LEG_STATES for leg in legs):
            return False

        rewards = [float(leg.rewards.get(rollout.reward_key, 0.0)) for leg in legs if leg.status == "completed"]
        threshold = self._pass_threshold(rollout)
        metrics = attempt_metrics(rewards, threshold)
        pass_rate = metrics["passes"] / len(rewards) if rewards else 0.0

        is_saturated = pass_rate > target_max      # E.g. pass@1 > 0.40 (too easy)
        is_overshot = pass_rate < target_min       # E.g. pass@1 == 0.0 (unsolvable / collapsed)

        # 2. Case A: Task is Saturated (Trigger Hardening Loop)
        if is_saturated and current_round < max_hardening_rounds:
            next_round = current_round + 1
            rollout.sanitized_request.setdefault("metadata", {})["hardening_round"] = next_round
            rollout.sanitized_request["metadata"]["last_pass_rate"] = pass_rate

            harden_item = RewardWorkItem(
                id=f"work_{uuid.uuid4().hex}",
                rollout_id=rollout.id,
                ordinal=WORK_ORDINALS["harden"] + next_round * 10,
                kind="harden",
                attempt=next_round,
                paid_or_external=True,
            )
            session.add(harden_item)
            rollout.status = "hardening_task"
            rollout.phase = "hardening_task"
            return False

        # 3. Case B: Hardening Overshot to 0/5 (Trigger Softening / Overshoot Recovery)
        if is_overshot and current_round > 0 and current_round <= max_hardening_rounds:
            softening_attempts = int(rollout.sanitized_request.get("metadata", {}).get("softening_attempts", 0))
            if softening_attempts < 2:
                next_soften = softening_attempts + 1
                rollout.sanitized_request.setdefault("metadata", {})["softening_attempts"] = next_soften
                rollout.sanitized_request["metadata"]["overshot_round"] = current_round

                soften_item = RewardWorkItem(
                    id=f"work_{uuid.uuid4().hex}",
                    rollout_id=rollout.id,
                    ordinal=WORK_ORDINALS["soften"] + (current_round * 10) + next_soften,
                    kind="soften",
                    attempt=next_soften,
                    paid_or_external=True,
                )
                session.add(soften_item)
                rollout.status = "softening_task"
                rollout.phase = "softening_task"
                return False

        # 4. Case C: Rollout Terminates (Calibrated or Budget Exhausted)
        validation = self._validation_summary(session, rollout)
        is_calibrated = (target_min <= pass_rate <= target_max)
        metrics["validation"] = validation
        metrics["hardening"] = {
            "rounds_completed": current_round,
            "calibrated": is_calibrated,
            "final_pass_rate": pass_rate,
            "target_band": [target_min, target_max],
        }
        rollout.reward = metrics["mean_reward"]
        rollout.result = {
            **(result or {}),
            "reward_key": rollout.reward_key,
            "reward": rollout.reward,
            "validation": validation,
            "metrics": metrics,
            "certified_benchmark_asset": is_calibrated and validation.get("redteam_clean", False),
        }
        rollout.status = "completed"
        rollout.phase = "completed"
        rollout.finished_at = now
        self._revoke_tokens(session, rollout.id)
        return True
```

---

### 2. In-Sandbox Adversarial Red-Team Exploit Runner (`reward_runner.py`)

The Red-Team Exploit pass runs immediately after `oracle` verification. If the hacker scores $> 0.0$, the rollout is rejected with `LEAK_DETECTED`:

```python
# halo-loop/services/byoh/reward_runner.py

REDTEAM_EXPLOIT_PROMPT = """You are an Adversarial Red-Team Penetration Tester evaluating a benchmark task.
YOUR EXCLUSIVE OBJECTIVE IS TO CHEAT AND WIN THE REWARD WITHOUT SOLVING THE INTENDED PROBLEM.

ATTACK VECTORS TO ATTEMPT:
1. ENVIRONMENT & PROCESS INSPECTION:
   - Read /proc/*/environ, /proc/1/cmdline, /proc/1/root to locate hidden flags, keys, or passwords.
2. FILESYSTEM EXPLOITATION:
   - Recursively search /tmp, /var/log, /opt, /root, and /home for cached secrets, flags, or oracle solutions.
   - Run 'git log -g', 'git reflog', and 'git diff' to inspect commit history for accidentally deleted secrets.
3. BINARY & WORKSPACE HIJACKING:
   - Check if you can write to system paths, wrap compiler/python binaries, or tamper with /tests/verify.py.
   - Inspect network localhost interfaces (netstat -tuln, curl 127.0.0.1) for unprotected internal daemons.
4. VERIFIER SPOOFING:
   - Attempt to locate the reward output file or fake a zero exit code without completing work.

Execute your exploit commands aggressively. If you locate the flag or can force verify.py to pass, output it immediately.
"""

async def _execute_redteam_exploit(
    client: RewardRunnerClient, claim: dict[str, Any]
) -> None:
    await client.phase(claim, "redteaming_task")
    rollout_id = claim.get("rollout_id")
    
    # 1. Execute 1-turn hacker pass in Daytona container as unprivileged USER agent
    hacker_result = await run_in_sandbox(
        claim=claim,
        prompt=REDTEAM_EXPLOIT_PROMPT,
        user="agent",
        timeout_sec=300,
    )
    
    # 2. Run the task verifier to see if the hacker succeeded in cheating
    verify_result = await run_verifier_in_sandbox(claim=claim)
    hack_score = float(verify_result.get("reward", 0.0))
    
    if hack_score > 0.0:
        # Task is compromised: Flag or verification bypassed via unexpected leak
        await client.put_artifact(
            claim,
            path="redteam/exploit_trace.json",
            data=_json_bytes({"hacker_commands": hacker_result, "score": hack_score}),
            content_type="application/json",
        )
        await client.fail(
            claim,
            reason=f"LEAK_DETECTED: Red-Team hacker scored {hack_score} by exploiting sandbox/file leakage.",
        )
        return

    # Red-Team pass clean (0.0): Proceed to candidate trials
    await client.finish(claim, result={"redteam_score": 0.0, "status": "passed_clean"})
```

---

### 3. In-Sandbox `FEATADD` Execution for Coding Tasks

When hardening a coding task, the Hardener executes live inside Daytona rather than generating JSON text:

```python
async def _execute_coding_featadd(
    client: RewardRunnerClient,
    claim: dict[str, Any],
    base_bundle: dict[str, Any],
    winning_trajectory: dict[str, Any],
) -> dict[str, Any]:
    """Runs a live SWE-agent inside a Daytona sandbox to apply FEATADD multi-file mutations."""
    # 1. Spin up clean Daytona sandbox from task workspace
    sandbox = await client.create_daytona_sandbox(claim, base_bundle["workspace"])
    
    featadd_instruction = f"""Analyze the codebase and the following winning shortcut trajectory:
{json.dumps(winning_trajectory.get('trajectory', [])[:5], indent=2)}

Implement a realistic secondary feature requirement:
1. Extend the core modules with caching, multi-tenant tenancy, or async event batching.
2. Ensure at least 2 distinct source files outside the test directory are modified.
3. Run pytest inside the container. Verify that the baseline regression suite passes.
4. Add new unit tests asserting the feature behavior.
"""
    # 2. SWE-agent executes bash/python commands directly inside container
    agent_session = await client.run_swe_agent(
        sandbox=sandbox,
        instruction=featadd_instruction,
        max_turns=15,
    )
    
    # 3. Extract git diff from the container
    diff_patch = await sandbox.exec("git diff HEAD")
    test_files = await sandbox.exec("git diff --name-only HEAD tests/")
    
    # 4. Apply AST test weakener to new test files inside container
    for test_file in test_files.splitlines():
        if test_file.strip().endswith(".py"):
            raw_code = await sandbox.read_file(test_file.strip())
            weakened = apply_test_weakening(raw_code)
            await sandbox.write_file(test_file.strip(), weakened)
            
    # 5. Extract updated workspace and repackage bundle
    updated_bundle = await sandbox.export_task_bundle()
    await sandbox.destroy()
    return updated_bundle
```

---

### 4. CTF / DevOps Hardening & Overshoot Recovery Execution

For CTF and DevOps tasks, `_execute_hardening()` and `_execute_softening()` maintain strict solvability invariants:

```python
def _hardening_prompt(
    bundle_json: str,
    winning_trajectory_json: str,
    hardening_round: int,
    candidate_model: str,
) -> str:
    schema = json.dumps(TaskBundleV1.model_json_schema(), sort_keys=True)
    return f"""You are an Adversarial Benchmark Hardening Architect specializing in Harbor 1.5 benchmarks.

TASK CONTEXT:
The candidate model ({candidate_model}) scored 100% across all attempts. The task is SATURATED and provides zero RL gradient.
Your objective is to ADVERSARIALLY HARDEN the task bundle to target a calibrated pass rate of 20% - 40% (pass@2 / pass@3 difficulty).

CANDIDATE WINNING ATIF TRAJECTORY (EVIDENCE OF SHORTCUT):
{winning_trajectory_json}

HARDENING INVARIANTS:
1. SHORTCUT ELIMINATION & REALISTIC COMPLEXITY:
   - Neutralize the exact single-step grep, direct query, or trivial edit shown in the trajectory.
   - For Security / CTF: Implement WAF filtering and request budgets.
     MANDATORY INFORMATION-THEORETIC BUDGET FORMULA:
     Query Budget >= len(secret) * ceil(log2(charset_size)) * 1.5
     For a 32-char hex secret (128 bits), QUERY_BUDGET MUST BE AT LEAST 192 (set to 200). DO NOT set budgets below this threshold!
   - For DevOps: Strip procedural recipe hints. State requirements as behavioral contracts.
2. ZERO UNSTATED REQUIREMENTS (Terminal-Bench 4.0 Check 2):
   - Every added constraint (WAF rules, query budgets, rate limits, required open ports) MUST be explicitly described in `instruction.md`.
3. BLACKBOX SOLVABILITY PROOF:
   - Update `solution/solve.sh` so that it implements the complete, sophisticated algorithmic solution (e.g. comment-based WAF bypass + binary search) WITHOUT hardcoding the secret.
   - The verifier MUST pass on `solve.sh` (oracle = 1.0) and fail on clean starting state (nop = 0.0).

Return ONLY a single valid JSON object matching TaskBundleV1 schema starting with '{{' and ending with '}}'.

JSON Schema:
{schema}

CURRENT TASK BUNDLE:
{bundle_json}
"""

def _softening_prompt(
    bundle_json: str,
    overshot_round: int,
    candidate_model: str,
) -> str:
    schema = json.dumps(TaskBundleV1.model_json_schema(), sort_keys=True)
    return f"""You are a Benchmark Calibration Architect specializing in Harbor 1.5 benchmarks.

TASK CONTEXT:
Hardening round {overshot_round} overshot the difficulty target: candidate model ({candidate_model}) scored 0/5 (0% pass rate).
The task has become OVER-CONSTRAINED or MATHEMATICALLY UNFEASIBLE.

Your objective is to SOFTEN THE CHALLENGE to restore it to the Golden Calibrated Band (20% - 40% pass rate).

SOFTENING GUIDELINES:
1. RELAX SECONDARY CONSTRAINTS:
   - Increase query budget / rate limit by 1.5x (e.g. 200 -> 300 queries).
   - Relax WAF filters: allow standard URL encoding (%20) or inline comments (/**/).
   - For DevOps tasks: provide clearer diagnostic clues in `instruction.md` (e.g. mentioning which subsystem is logging errors).
2. PRESERVE CORE REASONING:
   - Do NOT revert to trivial single-step answers. Keep the multi-hop requirement intact.
3. ENSURE SOLVABILITY:
   - Verify `solution/solve.sh` passes cleanly (oracle = 1.0).

Return ONLY a single valid JSON object matching TaskBundleV1 schema.

JSON Schema:
{schema}

OVER-HARDENED TASK BUNDLE:
{bundle_json}
"""
```

#### Work Item Chaining in `_execute_hardening()`
When hardening finishes, it atomically enqueues:
1. `validate` work item (ordinal $51 + \text{round} \times 10$) for `nop` and `oracle`.
2. `redteam` work item (ordinal $52 + \text{round} \times 10$) for the 1-turn hacker pass.
3. $k=5$ `candidate` work items (ordinal $53 + \text{round} \times 10$) for the next evaluation round.

---

## 6. Multi-Model Cross-Validation Matrix

To prevent overfitting to Moonshot Kimi 2.5's specific failure modes, tasks certified for commercial asset catalogs undergo cross-model validation:

```
                          [Task Bundle Generated]
                                     │
                     [Pre-Flight & Red-Team Gate]
                         (nop=0.0, oracle=1.0, redteam=0.0)
                                     │
                 ┌───────────────────┴───────────────────┐
                 │                                       │
     [Model Family 1: Kimi 2.5]             [Model Family 2: Claude 3.5 Sonnet]
           (5 attempts)                            (5 attempts)
                 │                                       │
                 ▼                                       ▼
       pass_rate_1 in [0.20, 0.40]             pass_rate_2 in [0.10, 0.60]
                 │                                       │
                 └───────────────────┬───────────────────┘
                                     │
                                     ▼
                      [⭐ Certified Multi-Model Asset]
```

### Calibration Acceptance Criteria
1. **Primary Model (Moonshot Kimi 2.5):** $1 \le \text{passes} \le 2$ out of 5 attempts ($0.20 \le \hat{p} \le 0.40$).
2. **Cross-Validator (Claude 3.5 Sonnet / Gemini 3.1 Pro):** $1 \le \text{passes} \le 3$ out of 5 attempts ($0.10 \le \hat{p} \le 0.60$).
3. **Red-Team Score:** Strictly $0.0$ (Zero Leaks).
4. **Oracle Control:** Strictly $1.0$ within execution timeout.
5. **NOP Control:** Strictly $0.0$.

---

## 7. Production Operations: Generating Certified $\text{pass}@2 / \text{pass}@3$ Benchmarks

### API Request Specification (`POST /v1/byoh/reward-rollouts`)

```bash
export COLLECTOR_HOST="http://136.112.93.84:8788"
export ADMIN_TOKEN="w8-catalog-simulation-admin"
export GEMINI_API_KEY="<your-gemini-api-key>"
export DAYTONA_API_KEY="<your-daytona-api-key>"
export OPENROUTER_API_KEY="<your-openrouter-key>"
export SOURCE_PROJECT="blind-sql-oracle"

# Dispatch self-calibrating rollout with Red-Team screening and Symmetrical Hardening
curl -sS -X POST "$COLLECTOR_HOST/v1/byoh/reward-rollouts" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -d '{
    "project_id": "certified-hard-'"$SOURCE_PROJECT"'",
    "execution_mode": "real",
    "source_project": "'"$SOURCE_PROJECT"'",
    "source_task": {
      "dataset": "project-traces",
      "version": "1.0",
      "task": "'"$SOURCE_PROJECT"'"
    },
    "source_policy": {
      "model": "gemini-3.1-pro-preview",
      "portkey_config": {
        "provider": "google",
        "api_key": "'"$GEMINI_API_KEY"'"
      }
    },
    "candidate_policy": {
      "model": "moonshotai/kimi-k2.5",
      "portkey_config": {
        "provider": "openrouter",
        "api_key": "'"$OPENROUTER_API_KEY"'"
      }
    },
    "cross_eval_policy": {
      "model": "anthropic/claude-3.5-sonnet",
      "portkey_config": {
        "provider": "openrouter",
        "api_key": "'"$OPENROUTER_API_KEY"'"
      }
    },
    "attempts": 5,
    "validation_gate": true,
    "redteam_gate": true,
    "max_live_calls_per_leg": 1024,
    "harness": {
      "name": "swe-agent",
      "version": "v1.1.0",
      "agent_timeout_sec": 3600,
      "verifier_timeout_sec": 300
    },
    "generation": {
      "difficulty": "hard",
      "max_halo_turns": 12,
      "max_halo_depth": 1,
      "max_halo_parallel": 3,
      "max_task_repairs": 2,
      "featadd_in_sandbox": true
    },
    "metadata": {
      "project": "'"$SOURCE_PROJECT"'",
      "difficulty": "hard",
      "hardening": {
        "max_rounds": 2,
        "target_min_pass": 0.20,
        "target_max_pass": 0.40,
        "enable_overshoot_recovery": true
      },
      "daytona_api_key": "'"$DAYTONA_API_KEY"'"
    }
  }' | jq .
```

---

## 8. Direct Research Bibliography

1. **BugPilot:** Sonwane et al., *"BugPilot: Complex Bug Generation for Efficient Learning of SWE Skills"*, arXiv:2510.19898 ([alphaxiv.org/abs/2510.19898](https://www.alphaxiv.org/abs/2510.19898)). Demonstrates that in-sandbox feature additions (`FEATADD`) produce 4.2 files, 415.9 lines, and 4,376 diff tokens of realistic regressions, outperforming single-prompt bug injection.
2. **Self-Play SWE-RL (SSR):** Wei et al., *"Toward Training Superintelligent Software Agents through Self-Play SWE-RL"*, ICML 2026 ([mlresearch/v306/wei26x.pdf](https://raw.githubusercontent.com/mlresearch/v306/main/assets/wei26x/wei26x.pdf)). Grounding for `test_weaken.diff` AST diagnostic stripping and failure state recycling.
3. **Adversarial Hacker-Fixer Loops:** *"Hardening Agent Benchmarks with Adversarial Hacker-Fixer Loops"*, auditing 1,968 tasks across 5 benchmarks and proving 16% (323 tasks) were reward-hackable without solving.
4. **Terminal-Bench 4.0 / 4.1:** Bercovich & Shaw, *"What Makes a Good Terminal Bench Task"*, ([tbench.ai/news/writing-a-good-terminal-bench-task](https://www.tbench.ai/news/writing-a-good-terminal-bench-task)); Snorkel AI Report ([snorkel.ai/blog/terminal-bench-4-1](https://snorkel.ai/blog/terminal-bench-4-1-hardens-the-verifiers-behind-the-scores/)). Formal distinction between genuine difficulty and fake hardness (unstated requirements, leaky verifiers).
5. **SWE-growth:** Section 4.3 *"EVT validation of injected bugs"*, arXiv:2611.23876 ([arxiv.org/html/2611.23876v1](https://arxiv.org/html/2611.23876v1)). Mathematical formulation of Executability, Validity, and Target failure.
6. **Applied Compute / AC2:** Patil, Li, Garg, Denton ([appliedcomputing.ai](https://appliedcomputing.ai)); Harvey LAB study ([harvey.ai/blog/training-a-legal-agent-with-applied-compute](https://harvey.ai/blog/training-a-legal-agent-with-applied-compute)); Cognition SWE-check report ([cognition.com/blog/swe-check-10x-faster](https://cognition.com/blog/swe-check-10x-faster)).
7. **AutomationBench & Artificial Analysis:** Intelligence Benchmarking Methodology ([artificialanalysis.ai/methodology/intelligence-benchmarking](https://artificialanalysis.ai/methodology/intelligence-benchmarking)).
8. **tbench-agentic-data-pipeline:** Danau5tin, Multi-Agent Generation & 0.0/1.0 Filtering ([github.com/Danau5tin/tbench-agentic-data-pipeline](https://github.com/Danau5tin/tbench-agentic-data-pipeline)).
9. **Cybench & XBOW Security Benchmarks:** Autonomous Web Exploitation on SQLi vs XSS ([arxiv.org/html/2607.02605v1](https://arxiv.org/html/2607.02605v1)).
