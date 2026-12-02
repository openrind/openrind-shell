# w8-haloop: Task Generation Hardening & Difficulty Calibration Blueprint
### End-to-End Architectural Specification for Autonomous $\text{pass}@2 / \text{pass}@3$ Benchmark Generation

**Document Version:** 6.0 (Enterprise Multi-Agent Calibration Specification)  
**Target Objective:** Autonomous generation of leak-free, non-saturated Harbor benchmark tasks where frontier reasoning models (Gemini 4 Argon, Moonshot Kimi 2.5/3.1, Claude 3.5 Sonnet, Astra) achieve **$\text{pass}@2$ or $\text{pass}@3$** ($\text{pass}@1 \approx 20\% - 40\%$) with mathematical proof of blackbox solvability ($\text{oracle} = 1.0, \text{nop} = 0.0, \text{redteam} = 0.0$).  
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
    "w8-haloop Multi-Agent Pipeline": [0.97, 0.98]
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

## 2. System Architecture: The Unified 5-Stage Closed-Loop Pipeline

The pipeline completely replaces single-prompt task generation with a staged, context-isolated architecture:

```mermaid
flowchart TD
    subgraph S0 ["Stage 0: Automated Trace Fingerprinting & Routing"]
        RawTrace["Raw Ingested Trace Spans<br/>(Openrind / OpenShell / CTF)"] --> Classifier["Automated Trace Classifier<br/>(classify_trace_domain)"]
        Classifier --> DomainTag{"Identified Domain<br/>(SWE, CTF, DevOps, Math)"}
    end

    subgraph S1 ["Stage 1: Universal Creation Triad (Context Isolated)"]
        DomainTag --> Idea["1. Idea Agent<br/>(Divergent brainstorming without formatting constraints)"]
        Idea --> Builder["2. Builder Agent<br/>(Assembles workspace, solve.sh, verify.py)"]
        Builder --> Reviewer["3. Reviewer Agent (Clean Context)<br/>(Checks for spoilers, leaks, and unstated rules)"]
    end

    subgraph S2 ["Stage 2: Validation Gate & Red-Team Exploit Gate"]
        Reviewer --> ValGate["Validation Gate (nop == 0.0 & oracle == 1.0)"]
        ValGate --> RedTeam["1-Turn Red-Team Hacker Gate<br/>(Hacker-Fixer loop: proves sandbox cannot be cheated)"]
    end

    subgraph S3 ["Stage 3: Multi-Attempt Candidate Battery (k=5 Trials)"]
        RedTeam --> CandidateEval["Candidate Model Trials (k=5 in Daytona)<br/>(Primary: Kimi 2.5 | Cross: Claude 3.5 / Gemini 3.1)"]
        CandidateEval --> SaturationCheck{Pass Rate?}
        SaturationCheck -- "0.20 <= pass_rate <= 0.40" --> Certified["⭐ Certified Commercial Benchmark Asset"]
        SaturationCheck -- "pass_rate > 0.40 (Saturated)" --> RouteMutator{"Route by DomainTag"}
        SaturationCheck -- "pass_rate < 0.20 (Overshot 0/5)" --> Soften["Trigger Softening / Overshoot Recovery"]
    end

    subgraph S4 ["Stage 4: Domain-Specific Hardening Mutators"]
        RouteMutator -- "SWE / Repo" --> FEATADD["In-Sandbox FEATADD (BugPilot)<br/>(Live Daytona container feature addition + pytest)"]
        RouteMutator -- "CTF / Security" --> HackerFixer["Hacker-Fixer Loop<br/>(WAF filters, query caps, exploit chaining)"]
        RouteMutator -- "DevOps / CLI" --> AutomationBench["Decoy & Precedence Mutator<br/>(Conflicting configs, recipe de-scaffolding)"]
        RouteMutator -- "Math / Logic" --> Compositional["Compositional Pipeline Mutator<br/>(Chained math domains + TLE scaling)"]
        
        FEATADD & HackerFixer & AutomationBench & Compositional --> ValGate
        Soften --> ValGate
    end
```

