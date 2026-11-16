# Classification-only native handoff probe

Tracking [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33). This is a bounded follow-up to the user-authorized [native integration experiment](NATIVE_EXECUTION_EXPERIMENT.md), not a production exclusive-navigation implementation or authorization for arbitrary future tests.

## Frozen profile and bounds

Profile **`native-ai-classification-handoff-v1`**, selected explicitly as `handoff-sequence`, with `SPAI_CLASSIFICATION_HANDOFF_CONSENT=yes` and the existing whole-player-side consent. Unsupported profiles/builds/graphs fail closed. No model calls, permanent launch settings, native source/save edits or background planner are involved.

Use the same fingerprinted unchanged **Sub Duel — Pacific Shield (1971)** workload as v0, one own submarine, 1×. Observe until 25 simulation seconds, enable the same broad player-native gate at 25, insert one 0.5-nmi approximately 25° own waypoint at 55, cancel that exact task and release classification gating at 85. Running-wall window at most 180 seconds and existing 600-second plugin / 660-second host bounds remain. A startup overlay may pause after approximately two simulation seconds; acknowledge normally and report actual simulation advancement, never treat initial advancement as complete UI readiness.

## Only new native intervention

- Preflight the registered own actor's native state machine. Require current `SubmarineStates.ClassifyContact`, one uniquely matching any-state classification transition, no transition event subscribers, and the known native default state. Reject unknown layouts before altering the graph.
- Replace **that actor's one classification transition entry**, at the same index, with a native transition to the same target whose condition is temporarily false. Preserve the original transition object for identity-checked restoration. Do not patch shared code or change other actors' transitions, priorities or native controller updates.
- After exact-task admission, exit the existing classification routine **once** through native `StateMachine.setState(default)`; native exit/entry callbacks run. Never write rudder each tick or assert the default state again.
- Native contact/detection processing continues. Emergency surface, counterlaunch/evasion, collision/grounding avoidance, guidance, manual override and other transitions are untouched. This does not claim their runtime preservation until separately exercised.
- Any non-default controller observed after acquisition interrupts this narrow probe: report it, cancel only the owned task and release our gate rather than force a return to the route. No automatic retries. This classification-only capability is **not** a blanket exclusive route guarantee.
- On cancellation/error/timeout/lifecycle, restore the original entry only if the slot still contains our replacement; preserve any external replacement and report conflict. Bounded cached state only; the native condition callback has no reflection, allocation, I/O or world scan.

## Required evidence / honest limits

Record profile, native task status and membership, commanded destination, active controller, heading/rudder or equivalent movement evidence, gate acquisition/release/conflicts, actual simulation advancement and native interruptions. A task can be running without owning movement. Successful return from a void delete call does not confirm removal; verify membership after cancellation.

Compare with v0 status-corrected evidence and selected-own-entity Tacview aggregates. Preserve raw recordings out of Git/model inputs. A native route turn in this narrow case would demonstrate only classification handoff plus native steering, not navigation completion, emergency/guidance validation, tactical competence or a performance-budget pass. Record actual overhead and rollback. No build target auto-installs.

## Separately frozen transit-compatible v2 refinement

V1 trial `handoff-sub-v7` acquired the classification gate/native exit at 55.877 s, then failed closed on native **Sprint** at 56.894 s; exact task absence and gate restoration were confirmed. That is not sustained waypoint control and is not relabeled a success.

Static follow-up on the same fingerprint found that `Sprint.setRudderBasedOnCourse` (`0x06000507`) and `Drift`'s corresponding native routine consume `CommandPosition` unless a `CourseCommand` takes precedence; their updates retain grounding avoidance and native transit speed/depth/sensor management. `SelectMovementType` is the native transit selector, not an independent rudder controller. These can be compatible native **route executors**, not necessarily competing prosecution.

Profile **`native-ai-classification-route-v2`**, explicitly selected as `handoff-route-sequence`, retains exactly the same one-transition classification gate and all v1 bounds. The only policy refinement permits `Default`, `SelectMovementType`, `Sprint` and `Drift` while the exact own task is Running, command position matches its target and no overriding CourseCommand is present. Every other controller, mismatch or foreign course interrupts/cancels/releases. **Do not gate Sprint/Drift** or replace their steering/speed/depth/sensor behavior. Native tactical execution is explicitly delegated; direct command parameters themselves still do not request speed/depth/posture changes. V1 mode/profile remain separately selectable.
