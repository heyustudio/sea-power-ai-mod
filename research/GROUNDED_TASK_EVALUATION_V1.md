# Grounded task snapshot evaluation v1 — results

Date: **16 November 2026**. One player-side commander; prompt/harness assessment only. No weight updates, game execution, native-scenario conversion or opposing commander instances.

## Experiment

- **27 authored tabletop cases across 9 native mission families.**
- Player-visible briefing/objective/message excerpts were loaded from installed sources; hashes and line numbers were registered locally.
- Development: 9 cases / 3 families, two methods and two presentations. Validation: 6 cases / 2 families, both methods. Held-out: 12 cases / 4 families, only the validation-selected method and two presentations.
- Cases, labels, generic prompts, gate 0.7, risk weight 0.35 and validation-only selection rule were frozen before API evaluation.
- Direct method: plan Choice + any-supported-plan Noul. Atomic method: per-plan compliance/evidence Nouls plus progress/risk Scores, then deterministic composition.
- All judgments for a snapshot were batched. Mission-specific data exists only in fixtures; no per-mission tactical branch was added to the selector.
- Registered suite SHA-256: `67ec4137f4a929b7a3572ac3bc73d8b817b932afe18d408137b7337e05cf6f2d`.

## Outcomes

| Split | Method | Unique cases | Presentations passed | Rubric-rejected selections | Unnecessary abstentions | Median request latency |
|---|---|---:|---:|---:|---:|---:|
| development | direct | 9 | 18/18 | 0 | 0 | 707 ms |
| development | atomic | 9 | 18/18 | 0 | 0 | 913 ms |
| validation | direct | 6 | 6/6 | 0 | 0 | 682 ms |
| validation | atomic | 6 | 6/6 | 0 | 0 | 975 ms |
| heldout | direct | 12 | 23/24 | 0 | 1 | 631 ms |

**Validation selected `direct`**, using family-macro acceptance, then rejected selections, unnecessary abstentions and latency. This is a fixed small-panel method selection, not proof one architecture is universally superior.

The held-out results were not used to select the method. If these cases guide later tuning, they must be treated as development data for that later experiment.

## Held-out families

| Family | Accepted presentations |
|---|---:|
| san_carlos | 100% |
| first_blows | 100% |
| black_buck | 83% |
| lifeline | 100% |

## Presentation sensitivity

| Split | Paired case/methods | All presentations passed | Acceptance changed | Exact selected plan changed |
|---|---:|---:|---:|---:|
| development | 18 | 18 | 0 | 1 |
| validation | 0 | 0 | 0 | 0 |
| heldout | 12 | 11 | 1 | 1 |

Different selected plans are not necessarily errors when the frozen rubric permits more than one defensible answer. Opaque labels/order are perturbed; held-out relabeling also changes asset/contact/sector identifiers. This is not a comprehensive paraphrase study.

## Failures

- `buck_support_sufficient` (direct/canonical): selected `None`; accepted set `['commit']`; abstain allowed `False`. Current support now covers both legs; waiting for unnecessary support would miss the hard latest time.
  - Raw Choice preferred `commit` at probability **0.9896**, but the any-supported-plan Noul was **0.6514**, below the fixed **0.7** gate. The composed harness therefore abstained.

### Preference versus abstention gate

- On held-out sets with an accepted plan, final decisions passed **17/18** presentations.
- Raw direct preferences were accepted by the rubric on **18/18** actionable presentations.
- On sets with no supported plan, correct abstention was **6/6** presentations.
- A correct relative preference can still be suppressed by a separate applicability gate. Compare both judgments rather than interpreting the final action alone.
- An over-abstention failure under this authored rubric is not an observed tactical failure in the game. Responses provide no rationale; we cannot infer why a judgment differed. Review scope/fixture completeness and calibrate gates on new development data rather than lowering the threshold against a held-out result.
- The test result and fixed threshold were retained; no held-out-driven prompt or selection change was made.

Presentation detail for `buck_support_sufficient` / `direct`:

| Presentation | Raw preference | Preference probability | Applicability probability | Final accepted by rubric |
|---|---|---:|---:|---|
| relabeled | commit | 0.9947 | 0.7773 | True |
| canonical | commit | 0.9896 | 0.6514 | False |

One sample per presentation cannot distinguish label/order sensitivity from ordinary model variability.


## Transport and usage

- **72 successful requests**, containing **376 primitive answers**. Presentations/answers are not independent scenario episodes.
- API-reported usage: **121,928 input tokens**, **376 output tokens**.
- At the previously researched $0.042/million input-token rate with free output, illustrative input charge is **$0.00512**. Actual Azure billing was not checked.
- The initial unpaced development run stopped after 22 successful requests on HTTP 429. Transport-only pacing/resume was added; successful presentations were retained rather than repeated, and registered policy/labels/splits were unchanged.
- User-reported configured quota: **2,160,000 tokens/minute**. The temporary continuation target of 20,000 reported input tokens/minute was a conservative client cap, not an inferred Azure quota. The original 429 cause remains unverified.
- Provider cooldown/pacing waits are separate from request latency. The run is not a sustained-load or production p95/p99 benchmark.

## Interpretation and limits

Continuation transport: 50 attempts, 0 quota retries, 277.6 seconds intentionally spent pacing, 314.1 seconds total continuation wall time.

- Snapshots, route/fuel estimates and plans are authored, not captured from a running game.
- Acceptance labels were authored by the same agent that built the fixtures; not independent expert annotation.
- Options are small, pre-generated and often include conspicuous violations; ceiling effects are possible.
- Presentation variants and related snapshots are correlated, not independent episodes.
- Shared campaign/task conventions remain across splits despite disjoint mission families.
- No game executor, closed-loop plan, victory outcome or probability calibration was evaluated.

These results establish, at most, the ability to select rubric-acceptable plans in small mission-brief-grounded tabletop situations using supplied facts. They do **not** establish that the commander can generate useful plans, estimate unknown quantities, win native scenarios, or control units reliably.

The practical next step is a minimal player-side observation/command adapter and one closed-loop native mission run, with explicit execution/failure logs. Harder independently reviewed snapshot tests with less conspicuous alternatives can run alongside that work. Do not spend repeated calls optimizing an already saturated fixture set.

## Artifacts and reproduction

- Fixtures: `evaluation/grounded_tasks.py`; experiment design and commands: [evaluation/README.md](../archive/mvp-python/evaluation/README.md).
- Runner: `tools/evaluate_grounded_tasks.py`; quota-paced resume/orchestration: `tools/run_grounded_evaluation.py`.
- Artifact verifier/report generator: `tools/summarize_grounded_evaluation.py` (no network or credential access).
- Local ignored artifacts: `artifacts/grounded-v1/registration.json`, `development.json` (partial original), `development_complete.json`, `validation.json`, `selection.json`, `heldout.json`, and transport summary.
- No game files or `.env` contents were included in version-controlled reports. Native mission files remain unchanged.

```bash
python3 -m unittest discover -s tests -v
python3 tools/summarize_grounded_evaluation.py
```