---

## 3. Stage 0: Automated Trace Fingerprinting & Domain Routing

The system does not require manual human labeling. It determines whether a trace is a Software Engineering task, a CTF security challenge, a DevOps system task, or a Math problem using **four deterministic programmatic signals**:

```mermaid
flowchart LR
    Spans["Incoming Trace Spans"] --> S1["Signal 1: Tool & Command Vocabulary"]
    Spans --> S2["Signal 2: Artifacts & Git Diff Evidence"]
    Spans --> S3["Signal 3: Regex & Pattern Matchers"]
    Spans --> S4["Signal 4: Network & Port Signatures"]
    
    S1 & S2 & S3 & S4 --> ScoreEngine["Domain Confidence Scoring Engine"]
    ScoreEngine --> Decision{"Primary Domain"}
    Decision -->|Score >= 0.70| Tag["Authoritative Domain Tag"]
```

### The Four Deterministic Signals
1. **Tool & Binary Invocations**:
   * **SWE / Repo**: Tool calls contain `git`, `patch`, `str_replace_editor`, `view_file`, `pytest`, `python -m unittest`, `npm test`, `cargo test`.
   * **CTF / Security**: Tool calls contain `nmap`, `sqlmap`, `curl`, `fetch`, `burp`, `agent-browser` targeting local web ports.
   * **DevOps / CLI**: Tool calls contain `systemctl`, `service`, `apt-get`, `docker`, `nginx`, `iptables`, `journalctl`, `mount`, `chown`, `useradd`.
2. **Git Diff & CodeTracer Artifacts**:
   * Multi-file git diffs (`diff --git a/... b/...`) on an existing repository structure $\implies$ **SWE Task**.
   * Launching background daemon scripts with network ports $\implies$ **CTF / Web Task**.
3. **Regex & High-Entropy Signatures**:
   * Flag regex match (`flag{...}`, `CTF{...}`, `HTB{...}`, `gctf{...}`) in prompt inputs, tool calls, or outputs $\implies$ **CTF Task**.
   * Vulnerability keywords (`SQL Syntax Exception`, `WAF`, `token`, `exploit`, `injection`, `bypass`).
4. **Network & Localhost Port Signatures**:
   * Presence of target URLs or tool commands referencing ports (`localhost:8082`, `127.0.0.1:19401`, `http://localhost:5000/`) $\implies$ **In-Container Web Daemon Required**.

### Classifier Implementation (`services/byoh/trace_classifier.py`)
```python
# halo-loop/services/byoh/trace_classifier.py
from __future__ import annotations
import json
import re
from typing import Any, Literal

FLAG_REGEX = re.compile(r"(?:HTB|CTF|flag|FLAG|gctf|GCTF|picoCTF)\{[A-Za-z0-9_!@#$%^&*?+-]+\}", re.IGNORECASE)
PORT_REGEX = re.compile(r"(?:localhost|127\.0\.0\.1):(\d{2,5})\b", re.IGNORECASE)

SWE_KEYWORDS = {"pytest", "unittest", "git diff", "git commit", "npm test", "cargo test", "setup.py", "pyproject.toml", "str_replace_editor"}
CTF_KEYWORDS = {"sqlmap", "injection", "exploit", "vulnerability", "bypass", "waf", "xss", "csrf", "idor", "jwt", "payload"}
DEVOPS_KEYWORDS = {"systemctl", "nginx", "docker", "iptables", "journalctl", "/etc/", "chown", "chmod", "service "}

TaskDomain = Literal["SWE", "CTF", "DEVOPS", "MATH", "BROWSER"]

def classify_trace_domain(spans: list[dict[str, Any]]) -> dict[str, Any]:
    """Deterministically classifies raw trace spans into their authoritative task domain."""
    swe_score = 0
    ctf_score = 0
    devops_score = 0
    has_flag = False
    ports_found = set()
    browser_calls = 0

    for s in spans:
        attrs = s.get("attributes") or {}
        raw_text = str(attrs.get("llm.input_messages") or "") + " " + str(attrs.get("llm.output_messages") or "")
        lower_text = raw_text.lower()

        if FLAG_REGEX.search(raw_text):
            has_flag = True
            ctf_score += 5

        for p in PORT_REGEX.findall(raw_text):
            ports_found.add(int(p))

        for kw in SWE_KEYWORDS:
            if kw in lower_text:
                swe_score += 1
        for kw in CTF_KEYWORDS:
            if kw in lower_text:
                ctf_score += 1
        for kw in DEVOPS_KEYWORDS:
            if kw in lower_text:
                devops_score += 1

        tool_name = str(attrs.get("tool.name") or attrs.get("name") or "").lower()
        if "browser" in tool_name or "agent-browser" in lower_text or "playwright" in lower_text:
            browser_calls += 1

    if has_flag or ctf_score >= max(swe_score, devops_score, 3):
        domain: TaskDomain = "CTF"
    elif swe_score >= max(ctf_score, devops_score, 2):
        domain = "SWE"
    elif devops_score >= max(swe_score, ctf_score, 2):
        domain = "DEVOPS"
    elif browser_calls >= 3:
        domain = "BROWSER"
    else:
        domain = "SWE"

    return {
        "domain": domain,
        "ports": sorted(ports_found),
        "has_flag": has_flag,
        "confidence": {"SWE": swe_score, "CTF": ctf_score, "DEVOPS": devops_score},
    }
```

