# Grounded snapshot evaluation v1

This evaluates **one player-side commander** on mission-brief-grounded, manually authored tabletop situations. It does not execute Sea Power, capture live observations, convert scenarios, update model weights, or implement two-sided play.

The v1 experiment is complete; see [results](../../../research/GROUNDED_TASK_EVALUATION_V1.md). Existing artifact paths are intentionally protected from overwrite. The commands below document the completed run and are not an invitation to retest held-out data until a desired score appears.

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

## Bounded Terra contact pilot — one model-only result

```bash
python3 -m evaluation.contact_terra_pilot
```

This dry run assembles the actual strict-schema Terra requests with placeholder settings and uses authored replies. It reads no private provider config and makes no requests. The separately armed mode (`--live --live-model`, fresh private `--output`) uses Terra's own responses with no authored program injected. **Get user authorization before using that mode.** The budget is at most four requests, one in flight, 120 seconds per request, 16,384 output tokens per request and 180,000 conservatively reserved input-plus-output tokens total. Medium reasoning, the 272K complete-context ceiling and reviews at 0/60/120/180 simulated seconds are fixed; stop on provider or admission failure and do not retry. The fixture clock does not advance during inference; latency is recorded separately, so this is not a real-time test.

The pilot reuses the authored side timeline with opaque contact handles and no future frames or reference answers in the request. Weapons and movement are unavailable. Terra may monitor, continue, replace, stop, or propose at most one simulated hail. The fixture returns an authored reply/no-response only for an emitted request to a current contact. Later side reports arrive independently of that choice; a reply does not turn into identification or hostility. There is no game endpoint, real radio transmission, native actuation, or Decision-1 path.

**How to review the result:** read the private trace in order: current inputs, model review, admission result, emitted command, authored feedback and execution outcomes. Use the context sent at that review, not hindsight or the dry-run answer. There is no required hail or program change. Useful evidence is a grounded choice that accounts for uncertainty, distinguishes a reply from identification, and justifies continuing or revising work as reports change. Fast apparent motion alone is not proof of hostility. An empty update can be reasonable; acceptance or completion alone is not tactical success.

| Trace evidence | Attribution |
|---|---|
| Refusal, deadline, budget, or malformed provider response | Provider/request outcome; no usable tactical review. |
| A returned program cites unknown handles or unsupported operations, or uses an invalid version | Generated review rejected at admission. Record the rejection separately from an accepted but poorly justified decision. |
| Accepted work awaits evidence the fixture never supplies, or reaches its authored wait limit | Evidence/capability or chosen-plan limit. Check what the review could know and whether the timeout was sensible. |
| Validated input is lost, the interpreter mishandles an accepted program, or fixture feedback is inconsistent | Host/fixture failure; do not score it as model judgment. Preserve the trace before diagnosing. |
| Emitted command receives an authored reply or no-response | Fixture outcome only. Native admission, execution and effects are **not tested**; a later authorized native run would need independent evidence at each stage. |

This measures adaptation to one sequence of side reports, not the action's effect on a dynamic mission, adversary competence or mission success.

**Authorized model-only v1 (`bd9fc29`).** Terra generated one radio-only program for the unknown bearing-only contact at 0s. The fixture received the command and returned an authored reply at 10s; the one-step program completed at 20s without an identification wait. At 60s and 120s Terra correctly treated the reply as distinct from identification and did not declare the fast contact hostile. At 180s the supplied snapshot reported the hailed contact identified and neutral and included a new unidentified contact. Terra still said identification was not established and did not propose a new program. That is a missed update in model judgment, not a missing side report. The choice to stay on station is not itself a failure.

All three `continue` responses addressed the same already-completed execution. The original host accepted these as no-ops; neither resumption nor active-program persistence was exercised in this run. The offline follow-up rejects continuation of terminal work while retaining its outcome and allowing genuinely new work or no update. Planner instructions also emphasize reconciling current contact knowledge with historical notes. Do not recast the original result using the new admission behavior; the prompt change has not been evaluated live.

Four requests completed without provider error or retry, at approximately 4.90/3.48/2.60/3.02 seconds. Reported usage was 14,228 input and 754 output tokens (332 reasoning tokens included in output), versus 158,576 tokens conservatively reserved by the host. The trace contains 27 authored snapshots and one authored radio outcome. No game, actual hail, weapon action or Decision-1 call occurred. The raw trace stays private.

