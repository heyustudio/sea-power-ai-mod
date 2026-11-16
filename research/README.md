# Research evidence index

Actionable work is tracked in [GitHub issues](https://github.com/heyustudio/sea-power-ai-mod/issues). These files preserve evidence, assumptions and experiment provenance; historical recommendations do not override current issue scope.

- [Current capability/evaluation scope](../COMMANDER_EVALUATION_PLAN.md): one player-side commander, unchanged native benchmarks, prompt/harness tuning without weight updates, then newly authored AI-adversary scenarios after the capability gate.
- [Native AI audit](../NATIVE_AI_CAPABILITIES.md): implemented unit/formation behavior and incomplete/asymmetric interfaces, based on installed 0.9.2.
- [Player-side automation audit](PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md): role/settings/state-gate investigation across player actions and native automation; corrects the assumption that opponent local behavior automatically runs for players. Static evidence, not live validation; tracked in [#29](https://github.com/heyustudio/sea-power-ai-mod/issues/29).
- [Initial native integration probe](NATIVE_EXECUTION_PROBE_2026-11-17.md): loader/flag activation and 110 seconds of submarine simulation; Tacview confirms that waypoint admission did not establish movement control while native classification remained active. Negative/limited runtime evidence, not a model score or performance pass; [#32](https://github.com/heyustudio/sea-power-ai-mod/issues/32), follow-up [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33).
- [Native order/handoff audit](NATIVE_ORDER_HANDOFF_AUDIT_2026-11-17.md): ordinary waypoint insertion, direct-UI order and cancellation semantics; rejects manual override/cease-fire/global state changes as unsafe handoff shortcuts and specifies narrower follow-up requirements. Static evidence, not a fixed actuator-control gap; [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33).
- [Classification-handoff follow-up](NATIVE_CLASSIFICATION_HANDOFF_2026-11-17.md): status-corrected native comparator, preserved setup-only attempt, narrow transition lease/interrupt evidence and separately profiled native-transit delegation. Distinguishes actual controller/movement evidence from task admission and broader untested capabilities; [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33).
- [Native observer metrics smoke](NATIVE_OBSERVER_METRICS_SMOKE_2026-11-17.md): actual Mono timing/final-export and lifecycle-bound process-window evidence; allocation probe failed and remains unknown, normal exit/rollback verified. Not an allocation or performance-budget pass; [#4](https://github.com/heyustudio/sea-power-ai-mod/issues/4), [#23](https://github.com/heyustudio/sea-power-ai-mod/issues/23).
- [Mono allocation compatibility investigation](MONO_ALLOCATION_COMPATIBILITY_2026-11-17.md): offline API/internal-call metadata and old-probe ambiguity; bounded versioned conformance diagnostics/tests and a separately scoped native verification plan. No new native allocation evidence or automatically selected fallback; [#41](https://github.com/heyustudio/sea-power-ai-mod/issues/41).
- [Initial feasibility/source research](../RESEARCH_AND_PLAN.md).
- [Scenario corpus summary](scenario_corpus_summary.json): authored file/feature counts, not scenario conversion.
- [Decision API probe](DECISION_MODEL_PROBE_2026-11-16.md).
- [Grounded snapshot evaluation v1](GROUNDED_TASK_EVALUATION_V1.md) and [machine-readable summary](grounded_task_evaluation_v1_summary.json).
- [Frozen fixture design/reproduction](../evaluation/README.md).
- [Deferred follow-ups](../FUTURE_FOLLOWUPS.md): two-sided play is outside the current plan.

Raw experiment artifacts remain local/ignored. Do not commit proprietary native files or credentials to improve reproducibility. Record hashes, minimal public metadata and authored fixtures instead. Snapshot acceptance is not game victory, and the same agent authored v1 fixtures/labels; the final capability gate remains open.
