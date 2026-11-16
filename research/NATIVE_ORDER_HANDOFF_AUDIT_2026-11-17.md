# Native waypoint/order handoff audit

17 November 2026. Follow-up [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33), informed by [the negative waypoint-control probe](NATIVE_EXECUTION_PROBE_2026-11-17.md). **Static findings, not a successful runtime handoff.**

Inspected the same installed game assembly, SHA-256 `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`. Method tokens below are anchors for this fingerprint only. Raw local IL/call/field-reference extracts remain ignored under `artifacts/integration-v0/`; no native implementation is reproduced here.

## Ordinary order paths are not interchangeable

| Native path | What the inspected path actually does | Implication |
|---|---|---|
| `ObjectBase.setWaypointTask`, `0x06008bee` | Creates/configures a waypoint and inserts after the UI-selected task, otherwise appends | Selecting a UI task changes the insertion point; not a reliable independent immediate-order API |
| `ObjectBase.SetWaypointTask`, `0x06008bef` | Creates/configures and returns a task; this overload does not itself enqueue it | A returned task is not queue admission |
| `UserRootNode.AddTaskNow`, `0x06007821` | Inserts a native action node at index zero; requests restart after an executing child and adds a visual task model | Immediate graph admission does not override the separate vessel/submarine state machine |
| `ObjectBase.CommandPosition` setter, `0x06008b05` | Stores command position and updates loiter position when non-null | It does not hand movement ownership away from classification |
| `UserRootNode.DeleteTask`, `0x0600781c` | Searches for the exact task, removes its node/action and visual entry, then updates route simulation | Returns void, including if no matching task is found; completion of this call is not proof of cancellation or steering restoration |
| `ObjectBase.RemoveWaypoints`, `0x06008be3` | Clears route metadata and all user-root tasks | Too broad for cancelling only broker-owned work; do not use as an exact-task substitute |

The diagnostic's `Task.Create` + `AddTaskNow` was intentionally not the UI-selected append path. However, the old capture lacked working status telemetry. Until the corrected reader is exercised, it still cannot establish native task-running or the complete task lifecycle.

`UserRootNode.UpdateSimulation` (`0x0600782d`, `0x0600782e`) updates predicted route/state data. Its name must not be interpreted as proof that the real submarine has moved or acquired the actuator.

## Native UI navigation includes broader policy choices

`SeapowerUI.ViewModels.UnitSelectedState.HandleUnit` (`0x0600252d`) distinguishes appended/modified routes from a fresh direct navigation order. The inspected direct path can reset a current order, detach a formation member/patrol assignment, apply weapons-free cancellation settings, clear existing waypoints, add a new task and set command position. It eventually clears manual-player override.

Air-unit handling also checks weapon-guidance alignment before some cease-fire actions. Those branches are not a generic safe routine to invoke blindly for every platform. Using the full UI handler would inherit selection/modifier/settings/formation side effects and might erase authored or user work. Conversely, calling only a low-level task factory must not claim all UI-order semantics occurred.

The target architecture is an AI commander delegating native execution—not scripted mouse clicks or human-player override. UI tracing establishes semantics/comparators; it does not change that goal.

## Rejected handoff shortcuts

### Manual-player override

`ObjectBase.setPlayerCommandOverride` (`0x06008c13`) only writes the manual-override flag for controllable units. `OrderSetCourse` (`0x06007871`) enables that flag, but it belongs to a separate manual-course path.

The submarine initializes `PlayerOverride` with priority **0**, while counterlaunch/evasion/collision/alignment and missile guidance have other priorities. Transition predicates compare current priority with the target priority using a strict greater-than test. Setting this flag can therefore suppress native transitions rather than merely suspend opportunistic prosecution.

In addition, `SubmarineStates.PlayerOverride.onFixedUpdate` (`0x060004e5`) is empty. Normal `Default.onFixedUpdate` (`0x060004dc`) calls native `setRudderBasedOnCourse` only when control is available and neither air operations nor manual override blocks it. **Setting manual override is not a waypoint-controller lease**, and combining it with repeated rudder/course writes would replace the native execution machinery we want to reuse. Rejected.

### Cease fire / player abort

