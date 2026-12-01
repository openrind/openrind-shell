Yes—this is **much better** than single-prompt trace-to-task generation, and it directly eliminates the main reasons your tasks were scoring `1.0` (flag/source leaks on disk, verbose assertion tracebacks, and zero closed-loop feedback).

However, **as currently implemented, it will still frequently miss, overfit, or overshoot the `pass@2`–`pass@3` band**. Below is what is already strong, followed by **five concrete gaps** (including two specific bugs/edge cases in your pasted `reward_store.py` and CTF daemon) that you should fix.

---

### What Works Well Already

1. **Closing the loop with winning ATIF trajectories:** Feeding Kimi 2.5's actual winning commands into `_hardening_prompt` follows Terminal-Bench's empirical trajectory-audit principle—closing the exact shortcuts models exploit rather than guessing at difficulty.


2. **Tier 1 DAC isolation (`/opt/challenge` `0700` + `.pyc` + `USER agent`):** Prevents candidate agents from reading backend state or answers on disk, addressing a common RL-sandbox failure mode.


3. **`DiagnosticTestWeakener` (AST mutator):** Stripping assertion failure messages and `assertEqual` value leaks implements the traceback-hiding principle of Self-Play SWE-RL's test weakening (`test_weaken.diff`).



---

### 5 Gaps That Will Still Break `pass@2` / `pass@3` Calibration

#### 1. Coding/SWE Hardening Still Uses Prompted JSON Rewriting Instead of In-Sandbox `FEATADD`

In Section 2, your Coding/SWE strategy implements `DiagnosticTestWeakener` (AST stripping) and `_hardening_prompt` (asking an LLM to output a new `TaskBundleV1` JSON). Rewriting code inside a single JSON prompt is still **prompt-mode bug injection (`BUGINSTRUCT`-style)**, not **BugPilot's `FEATADD**`.

* **Why it matters:** BugPilot found that prompting for subtle bugs yields predictable, localized flaws, whereas running an agent *inside the container* to implement a realistic new feature while preserving tests generates complex, multi-file regressions (averaging 4.2 files and 4,376 diff tokens).


* **Fix:** Keep `_hardening_prompt` for CTF/DevOps/Math configs, but for Coding tasks, run the Hardener agent *inside* Daytona to modify files and run tests directly before repackaging `task.tar.gz`.

#### 2. High Risk of "Fake Hardness" and Unsolvable Blackbox Tasks (`QUERY_BUDGET = 24`)

Look closely at your hardened CTF snippet (`QUERY_BUDGET = 24`) and `_hardening_prompt`:

* **Mathematical impossibility masked by `oracle == 1.0`:** If a blind SQL oracle leaks 1 bit per query and the secret is 16–32 characters (128–256 bits), even optimal binary search needs ~112–256 queries. A cap of `24` makes the task **impossible for any blackbox solver**, yet `solve.sh` can still score `oracle = 1.0` if the generator wrote `solve.sh` with knowledge of the secret or a shortcut.
* **Unstated requirements (False Negatives):** Audits of frontier benchmarks found **41 of 65 Terminal-Bench 4.0 tasks** graded on unstated requirements and **23 of 113 DeepSWE tasks** marking valid solutions as failures. Terminal-Bench explicitly distinguishes genuine problem difficulty from "fake hardness" caused by hidden assumptions or overly strict/flaky verifiers.


* **Fix:** Require `_hardening_prompt` to document every added constraint (WAF rules, query budgets, latency limits) clearly in `instruction.md`, and audit `solve.sh` to confirm it discovers the flag purely via blackbox interaction without hardcoded secrets.



#### 3. Missing Red-Team Exploit Agent (In Blueprint, Missing in Codebase)

Your blueprint (Section 3) includes an **Adversarial Red-Team Exploit Agent**, but Section 2 shows only static `/opt/challenge` `0700` DAC isolation is implemented.

* **Why it matters:** In *Hardening Agent Benchmarks with Adversarial Hacker-Fixer Loops*, auditing 1,968 tasks across five benchmarks found **16% (323 tasks) were still reward-hackable** via unexpected vectors (wrapping system binaries, reading unguarded files, or exploiting verifier flaws). Terminal-Bench 4.1 had to adopt **RewardKit Workers** so submitted code runs as an unprivileged user completely isolated from test logic and reward files.


* **Fix:** Ensure `tests/verify.py` and expected outputs are unreachable by `USER agent` during execution, and add a 1-attempt red-team hacker pass (instructed to cheat rather than solve) before certifying any task.



#### 4. `k=5` Binomial Noise, Threshold Mismatch, and Single-Model Overfitting

* **Threshold mismatch:** Your diagram defines optimal hardness as `pass@1 <= 0.40 & pass@3 >= 0.60`, whereas `reward_store.py` sets `target_min = 0.20` and `target_max = 0.60`. At `3/5` passes (`0.60`), `reward_store.py` sets `calibrated = True`, even though `pass@1 = 0.60` fails `<= 0.40`.
* **Variance at `k=5`:** With only 5 trials, if a task's true single-attempt pass rate is `0.60` (still too easy), `1..3` out of `5` passes happens **65% of the time** by chance; if its true pass rate is `0.20`, `0/5` happens **33% of the time**.


* **Single-model overfitting:** Calibrating exclusively against Kimi 2.5 trajectories risks overfitting to Kimi's blind spots rather than general reasoning difficulty. Cross-check certified tasks on at least one other model family (e.g., Gemini 3.1 or Claude).



#### 5. Concrete Bugs / Edge Cases in Your Pasted `reward_store.py`

1. **Leg ordering bug in `_finalize_candidates()`:** You query `RewardLeg` with `.order_by(RewardLeg.attempt)` and slice `round_legs = legs[-attempts_per_round:]`. If Round 2 creates legs with `attempt = 1..5`, `order_by(RewardLeg.attempt)` interleaves Round 1 and Round 2 (`1, 1, 2, 2...`), corrupting `pass_rate`. Order by `(RewardLeg.created_at, RewardLeg.id)` or store `hardening_round` explicitly on `RewardLeg`.
2. **No overshoot handling when hardening drops to `0/5` (`0.0`):** If Round 1 was `1.0` and Round 2 drops to `0/5` (`pass_rate = 0.0`), `is_saturated` (`pass_rate > target_max`) is `False`, so `_finalize_candidates()` marks the rollout `completed` with `calibrated = False` instead of reverting to a softer constraint or discarding the overshoot.
3. **Check `harden` -> `validate` -> `candidate` chaining:** `_finalize_candidates()` only enqueues the `harden` work item (`ordinal = 50 + next_round * 10`). Make sure `_execute_hardening()` explicitly enqueues new `validate` (`nop`/`oracle`) and `candidate` work items (and verify that worker claiming respects the new ordinals relative to `WORK_ORDINALS["candidate"] = 4`).

---

### Bottom Line

Fixing the `RewardLeg` ordering bug, adding `0/5` overshoot recovery, keeping hardened constraints realistic/documented (like raising `QUERY_BUDGET` to match actual information-theoretic minimum bits), and adding the Red-Team exploit check will make this Two-Tier pipeline genuinely capable of producing reliable, non-saturated `pass@2` / `pass@3` tasks—especially once Coding `FEATADD` runs live inside Daytona.