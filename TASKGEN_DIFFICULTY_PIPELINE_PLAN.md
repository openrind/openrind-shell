# w8-haloop: Task Generation Hardening & Difficulty Calibration Blueprint
### End-to-End Architectural Specification for Autonomous $\text{pass}@2 / \text{pass}@3$ Benchmark Generation

**Document Version:** 4.2  
**Target Objective:** Automated generation of leak-free, non-saturated Harbor benchmark tasks where frontier reasoning models (Gemini 4 Argon, Moonshot Kimi 2.5/3.1, Claude 3.5 Sonnet, Astra) achieve **$\text{pass}@2$ or $\text{pass}@3$** ($\approx 20\% - 50\%$ single-attempt pass rate) with mathematical proof of solvability ($\text{oracle} = 1.0, \text{nop} = 0.0$).  
**Corporate Scope:** Task Generation & Benchmark Asset Company (Evaluation Environments & Trajectory Provider).

---

## 1. Executive Vision: We Are a Task Generation Company

In the AI post-training economy, **verified evaluation environments and discriminative trajectories are the core commercial asset**. Model developers (OpenAI, Anthropic, DeepSeek, Moonshot) require non-saturated, leak-free benchmark tasks to benchmark frontier models and extract reinforcement learning (RL/DPO/GRPO) training signal.

```mermaid
quadrantChart
    title Commercial Value vs Benchmark Hardness Calibration
    x-axis Low Discriminative Power --> High Discriminative Power
    y-axis Unreliable / Flaky --> Deterministic / Verifiable
    quadrant-1 Salable Benchmark Assets (pass@2 to pass@3)
    quadrant-2 Subjective Prose / Flaky Graders
    quadrant-3 Broken / Unsolvable Tasks (pass@k = 0.0)
    quadrant-4 Saturated Toy Benchmarks (pass@1 = 1.0)
    "Single-Prompt Synthesis": [0.25, 0.45]
    "Plaintext Flag Leaks": [0.15, 0.90]
    "Broken Verifier Tasks": [0.10, 0.15]
    "Applied Compute AC2": [0.90, 0.94]
    "SWE-bench Verified": [0.85, 0.95]
    "w8-haloop Reverse Hardening": [0.94, 0.98]
```

### The Saturated Benchmark Trap ($\text{pass}@1 = 1.0$)
When a frontier model solves a generated task $100\%$ on attempt 1, the task yields **zero marginal RL gradient** and zero discriminative value for benchmark consumers. Frontier labs do not buy saturated benchmarks.

Conversely, tasks that fail because of broken verifiers, unstated requirements, or un-executable environments provide negative value.

### The Golden Band: $\text{pass}@2$ to $\text{pass}@3$
The optimal commercial benchmark is calibrated to the **$20\% - 50\%$ single-attempt pass rate** band:
$$\text{pass}@1 \approx 0.20 - 0.40 \implies \text{pass}@2 \approx 0.50 - 0.70 \implies \text{pass}@3 \approx 0.75 - 0.88 \implies \text{pass}@5 \approx 0.95$$

In this band:
1. **Solvability is proven**: The reference solution scores $1.0$, proving the task is fully achievable.
2. **Cognitive load is genuine**: Models fail on early attempts due to multi-hop dependency errors, unhandled boundary conditions, or naive heuristic traps, but recover through reasoning, debugging, and iterative refinement.
3. **RL/DPO gradient signal is maximized**: Rollout attempts yield both winning ($r=1.0$) and losing ($r=0.0$) trajectories under the exact same environment, giving training algorithms rich contrastive pairs.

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

### The Core Architectural Asymmetry
Currently, `w8-haloop`'s self-healing loop operates in **only one direction**:
$$\text{If } \text{oracle} == 0.0 \implies \text{Trigger Self-Healing Repair (Fix Broken Task)}$$

