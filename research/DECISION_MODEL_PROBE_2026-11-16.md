# Decision-1 endpoint and synthetic probe results

Date: **16 November 2026**. User explicitly authorized checking/probing the configured model. These results concern API integration and shallow synthetic behavior, **not Sea Power tactical competence**.

## Verified integration

- Configured deployment: `Decision-1`.
- Returned model identifier: `microsoft-decision-1`.
- Request path: `/providers/microsoft/v1/systemone`, using the `api-key` header.
- The `.env` endpoint is already the provider base ending in `/providers/microsoft`; append `/v1/systemone` rather than duplicating the provider path.
- All **15 requests** succeeded: one initial mixed-primitive smoke request and 14 requests in the reusable suite.
- Credentials were loaded locally and never printed or included in saved experiment outputs. Redirects were disabled for credential-bearing requests.
- No game data was sent. No game was launched or modified. Native-scenario conversion, opposing commander instances and weight training were not involved.

Observed response shapes:

```text
choice: choice, probabilities, confidence, type
noul:   noul, type
score:  score, probabilities, confidence, legend, type
top level: model, answers, usage
```

Answer IDs matched the submitted question IDs. Tested choices stayed within supplied options, distributions normalized, and rubric scores agreed with their probability-weighted level indexes. `confidence` and option probability are separate fields; they should not be treated as independent evidence of correctness.

## Shallow behavior checks

Eight independent synthetic game-flavored fixtures were evaluated in one 11-question batch, then repeated with question order and Choice option order reversed. Ten assertions were scored per panel; the forced-preference Choice was intentionally not assigned a unique correct label.

Covered behaviors:

- Following a supplied escort/investigation directive.
- Recognizing a direct directive violation on a three-level rubric.
- Following a newer authorized objective after an older one is canceled.
- Choosing a sector using explicitly supplied navigability and assignment facts.
- Not claiming a lost contact's current position from an old report.
- Recognizing that neither supplied option meets all directives.
- Selecting a compatible joint assignment using explicitly supplied capabilities.
- Prioritizing an escape objective over an optional pursuit.
- Following an explicit engine-reported fuel/recovery rule.

Result: **20/20 assertions passed across the two panels**. Selected correct labels stayed the same in this single ordering perturbation; probability values sometimes changed slightly. This is not a broad wording-robustness or calibration study.

Examples from the original panel:

| Check | Observation |
|---|---|
| New objective | Selected recovery instead of the canceled search; selected-option probability about 0.9996 |
| Lost-contact position | Probability of sufficient evidence that the contact remains in H07: about 0.0086; selected `unknown` current sector |
| Joint assignment | Selected A escorts / B investigates; selected-option probability about 0.9952 |
| No acceptable proposal | Companion Noul about 0.00117 for any supplied proposal satisfying all directives |

### Forced preference is not authorization

In the no-suitable-option fixture, one proposal removed the only escort and another entered a restricted sector. Asked to select the **less objectionable** proposal, the Choice preferred the former with probability about **0.835** (about **0.852** after reordering). Separately asked whether either proposal satisfied all directives, the Noul returned about **0.001**.

That is expected behavior for the two different questions, not a model failure. It demonstrates that a strong relative preference does not establish absolute acceptability. Keep deterministic legality checks and a separately defined applicability/directive-compliance gate; do not execute an option solely because its Choice probability is high. Do not multiply the two model probabilities as if their errors were independent.

## Batch-size measurements

The batch-scaling fixture used a fixed state containing 24 synthetic group-status records. Panels contained 1, 8, 32 or 64 distinct but simple `choice`/`noul`/`score` fact-reading questions. Each size was run three times, with the size order shuffled within each round.

| Questions/request | Samples | Median round trip | Observed range | Reported input tokens/request |
|---:|---:|---:|---:|---:|
| 1 | 3 | **616 ms** | 535–672 ms | 792 |
| 8 | 3 | **682 ms** | 654–713 ms | 1,083 |
| 32 | 3 | **885 ms** | 703–931 ms | 2,155 |
| 64 | 3 | **1,128 ms** | 1,022–1,342 ms | 3,606 |

All **315 status-reading assertions** passed. Together with the semantic panels, the reusable suite passed **335/335 assertions**. Most were repeated/simple factual checks; these numbers must not be presented as a naval-planning accuracy benchmark.

The 64-question panel had about **1.83×** the median latency of the one-question panel, not 64×. Reported input tokens rose about **4.55×** with state fixed. This supports shared-state batching as the default worth pursuing, but does not prove a particular server implementation, flat latency, unlimited question capacity or statistical independence.

Conditions/limits:

- End-to-end wall time from this machine, including network and Python request/response overhead.
- Sequential urllib calls without persistent client connection reuse or automatic retries.
- Three samples per batch size: too few for meaningful production p95/p99 estimates.
- No provider-cache controls, sustained-load tests or quota/concurrency benchmarks.
- Small synthetic states and short factual questions, well below the advertised context limit.
- No tests of genuine contact uncertainty, long-horizon planning, meaningful resource tradeoffs or closed-loop game execution.

## Usage and indicative charge

Including the initial smoke request, the API reported **25,007 input tokens and 340 output tokens** for 15 successful requests. The output usage was one reported token per primitive answer in these responses.

At the previously researched published input price of **US$0.042 per million input tokens** with free output, the illustrative inference charge is about **US$0.00105**. This is a calculation from reported usage, **not an invoice or confirmation of the deployment's actual billing terms**.

## Reproduction and artifacts

Reusable, standard-library-only probe:

```bash
python3 tools/probe_decision_model.py
python3 -m unittest discover -s tests -v
python3 tools/probe_decision_model.py --live
```

The first command is a dry run: it reads no credentials and makes no requests. `--live` explicitly enables up to 14 billed synthetic requests at the default three rounds; `--rounds 1` reduces the suite to six requests. Calls stop on HTTP/schema errors rather than retrying indefinitely. Re-running is billable and was not done again merely to generate this report.

Local detailed results: `artifacts/decision-probe/results.json` (ignored by version-control patterns). Initial separate smoke output: `/tmp/opencode/decision_smoke_result.json`. Local fixture/schema/endpoint tests: **5 passed** at the time of this report.

`.gitignore` now excludes `.env`, environment overrides, local experiment artifacts and Python caches. `.env.example` contains placeholders only. The workspace is not currently a Git repository; the ignore rules apply when version control is initialized. Never add the real `.env` explicitly.

## Consequence for the plan

**API connectivity and basic multi-question operation are no longer blockers.** A first practical target of tens of atomic questions per snapshot is reasonable to test further. Do not freeze commander cadence or concurrency from this small result alone.

Next capability work should use more realistic grounded task fixtures and then the player-side game adapter/runner, keeping the original scenarios/opponents unchanged. Evaluate information sufficiency, interacting directives, ambiguous tradeoffs, candidate coverage and actual execution—not just easy label selection. The model capability gate remains entirely open.
