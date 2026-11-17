# Mission intent without UI dependence

Tracking: [#12](https://github.com/heyustudio/sea-power-ai-mod/issues/12). The commander consumes controlled-side mission data, not the contents of whichever human UI panel happens to be open. Current player-role missions are the proving ground; future adversary scenarios should provide explicit directives through the same commander-facing representation.

## Native briefing source

`NativeMissionBriefingReader` reads the existing `SeaPower.EventLog.MissionBriefing.Value` cache. The inspected game populates that cache at mission startup from the active player's side-specific, localized mission briefing. Reading it does not construct an Event Log view model, traverse Noesis, open a window or read mission files. The cache's name is historical: it is native gameplay state, not a rendered UI object.

The current backend supports the native mission's player role, not arbitrary opposing-side cache selection. It does not claim that a player cache becomes valid for an adversary merely by changing an actor ID. Later authored AI-side directives belong in an explicit side-context source; no enemy-objective inversion or generic opposing-controller framework is needed for this increment.

The optional `mission_briefing` DTO contains `known`, `source`, `reason_code` and `text_chunks` (concatenate exactly). The source is declared by profile setting `mission_briefing=native-side-cache-v0`; pass `--mission-briefing` to the development hosts to enable it. Old/default profiles remain compatible. Missing/empty native text is unknown rather than a claim that the mission has no orders. Rich briefing assets/maps or generated content not represented in this cache are not fabricated or reconstructed.

Text is bounded to 8,192 UTF-16 units, represented in at most64 existing-codec chunks of128 units without splitting surrogate pairs. The reader has no new locks, thread-ownership framework or integrity hashes: the existing observation source owns threading and scene/side lifetime. It copies changed text; unchanged text does not churn revisions. Existing worker/wire validation handles the DTO contract.

## Decisions and execution

Briefing and objective changes share the existing `objective_generation` intent stamp. Either can invalidate a pending answer or queued command; scene/profile/actor identities and unrelated accepted work are not reset. Application refreshes native intent at the existing command boundary rather than adding a second validation subsystem.

The `waypoint-atomic-v2` panel includes native briefing text when available. It still selects the initial supported operator waypoint task; carrying mission text is not autonomous mission interpretation or a claim that the model can execute unsupported combat/formation tasks. The frozen v1 pilot remains unchanged.

## Evidence and next capability

Authored native-cache checks exercise capture without UI types, Unicode/chunking, cache absence and a direct order change invalidating queued work. Receiver/policy tests cover transport declaration, generation changes and inclusion in the actual decision panel. The existing surface interop probe accepts `--mission-briefing` to exercise this source alongside objectives; no separate probe framework or extra CI job is introduced.

This new source/plugin0.3.0 is offline-checked, not yet exercised in a native mission. No additional game/model run is required merely to establish a non-UI API path. Next is mission-grounded task/candidate construction using actual assets and goal/area references, not another rendered-pane audit or repetition of the waypoint pilot.
