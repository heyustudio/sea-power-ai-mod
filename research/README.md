# Research evidence index

Actionable work is tracked in [GitHub issues](https://github.com/heyustudio/sea-power-ai-mod/issues). These files preserve evidence, assumptions and experiment provenance; historical recommendations do not override current issue scope.

- [Stock commander study](STOCK_COMMANDER_STUDY_2026-11-23.md) and [scenario-by-scenario atlas](STOCK_SCENARIO_ATLAS_2026-11-23.md): all 124 installed 0.9.3 definitions, current-build mission and controller semantics, doctrine reading and recent Guam replay evidence. Proposes role-policy improvements; no new live run.

- [Companion v2 live evidence](https://github.com/heyustudio/sea-power-ai-mod/pull/99): operator-assisted stock Red Sea Breakout runs; [epic #98](https://github.com/heyustudio/sea-power-ai-mod/issues/98) tracks remaining live acceptance.
- [Original capability and evaluation plan](../COMMANDER_EVALUATION_PLAN.md): unchanged native benchmarks, prompt/harness tuning without weight updates, then newly authored AI-adversary scenarios after the capability gate.
- [Native AI audit](../NATIVE_AI_CAPABILITIES.md): implemented unit/formation behavior and incomplete/asymmetric interfaces, based on installed 0.9.2.
- [Player-side automation audit](PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md): role/settings/state-gate investigation across player actions and native automation; corrects the assumption that opponent local behavior automatically runs for players. Static evidence, not live validation; tracked in [#29](https://github.com/heyustudio/sea-power-ai-mod/issues/29).
- [Native terrain and ship waypoint audit](NATIVE_TERRAIN_NAVIGATION_AUDIT_2026-11-23.md): direct stock waypoint steering versus local avoidance, the simulation's point height read, and terrain limits for engagement estimates. Static evidence only.
- [Commander platform and armament information audit](COMMANDER_PLATFORM_INFORMATION_AUDIT.md): current reports versus native reference data, with proposed own-unit armament and identified-contact cards. Static evidence only.
- [Initial native integration probe](NATIVE_EXECUTION_PROBE_2026-11-17.md): loader/flag activation and 110 seconds of submarine simulation; Tacview confirms that waypoint admission did not establish movement control while native classification remained active. Negative/limited runtime evidence, not a model score or performance pass; [#32](https://github.com/heyustudio/sea-power-ai-mod/issues/32), follow-up [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33).
- [Initial feasibility/source research](../RESEARCH_AND_PLAN.md).
- [Scenario corpus summary](scenario_corpus_summary.json): authored file/feature counts, not scenario conversion.
- [Decision API probe](DECISION_MODEL_PROBE_2026-11-16.md).
- [Grounded snapshot evaluation v1](GROUNDED_TASK_EVALUATION_V1.md) and [machine-readable summary](grounded_task_evaluation_v1_summary.json).
- [Frozen fixture design/reproduction](../archive/mvp-python/evaluation/README.md).
- [Deferred follow-ups](../FUTURE_FOLLOWUPS.md): two-sided play is outside the current plan.

Raw experiment artifacts remain local/ignored. Do not commit proprietary native files or credentials to improve reproducibility. Record hashes, minimal public metadata and authored fixtures instead. Snapshot acceptance is not game victory, and the same agent authored v1 fixtures/labels; the final capability gate remains open.
