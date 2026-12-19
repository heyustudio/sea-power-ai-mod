# Research and gameplay evidence

Use the [issue tracker](https://github.com/heyustudio/sea-power-ai-mod/issues) for current work. These reports record what was inspected or observed on a particular build. A native method, a successful receipt and a completed objective are different kinds of evidence.

## Companion and stock missions

- [Commander tool schema audit](COMMANDER_TOOL_SCHEMA_AUDIT_2026-11-29.md): measured Theater, Task, and analysis tool sizes, waypoint schema alternatives, and provider compatibility.
- [Player and opposing commander parity audit](OPPOSING_SIDE_SUPPORT.md): paired replay evidence, alert coverage, native execution, comparison settings and [commander-triggered torpedo defense](OPPOSING_SIDE_SUPPORT.md#can-commanders-trigger-native-torpedo-defense).
- [Cinematic director research](CINEMATIC_DIRECTOR_2026-11-24.md): native camera findings, shot selection, Guam replay analysis and earlier presentation experiments. Implementation tracking: [#129](https://github.com/heyustudio/sea-power-ai-mod/issues/129).
- [Companion delivery epic (closed)](https://github.com/heyustudio/sea-power-ai-mod/issues/98) and [live results in PR #99](https://github.com/heyustudio/sea-power-ai-mod/pull/99): separate task commanders issued owned orders in *The Better Part of Valor*; two *Red Sea Breakout* runs completed both objectives with operator prompts. These runs do not establish unattended adversary play.
- [Stock commander study](STOCK_COMMANDER_STUDY_2026-11-23.md) and [scenario atlas](STOCK_SCENARIO_ATLAS_2026-11-23.md): how to interpret stock mission orders, objectives and results on 0.9.3. The [corpus summary](scenario_corpus_summary.json) contains authored counts, not mission copies.
- [Platform information audit](COMMANDER_PLATFORM_INFORMATION_AUDIT.md) and [terrain / waypoint audit](NATIVE_TERRAIN_NAVIGATION_AUDIT_2026-11-23.md): sources for the encyclopedia and native waypoint behavior. For current tool coverage use the [action](../docs/NATIVE_ACTIONS.md) and [contact](../docs/NATIVE_CONTACT_INFO.md) catalogs.

## Earlier evidence

- [Native AI capabilities](NATIVE_AI_CAPABILITIES.md) and [player-side automation](PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md): the 0.9.2 audit and its correction for player-role gates. The [execution probe](NATIVE_EXECUTION_PROBE_2026-11-17.md) shows why a queued waypoint was insufficient evidence of movement control.
- [Decision API probe](DECISION_MODEL_PROBE_2026-11-16.md), [grounded snapshot evaluation](GROUNDED_TASK_EVALUATION_V1.md) and its [results](grounded_task_evaluation_v1_summary.json) concern the Python MVP. Its [archive](../archive/mvp-python/README.md#historical-documentation) holds the reproduction guides and links to retired plans. Raw traces stay local.