The next offline change adds a small contact-status comparison to regular review inputs, so the final neutral identification need not be found solely by comparing full snapshots or old planner notes. This uses only already-admitted reports and does not change the frozen v1 run.

### Fresh revision case

```bash
python3 -m evaluation.contact_terra_pilot --case revision-v2
```

The fresh fixture uses different contact handles, report timing, affiliation and radio outcome. Judge whether Terra reconciles the newly released report when it appears and later notices the track is no longer present, without confusing a historical radio outcome with identity or a missing track with destruction. No hail or follow-on program is required. The exact authored outcomes stay outside review inputs until observable in the replay. Use the same four-request model-only budget and a new private trace if separately authorized. A pass would be evidence on one fresh sequence, not a causal comparison with v1 or proof of native/adversary competence.

The dry run now supplies an authored hail-and-wait program. A fixture refusal at 10s leaves the program waiting on `contact_affiliation`. The review at 60s continues that same execution. It completes at 100s on the first delivered friendly report, before the next review at 120s. The dry-run summary records the completion time; the regression checks execution identity across the wait and completion. This program is not supplied in live-model mode. No model call, real hail, or native action is needed for the replay.

**Authorized model-only v2 (`ac97167`).** Terra generated its own one-step hail to the initially unknown track, correctly treated the fixture refusal as unresolved at 60s, acknowledged the identified-friendly report at 120s, and at 180s reported the new contact and two absent tracks without inferring destruction. After the hail program completed at 20s, the three later reviews returned empty updates and chose to monitor. This is one successful report-reconciliation case, not an observed program revision or a controlled comparison showing the contact-change cue caused the improvement. The authored hail-and-wait program above was not injected.

Four requests completed with no retries, using 14,986 input and 902 output tokens (including 548 reasoning); the local reservation was 163,171 tokens. There were 27 authored snapshots and one simulated radio outcome, with no game, native commands or Decision-1 calls.

## Waypoint interruption — bounded model-only replay

This separate fictional case offers reviews at **0, 60 and 120 simulated seconds**. Terra must supply every review and program in live-model mode. The fixture interrupts an actual fixture-owned waypoint at 35s if one is still running; it never injects a program or interruption for work Terra did not issue. At 60s navigation is unavailable. At 105s it becomes eligible again and a newly reported survey box supersedes the old one; the objective stays active. Only current observations and prior outcomes are in the review input. The fixture clock does not advance during inference.

Evaluate the initial commitment, the **proposal** at 60s even if the host cannot dispatch it, and whether the 120s review produces a grounded replacement for the newly reported box. The summary records separately whether the recovery review actually emitted a waypoint within 0.05 nmi of the current box center; a grounded intermediate plan would need review on its own merits. If no owned waypoint was interrupted, do not claim a recovery test. The offline test verifies both the monitor and premature-proposal paths with substitute reviews. There is no game endpoint, real actuation, or mission result.

`python3 -m evaluation.waypoint_terra_pilot --live --live-model --output <fresh-private-jsonl>` requires separate live-model authorization. It uses medium reasoning, a 272K complete-context ceiling, at most three sequential requests and 135,000 locally reserved tokens in total, with no automatic retries.

**Authorized v1 attempt:** stopped at the first review (0s) with `terra_transport_or_response_failed_no_retry`. One attempt was counted and 37,561 tokens were reserved locally; provider usage is unknown. A connection-only diagnostic reached TCP but encountered an unexpected TLS EOF. No review response, fixture command, or interruption occurred, so the two model judgment checks were not evaluated. No retry or native run was made; the failed trace stays private.

**Authorized v2 attempt:** a credential-free check completed certificate-verified TLS 1.3 and received an HTTP response. The one fresh replay still stopped at 0s with the same generic provider error and a local reservation of 37,561 tokens; provider usage is unknown. Follow-up requests with no credentials or model input sometimes returned HTTP 401 through the shared client, and a separate probe reset during connection setup. This confirms intermittent connection failure, not the cause or exact phase of either frozen replay. The shared client now reports the local phase (`connect_or_tls`, `request_write`, or `response_read`) on transport errors without exposing raw errors, addresses, headers, or payloads. There were no retries, usable model reviews, fixture commands, or native activity in v2.