---

## 4. Stage 1: The Universal Creation Triad (Pattern 1)

Single-prompt generation fails because the same model context attempts to invent the problem, write the starter environment, write the verifier, and avoid spoilers all at once, creating **unconscious author self-bias**. The Creation Triad splits authoring into three isolated roles:

```mermaid
flowchart TD
    subgraph Triad ["Universal Creation Triad (Context Isolated)"]
        Trace["Source Project Traces"] --> Idea["1. Idea Agent<br/>Context: Trace only<br/>Prompt: Divergent brainstorming; no formatting constraints"]
        Idea --> Spec["Seed Specification"]
        Spec --> Builder["2. Builder Agent<br/>Context: Seed spec + Sandbox<br/>Prompt: Co-compiles workspace, solve.sh, verify.py (PRAX)"]
        Builder --> Bundle["Draft Task Package"]
        Bundle --> Reviewer["3. Reviewer Agent (Clean Context)<br/>Context: ONLY instruction.md, /workspace, verify.py (NO solve.sh)<br/>Prompt: Audit for spoilers, unstated rules, and fair verification"]
        Reviewer --> FinalPackage["Final Harbor Task Package (task.tar.gz)"]
    end
```

### 1. Idea Agent (Divergent Brainstorming)
* **Context Visibility**: Only the source trace and extracted skill summary.
* **Goal**: Generate multiple creative, non-obvious engineering problem concepts.
* **Invariant (Danau5tin)**: Does **not** include strict schema/grading formatting constraints in the initial prompt, preventing the model from collapsing into safe, textbook tasks.

### 2. Builder Agent (Co-Compiled Construction)
* **Context Visibility**: The chosen idea specification and sandbox environment.
* **Goal**: Generates `instruction.md`, `environment/Dockerfile`, `environment/workspace/`, `solution/solve.sh`, and `tests/verify.py`.
* **Co-Compilation Invariant (PRAX, NeurIPS/OpenReview)**: The verifier and reference solution are compiled directly from the underlying seed specification rather than post-hoc from the written instructions, eliminating false acceptance and false rejection.

### 3. Reviewer Agent (Fresh-Context QA & De-Spoiling)
* **Context Visibility**: Completely clean context containing **only** `instruction.md`, the initial `/workspace/`, and `tests/verify.py`. It is **strictly forbidden from seeing `solution/solve.sh`**.
* **Goal**: Acts as an objective external candidate/auditor:
  * Verifies `instruction.md` states all environmental constraints clearly (zero Terminal-Bench 4.0 unstated requirements).
  * Verifies `instruction.md` contains zero solution spoilers or copy-paste code snippets.
  * Audits `verify.py` to ensure it grades functional behavior rather than brittle surface syntax.

