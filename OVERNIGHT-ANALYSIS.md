# Harbor Evaluation & OPSD Self-Distillation Runbook

This guide contains production-tested commands for generating trace-derived Harbor benchmarks via Gemini 3.1, evaluating candidate models (SWE-agent on Daytona), and executing Perplexity-style OPSD self-distillation via Tinker when rollouts fail.

---

### How the Model Keys & Roles Actually Work

Inside `services/byoh/reward_runner.py`, the runner coordinates three distinct execution roles:

1. **Task Generation Model (HALO Synthesis):**
   * Driven by **`source_policy`**.
   * When `source_policy.portkey_config.provider` is `"google"` with an `AIzaSy...` key, the runner routes to Google (`gemini-3.1-pro-preview` / `gemini-4-argon`) to analyze source traces, author `instruction.md`, construct starting files in `/workspace`, write the reference solution `solution/solve.sh`, and generate the offline `tests/test.sh` verifier.
   * If configured with `"openrouter"` (`sk-or-...`), it routes through OpenRouter instead.
2. **Candidate Evaluation Model:**
   * Driven by **`candidate_policy`**.
   * Tested against the synthesized Harbor task inside an isolated Daytona container across $k$ attempts (`attempts: 5`) to measure $\text{pass}@k$.
3. **Execution Sandbox:**
   * Driven by **`metadata.daytona_api_key`** (or the cluster's `DAYTONA_API_KEY` secret). It provisions Daytona sandbox environments to execute the task.

---

### 1. Generate Harbor Task & Run Evaluation (Full Flywheel)

```bash
export COLLECTOR_HOST="http://136.112.93.84:8788"
export ADMIN_TOKEN="w8-catalog-simulation-admin"
export GEMINI_API_KEY="AIzaSyBY1Irva2gz1qwIy1_o2eqZXDzNMp55VEQ"
export DAYTONA_API_KEY="dtn_8fde178537125ce247cbce1cdfd37ce2430191bb817e4dbce21345a11f93783e"
export SOURCE_PROJECT="auditopenclaw"
export OPENROUTER_API_KEY="<your-openrouter-key>"

# Trigger full execution (Generate Harbor task via Gemini 3.1 + Eval Candidate via Daytona across 5 attempts)
EVAL_RESPONSE=$(curl -sS -X POST "$COLLECTOR_HOST/v1/byoh/reward-rollouts" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Idempotency-Key: full-eval-$(date +%s)" \
  -d '{
    "project_id": "eval-gemini-'"$SOURCE_PROJECT"'",
    "execution_mode": "real",
    "source_project": "'"$SOURCE_PROJECT"'",
    "source_task": {
      "dataset": "project-traces",
      "version": "1.0",
      "task": "'"$SOURCE_PROJECT"'"
    },
    "attempts": 5,
    "validation_gate": true,
    "max_live_calls_per_leg": 1024,
    "harness": {
      "name": "swe-agent",
      "version": "v1.1.0",
      "kwargs": {},
      "agent_timeout_sec": 3600,
      "verifier_timeout_sec": 300
    },
    "generation": {
      "difficulty": "hard",
      "max_halo_turns": 12,
      "max_halo_depth": 1,
      "max_halo_parallel": 3,
      "max_task_repairs": 1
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
    "metadata": {
      "generate_only": false,
      "project": "'"$SOURCE_PROJECT"'",
      "selected_trace": "all",
      "daytona_api_key": "'"$DAYTONA_API_KEY"'"
    }
  }')

echo "$EVAL_RESPONSE"
EVAL_ROLLOUT_ID=$(echo "$EVAL_RESPONSE" | grep -o '"id":"[^"]*' | head -1 | cut -d'"' -f4)
echo "Running Evaluation on Rollout ID: $EVAL_ROLLOUT_ID"
```

---

### 2. Generate Harbor Task Only (Task Package Compilation)

To compile the task bundle archive (`task.tar.gz`) from project traces without launching candidate sandbox containers:

```bash
GENERATE_RESPONSE=$(curl -sS -X POST "$COLLECTOR_HOST/v1/byoh/reward-rollouts" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Idempotency-Key: gen-task-$(date +%s)" \
  -d '{
    "project_id": "gen-harbor-'"$SOURCE_PROJECT"'",
    "execution_mode": "real",
    "source_project": "'"$SOURCE_PROJECT"'",
    "source_task": {
      "dataset": "project-traces",
      "version": "1.0",
      "task": "'"$SOURCE_PROJECT"'"
    },
    "attempts": 1,
    "validation_gate": true,
    "generation": {
      "difficulty": "hard",
      "max_halo_turns": 12,
      "max_halo_depth": 1,
      "max_halo_parallel": 3
    },
    "source_policy": {
      "model": "gemini-3.1-pro-preview",
      "portkey_config": {
        "provider": "google",
        "api_key": "'"$GEMINI_API_KEY"'"
      }
    },
    "candidate_policy": {
      "model": "gemini-3.1-pro-preview",
      "portkey_config": {
        "provider": "google",
        "api_key": "'"$GEMINI_API_KEY"'"
      }
    },
    "metadata": {
      "generate_only": true,
      "project": "'"$SOURCE_PROJECT"'",
      "selected_trace": "all",
      "daytona_api_key": "'"$DAYTONA_API_KEY"'"
    }
  }')

echo "$GENERATE_RESPONSE"
ROLLOUT_ID=$(echo "$GENERATE_RESPONSE" | grep -o '"id":"[^"]*' | head -1 | cut -d'"' -f4)
echo "Generated Task Rollout ID: $ROLLOUT_ID"
```

---

### 3. Check Status and Download Artifacts

```bash
# 1. Check Rollout Status & pass@k Metrics
curl -sS "$COLLECTOR_HOST/v1/byoh/reward-rollouts/$EVAL_ROLLOUT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq .

# 2. Download the generated Harbor Task (.tar.gz package)
curl -sS "$COLLECTOR_HOST/v1/byoh/reward-rollouts/$EVAL_ROLLOUT_ID/task.tar.gz" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -o harbor-task.tar.gz

# 3. View the validation gate results (NOP vs ORACLE controls)
curl -sS "$COLLECTOR_HOST/v1/byoh/reward-rollouts/$EVAL_ROLLOUT_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq .result.validation
```

---

### 4. Import Offline CTF Traces & Generate Tough Benchmark Tasks

To generate tough tasks targeting `pass@2` / `pass@3` using the 19 offline security challenge traces from `work1/tasks1/ctf-traces`:

```bash
# Step A: Convert and upload offline CTF traces to the collector
python halo-loop/scripts/import_ctf_traces.py --collector "$COLLECTOR_HOST"

# Step B: Trigger a 5-attempt rollout on a hard challenge (e.g. blind-sql-oracle or jwt-key-confusion)
curl -sS -X POST "$COLLECTOR_HOST/v1/byoh/reward-rollouts" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Idempotency-Key: eval-ctf-$(date +%s)" \
  -d '{
    "project_id": "eval-blind-sql-oracle",
    "execution_mode": "real",
    "source_task": {
      "dataset": "project-traces",
      "version": "1.0",
      "task": "blind-sql-oracle"
    },
    "source_project": "blind-sql-oracle",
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
      "kwargs": {},
      "agent_timeout_sec": 3600,
      "verifier_timeout_sec": 300
    },
    "generation": {
      "difficulty": "hard",
      "max_halo_turns": 12,
      "max_halo_depth": 1,
      "max_halo_parallel": 3
    },
    "metadata": {
      "project": "blind-sql-oracle",
      "daytona_api_key": "'"$DAYTONA_API_KEY"'"
    }
  }' | jq .
```

---

### 5. Run OPSD Learning on a Failed Rollout via Tinker

When the candidate fails the rollout (reward $= 0.0$), run the full OPSD self-distillation cycle to update model weights using the Tinker API key:

```bash
export TINKER_API_KEY="tml-iz0ESaenbySvGQR76sxb0lstSF1C90iOPQjwNvPrn0eKd2SOe9C239B8il8JqjMRGAAAA"

# Step A: Create an Annotation Batch targeting the failed project traces
OPSD_BATCH_RES=$(curl -sS -X POST "$COLLECTOR_HOST/v1/opsd/annotation-batches" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Idempotency-Key: opsd-batch-$(date +%s)" \
  -d '{
    "project": "'"$SOURCE_PROJECT"'",
    "profile": "qwen-coder-opsd-v1",
    "policy_ref": "default-policy"
  }')

echo "$OPSD_BATCH_RES"
OPSD_BATCH_ID=$(echo "$OPSD_BATCH_RES" | grep -o '"batch_id":"[^"]*' | head -1 | cut -d'"' -f4)
echo "OPSD Batch ID: $OPSD_BATCH_ID"

# Step B: Request Frozen-Policy Paired Validation
curl -sS -X POST "$COLLECTOR_HOST/v1/opsd/annotation-batches/$OPSD_BATCH_ID/validate" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq .

# Step C: Seal the Batch into an Immutable Training Dataset
SEAL_RES=$(curl -sS -X POST "$COLLECTOR_HOST/v1/opsd/annotation-batches/$OPSD_BATCH_ID/seal" \
  -H "Authorization: Bearer $ADMIN_TOKEN")

echo "$SEAL_RES"
DATASET_ID=$(echo "$SEAL_RES" | grep -o '"dataset_id":"[^"]*' | head -1 | cut -d'"' -f4)
DATASET_DIGEST=$(echo "$SEAL_RES" | grep -o '"digest":"[^"]*' | head -1 | cut -d'"' -f4)

# Step D: Trigger Tinker Training (Weight Updates)
TRAIN_RES=$(curl -sS -X POST "$COLLECTOR_HOST/v1/opsd/datasets/$DATASET_ID/training-runs" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Idempotency-Key: train-$(date +%s)" \
  -d '{
    "dataset_digest": "'"$DATASET_DIGEST"'",
    "acknowledge_paid": true
  }')

echo "$TRAIN_RES"
TRAIN_RUN_ID=$(echo "$TRAIN_RES" | grep -o '"run_id":"[^"]*' | head -1 | cut -d'"' -f4)

# Step E: Poll Training Run Status for Updated Sampler/Weights
curl -sS "$COLLECTOR_HOST/v1/opsd/training-runs/$TRAIN_RUN_ID" \
  -H "Authorization: Bearer $ADMIN_TOKEN" | jq .
```

*When finished, the response gives you:*
`"sampler_checkpoint": "tinker://sampler-xxxx"`

---

### 6. Re-run Harbor Eval with the Updated Tinker Checkpoint

Pass the **Tinker sampler checkpoint** into `candidate_policy.model`:

```bash
export NEW_SAMPLER_MODEL="tinker://sampler-xxxx"

curl -sS -X POST "$COLLECTOR_HOST/v1/byoh/reward-rollouts" \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $ADMIN_TOKEN" \
  -H "Idempotency-Key: retrain-eval-$(date +%s)" \
  -d '{
    "project_id": "eval-retrained-'"$SOURCE_PROJECT"'",
    "execution_mode": "real",
    "source_project": "'"$SOURCE_PROJECT"'",
    "source_task": {
      "dataset": "project-traces",
      "version": "1.0",
      "task": "'"$SOURCE_PROJECT"'"
    },
    "attempts": 5,
    "validation_gate": true,
    "max_live_calls_per_leg": 1024,
    "harness": {
      "name": "swe-agent",
      "version": "v1.1.0",
      "agent_timeout_sec": 3600
    },
    "generation": {
      "difficulty": "hard",
      "max_halo_turns": 12,
      "max_halo_depth": 1,
      "max_halo_parallel": 3
    },
    "source_policy": {
      "model": "gemini-3.1-pro-preview",
      "portkey_config": {
        "provider": "google",
        "api_key": "'"$GEMINI_API_KEY"'"
      }
    },
    "candidate_policy": {
      "model": "'"$NEW_SAMPLER_MODEL"'",
      "portkey_config": {
        "provider": "openai",
        "custom_host": "https://tinker.thinkingmachines.dev/v1",
        "api_key": "'"$TINKER_API_KEY"'"
      }
    },
    "metadata": {
      "generate_only": false,
      "project": "'"$SOURCE_PROJECT"'",
      "selected_trace": "all",
      "daytona_api_key": "'"$DAYTONA_API_KEY"'"
    }
  }' | jq .
```