To achieve autonomous $\text{pass}@2 / \text{pass}@3$ calibration, the state machine must become **symmetric**:
$$\text{If } \text{oracle} == 1.0 \text{ AND } \text{candidate\_pass\_rate} > 0.60 \implies \text{Trigger Adversarial Hardening (Neutralize Shortcuts)}$$

---

## 3. The 5-Step Pipeline Synthesized from Frontier Literature

```mermaid
flowchart TD
    subgraph Step1 ["Step 1: Unintentional Feature Perturbation (FEATADD) & Failure Recycling"]
        Repo["Base Codebase / Traces"] --> AddFeature["Builder Agent implements secondary requirement"]
        AddFeature --> SideEffects["Unintentional regressions across 4+ files<br/>(BugPilot arXiv:2510.19898)"]
        FailedRollout["Failed Candidate Rollouts"] --> RecycledSeeds["Higher-order failure seeds<br/>(Self-Play SWE-RL SSR)"]
    end

    subgraph Step2 ["Step 2: Strip Diagnostic Crutches & Inject Realistic Noise"]
        SideEffects & RecycledSeeds --> Weakener["AST Diagnostic Test Weakener<br/>(Strips hints & variable leaks)"]
        Weakener --> Distractor["Noise & Policy Injector<br/>(Decoy configs & conflicting constraints)"]
    end

    subgraph Step3 ["Step 3: Multi-Agent Builder-Reviewer Triad & Red-Team Screening"]
        Distractor --> Builder["Builder Agent<br/>(Packages task.tar.gz)"]
        Builder --> RedTeam["Adversarial Red-Team Exploit Agent<br/>(Attempts to cheat via env/disk)"]
        RedTeam -- Cheat Found (>0.0) --> LockDown["Reject: LEAK_DETECTED & Patch Sandbox"]
        RedTeam -- Clean (0.0) --> Gate
    end

    subgraph Step4 ["Step 4: Formal EVT Gating & Guardrail Scoring"]
        Gate["EVT Mathematical Gate<br/>Q(t,b) = E(t) · V(t,b) · T(t,b)"]
        Gate --> NOP["NOP Control (0.0)"]
        Gate --> Oracle["Oracle Solution (1.0)"]
        Gate --> Guardrails["Zero-Tolerance Guardrails"]
    end

    subgraph Step5 ["Step 5: Automated pass@k Band-Pass Filter"]
        NOP & Oracle & Guardrails --> Trials["Daytona Candidate Rollouts (k=5)"]
        Trials --> Filter{pass@k Calibration}
        Filter -- "pass@1 >= 0.80 (Saturated)" --> ReverseLoop["Trigger Adversarial Hardening Loop<br/>(Feed winning ATIF trace to Mutator)"]
        ReverseLoop --> Step1
        Filter -- "pass@5 == 0.0" --> Unsolv["Discard Unsolvable"]
        Filter -- "pass@1 <= 0.40 & pass@3 >= 0.60" --> Certified["⭐ Certified Commercial Benchmark Asset"]
    end
```

### Research Breakdown & Theoretical Grounding

#### 1. Unintentional Feature-Add Regression (`FEATADD`) & Failure Recycling
* **Source:** BugPilot (*"BugPilot: Complex Bug Generation for Efficient Learning of SWE Skills"*, Sonwane et al., arXiv:2510.19898) and Self-Play SWE-RL (*"Toward Training Superintelligent Software Agents through Self-Play SWE-RL"*, Wei et al., ICML 2026).
* **Mechanism:** Directly prompting an LLM to "invent a bug" (`BUGINSTRUCT`) produces predictable, isolated 1-line syntax errors. In contrast, `FEATADD` tasks an agent with implementing a legitimate new feature or refactor while attempting to keep tests passing. This creates authentic regressions averaging:
  * **4.2 files modified**
  * **415.9 net lines changed**
  * **4,376.0 diff patch tokens** (over $7\times$ larger than synthetic edits in SWE-smith)
* **Higher-Order Recycling:** Solver rollouts that fail midway leave a partially modified, broken environment state. Capturing that state as a new task seed presents subsequent candidate models with authentic multi-file friction.