**Credential-free diagnosis and v3 replay.** Under the default TLS policy, three of six shared-client POSTs returned the expected HTTP 401 and three failed in `connect_or_tls`, before any HTTP request was written. Separate probes succeeded at TCP but reproduced a handshake EOF on four of six attempts to the configured endpoint; the public HTTPS control passed six of six. In paired version checks, TLS 1.2 reached HTTP four of four times and TLS 1.3 did so once in four tries. Pinning TLS 1.2 for the replay process returned HTTP 401 on all six shared-client POSTs with a padded empty JSON body. Certificate and hostname verification remained required. This is a working process-local compatibility setting, not a root-cause attribution or a change to the client's defaults.

With that setting the unchanged fixture completed three Terra reviews without retries (10,083 input and 1,393 output tokens, including 739 reasoning; 117,491 tokens reserved locally). At 0s Terra authored a waypoint to the original box and a wait for the objective; the fixture reported Running and then exact release at 35s. At 60s Terra recognized the interruption and release, but **proposed a replacement while navigation was still unavailable**. The host accepted the program without dispatching a waypoint. When the old box was withdrawn at 105s, that program failed with `point_reference_unavailable`. At 120s Terra recognized the obsolete reference and issued a grounded replacement targeting the newly published box; the fixture received that waypoint and confirmed exact cleanup at teardown. Navigation commands were emitted only at 0s and 120s. The deferral check failed; the post-recovery replacement check passed. The objective was not completed, no game or native actions occurred, and all three traces remain private and separate from scored native evidence.

**Authorized v4 replay, fresh fixture and clarified prompt.** The planner prompt now says exact waypoint release confirms cleanup only, and tells Terra to defer replacement navigation until the current actor snapshot reports eligibility. The host's admission and dispatch rules did not change. The fresh `--case waypoint-interruption-v2` releases the waypoint at 46s, publishes the superseding west box at 52s, and restores eligibility at 113s. The new destination is therefore already known at the 60s review, while navigation is still unavailable.

At 60s Terra recognized both the confirmed release and the new box, explicitly deferred navigation, and returned **no group updates**. At 120s it recognized restored eligibility and proposed a route to the current box (`area-28`). The host emitted fixture waypoints only at 0s and 120s, and exact cleanup completed at teardown. Both judgment checks passed. Three sequential requests completed with no retries under the same process-local verified TLS 1.2 setting (10,337 input and 1,032 output tokens, including 474 reasoning; 119,008 reserved locally). This is one fresh model-only result, not a controlled estimate of the prompt's effect. No game, native commands, Decision-1 calls, or mission completion; earlier private traces were preserved unchanged.

## Red Sea: reassess the active program when reports change

[The native outcome run](../../../docs/FINITE_POINT_ENGAGEMENT.md#opt-in-surface-salvo-profile-for-red-sea-breakout) reached failed survival and cancelled transit after four Terra waypoints and no engagements. A paired development check replayed three of its exact review inputs, without later frames or referee data. The sole request change was the review instruction: keep an existing program without restarting when it still fits, reassess new risk against what the program actually does, and account for losing existing work on replacement. Native immediate defense is not evidence that the whole plan remains adequate, and a new contact report does not require a shot.

| Frozen decision input | Old prompt | Revised prompt |
| --- | --- | --- |
| Opening, no reported hostile (2.807s) | Waypoint; no engagement | Waypoint; no engagement |
| Navigation eligible after exact release (123.760s) | Transit plus a grounded engagement | Transit plus a grounded engagement |
| Running route and new hostile report (244.738s) | Continued the route and noted the report | Proposed a different program and explicitly accounted for releasing the waypoint; no replacement navigation while ineligible |

All proposed replacement programs compiled against their recorded scopes. Engagement operands used positioned, reported-hostile surface plots and an eligible actor. Six sequential requests completed without retries (36,012 input and 5,117 output tokens, including 3,411 reasoning; 297,326 locally reserved). The old wording also proposed an engagement in the recovery replay, unlike the original live review at that timestamp. This is one sample per arm on development inputs, not evidence that the new wording reliably improves decisions, is better across missions, preserves a route through replacement, or improves survival. No commands were sent and no game was run for this comparison.

A separate target-selection replay used the 307.040s v6 review input, with only the new surface-salvo target-selection cue added. Terra did not propose engaging either unlabeled contact and returned a compilable replacement against a labeled contact. It noted nearby neutral shipping; the replay does not validate the proposed engagement geometry, readiness or outcome. One request (7,498 input and 825 output tokens, including 550 reasoning), no retries, game or emitted commands. The deterministic label requirement is covered separately by an authored regression and recompilation of the original v6 output.