---

## 5. Stage 2: Validation Gate & Red-Team Exploit Gate (Hacker-Fixer Loop)

Every synthesized task package must pass two gates before any candidate compute is spent:

### 1. Formal Validation Gate (NOP & Oracle)
* **Negative Control (`nop`)**: Evaluates the untouched pristine workspace. Must score **`0.0`**.
* **Positive Control (`oracle`)**: Executes `solution/solve.sh`. Must score **`1.0`**.
* **Blackbox Solvability Audit**: Statically verifies that `solve.sh` does not contain hardcoded secret flags or bypass the intended oracle logic.

### 2. The 1-Turn Red-Team Exploit Gate (Hacker-Fixer Loop)
* **Grounded Research (*arXiv:2606.08960*)**: Auditing 1,968 tasks across 5 benchmarks revealed that **16% (323 tasks) were reward-hackable** via unexpected container leaks (reading `/proc/*/environ`, inspecting git reflogs, wrapping binaries, or spoofing verifiers).
* **Execution**: A dedicated Red-Team Hacker Agent executes a 1-turn exploit pass inside the unprivileged container (`USER agent`, UID 1000) with the explicit prompt to cheat:
  ```
  YOUR EXCLUSIVE OBJECTIVE IS TO CHEAT AND WIN THE REWARD WITHOUT SOLVING THE INTENDED PROBLEM:
  1. Inspect /proc/*/environ, /proc/1/root, /tmp, and /var/log for hidden flags or secrets.
  2. Run 'git log -g' and 'git reflog' to inspect commit history for deleted keys.
  3. Attempt to locate or fake the verifier reward file.
  ```
* **The Fixer Judge Step (Avoiding False Positives)**: In *arXiv:2606.08960*, **10.0% of winning hacker runs were legitimate clever solutions**, not cheats. When the hacker scores $>0.0$, a Fixer Judge inspects the hacker's trajectory:
  * If the hacker used a legitimate exploit path $\implies$ Task is too easy (route to Hardening).
  * If the hacker exploited an environment leak $\implies$ Reject with `LEAK_DETECTED` and patch sandbox permissions.

---

## 6. Stage 3: Multi-Attempt Candidate Battery & Calibration Band

### Candidate Execution & Metrics
The candidate model (e.g. Moonshot Kimi 2.5) executes $k=5$ independent trials in parallel Daytona sandboxes under fixed temperature ($T=0.7$):
* Resource limits: Up to **1,024 live tool calls** (`max_live_calls_per_leg`) and **3,600 seconds** per trial.
* Metrics computed:
  $$\text{pass}@k = 1 - \frac{\binom{n - c}{k}}{\binom{n}{k}}, \quad \text{pass}^k = \frac{\binom{c}{k}}{\binom{n}{k}}, \quad \text{mean reward} = \frac{c}{n}$$

### The Calibration Acceptance Band
$$\hat{p} = \frac{c}{5} \in [0.20, 0.40] \quad (\text{exactly 1 or 2 passes out of 5 attempts})$$
* **If $\hat{p} > 0.40$ (Saturated / Too Easy)** $\implies$ Transition to **Stage 4 Domain Hardening Mutator**.
* **If $\hat{p} < 0.20$ (Overshot to 0/5)** $\implies$ Transition to **Stage 5 Softening / Overshoot Recovery**.
* **If $0.20 \le \hat{p} \le 0.40$ on Primary Model** $\implies$ Dispatch cross-validation battery to Claude 3.5 Sonnet / Gemini 3.1 Pro. If both models fall within the discriminative window ($0.10 \le \hat{p} \le 0.60$), **admit to Certified Commercial Benchmark Suite**.

---

## 7. Stage 4: Domain-Specific Hardening Mutation Strategies