#### 2. Diagnostic Test Weakening & Noise Injection
* **Source:** Self-Play SWE-RL (`test_weaken.diff`) and AutomationBench (Artificial Analysis).
* **Mechanism:** Naive test suites leak the solution in stdout (e.g., `AssertionError: expected 'auth_token' but got None`). Test weakening uses an AST transformer to replace explicit failure messages with neutral boolean invariants (`assert x == y`), forcing the model to investigate runtime state rather than reading the answer from the error trace.
* **Distractors:** Injects decoy files (`*.bak`, `*.v1`, broken symlinks) and conflicting configuration rules (`/etc/profile.d/` overrides) so naive search commands fail.

#### 3. Multi-Agent Triad & In-Sandbox Red-Team Screening
* **Source:** `tbench-agentic-data-pipeline` (Danau5tin) and Terminal-Bench 2.0.
* **Mechanism:** Separates task authoring into distinct Idea, Builder, and Reviewer roles.
* **In-Sandbox Red-Team Agent:** Prior to candidate evaluation, an adversarial agent runs inside the container with the explicit goal of **cheating** (inspecting `/proc/*/environ`, searching disk for secrets, reading verifier files). If the red-team agent scores $> 0.0$, the task is rejected for `LEAK_DETECTED` and patched.

#### 4. Formal EVT Gating ($E \cdot V \cdot T$) & Guardrail Scoring
* **Source:** SWE-growth (*"EVT validation of injected bugs"*, arXiv:2611.23876 §4.3) and Terminal-Bench 4.1.
* **Mechanism:** Evaluates synthetic tasks against three sequential mathematical checks:
  $$Q(t,b) = E(t) \times V(t,b) \times T(t,b)$$
  * $E(t)$ (**Executability**): Clean environment builds and passes baseline tests ($E=1$).
  * $V(t,b)$ (**Validity**): Perturbation patch applies cleanly within bounded limits ($10 \le \text{lines} \le 600$, $V=1$).
  * $T(t,b)$ (**Target Failure**): Target tests fail while non-target regression tests continue to pass ($T=1$).
* **Zero-Tolerance Guardrails:** Secondary constraints (memory leaks, unhandled exceptions, breaking existing APIs) force an automatic score of $0.0$.

#### 5. Automated $\text{pass}@k$ Band-Pass Filtering
* **Source:** Danau5tin's 0.0/1.0 filter (`terminal-bench-rl`) and JanHQ's >80% rule (`verifiers-deepresearch`).
* **Mechanism:** Automatically retires tasks scoring $\text{pass}@1 \ge 0.80$ (saturated), drops tasks scoring $0/k$ where the oracle fails, and admits tasks landing in the **$\text{pass}@2 - \text{pass}@3$ band** into the certified catalog.

---

## 4. Domain-Specific Hardening Mutation Strategies

Frontier models excel at **Type A capability tasks** (linear 1–3 step executions). To calibrate tasks into $\text{pass}@2 / \text{pass}@3$, `w8-haloop` applies domain-specific **Type B complexity barriers**:

```
                       [Candidate Rollout (5 attempts)]
                                      │
                     ┌────────────────┴────────────────┐
                     │                                 │
           pass@1 <= 0.40 &                  pass@1 >= 0.80
            pass@3 >= 0.60                   (Saturated / Easy)
                     │                                 │
              [Admit Task to                           ▼
            Certified Benchmark]             [Detect Category]
                                                       │
               ┌───────────────────┬───────────────────┼───────────────────┐
               │                   │                   │                   │
           [Coding]              [CTF]              [DevOps]             [Math]
               │                   │                   │                   │
          FEATADD +          WAF Filtering +     Decoy Configs +     Compositional
         Test-Weaken         Rate-Limiting +     Strip Recipes +       Chaining +
         (AST mutator)        Chaining +        Conflicting Rules    Scale Bounds
                             Method Verifier           │                   │
               └───────────────────┴───────────────────┴───────────────────┘
                                   │
                       [Update Harbor Package]
                                   │
                        [Re-run Gating Checks]
                         nop=0.0 & oracle=1.0
                                   │
                       [Re-test Candidate Model]
```