`CheckForPlayerAbort` (`0x06008bac`) checks player identity and weapons-free posture, tightens posture and calls `CeaseFire` only in that case. `CeaseFire` (`0x06008bad`) clears attack/engagement producers and can stop jamming, laser guidance, attack tasks or propagate to formation members depending on arguments/settings.

The inspected cease-fire path does **not** clear `AI._objectToClassify`. It is not a narrow classification handoff, and preserving native guidance is a requirement. Rejected as the navigation fix.

### Clear target or force default once

The submarine's classification-entry predicate (`<initStates>b__37`, `0x06009a9f`) checks profile/player eligibility, a non-null native classification target, datum/hostile conditions and state priority. It does not check the presence or running status of a newly inserted waypoint.

The classification exit predicate (`b__38`, `0x06009aa0`) tests whether that native target is null. `ClassifyContact.onExit` (`0x06000531`) clears the target if it still matches this state's target. But `AI.AIDetection` (`0x06007665`) can assign classification targets again; other platforms have their own producers. A one-time target clear/state reset is not a durable ownership protocol. Repeating it on every tick would hide contention and potentially damage contact processing. Rejected as an unverified fix.

### Raise a route state's priority / disable native AI

`StateMachine.getTransition` (`0x060099d9`) checks any-state transitions before current-state transitions, taking the first satisfied condition. `OnFixedUpdate` (`0x060099d2`) transitions then invokes the current state's fixed update. A global priority change, skipping the whole update, clearing transition lists or disabling the broad native-AI gate could also block safety/guidance behavior. These are not narrow ways to arbitrate one command. Rejected.

## Narrow-handoff requirements for the next implementation

No dedicated safe exclusive-route handoff API was found in the inspected paths. That is a scoped finding, not proof that no such API exists elsewhere.

If native entry-condition arbitration is necessary, record a **new explicit experimental profile**, not an invisible change to `native-ai-execution-v0`:

1. Restrict changes to one registered own actor, exact broker-owned task and session/scene lifetime; verify the assembly/state graph and all allowlisted controller identities before mutation.
2. Leave observation/contact-processing producers running. Gate only explicitly delegated opportunistic movement transitions while the route lease is active; do not suppress emergency surface, torpedo response, collision/grounding avoidance, guidance or human override.
3. If already in an allowlisted competing routine, use the normal native exit/entry transition once, after preflight. Unknown or essential controllers defer/reject. Never force default again each tick.
4. Preserve native route steering and actuator machinery. A changed condition or task-running flag is not an actuator/effect pass; capture actual controller, command target, rudder/heading/course, task membership/status and interruptions.
5. Cache metadata/delegates once, use bounded registries and constant-time hot-path checks, and restore only our still-owned changes on cancellation, completion, timeout, lifecycle reset or conflicting external work.
6. Confirm exact-task removal by fresh native state/membership evidence and report no-match/partial cleanup. Do not equate a void-returning delete call with successful cancellation or restoration of prior motion.
7. Test a fresh-start comparator and bounded handoff case in the same unchanged workload/settings. Preserve original recordings/settings/saves; keep Tacview referee-only. Verify interruption/recovery separately; no threat in a run means no emergency-preservation runtime pass.

An allowlist limited to classification is not automatically a complete exclusive-route capability: identification, solution building, other native states and platform-specific controllers may also take movement. The backend must keep reporting those interruptions instead of presenting a blanket handoff-supported Boolean.

## Verification state

The [candidate-v1 contracts/policy](../docs/CONTRACTS_V1_DRAFT.md) passed 96 game-free managed checks plus lease invariants, 39 Python offline tests and all six Linux/Windows CI jobs in [PR #35](https://github.com/heyustudio/sea-power-ai-mod/pull/35). Those checks validate boundaries and policy, **not** native controller gates, native Mono execution, performance budgets or actual course control.

Desktop window targeting and screenshot capture recovered during this follow-up without logout or untargeted input. [Status-corrected repeats and separately profiled handoff probes](NATIVE_CLASSIFICATION_HANDOFF_2026-11-17.md) record actual outcomes separately; those runtime results must not be inferred from this static audit.