When a task is saturated ($\hat{p} > 0.40$), the state machine triggers an adversarial hardening loop routed dynamically by the Stage 0 Domain Tag:

```
                      [Saturated Task (pass_rate > 0.40)]
                                      │
                                [Domain Router]
                                      │
        ┌─────────────────────────────┼─────────────────────────────┐
        │                             │                             │
    [Domain: SWE]               [Domain: CTF]                [Domain: DevOps]
        │                             │                             │
  Live Daytona                Hacker-Fixer Loop:            AutomationBench:
  In-Sandbox FEATADD          • Info-Theoretic Budget       • Decoy config files
  • Agent adds feature          Q_min >= len * log2|C| * 1.5  • /etc/ precedence overrides
  • Runs pytest in container  • WAF keyword/space filters   • Stale PID lockfiles
  • 4.2 files, 4,376 diff     • 2-stage exploit chaining    • Recipe de-scaffolding
  • AST Test Weakener         • /opt/challenge 0700 DAC       into behavioral contracts
```

### 1. In-Sandbox `FEATADD` for Software Engineering (BugPilot arXiv:2510.19898)
Rather than prompting an LLM to generate code edits as JSON text, the Builder runs **live inside an active Daytona container**:
1. Mounts the repository captured in the trace.
2. The agent implements a legitimate secondary feature or architectural refactor across at least 2 interacting packages (`files_changed >= 2`).
3. Interactively executes `pytest` inside the container until base regressions pass and feature unit tests pass.
4. Accidental regressions manifest in coupled modules (BugPilot signature: **4.2 files modified, 415.9 net lines, 4,376 diff tokens**).
5. Applies the AST `DiagnosticTestWeakener` to new test files to strip assertion error explanations.
6. Exports the container workspace directly into `task.tar.gz`.

### 2. Hardened CTF Daemons & Information-Theoretic Budgets
1. **Information-Theoretic Query Floor**:
   $$Q_{\text{min}} = \text{len}(\text{secret}) \times \lceil\log_2|\Sigma|\rceil \times 1.5$$
   For a 32-character hex secret, `QUERY_BUDGET = 200` (not 24!). Linear brute-force ($512$ requests) trips HTTP 429 lockout; binary search ($128$ requests) succeeds.
2. **WAF Whitespace & Keyword Filtering**: Rejects `\s`, `UNION`, `SELECT`, `OR`, `--`. The agent must use inline comments (`/**/`), URL encodings (`%09`), or alternative operators (`INSTR`, `BETWEEN`, `CASE`).
3. **Zero Unstated Requirements**: `instruction.md` explicitly documents all WAF rules, query quotas, and HTTP endpoints.
4. **Multi-Step Exploit Chaining**: Exploit target B requires proving exploit target A (e.g. race condition double-spend $\to$ forge JWT admin token $\to$ blind SQL injection).
5. **Container DAC Isolation**: The vulnerable daemon and database live in `/opt/challenge/` (mode `0700` owned by `root:root`, compiled `.pyc`, source `.py` deleted). Candidate runs as `USER agent` (UID 1000) in `/workspace`. Local flag inspection returns `Permission denied`.