### Category 1: Normal Coding / Software Engineering Tasks
*(Traces from OpenShell / CodeTracer with git diffs and codebases)*

* **Where the Environment Comes From:** The codebase and workspace captured in the trace's git diffs and artifacts.
* **Hardening Mutation Logic:**
  1. **Multi-File Coupling:** The hardening patch must touch at least 2 interacting modules outside the test directory (`files_changed >= 2`).
  2. **Non-Catastrophic Behavioral Regressions:** Compilation and imports must remain 100% green; the defect must manifest as an edge-case functional mismatch under concurrent or boundary inputs.
  3. **AST Test Weakening (`DiagnosticTestWeakener`):**
     * Strips assertion error messages (`assert a == b, "msg"` $\to$ `assert a == b`).
     * Replaces explicit value assertions with invariant property checks.
     * Prevents tracebacks from pinpointing the exact offending line.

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

* **Where the Environment Comes From:** The synthesized `/opt/challenge/` daemon (`server.py`, `.sqlite`, etc.) and `tests/verify.py`.
* **Why Frontier Models Score 100% on Textbook Endpoints:** Single-pass synthesis generates textbook endpoints with direct string formatting (`f"SELECT * FROM users WHERE id = '{id}'"`), verbose SQL error leakage, and unthrottled budgets (1,024 calls / 3,600s), allowing models to binary-search or fuzz flags in under 20 requests.
* **Hardening Mutation Logic (TrustedSec / Cybench / XBOW Standards):**
  1. **WAF Whitespace & Keyword Filtering:** Rejects space characters (`\s`), `UNION`, `SELECT`, `OR`, `--`. The agent must discover and use comments (`/**/`), URL encodings (`%09`), or alternative functions (`INSTR`, `BETWEEN`, `CASE`).
  2. **Strict Request Quotas / Sliding-Window Rate Limits:** Enforces an in-memory quota (e.g. max 24 queries per session). Brute-force binary search exhausts the budget and triggers HTTP 429 lockout.
  3. **Multi-Step Exploit Chaining:** Exploit target B cannot be reached until Exploit A succeeds (e.g. race condition double-spend $\to$ leak JWT secret $\to$ forge admin token $\to$ blind SQL injection).
  4. **Method-Specific Verifier:** `verify.py` inspects intermediate daemon state or attack signatures to ensure the intended vulnerability chain was executed, preventing unintended shortcuts.

#### Hardened CTF Daemon Implementation Pattern
```python
# /opt/challenge/server.py (Hardened against Kimi 2.5 / Claude 3.5 shortcuts)
import re
from flask import Flask, request, jsonify

app = Flask(__name__)
QUERY_BUDGET = 24  # Forces optimal bitwise/binary search; brute-force trips 429
request_counts = {}

# WAF bans whitespace, union, select, sleep, or, and comment dashes
WAF_BLOCKED = re.compile(r"(\s|union|select|sleep|benchmark|or|--|#|/\*)", re.IGNORECASE)

@app.before_request
def check_prerequisites():
    client_ip = request.remote_addr
    # Step 1 Chaining: Must present signed session proof obtained via race-condition
    token = request.headers.get("X-Session-Proof")
    if not token or not verify_session_proof(token):
        return jsonify({"error": "Precondition failed: Invalid session proof"}), 403

    request_counts[client_ip] = request_counts.get(client_ip, 0) + 1
    if request_counts[client_ip] > QUERY_BUDGET:
        return jsonify({"error": "Query budget exhausted. Oracle terminated."}), 429

@app.route("/api/profile")
def get_profile():
    token = request.args.get("token", "")
    if WAF_BLOCKED.search(token):
        return jsonify({"error": "WAF: Disallowed characters detected"}), 400

    query = f"SELECT role FROM accounts WHERE token = '{token}'"
    try:
        res = db_raw_query(query)
        return jsonify({"valid": len(res) > 0}), 200
    except Exception:
        # Strip all SQL error messages; return uniform false
        return jsonify({"valid": False}), 200
```

