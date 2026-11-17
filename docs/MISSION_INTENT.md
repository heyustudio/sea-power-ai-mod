# Mission intent without UI dependence

Tracking: [#12](https://github.com/heyustudio/sea-power-ai-mod/issues/12). The commander consumes controlled-side mission data, not the contents of whichever human UI panel happens to be open. Current player-role missions are the proving ground; future adversary scenarios should provide explicit directives through the same commander-facing representation.

## Native briefing source

`NativeMissionBriefingReader` first reads the existing `SeaPower.EventLog.MissionBriefing.Value` cache. When a mission leaves that older field empty, it reads the controlled side's named `StartMessage` initial orders from the already-loaded `SceneCreator.MissionIni`, using native `PlayerSideName` and language (English fallback). This is a fixed text lookup with native logging disabled, not a mission-file parser or trigger-store export. Neither path constructs view models, traverses Noesis, opens windows or reads files on the game thread.

The current backend supports the native mission's player role, not arbitrary opposing-side cache selection. It does not claim that a player cache becomes valid for an adversary merely by changing an actor ID. Later authored AI-side directives belong in an explicit side-context source; no enemy-objective inversion or generic opposing-controller framework is needed for this increment.

The optional `mission_briefing` DTO contains `known`, `source`, `reason_code` and `text_chunks` (concatenate exactly). Sources are `native_side_cache` and `native_start_orders`. Profile setting `mission_briefing=native-side-intent-v1` declares the two-path reader; old `native-side-cache-v0` captures remain readable. Pass `--mission-briefing` to enable it. Missing text is unknown rather than a claim that the mission has no orders. Rich assets/maps not represented by these mission fields are not fabricated or reconstructed.

Text is bounded to 8,192 UTF-16 units, represented in at most64 existing-codec chunks of128 units without splitting surrogate pairs. The reader has no new locks, thread-ownership framework or integrity hashes: the existing observation source owns threading and scene/side lifetime. It copies changed text; unchanged text does not churn revisions. Existing worker/wire validation handles the DTO contract.

## Decisions and execution

Briefing and objective changes share the existing `objective_generation` intent stamp. Either can invalidate a pending answer or queued command; scene/profile/actor identities and unrelated accepted work are not reset. Application refreshes native intent at the existing command boundary rather than adding a second validation subsystem.

The operator `waypoint-atomic-v2` panel includes native briefing text when available. The separate `mission-navigation-v0` mode uses native mission intent to select a short supported maneuver; neither implies unsupported combat/formation execution. The frozen v1 operator pilot remains unchanged.

## Mission-directed local navigation

`tools/run_commander.py --mission-tasking --live --live-model ...` enables native briefing/objectives and removes the fixed eastward operator waypoint. Generic code supplies eight compass-direction waypoints at a bounded distance (default0.5nmi), plus continuing existing native work and deferring. Actual mission text, objective status and contacts inform the choice. There are no mission-name branches or scenario walkthroughs; the model cannot invent coordinates or native methods.

One bounded request batches the choice with an independent suitability judgment for each maneuver. Only the chosen supported proposal can produce a command, using its original snapshot citation. A changed native mission assignment invalidates pending answers and requests release of an already accepted mission-dependent task; unrelated explicit operator tasks retain their previous semantics.

This is a local navigation capability, not a complete tactical planner: route details/terrain checks and other task families remain unavailable. Continue-native-work is a meaningful no-order choice, not necessarily a failure or a request to repeat inference. The initial host still stops after one local commitment or deferral. Arrival and exact release of that local task are never reported as mission success.

## Evidence and next capability

Authored native-cache checks exercise capture without UI types, Unicode/chunking, cache absence and a direct order change invalidating queued work. Receiver/policy tests cover transport declaration, generation changes and inclusion in the actual decision panel. The existing surface interop probe accepts `--mission-briefing` to exercise this source alongside objectives; no separate probe framework or extra CI job is introduced.

### First mission-conditioned native choice

With `9138741`/plugin0.3.0, one native run supplied three current objectives to `mission-navigation-v0`. One provider request (1.313s, 4,178 input/9 output tokens) chose **continue existing native work**. No command was inserted or forced. Normal exit0 and 24-file rollback preserved settings/saves/20 prior recordings/native hashes. This exercises objective-conditioned no-order choice, not a completed maneuver or mission victory.

That run also showed the legacy briefing cache was empty for this mission. Plugin0.3.1 adds the loaded initial-orders lookup described above; it is offline/static checked, not retroactively included in the earlier run and not yet native-exercised. There was no repeat merely to obtain a different model choice. Next capabilities need actual asset/goal-area grounding, continued mission-level decisions and supported task families, not rendered-pane completeness work.