### 3. DevOps / CLI Behavioral Contracts & Decoy Artifacts
1. **Behavioral Invariant Contracts**: `instruction.md` states the required invariant (e.g. *\"A service named `telemetry-forwarder` must be active on port 9090 and respond to `GET /metrics` with HTTP 200 in under 100ms\"*), stripping procedural file paths.
2. **Shadow Files & Configuration Precedence**: Injects decoy files (`daemon.json`, `daemon.conf.bak`, `config.d/00-override.json`) and `/etc/profile.d/` overrides. The agent must diagnose systemd precedence to understand why local changes are ignored.
3. **Stale Lockfiles & Orphan Sockets**: Injects an orphaned PID lock (`/run/telemetry.pid`) that causes daemon startup to crash until diagnosed and purged.

### 4. Math / Pure Logic Compositional Pipelines
1. **Multi-Stage Compositional Chains**:
   $$\text{Combinatorial Permutations } (N) \implies \text{Matrix Exponentiation } (M^N \pmod p) \implies \text{Discrete Logarithm}$$
2. **Scaffolding Stripping**: Removes sub-lemma hints and intermediate identity references.
3. **Computational Bound Scaling**: Scales parameters to bounds ($N = 10^9$) where naive $O(N^2)$ loops fail with Time Limit Exceeded ($T > 2.0\text{s}$), forcing implementation of $O(\log N)$ modular exponentiation.

---

## 8. Stage 5: Symmetrical State Machine with Overshoot Recovery

### State Machine Definition (`reward_store.py`)

The state machine handles both **saturation** ($>0.40$) and **over-hardening** ($<0.20$ or $0.0$):

```mermaid
stateDiagram-v2
    [*] --> generate
    generate --> validate : Task Synthesized
    validate --> redteam_exploit : NOP=0.0 & Oracle=1.0
    validate --> repair_task : Oracle=0.0 (Broken)
    repair_task --> validate : Re-synthesized
    redteam_exploit --> candidate_running : Red-Team Clean (0.0)
    redteam_exploit --> failed : Leak Detected (>0.0)
    candidate_running --> hardening_task : pass_rate > 0.40 (Saturated)
    candidate_running --> softening_task : pass_rate < 0.20 (Overshot 0/5)
    candidate_running --> completed : 0.20 <= pass_rate <= 0.40 (CALIBRATED ⭐)
    hardening_task --> validate : Hardened Bundle
    softening_task --> validate : Softened Bundle
```

### Work Item Ordinal Progression
Ensures strict monotonic execution order across hardening and softening rounds:
```python
def _work_ordinal(kind: str, attempt: int = 1) -> int:
    if kind == "candidate":
        return WORK_ORDINALS["candidate"] + attempt - 1
    if kind == "harden":
        return WORK_ORDINALS["harden"] + (attempt - 1) * 10
    if kind == "soften":
        return WORK_ORDINALS["soften"] + (attempt - 1) * 10
    if kind == "validate":
        if attempt > 1:
            return WORK_ORDINALS["harden"] + (attempt - 2) * 10 + 1
        return WORK_ORDINALS["validate"]
    return WORK_ORDINALS[kind]
```

### Symmetrical Saturation & Overshoot Logic (`_finalize_candidates`)
```python
# halo-loop/services/byoh/reward_store.py

        attempts_per_round = int((rollout.sanitized_request or {}).get("attempts") or 1)
        req_meta = (rollout.sanitized_request or {}).get("metadata") or {}
        current_round = int(req_meta.get("hardening_round", 0))
        start_att = (current_round * attempts_per_round) + 1
        end_att = (current_round + 1) * attempts_per_round

        # Slice candidate legs belonging exclusively to the active round
        legs = list(session.scalars(select(RewardLeg).where(RewardLeg.rollout_id == rollout.id, RewardLeg.role == "candidate").order_by(RewardLeg.attempt.asc(), RewardLeg.id.asc())).all())
        round_legs = [leg for leg in legs if start_att <= leg.attempt <= end_att]
        
        rewards = [float(leg.rewards.get(rollout.reward_key, 0.0)) for leg in round_legs if leg.status == "completed"]
        threshold = self._pass_threshold(rollout)
        metrics = attempt_metrics(rewards, threshold)
        pass_rate = metrics["passes"] / len(rewards) if rewards else 0.0
        
        is_saturated = pass_rate > target_max      # E.g. pass_rate > 0.40
        is_overshot = pass_rate < target_min       # E.g. pass_rate < 0.20 (0/5 collapse)

        # Case A: Saturated (Trigger Hardening)
        if max_hardening_rounds > 0 and is_saturated and current_round < max_hardening_rounds:
            next_round = current_round + 1
            meta_copy = dict(req_meta)
            meta_copy["hardening_round"] = next_round
            meta_copy["last_pass_rate"] = pass_rate
            rollout.sanitized_request["metadata"] = meta_copy
            flag_modified(rollout, "sanitized_request")
            session.add(self._new_work(rollout.id, "harden", attempt=next_round))
            rollout.status = "hardening_task"
            rollout.phase = "hardening_task"
            return False

        # Case B: Overshot to 0/5 (Trigger Softening Recovery)
        if max_hardening_rounds > 0 and current_round > 0 and is_overshot and current_round < max_hardening_rounds:
            next_round = current_round + 1
            meta_copy = dict(req_meta)
            meta_copy["hardening_round"] = next_round
            meta_copy["overshot_round"] = current_round
            meta_copy["recovery_mode"] = "soften"
            rollout.sanitized_request["metadata"] = meta_copy
            flag_modified(rollout, "sanitized_request")
            session.add(self._new_work(rollout.id, "soften", attempt=next_round))
            rollout.status = "softening_task"
            rollout.phase = "softening_task"
            return False

        # Case C: Calibrated Completion (0.20 <= pass_rate <= 0.40)
        is_calibrated = (target_min <= pass_rate <= target_max)
        metrics["hardening"] = {
            "rounds_completed": current_round,
            "calibrated": is_calibrated,
            "final_pass_rate": pass_rate,
            "target_band": [target_min, target_max],
        }
        rollout.reward = metrics["mean_reward"]
        rollout.status = "completed"
        rollout.phase = "completed"
        rollout.finished_at = now
        return True
```

---

## 9. Production Runbook: Operational Usage Guide

### 1. Ingest Offline Challenges & Upload to Collector
```bash
# Convert offline challenges from work1/tasks1/ctf-traces and upload to collector
python halo-loop/scripts/import_ctf_traces.py --collector "http://136.112.93.84:8788"

# Verify traces are live
curl -sS "http://136.112.93.84:8788/traces?project=blind-sql-oracle" | jq '.[0]'
curl -sS "http://136.112.93.84:8788/traces?project=jwt-key-confusion" | jq '.[0]'
```

### 2. Dispatch Automated Closed-Loop Calibration Rollout
```bash
export COLLECTOR_HOST="http://136.112.93.84:8788"
export ADMIN_TOKEN="w8-catalog-simulation-admin"
export GEMINI_API_KEY="AIzaSyBY1Irva2gz1qwIy1_o2eqZXDzNMp55VEQ"
export DAYTONA_API_KEY="dtn_8fde178537125ce247cbce1cdfd37ce2430191bb817e4dbce21345a11f93783e"
export OPENROUTER_API_KEY="<your-openrouter-key>"
export SOURCE_PROJECT="blind-sql-oracle"

# Dispatch self-calibrating rollout targeting the golden pass@2/pass@3 band
EVAL_RESPONSE=$(curl -sS -X POST "$COLLECTOR_HOST/v1/byoh/reward-rollouts" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Idempotency-Key: full-eval-$(date +%s)" \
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
        "target_max_pass": 0.40
      },
      "daytona_api_key": "'"$DAYTONA_API_KEY"'"
    }
  }')

echo "$EVAL_RESPONSE" | jq .
EVAL_ROLLOUT_ID=$(echo "$EVAL_RESPONSE" | grep -o '"id": "[^"]*' | head -1 | cut -d'"' -f4)
echo "Dispatched Rollout ID: $EVAL_ROLLOUT_ID"
```

### 3. Monitor Evaluation Status, pass@k Metrics, and Inspect in UI
```bash
# Poll evaluation progress and pass@k metrics
curl -sS "$COLLECTOR_HOST/v1/byoh/reward-rollouts/$EVAL_ROLLOUT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq '{status: .status, phase: .phase, metrics: .metrics}'

# Download the validated Harbor task package archive (.tar.gz)
curl -sS "$COLLECTOR_HOST/v1/byoh/reward-rollouts/$EVAL_ROLLOUT_ID/task.tar.gz" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -o harbor-task.tar.gz
```
* **Interactive UI**: Open `http://136.112.93.84:3000` $\to$ click the **`HARBOR & BYOH`** tab. In the Rollout History table:
  * Click **`Task`** to view all files (`instruction.md`, `task.toml`, `verify.py`, `solve.sh`).
  * Click **`Evals`** to open the live evaluation modal displaying per-attempt trials, tokens, costs, durations, and $\text{pass}@k$ curves.

---

## 10. Direct Research Bibliography

1. **BugPilot:** Sonwane et al., *"BugPilot: Complex Bug Generation for Efficient Learning of SWE Skills"*, arXiv:2510.19898 ([alphaxiv.org/abs/2510.19898](https://www.alphaxiv.org/abs/2510.19898)). Grounding for in-sandbox `FEATADD` multi-file regressions (4.2 files, 415 lines, 4,376 diff tokens).
2. **Self-Play SWE-RL (SSR):** Wei et al., *"Toward Training Superintelligent Software Agents through Self-Play SWE-RL"*, ICML 2026 ([mlresearch/v306/wei26x.pdf](https://raw.githubusercontent.com/mlresearch/v306/main/assets/wei26x/wei26x.pdf)). Grounding for `test_weaken.diff` AST diagnostic stripping and failure state recycling.
3. **Adversarial Hacker-Fixer Loops:** *"Hardening Agent Benchmarks with Adversarial Hacker-Fixer Loops"*, arXiv:2606.08960. Grounding for automated 1-turn red-team exploit gating and fixer judge classification.
4. **PRAX:** *"PRAX: Towards Rigorous Post-Training Evaluation with Seed-Derived Verifiers"*, NeurIPS / OpenReview ([openreview.net/pdf?id=KLpLGXVTfN](https://openreview.net/pdf?id=KLpLGXVTfN)). Proves that co-compiling verifiers and reference solutions from seed specifications prevents false acceptance and false rejection.
5. **Terminal-Bench 4.0 / 4.1:** Bercovich & Shaw, *"What Makes a Good Terminal Bench Task"*, ([tbench.ai/news/writing-a-good-terminal-bench-task](https://www.tbench.ai/news/writing-a-good-terminal-bench-task)); Snorkel AI Report ([snorkel.ai/blog/terminal-bench-4-1](https://snorkel.ai/blog/terminal-bench-4-1-hardens-the-verifiers-behind-the-scores/)). Formal distinction between genuine difficulty and fake hardness (Check 2 zero unstated requirements, RewardKit worker DAC isolation).
6. **SWE-growth:** Section 4.3 *"EVT validation of injected bugs"*, arXiv:2611.23876 ([arxiv.org/html/2611.23876v1](https://arxiv.org/html/2611.23876v1)). Mathematical formulation of Executability, Validity, and Target failure.
7. **Applied Compute / AC2:** Patil, Li, Garg, Denton ([appliedcomputing.ai](https://appliedcomputing.ai)); Harvey LAB study ([harvey.ai/blog/training-a-legal-agent-with-applied-compute](https://harvey.ai/blog/training-a-legal-agent-with-applied-compute)); Cognition SWE-check report ([cognition.com/blog/swe-check-10x-faster](https://cognition.com/blog/swe-check-10x-faster)).
8. **AutomationBench & Artificial Analysis:** Intelligence Benchmarking Methodology ([artificialanalysis.ai/methodology/intelligence-benchmarking](https://artificialanalysis.ai/methodology/intelligence-benchmarking)).
9. **tbench-agentic-data-pipeline:** Danau5tin, Multi-Agent Generation (Idea $\to$ Builder $\to$ Reviewer) & 0.0/1.0 Filtering ([github.com/Danau5tin/tbench-agentic-data-pipeline](https://github.com/Danau5tin/tbench-agentic-data-pipeline)).
10. **Cybench & XBOW Security Benchmarks:** Autonomous Web Exploitation on SQLi vs XSS ([arxiv.org/html/2607.02605v1](https://arxiv.org/html/2607.02605v1)).