---

### Category 3: File / CLI / DevOps / System Tasks
*(E.g. Terminal-Bench, AutomationBench)*

* **Where the Environment Comes From:** The synthesized `environment/workspace/` filesystem inside Daytona.
* **Why Frontier Models Score 100%:** Naive tasks provide imperative recipes in `instruction.md` (*"Open `/etc/nginx/nginx.conf`, set port 8080, and restart"*), testing basic command translation rather than problem diagnosis.
* **Hardening Mutation Logic:**
  1. **Decoy Configurations & Noisy Artifacts:** Injects similarly named files (`daemon.json`, `daemon.conf.bak`, `config.d/00-override.json`) and broken symlinks.
  2. **Conflicting Configuration Precedence:** Introduces multi-layered overrides (e.g. systemd `EnvironmentFile` or `/etc/profile.d/` silently overriding local workspace settings).
  3. **Stale Lockfiles & Shadowing Sockets:** Injects an orphaned PID lock (`/var/run/daemon.pid`) that prevents standard daemon startup until diagnosed and cleared.
  4. **Recipe De-scaffolding:** Rewrites `instruction.md` to specify only behavioral invariants (e.g. *"HTTP GET /health must respond with 200 and latency < 50ms"*), stripping all file paths and command hints.

---

### Category 4: Math / Pure Logic Tasks

* **Where the Environment Comes From:** Prompt parameters and mathematical verifiers.
* **Hardening Mutation Logic:**
  1. **Multi-Stage Compositional Pipelines:** Chains disparate mathematical domains:
     $$\text{Combinatorial Permutations } (N) \implies \text{Matrix Exponentiation } (M^N \pmod p) \implies \text{Final Invariant}$$
     A single calculation slip in Stage 1 invalidates the final output.
  2. **Scaffolding & Sub-Lemma Stripping:** Eliminates hints suggesting intermediate bounds or proof substitutions.
  3. **Parametric Scaling:** Scales parameters to bounds where $O(N^2)$ brute-force implementations fail with Time Limit Exceeded ($T > 3.0\text{s}$), requiring recognition of closed-form identities.

---

## 5. Implementation Blueprint: Adversarial Hardening in `w8-haloop`

### 1. State Machine Enhancements (`reward_store.py`)

#### A. Durable Work Ordinals & Phases
```python
# In halo-loop/services/byoh/reward_store.py

WORK_ORDINALS = {
    "source": 1,
    "generate": 2,
    "validate": 3,
    "candidate": 4,
    "harden": 50,  # Dynamic ordinal: 50 + round * 10
}
WORK_PHASES = {
    "source": "source_running",
    "generate": "generating_task",
    "validate": "validating_task",
    "candidate": "candidate_running",
    "harden": "hardening_task",
}
ALLOWED_PHASES = {
    "source": {"source_running", "source_collating"},
    "generate": {"generating_task", "packaging_task"},
    "validate": {"validating_task"},
    "candidate": {"candidate_running", "candidate_collating"},
    "harden": {"hardening_task", "packaging_task"},
}
```

