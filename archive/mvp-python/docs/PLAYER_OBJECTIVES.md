# Released player objectives — initial UI-led projection

Historical MVP projection and evidence.

Tracking: [#12](https://github.com/heyustudio/sea-power-ai-mod/issues/12), [fair observations #6](https://github.com/heyustudio/sea-power-ai-mod/issues/6), [contracts #3](https://github.com/heyustudio/sea-power-ai-mod/issues/3). This increment is **offline/static/metadata/interop checked only**. Native bridge0.1.1/model operator-task results do not retroactively validate plugin0.2.0 or every new objective mapping.

## Release boundary and status semantics

Start at the ordinary player UI's `RichMissionMessages.GetVisibleMissionObjectives`, not the mission/trigger/scoring store. It checks an existing MissionManager, skips null/IsHidden entries **before text**, skips blank text and displays the objective's Text/Status. The current mission loader clears/reloads this collection from its PlayerSideName objectives section. The adapter mirrors that admitted projection; it never binds native objective IDs, trigger conditions, scoring thresholds or future outcome data.

The public UI status getter reads actual state, with cancellation precedence. Native values map explicitly:

| Native UI Status | Contract PlayerObjectiveState |
|---|---|
| 0, active | Active=1 |
| 1, completed | Completed=2 |
| -1, failed | Failed=3 |
| 2, canceled | Cancelled=4 |

`Complete`/`Fail` end-of-mission defaults are **not** `Completed`/`Failed` results. A canceled goal is not completed. Unknown native states make this optional projection explicitly unknown, not guessed successful. Direct field edits are observed at bounded capture/application boundaries; correctness does not depend on PropertyChanged being raised.

## DTOs, bounds and work

Optional `player_objectives` has required `known`, `reason_code` and `entries`. Unknown requires an empty current list; known-empty is different. Each visible entry has an adapter-local `objective_id`, explicit state and `text_chunks` that concatenate exactly. No raw native ID/asset path is substituted. IDs stay stable for a visible native reference across text/status changes; hidden-era references are not silently reused when released again.

`PlayerMissionObjectivesReader` binds fixed metadata on a worker and captures on the source's main thread only. It guards the existing singleton, checks at most128 native records before enumeration and admits at most32 visible goals. Per-goal text is at most2,048 UTF-16 units (up to16 chunks, each128); aggregate text is at most8,192 units. Chunking preserves surrogate pairs and released newline/tab text. Overflow/invalid text yields a reasoned **unknown entire projection**, not a partial/truncated “complete” objective list. No file/network/model I/O, native setters, whole-world scans or UI construction are involved.

The feature is constructor/launch opt-in, declared by immutable profile setting `player_objectives_ui=ui-visible-v0`; current read-only/command schemas without that declaration retain objective_generation=0 and no extra field. Surface plugin0.2.0/dev hosts require explicit `--player-objectives` to enable it. Builds still never install. The source refreshes the projection at command application too, catching a native direct-field change after worker admission but before mutation.

## Generations and task ownership

The declared projection uses a positive objective generation. Meaningful knownness, membership, released text/state/order changes advance it within the scene. The receiver rejects decreasing generations or a changed payload under a reused generation; a new scene may start its own generation. A revision invalidates affected pending model answers and retained command citations, **not idempotency history or already accepted native tasks**. The broker retains command IDs across objective/profile revisions so a caller cannot reuse an old ID as a new insertion.

The commander panel preserves the released objective DTO. An operator waypoint may optionally link to a released `source_objective_id`; it must be visible/active when planning. A linked task requests exact owned release if that goal is hidden, removed, reworded, completed, failed or canceled. An unrelated accepted explicit operator task is not erased merely because another goal changed. Fresh cancellation cites current trusted authority; original accepted-task feedback may still reference its earlier objective generation.

## Verification and gaps

Authored poison tests cover hidden text/status/ID/default fields, completed/failed/canceled precedence, direct-field updates, unknown/known-empty, stable local identity/generation, count/text/Unicode limits and source/apply races. The real managed publisher ↔ strict Python receiver probe (`surface_bridge_interop.py --objectives`) uses authored native doubles and verifies active visible text while a hidden future-goal poison stays absent. Ordinary CI remains game/model-free. Optional pinned metadata-constructor audit covers the new reader without calling Capture/Unity.

**Still not captured:** rendered mission briefing panes/XML/generated/localized fallbacks, released order/intel/message history, map objective geometry, broad scenario/campaign lifecycle and native UI comparison of this new projection. `MissionBriefViewModel` can load rendered XML/generated content and has state-changing construction behavior; do not instantiate it merely to read text, read an entire native mission/trigger store, or call a debrief/referee store “current player intent.” These mappings follow their own release gates incrementally. No new native/model run is required solely to record the static inventory, and no tactical/mission/performance acceptance follows from offline checks.
