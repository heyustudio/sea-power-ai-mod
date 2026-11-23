# Mission intent without UI dependence

Historical MVP implementation and native evidence. The active host is described in [Architecture](../../../docs/ARCHITECTURE.md).

Tracking: [#12](https://github.com/heyustudio/sea-power-ai-mod/issues/12). The commander consumes controlled-side mission data, not the contents of whichever human UI panel happens to be open. Current player-role missions are the proving ground; future adversary scenarios should provide explicit directives through the same commander-facing representation.

## Native briefing source

`NativeMissionBriefingReader` reads the existing `SeaPower.EventLog.MissionBriefing.Value` cache and independently reads the published `Description` and controlled side's named `StartMessage` initial orders from the already-loaded `SceneCreator.MissionIni`, using native `PlayerSideName` and language (English fallback). These are fixed lookups with native logging disabled, not a mission-file parser or trigger-store export. No view model, UI window or game-thread file access is needed.

The current backend supports the native mission's player role, not arbitrary opposing-side cache selection. It does not claim that a player cache becomes valid for an adversary merely by changing an actor ID. Later authored AI-side directives belong in an explicit side-context source; no enemy-objective inversion or generic opposing-controller framework is needed for this increment.

The optional `mission_briefing` DTO retains `known`, `source`, `reason_code` and `text_chunks` (concatenate exactly). Its primary source is the native cache, initial orders, or the description in that order. Additional opening text and stock-relative text-pane references are optional fields; old captures remain readable. Pass `--mission-briefing` to enable native capture. Missing text is unknown rather than a claim that the mission has no orders.

Each text source is bounded to 8,192 UTF-16 units. Native text uses at most 64 existing-codec chunks of 128 units without splitting surrogate pairs. The observation source owns scene/side lifetime and unchanged text does not churn revisions.

For installed stock scenarios the adapter supplies the loaded mission's configured `MissionBriefingLeftPane` path or its conventional `BriefingText_<language>.xml` path, then the English candidate. The Python host reads only that published pane under `StreamingAssets/original` and extracts plain text, including inline text and line breaks. It does not read images, map panes, scenario trigger files, or unpack/render XAML. Missing or unsupported panes (including mod/workshop asset resolution) do not block other sources.

Terra's platform session freezes the description, published briefing and initial orders, plus distinct native briefing text, in its system prompt. Blank and duplicate text is skipped. Current objectives, updated orders, the published `EventLog.Intelligence` collection (never `AllIntelligence`), and live mission popups remain in the battlefield report. After capture, the platform host can invoke an informational popup's native primary action, which closes it and clears any pause the message imposed. It leaves result dialogs alone.

## Decisions and execution

Briefing and objective changes share the existing `objective_generation` intent stamp. Either can invalidate a pending answer or queued command; scene/profile/actor identities and unrelated accepted work are not reset. Application refreshes native intent at the existing command boundary rather than adding a second validation subsystem.

The operator `waypoint-atomic-v2` panel includes native briefing text when available. The separate `mission-navigation-v0` mode uses native mission intent to select a short supported maneuver; neither implies unsupported combat/formation execution. The frozen v1 operator pilot remains unchanged.

## Geographic references without a map window

The native mission manager maintains side-published area records during mission loading; a map window is not required. The optional mission context projects active records into `mission_areas`: local ID, label when present, center, published circle radius in nautical miles, moving-reference and completion state. It reads cached area data only, not parent triggers, thresholds or an anchor object's true position. Future authored adversary scenarios can provide equivalent goal references directly.

The radius uses the inverse of the native scenario loader’s `AreaRadiusNM` conversion. Older bridges and invalid radii leave the field unknown. The published circle is for planning, not an area-entry or completion test; native objective/result logic remains authoritative. At most64 native records/16 published references are handled; unavailable/overflow is explicit. Static reference or radius changes revise intent. Moving centers remain fresh in observations without invalidating the mission every snapshot.

## Named owned assets

Owned-unit observations now optionally include `identity` with nullable `display_name` and `class_label`, so Terra can relate mission-named ships to opaque actor IDs. The source reads the admitted own actor's cached `Name.Value` and `ClassNameShort` only, after current player ownership is checked. These current owned-force labels need no selection, view model, briefing pane or catalog scan. Another side's private names/classes and a contact's underlying target objects are not read by this path.

Labels are bounded display text, not stable/unique authority handles, internal asset IDs, weapon inventories or contact identification evidence. Invalid/unavailable text stays null, not a truncated alias; older captures may omit the entire optional object. Renaming a label does not reassign the actor/profile or restart its program. Commands still require the grounded actor ID and native admission. Source/DTO/receiver/planner-context checks cover Unicode, unknown labels, foreign-object poison reads and name/authority separation. This addition is offline-tested; no new native run or model competence is claimed for it.

## Mission-directed local navigation

The legacy `tools/run_commander.py --mission-tasking` pilot supplied eight bounded compass-direction proposals plus continue/defer. Its results remain historical Decision-1 evidence, not the phase-1 architecture. The proposed area-option expansion was withdrawn. Current phase1 lets [Terra compose JSON command programs](JSON_COMMAND_PROGRAMS.md) directly, using native area references or generated geographic points over supported operations. `--mission-context` aliases the older data flag; neither requires a map window.

In that legacy pilot, one bounded request batches the choice with an independent suitability judgment for each maneuver. Only the chosen supported proposal can produce a command, using its original snapshot citation. A changed native mission assignment invalidates pending answers and requests release of an already accepted mission-dependent task; unrelated explicit operator tasks retain their previous semantics. The Terra runtime instead grounds references at program acceptance and constructs short native citations when each operation dispatches; review is not strategic program expiry.

This is a local navigation capability, not a complete tactical planner: route details/terrain checks and other task families remain unavailable. Continue-native-work is a meaningful no-order choice, not necessarily a failure or a request to repeat inference. The initial host still stops after one local commitment or deferral. Arrival and exact release of that local task are never reported as mission success.

## Evidence and next capability

Authored native-cache checks exercise capture without UI types, Unicode/chunking, cache absence and a direct order change invalidating queued work. Receiver/policy tests cover transport declaration, generation changes and inclusion in the actual decision panel. The existing surface interop probe accepts `--mission-briefing` to exercise this source alongside objectives; no separate probe framework or extra CI job is introduced.

### First mission-conditioned native choice

With `9138741`/plugin0.3.0, one native run supplied three current objectives to `mission-navigation-v0`. One provider request (1.313s, 4,178 input/9 output tokens) chose **continue existing native work**. No command was inserted or forced. Normal exit0 and 24-file rollback preserved settings/saves/20 prior recordings/native hashes. This exercises objective-conditioned no-order choice, not a completed maneuver or mission victory.

That run also showed the legacy briefing cache was empty. Plugin0.3.1 added loaded initial orders; plugin0.4.0 added native area centers. Terra native-v2 supplied the initial orders, three objectives and one area reference, but its incomplete model response produced no program or command. Later native-v3 used the same native inputs for a Terra-issued navigation program and explicit same-execution continuation after60simseconds, followed by pilot-stop cleanup; see the [program evidence and limits](JSON_COMMAND_PROGRAMS.md#first-native-programreview-result). Its objective wait/program did not complete and all objectives remained active. None of this upgrades the earlier Decision-1 no-order run. Next capabilities follow #58/#60 lifecycle/time budgeting, not further selector expansion or rendered-pane completeness work.