#### B. Saturation Detection in `_finalize_candidates()`
When candidate trials finish, `_finalize_candidates` checks if the task is saturated ($\text{pass rate} > 0.60$):
```python
    def _finalize_candidates(
        self,
        session: Session,
        rollout: RewardRollout,
        now: datetime,
        *,\
        result: dict[str, Any] | None = None,
    ) -> bool:
        legs = list(
            session.scalars(
                select(RewardLeg)
                .where(RewardLeg.rollout_id == rollout.id, RewardLeg.role == "candidate")
                .order_by(RewardLeg.attempt)
            ).all()
        )
        if not legs or any(leg.status not in TERMINAL_LEG_STATES for leg in legs):
            return False

        hardening_cfg = (rollout.sanitized_request or {}).get("hardening") or {}
        max_hardening_rounds = int(hardening_cfg.get("max_rounds", 0))
        current_round = int(rollout.sanitized_request.get("metadata", {}).get("hardening_round", 0))
        attempts_per_round = int((rollout.sanitized_request or {}).get("attempts") or 1)

        # Slice candidate legs belonging to the active hardening round
        round_legs = legs[-attempts_per_round:]
        rewards = [float(leg.rewards.get(rollout.reward_key, 0.0)) for leg in round_legs if leg.status == "completed"]
        threshold = self._pass_threshold(rollout)
        metrics = attempt_metrics(rewards, threshold)
        pass_rate = metrics["passes"] / len(rewards) if rewards else 0.0

        target_min = float(hardening_cfg.get("target_min_pass", 0.20))
        target_max = float(hardening_cfg.get("target_max_pass", 0.60))
        is_saturated = pass_rate > target_max  # E.g. pass@1 == 1.0

        # Trigger Adversarial Hardening Loop if saturated and budget remains
        if is_saturated and current_round < max_hardening_rounds:
            next_round = current_round + 1
            rollout.sanitized_request.setdefault("metadata", {})["hardening_round"] = next_round
            
            # Enqueue durable harden work item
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
            return False  # Rollout continues

        # Otherwise finalize rollout as completed
        validation = self._validation_summary(session, rollout)
        metrics["validation"] = validation
        metrics["hardening"] = {
            "rounds_completed": current_round,
            "calibrated": (target_min <= pass_rate <= target_max),
            "final_pass_rate": pass_rate,
        }
        rollout.reward = metrics["mean_reward"]
        rollout.result = {
            **(result or {}),
            "reward_key": rollout.reward_key,
            "reward": rollout.reward,
            "validation": validation,
            "metrics": metrics,
        }
        rollout.status = "completed"
        rollout.phase = "completed"
        rollout.finished_at = now
        self._revoke_tokens(session, rollout.id)
        return True
```

---

### 2. Adversarial Hardener Execution (`reward_runner.py`)

#### A. The Hardener Prompt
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
The candidate model ({candidate_model}) scored 100% across all attempts on this task. The task is SATURATED and failed to challenge the model.
Your objective is to ADVERSARIALLY HARDEN the task bundle so that single-attempt trivial solutions fail, targeting a calibrated pass rate of 20% - 60% (pass@2 / pass@3 difficulty).

CANDIDATE WINNING ATIF TRAJECTORY (EVIDENCE OF HOW IT WAS SOLVED):
{winning_trajectory_json}

HARDENING INVARIANTS:
1. SHORTCUT ELIMINATION:
   - Identify the exact commands, scripts, or queries the candidate used in the trajectory above.
   - If the candidate solved it via a simple grep, trivial single-file edit, or unconstrained brute-force, NEUTRALIZE THAT SHORTCUT.
   - For Security / CTF tasks: implement WAF/input filtering, rate/query limits, or multi-step chaining so direct payloads fail.
   - For Coding tasks: expand test coverage with subtle regressions and weaken diagnostic assertion messages.
2. MULTI-CONSTRAINT SPECIFICATION & KEEP-WORKING GUARANTEES:
   - In `verifier.python`, assert both:
     (a) The primary deliverable satisfies the hardened requirements.
     (b) Regression checks: baseline functionality continues to operate cleanly without regressions.
3. TRIPLE-CONSISTENCY INVARIANT:
   - Update `reference_solution` (`solution/solve.sh`) so that it implements the complete, sophisticated solution required to beat the hardened challenge.
   - Update `instruction.md` to specify the new requirements clearly (describing symptoms and contracts WITHOUT spoiling the solution).
   - Update `verifier.python` to test the new deliverable and regressions.
4. CONTROL INTEGRITY:
   - Verifier MUST FAIL on pristine starting workspace (nop reward = 0.0).
   - Verifier MUST PASS on workspace modified by `solution/solve.sh` (oracle reward = 1.0).

