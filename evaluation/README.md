# Grounded snapshot evaluation v1

This evaluates **one player-side commander** on mission-brief-grounded, manually authored tabletop situations. It does not execute Sea Power, capture live observations, convert scenarios, update model weights, or implement two-sided play.

The v1 experiment is complete; see [results](../research/GROUNDED_TASK_EVALUATION_V1.md). Existing artifact paths are intentionally protected from overwrite. The commands below document the completed run and are not an invitation to retest held-out data until a desired score appears.

## Grounding and limits

`grounded_tasks.py` defines 27 cases from nine native mission families. A loader reads only named player-visible `Language_en` briefing/objective/message keys from the installed game and records source fingerprints and line numbers. No full mission, trigger schedule, enemy state or answer key is sent to the model.

**All snapshot observations, inventories, routes, timing/fuel estimates and candidate plans are authored evaluation facts, not engine measurements or saved-game states.** They illustrate the source mission's task requirements; they are not claims about the mission's actual starting state or simulated feasibility. The model is asked to use the supplied facts, not infer real-world doctrine or hidden game information.

Expected acceptable/rejected plans and explanations are evaluation-only. Cases may accept multiple defensible plans. Some deliberately offer no supported commitment and expect abstention from that proposal set—not cancellation of all ongoing activity. Labels measure consistency with this authored rubric, not probability of winning a game. There has been no independent expert annotation.

## Predeclared experiment

| Split | Families | Cases | Presentations/method |
|---|---|---:|---|
| Development | Better Part of Valor; Holding the Lombok Strait; Operation Paraquet | 9 | Canonical + shuffled |
| Validation | Pathfinders; Battleaxe Off Bergen | 6 | Canonical |
| Held-out | First Blows; Black Buck; San Carlos Part 2; Lifeline | 12 | Canonical + relabeled/shuffled |

Mission families do not cross splits. Some families share a campaign or broad task type, so this is not a completely unseen-campaign benchmark. Presenter variants are correlated and must not be counted as independent scenarios.

Compare two fixed, generic decision/harness strategies:

1. **Direct:** one bounded plan Choice plus an any-supported-plan Noul gate.
2. **Atomic:** per-plan directive/feasibility Noul, evidence-sufficiency Noul, progress Score and avoidable-risk Score. Filter at 0.7 on both Nouls; rank the remaining plans by normalized progress minus 0.35 × normalized risk.

The gate/weight and generic instructions are fixed before requests. They are experimental heuristics, not calibrated safety guarantees. This comparison changes both prompt decomposition and selection logic; it is not an isolated single-wording ablation.

After both strategies are evaluated on development/validation, select using **validation only**: family-macro pass rate, then fewer rubric-rejected selections, then fewer unnecessary abstentions, then lower median latency. Freeze that strategy before any held-out requests. Held-out failures can motivate a later new benchmark/version, but cannot be used to tune this experiment and still be called untouched test data.

Each request contains one case's state and a batched question panel. No sequential per-question API chain is used. Questions identify opaque plan labels explicitly. Source file names, split names, answer keys and oracle rationale are excluded from the request state. Variants randomize plan labels/order; the held-out relabeled presentation also changes asset/contact/sector identifiers consistently. This tests some presentation sensitivity, not broad paraphrase robustness.

## Commands

All commands below use the standard library. Network requests require `--live`; existing output files are not overwritten. Use a fresh artifact directory for a new experiment.

```bash
python3 -m unittest discover -s tests -v
python3 tools/evaluate_grounded_tasks.py --register
python3 tools/evaluate_grounded_tasks.py --split development
python3 tools/evaluate_grounded_tasks.py --split development --live --output artifacts/grounded-v1/development.json
python3 tools/evaluate_grounded_tasks.py --split validation --live --output artifacts/grounded-v1/validation.json
python3 tools/evaluate_grounded_tasks.py --freeze-from artifacts/grounded-v1/validation.json --output artifacts/grounded-v1/selection.json
python3 tools/evaluate_grounded_tasks.py --split heldout --selection artifacts/grounded-v1/selection.json --live --output artifacts/grounded-v1/heldout.json
```

Default total: **72 requests** (36 development, 12 validation, 24 held-out). Per invocation: at most 40 requests, 150,000 reported input tokens with a conservative next-request reservation, 60 KB request-state/questions and a 30-second request timeout. No automatic retries. Source/dataset/runner fingerprints must still match registration. Requests fail closed on changed registration or unexpected schemas. These are bounded research calls, not load testing.

### Quota/transport follow-up

The initial development invocation stopped after 22 successful presentations on HTTP 429. `tools/run_grounded_evaluation.py` adds **transport-only pacing and resume**, retaining successful results and leaving the registered fixtures, prompts, scoring and split selection unchanged:

```bash
python3 tools/run_grounded_evaluation.py --live
```

For this v1 continuation it reads the partial `development.json`, writes `development_complete.json`, then runs validation, freezes the strategy and runs held-out cases. It refuses to overwrite output files. It permits at most two quota retries over the entire continuation, with explicit cooldowns; other errors stop the run. Pacing waits are recorded separately from inference latency.

The user reports a configured Azure quota of **2,160,000 tokens/minute**. That is not contradicted by the initial 429, but its cause is not established by reported token usage alone. Request-rate limits, capacity and admission accounting may matter. The continuation's **20,000 reported-input-tokens/minute target is a temporary conservative client cap**, not the deployment's configured quota. Do not infer the service's sustained throughput or production limits from this paced experiment.

## What to report

- Unique cases/families separately from repeated presentations.
- Accepted plans, rubric-rejected selections, correct abstention and unnecessary abstention.
- Results per task/family and presentation consistency, not only aggregate accuracy.
- Direct Choice preferences separately from gate-filtered decisions.
- Per-plan probabilities/scores and examples of failure, without claiming their calibration.
- Schema errors, latency, request count and reported token usage.
- Whether constraints were inferred from directives/facts rather than a scenario-specific runtime rule.

No native-command executor or deterministic game-legality guard is being tested here; no action is actually applied. A passing model judgment is not permission to bypass such guards in the future adapter. Snapshot results cannot establish closed-loop planning skill, unseen-state performance, a causal counterfactual outcome or the final commander capability gate.

## Separate offline contact-development replay

```bash
python3 -m evaluation.contact_development_replay
```

One authored episode exercises the real side-report receiver, Terra review context and JSON interpreter at simulated seconds **0, 60, 120 and 180**. A contact develops from bearing-only to positioned while another supplies faster shared-report motion. The authored review requests one radio identification; the authored reply leaves identification pending. The 120-second review continues the same execution. A later side report identifies the hailed contact as neutral; the sequence completes and the 180-second review replaces it with a watch on a new contact. The fast track was never promoted to hostile by its apparent motion.

The profile has no weapon capability. The replay emits one radio command to its own fixture, accepts two authored feedback records and runs no game, native communication, network or model call. It verifies how changing knowledge and outcomes reach the host across reviews, not whether Terra would make these decisions or succeed in a mission. It does not change the frozen snapshot evaluation above.