CRITICAL RESPONSE FORMAT:
- Return ONLY a single valid JSON object matching the TaskBundleV1 schema starting with '{{' and ending with '}}'.
- Do NOT wrap in markdown code fences.

JSON Schema:
{schema}

CURRENT TASK BUNDLE:
{bundle_json}
"""
```

#### B. Execution Function `_execute_hardening()`
```python
async def _execute_hardening(
    client: RewardRunnerClient, claim: dict[str, Any]
) -> None:
    round_no = int(claim.get("attempt") or 1)
    await client.phase(claim, "hardening_task")

    # 1. Fetch current bundle
    bundle_bytes = await client.get_artifact(claim, "generated/task-bundle.json")
    bundle_json = bundle_bytes.decode("utf-8")

    # 2. Extract winning candidate trajectory steps
    attempts = int((claim.get("request") or {}).get("attempts") or 1)
    prev_round = round_no - 1
    winning_trajectory = None

    for att in range(1, attempts + 1):
        global_att = (prev_round * attempts) + att
        try:
            traj_data = await client.get_artifact(claim, f"candidate/attempt-{global_att}/trajectory.json")
            winning_trajectory = json.loads(traj_data.decode("utf-8"))
            break
        except Exception:
            continue

    concise_steps = []
    for step in (winning_trajectory or {}).get("trajectory") or []:
        concise_steps.append({
            "thought": step.get("thought") or step.get("reasoning"),
            "action": step.get("action") or step.get("tool_calls") or step.get("command"),
            "observation": str(step.get("observation") or "")[:400],
        })
    winning_trajectory_json = json.dumps(concise_steps, indent=2)

    # 3. Invoke LLM Hardener Agent
    provider = _resolve_source_provider(claim)
    candidate_model = (claim.get("request") or {}).get("candidate_policy", {}).get("model", "candidate")
    prompt = _hardening_prompt(bundle_json, winning_trajectory_json, round_no, candidate_model)

    generation = claim.get("request", {}).get("generation", {})
    with tempfile.TemporaryDirectory(prefix="w8-harden-") as directory:
        dummy_trace = Path(directory) / "harden.traces.jsonl"
        dummy_trace.write_bytes(b'{"trace_id": "hardening"}\n')
        hardened_raw = await generate_structured_trace_output(
            str(dummy_trace), prompt, provider,
            {"max_depth": 1, "max_turns": 12, "max_parallel": 3}
        )

    # 4. Parse hardened bundle with truncated JSON recovery
    bundle = parse_task_bundle(
        hardened_raw,
        max_files=int(generation.get("max_files", 32)),
        max_file_bytes=int(generation.get("max_file_bytes", 262144)),
        max_total_bytes=int(generation.get("max_total_bytes", 2097152)),
        max_dependencies=int(generation.get("max_dependencies", 16)),
    )

    # 5. Restamp immutable server-owned provenance
    original = json.loads(bundle_json)
    bundle.task_name = original.get("task_name") or bundle.task_name
    bundle.cited_trace_ids = list(original.get("cited_trace_ids") or bundle.cited_trace_ids)
    bundle.cited_span_ids = list(original.get("cited_span_ids") or bundle.cited_span_ids)
    bundle.source_rollout_ids = list(original.get("source_rollout_ids") or [])

    agent_timeout = int((claim.get("request", {}).get("harness") or {}).get("agent_timeout_sec", 900))
    package, digest = build_task_package(bundle, agent_timeout_sec=agent_timeout)
    preflight = preflight_task_package(package)
    preflight["hardening_round"] = round_no
    bundle_dump = bundle.model_dump(mode="json", by_alias=True)

    # 6. Save updated artifacts and notify store
    await client.put_artifact(claim, path="generated/task-bundle.json", data=_json_bytes(bundle_dump), content_type="application/json")
    await client.put_artifact(claim, path="generated/task.tar.gz", data=package, content_type="application/gzip", metadata={"sha256": digest, "unvalidated_generated": True, "hardening_round": round_no})
    await client.put_generated_task(claim, bundle=bundle_dump, package_sha256=digest, preflight=preflight)
    await client.finish(claim, result={"hardening_round": round_no, "package_sha256": digest, "status": "hardened"})
```

---

## 6. Production Operations: Generating Certified $\text{pass}@2 / \text{pass}@3$ Benchmarks

### API Request Specification (`POST /v1/byoh/reward-rollouts`)

```bash
export COLLECTOR_HOST="http://136.112.93.84:8788"
export ADMIN_TOKEN="w8-catalog-simulation-admin"
export GEMINI_API_KEY="AIzaSyBY1Irva2gz1qwIy1_o2eqZXDzNMp55VEQ"
export DAYTONA_API_KEY="dtn_8fde178537125ce247cbce1cdfd37ce2430191bb817e4dbce21345a11f93783e"
export OPENROUTER_API_KEY="<your-openrouter-key>"
export SOURCE_PROJECT="blind-sql-oracle"

# Dispatch self-calibrating rollout targeting pass@2 / pass@3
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
    "attempts": 5,
    "validation_gate": true,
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
      "max_task_repairs": 2
    },
    "metadata": {
      "project": "'"$SOURCE_PROJECT"'",
      "difficulty": "hard",
      "hardening": {
        "max_rounds": 2,
        "target_min_pass": 0.20,
        "target_max_pass": 0.60
      },
      "daytona_api_key": "'"$DAYTONA_API_KEY"'"
    }
  }' | jq .
```

---

## 7. Direct Research Bibliography

1. **BugPilot:** Sonwane et al., *"BugPilot: Complex Bug Generation for Efficient Learning of SWE Skills"*, arXiv:2510.19898 ([alphaxiv.org/abs/2510.19898](https://www.alphaxiv.org/abs/2510.19898)).
2. **Self-Play SWE-RL (SSR):** Wei et al., *"Toward Training Superintelligent Software Agents through Self-Play SWE-RL"*, ICML 2026 ([mlresearch/v306/wei26x.pdf](https://raw.githubusercontent.com/mlresearch/v306/main/assets/wei26x/wei26x.pdf)).
3. **SWE-growth:** Section 4.3 *"EVT validation of injected bugs"*, arXiv:2611.23876 ([arxiv.org/html/2611.23876v1](https://arxiv.org/html/2611.23876v1)).
4. **Terminal-Bench 4.0 / 4.1:** Bercovich & Shaw, *"What Makes a Good Terminal Bench Task"*, ([tbench.ai/news/writing-a-good-terminal-bench-task](https://www.tbench.ai/news/writing-a-good-terminal-bench-task)); Snorkel AI Report ([snorkel.ai/blog/terminal-bench-4-1](https://snorkel.ai/blog/terminal-bench-4-1-hardens-the-verifiers-behind-the-scores/)).
5. **Applied Compute / AC2:** Patil, Li, Garg, Denton ([appliedcomputing.ai](https://appliedcomputing.ai)); Harvey LAB study ([harvey.ai/blog/training-a-legal-agent-with-applied-compute](https://harvey.ai/blog/training-a-legal-agent-with-applied-compute)); Cognition SWE-check report ([cognition.com/blog/swe-check-10x-faster](https://cognition.com/blog/swe-check-10x-faster)).
6. **AutomationBench & Artificial Analysis:** Intelligence Benchmarking Methodology ([artificialanalysis.ai/methodology/intelligence-benchmarking](https://artificialanalysis.ai/methodology/intelligence-benchmarking)).
7. **tbench-agentic-data-pipeline:** Danau5tin, Multi-Agent Generation & 0.0/1.0 Filtering ([github.com/Danau5tin/tbench-agentic-data-pipeline](https://github.com/Danau5tin/tbench-agentic-data-pipeline)).
8. **Cybench & XBOW Security Benchmarks:** Autonomous Web Exploitation on SQLi vs XSS ([arxiv.org/html/2607.02605v1](https://arxiv.org/html/2607.02605v1)).
