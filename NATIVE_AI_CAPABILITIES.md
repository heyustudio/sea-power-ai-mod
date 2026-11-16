# Native Sea Power AI audit: command granularity and unit autonomy

Date: 15 November 2026. Target: the installed **0.9.2 / 261113** build, not an older online description of the game.

**Important player-role correction — 16 November:** the [follow-up role/settings audit](research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md) supersedes this document's blanket delegation recommendations wherever player availability was not established. Default player ship/submarine evasion and several submarine/assignment/launch paths are excluded by explicit gates. Aircraft missile evasion, damage control and wire protections have different gates. Implemented/wired native behavior below must not be read as automatically active for player units. See [#29](https://github.com/heyustudio/sea-power-ai-mod/issues/29).

**Scope clarified 16 November:** this is a capability/evidence audit, not a commitment to implement every enemy-control feature below. The active plan is [COMMANDER_EVALUATION_PLAN.md](COMMANDER_EVALUATION_PLAN.md): one commander plays the player role in unchanged native missions, prompts/harness are tuned without weight updates, and capability is assessed before new AI-adversary scenarios are authored. Native-scenario conversion is not a goal; two-sided play is [future follow-up only](FUTURE_FOLLOWUPS.md).

## Executive finding

**Use the model as an intent/assignment commander, with formation-level commands and unit-level exceptions.** Sea Power already implements much of the execution machinery: waypoint tasks, formation movement, contact processing, weapon selection and task handling, defensive reactions, submarine behavior, air combat/attack states, and some complete patrol/airstrike controllers.

However, its native AI is not one complete, uniformly available mission-command API. Some broad AI entry points are stubs; some behaviors are player-only; enum/state names do not guarantee working behavior; different native routines can compete for movement, posture and targets.

The right boundary is not "model does tactics, native AI does physics." It is:

```text
Natural-language mission/directives/personality
             ↓
Parallel assessments of assignments and joint plans
             ↓
Commander chooses group, sector/route, task, and autonomy policy
             ↓
Adapter selects a verified native task/controller or supplies a small wrapper
             ↓
Native formation/unit execution and emergency reactions
```

The adapter must know which responsibilities have already been delegated to a native controller. It should not independently steer an aircraft owned by a native airstrike or patrol controller, for example.

## Evidence and limitations

This was a **read-only static audit**. No game launch, mod installation, runtime patch, or live combat test was performed.

Evidence consulted:

- Installed `Sea Power_Data/Managed/Seapower-Scripts.dll`: type/method inventory, targeted IL inspection, and direct-call references.
- Installed English UI text, particularly standing orders, formation controls and automatic attack waypoints.
- Installed manual, treated as potentially outdated where current code/UI differs.
- Installed changelog.
- Multiplayer reference source at `8c429c540f2c873e5a2f40cb49528be8975a190f`, as secondary integration evidence.

Assembly SHA-256: `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`.

**Evidence levels:** a wired method with an inspected body is strong evidence that the behavior is implemented. It is not proof of live reliability, good tactics, or compatibility with our adapter. A named type/enum alone is only a lead. Dynamic dispatch/reflection can evade a direct-call search, so an absent direct caller is not proof a method can never run.

Scratch inspection artifacts and the read-only helper are under `/tmp/opencode/seapower-native-ai/`. They contain implementation details and are not distributable game assets or mod source.

## 1. Native hierarchy: where decisions actually happen

### Unit AI: the most substantial implementation

`SeaPower.AI.OnFixedUpdate` is a real execution loop. Audited calls include:

- `AIDetection`, `ProcessContacts` and target-list construction.
- Launcher preparation, `AutoFireGunsInRange` and `AutoAttackOpponentInRange`.
- Target deconfliction/abandonment checks.
- `HandleCarrierFunctions`.
- Submarine target selection and firing pipelines.
- ASW evasion, faded-contact reacquisition and clear-datum updates.
- Defensive/offensive jamming and jammer positioning.
- Retreat checks after weapons are expended.

It also issues an Identify order from its pending identification queue. **Skipping this whole loop would remove useful execution and observation, not merely suppress a high-level commander.** `_hasControl`, destruction, scene state and various per-behavior gates affect its paths; do not set control flags blindly to create an external owner.

### Formation automation: real but task-specific

`UnitFormation.OnUpdate` calls `CheckAutomation` and `CheckAI`.

- `CheckAutomation` includes periodic radar scan selection for non-player formations and distribution of formation target assignments to eligible members.
- `CheckAI` is gated against the player taskforce and civilian side, then invokes ASW aircraft-launch/assignment work.
- Existing formation membership, station positions, movement and return-to-formation logic are substantial and reusable.

This is local group automation, not a general mission-objective optimizer.

### Taskforce assignment: implemented pieces, not a complete commander

`Taskforce.OnUpdate` calls `Taskforce.CheckAI`. In this build, `CheckAI` invokes `CheckASWAssignment` and `CheckVIDAssignment` after its side/enemy-AI gates.

`CheckASuWAssignment` has an implementation but is **not invoked by that CheckAI body**. A direct-call search did not identify a caller in the assembly. Do not advertise it as an active general-purpose anti-surface commander without further testing.

### Broad AI class names are misleading

- `SeaPowerAI.AIController.OnUpdate` is a return-only stub even though the game updater calls it.
- `SeaPower.TaskForceAI.OnUpdate` and `OnFixedUpdate` are return-only stubs.
- `TaskForceAI.SearchForAirstrikeCandidates` is implemented, but the direct caller found was a debug/test airstrike window.

This **does not mean the game has no AI**: the real behaviors are distributed through the unit, formation, taskforce, patrol and airstrike paths above. It does mean we should not expect a turnkey native mission commander simply because those broad classes exist.

**16 November clarification:** there is also a legacy `SeaPower.AIPlayer` NodeCanvas behavior-tree/command-board path. Its inspected `InitStaticFields` sets `IsForcedToDisable=true` in this build, and its update/init methods check that gate. Do not confuse that path, or a mission's `DisableEnemyAIPlayer` flag, with the active per-unit/native controllers. See `COMMANDER_EVALUATION_PLAN.md` for the corpus/lifecycle audit and player-role evaluation plan.

## 2. Surface ship and formation autonomy

### Movement and formation keeping

Verified interfaces and implementations include:

- `ObjectBase.setWaypointTask` / `SetWaypointTask`, creating tasks in a `UserRootNode` route/task graph.
- `GoToWaypointTask.OnExecute`, `OnUpdate`, `OnFinished`.
- `VesselStates.MovingInFormation`, with native steering.
- Formation station edits, detach/join/return, leader replacement, patterns and spacing.
- Sprint/drift state wiring in vessels and submarines.
- `ObjectCollisionAvoidance` and surface/submarine avoiding-collision states.

`GoToWaypointTask` supports more than a coordinate: speed, altitude/depth, sensor/posture changes, relative-parent information, completion orders and waypoint events are represented in the task machinery. This is a better primitive than continually commanding rudder/speed.

Formation control modes are **Local (Individual), FollowLeader and Synchronized**. The audited default selector returns Local for non-air formations and FollowLeader for air formations. `SetWeaponStatus` demonstrates control-mode-dependent propagation: synchronized changes, or a leader's follow-leader change, can be applied to members when the relevant propagation flag is used. Do not assume ordering a leader will propagate every command in every mode.

**Commander responsibility:** destination/route, sector assignment, formation layout, leader/membership changes, and whether local tactical deviations are permitted.

**Native responsibility:** ordinary steering, moving onto stations, formation speed adaptation and eligible local collision/grounding precautions. Delegate only after checking how these interact with native tactical movement states.

### Engagement selection and execution

`AI.GetPossibleTargetsList` and `AutoAttackOpponentInRange` implement substantial target filtering and selection. Audited calls cover:

- Available ammunition and compatibility.
- Weapon/posture and mission-role conditions.
- Range, geometry, dangerous-launch checks and launcher readiness.
- Guidance channels and ammunition already committed.
- Contact/reaction-time conditions.
- Existing friendly engagements and eligible alternative shooters.

`ObjectBase.HandleEngageTasks` performs actual task admission/execution and calls `AI.IsProcessedForEngagement`. The system also has automatic mount/defense behavior. Preserve this pipeline rather than directly firing every mount from the commander.

`AlignUnitToTarget` is not just gun animation: it computes aiming geometry and can alter course, speed or altitude during an engagement, including firing-range positioning. Its extent depends on platform, weapon and formation conditions. An engagement may therefore temporarily override ordinary movement.

**Commander responsibility:** which objectives/contacts merit commitment, eligible target classes, authorization and expenditure policy, and group positioning.

**Native responsibility:** selecting an eligible weapon, preparing it, aligning and executing the bounded engagement, preserving guidance and immediate defensive coordination.

### Identification and contact work

Native vessel states include visual identification and underwater contact-solution work. `VesselStates.VisualIdentify` reads an Identify order, tracks a target, changes speed/course, and stops on interruption or when its contact is lost/identified. Solution-building states operate sensors and change movement.

**Commander implication:** "Identify known contact C41" is a plausible bounded native task. "Investigate everything in H07 until satisfied" is a broader search intent that may need a wrapper and explicit stop conditions. Do not conflate the two.

## 3. Native engagement coordination already exists

Not all coordination has to be rebuilt outside the game.

- `AI.CheckIfAlreadyHandled` consults native engagement records and `ReactionTime.CanDeconflictTargets`.
- `CloserEligibleShooterExists` and `CloserAlliedShooterHolds` participate in target selection/abandonment.
- Formation automation distributes contact assignments.
- Native missile airstrikes account for already queued ammunition and distribute missiles/aircraft among targets.

These are **conditional local mechanisms**, affected by platform/data-link/reaction configuration. They are not a global mission guarantee.

Use external coordination for intent and ownership—e.g. which formation investigates versus stays assigned—and retain native coordination within a delegated engagement. Do not run a second per-missile assignment system in parallel with the game's one unless a live test demonstrates a specific need.

## 4. Submarine machinery: preserve verified player mechanics, not assumed AI delegation

Installed, wired submarine states and supporting routines include:

- Sprint/drift, baffles-clearing and periscope-depth movement.
- Snorkelling and emergency surfacing.
- Classification/identification and contact-solution work.
- Torpedo evasion, noisemakers and counter-launch behavior.
- Clearing datum and reacquiring faded contacts.
- Firing-range repositioning and missile-guidance depth/speed management.
- Wire speed/clearance mechanisms, `HoldCuedFiringConnection`, and grounding precautions. **Correction:** the previously named `ApplyWirePreservationLimits` symbol was not found in this assembly; verified consumers are `Submarine.TryGetWireLimits`, `SpeedState.SetSubmarineSpeed` and `Submarine.DepthKeeping`. Automatic wire corrections and guidance-positioning have separate player gates.

The inspected states set depth, telegraph and rudder themselves. A commander that reasserts a requested speed/depth on every update can defeat wire/guidance preservation or emergency behavior.

**Corrected command boundary:** assign intent and delegate only execution verified for the player's role/settings/state. The ordinary player boat does not receive the entire short-term maneuver/prosecution stack listed above: torpedo evasion, counter-launch, several contact maneuvers, automatic snorkeling and guidance-positioning transitions are gated by a default-off debug override. Native depth/speed wire protections are separate from the non-player-only automatic torpedo-wire controller. Missing manual responsibilities need explicit commands or separately designed/declared local assistance, not an assumption that native AI covers them.

**Not yet established:** a reliable native "search this arbitrary grid polygon" mission interface. A grid patrol would likely be mapped to a route plus policy, with tested native contact-handling behavior underneath.

Do not expose all submarine behaviors in the first playable version. They deserve a separate live compatibility/ownership test suite.

## 5. Aircraft and helicopter autonomy

### Aircraft execution

For non-player aircraft, `CanUseAIStates` returns true. For player aircraft it uses the experimental-aircraft-AI setting on its specific consumers. **This is not a master switch:** the registered player missile-evasion transitions use the separate normal `AircraftMissileEvasion` option (constructor default true), while several engagement transitions use a different debug-backed `AllowAI` gate. This reinforces that changing enemy units into player objects or toggling one global flag is not a harmless control shortcut.

The aircraft state wiring includes formation movement, interception/patrol states, air engagement and surface-attack states. Surface attack has a real internal state machine with ingress, attack-profile and torpedo-approach branches. Native missile-evasion and fuel/ammunition recovery paths also exist.

Some named legacy maneuver/search classes may not be used by every live branch. The audit establishes native maneuver machinery, not that every named dogfight technique or search pattern is independently callable and effective.

**Commander responsibility:** task/target/area, aircraft allocation, preparation/launch authorization, and when to cancel or recover a mission.

**Native responsibility:** formation following, normal interception/attack maneuver, actual weapon release, immediate evasion and tested recovery behavior.

### Helicopter/MPA work

Helicopter and aircraft maritime-patrol code includes station movement, sonar/search and sonobuoy-related paths. The inspected helicopter entry point wires station movement and low/high search states and inspects towed-sonar availability. Platform/loadout/role gates matter.

**Implication:** delegate a specific native patrol task where verified; do not assume the many search-state names form a complete arbitrary-area search API.

### Recovery

Native Winchester checks consult doctrine, roles/loadout ammunition, home base and formation conditions. Fuel recovery and return/landing tasks are also present. Commander personality must not repeatedly force an unavailable or returning aircraft back into its assignment.

Some recovery settings branch on player identity; test enemy-specific behavior rather than assuming UI toggles have universal effects.

## 6. High-value native area/mission primitives

### CAP patrol zones: promising reusable subordinate controller

`PatrolZone.OnFixedUpdate` has an actual CAP path. `ProcessCAP` calls:

- Pursuit-buffer enforcement.
- Contact identification.
- Target assignments.
- CAP strength and reserve maintenance.
- Reduction of excess CAP.

The zone can attach units and suitable airbases, store area points and relative waypoints, and configure patrol altitude and aircraft filters. That is considerably more useful than telling every fighter where to fly on each commander evaluation.

**Proposed delegation:** "Maintain CAP over these sectors using these eligible assets." Map this to a native CAP zone only after checking task ownership, launch authority and knowledge boundaries.

### SAR patrol zones: implemented

The SAR path includes target/rescuer assignments, rescue routes, final approaches and strength/reserve maintenance. It is a potentially reusable mission controller, although outside the first surface-combat prototype.

### Other zone types: do not assume support

The enum also names CAS, ASW_Air, ASW_Surface, MPA and ASuW. In the audited `OnFixedUpdate`, the special behavior branches are CAP and SAR. Those other enum entries **do not establish implemented area controllers**. Use a route/native task wrapper or leave the capability unsupported until tested.

### Automatic attack waypoints: useful but one-shot and knowledge-sensitive

The installed UI explicitly describes automatic area attack as **selecting targets once when a waypoint is reached**. It is not a continuously maintained "control H07" mission.

`AI.AutoAttackArea` performs target filtering, sorts candidates and allocates eligible group members. It supports target roles/filters and an `onlyDetected` flag. The UI warns that unchecked detection allows selection without detection.

For this mod, `onlyDetected=true` is a minimum requirement, **not a complete fairness guarantee**: the inspected routine also checks target positions and class/variant filters against underlying objects. A dormant or imperfectly classified contact needs further admission checks. Prefer a sanitized current contact set and explicitly validated native engagements where the built-in area routine would reveal hidden facts.

### Native airstrike controller: reuse candidate, not a guaranteed turnkey feature

`AirStrike.initStates` wires a multi-step pipeline:

```text
Assign aircraft → wait for support → launch → assemble/depart
    → transition → applicable attack phase → retreat
```

The inspected support-wait, assembly, transition and missile-distribution bodies contain real work. `AI.HandleCarrierFunctions` invokes AEW/CAP/MPA maintenance and automatic airstrike checks; it respects flight-deck AI disablement and inoperable-deck gates. **Player-role correction:** this producer explicitly exits for the player taskforce. Its presence does not supply automatic player launch planning; flight-deck execution and separately verified player-available zone/task controllers are distinct.

**Important limitations:** some paths initialize/update targets using actual object positions; `AirStrikeStates.SEAD` has no substantive update body; some state save/load methods are stubs; and the legacy candidate-search path is associated with debug tooling. Bomb/missile/jammer implementations are not proof every combined support mission works correctly.

This still suggests an eventual high-level "authorize this bounded strike" command could reuse substantial native sequencing instead of our rebuilding all launch/assembly/weapon distribution. It should be tested as its own controller, not mixed with separate per-aircraft orders.

## 7. Standing orders: reusable policy objects with asymmetric effects

`TacticalDoctrine` has a real inheritance chain:

```text
Taskforce doctrine → Formation doctrine → Unit doctrine
```

`UpdateParentDoctrine` selects the appropriate parent. Settings resolve through their parent unless explicitly overridden. Save/load of overrides exists. These objects are a natural place to apply personality/directive-derived settings where they actually affect enemy behavior.

Available controls include transit/loiter speed, auto-alignment, aircraft recovery and attack profiles, surface auto-attack, SAM/anti-ship usage policy and engage-task timeout. Sprint/drift and baffles behavior also have separate control surfaces.

**But some consumer methods are player-only.** Examples confirmed by IL:

- `ShipAntiShipMissileAutoEngagementBlocked` does not apply its blocking rule to a non-player ship.
- `ShipSAMAntiSurfaceAutoEngagementBlocked` similarly restricts the player ship path.
- `ShipsOnWeaponsTightCanEngageHostileAircraft` requires a player vessel for that specific doctrine override.
- The player AAW salvo-size setting is used only in a player-vessel branch of `AutoAttackSalvoSize`.

Other controls have different gate patterns. Build a capability table **per setting/consumer**, not a blanket claim that all doctrine toggles work for enemies.

Natural-language directive examples and their realistic mapping:

| Directive | Native mapping / remaining adapter work |
|---|---|
| "Move quietly toward H07" | Route plus speed/sensor policy; preserve appropriate safety/guidance reactions; audit periodic scans and alert exceptions |
| "Do not expend anti-ship missiles without authorization" | Enemy-specific authorization filter needed; the player-only doctrine toggle is insufficient |
| "Return aircraft once their useful mission stores are gone" | Recovery/doctrine/role machinery exists; verify the exact enemy role and branch |
| "Keep this formation together" | Membership/stations/control mode plus movement; define allowed emergency/engagement departures |
| "Stay cautious, avoid unnecessary pursuit" | Model plan preferences plus an enforceable pursuit/area policy; native CAP has a buffer, other tasks need tested limits |

Do not set `IsPlayerObject` merely to make player-only toggles work. Extend the narrow relevant policy consumer for commander-owned enemy units instead.

## 8. Native reactions can change commander orders

The adapter must expect temporary or permanent departures from its requested plan:

- Engagement alignment changes movement and may hold weapon guidance.
- Identify/contact-solution routines can change course and sensors.
- Formation radar automation performs periodic scans.
- `AI.CheckForRaiseAlert` can enable active sensors and set weapons Free. A forced-EMCON-related path tests for an observed/identified inbound weapon before allowing a break.
- Submarine states preserve guidance/wires or respond to threats.
- Recovery may detach aircraft from a formation.
- Morale and weapons-expended retreat may detach a unit and replace its route.

`Morale.AssignRetreatWaypoint` depends on a suitable authored or generated retreat anchor. If none is available, its own logged behavior is to keep the current route. Therefore "let native retreat handle everything" is not a sufficient withdrawal implementation for arbitrary scenarios.

Distinguish:

1. **Native execution detail:** leave it alone.
2. **Allowed tactical interruption:** suspend the relevant commander step and observe recovery.
3. **Assignment abandonment:** report it and replan.
4. **Conflicting high-level producer:** gate that producer for the leased task, not the entire AI loop.

A unit in torpedo evasion is not necessarily ignoring its commander. Re-sending the same route/depth every few seconds could be the bug.

## 9. Recommended commander vocabulary

These are **proposed adapter commands**, not names of an existing public game API.

| Command | Granularity | Native delegation | Status / necessary wrapper |
|---|---|---|---|
| Move/hold along a sector route | Formation, with optional unit exceptions | Waypoint graph and station keeping | Strong implementation evidence; route replace/append and mode propagation need live tests |
| Change sensor/weapon posture | Side/formation/unit | Native settings/setters | Available, but routine/emergency overrides and player-only policies need auditing |
| Identify a known contact | Suitable unit | Identify order and platform states | Strong execution evidence; lifetime, detachment and contact admission need tests |
| Engage an authorized contact | Unit or selected group | Weapon selection, EngageTask, alignment, native deconfliction | Strong execution evidence; offense limits and avoiding UI keyboard/selected-ammo dependencies need adapter handling |
| Search/patrol a grid sector | Formation/unit | Route and verified platform search behavior | Wrapper required; no universal ASW/ASuW zone controller established |
| Screen/escort another group | Formation | Relative stations/waypoints and formation movement | Generic intent-to-route wrapper; no universal native escort mission planner established |
| Maintain CAP in a zone | Patrol controller with assigned assets | Native CAP controller | Promising implemented controller; needs launch/ownership/FOW testing |
| Prepare/authorize a strike | Airstrike controller with assigned assets | Native assembly/transition/attack machinery | Later phase; partial/stubbed paths and target knowledge require dedicated tests |
| Recover/withdraw | Unit/group | Native RTB where applicable; route for surface/submarines | RTB machinery exists; morale retreat requires anchors and is not a universal retreat service |

Do not expose continuous rudder, exact point-defense timing, individual dogfight maneuver choices or every missile launch as routine model decisions.

`Order.Type` itself includes Identify, Attack, ChangeCourse, ReturnToBase, DropSonobuoy, Jam, HighlightWithLaser, RunUnderSnorkel and Refuel. Some are platform-specific. `Order.setOrder(Attack)` reads UI keyboard modifiers and selected ammunition to create its task, so a headless commander should use an explicit task API rather than inherit transient player input. The inspected method does **not** refuse all enemy orders when player control is unavailable: it suppresses display/report behavior on that branch and continues. Test the exact non-UI entry point rather than enabling global enemy control.

## 10. Autonomy should be a responsibility policy, not one Boolean

Suggested conceptual contract:

```text
Assigned intent: investigate known contact C41 near sector H07
Owner: commander plan 18
Movement: route/task controlled by this assignment
Offense: only authorized engagements under its policy
Sensors: quiet transit; specified investigation behavior
Emergency defense: verified native path, or explicit manual/local-controller responsibility
Guidance/wire protection: verified native mechanics; no assumed player AI wire corrections
Contact processing: native
Recovery/abandonment: native event → notify commander
Completion: identification, contact unavailable, deadline, or cancellation
```

The natural-language directives determine the intent and permitted flexibility. The adapter maps that policy to verified native task/settings/filters; it does not need escort rules hardcoded for every scenario. Incompatible actuator owners and impossible commands remain generic mechanical constraints.

**Two-stage delegation:** the model first chooses what should be delegated; the adapter/native controller then manages subordinate mechanics. Some local coordination is already native, so our executor should supervise controller ownership and mission outcomes rather than duplicate every subordinate step.

## 11. Required live tests before fixing the API

For current work, begin with a read-only player trace and one bounded player command in an unchanged mission or a separate diagnostic copy. Validate generic task execution while retaining benchmark scripts. Enemy-specific authorization/controller tests below apply only to later new AI-adversary scenarios, not native-scenario conversion.

1. **Formation route:** leader/member movement in all three control modes; replace versus append; arrival and return-to-station behavior.
2. **Known-contact engagement:** task acceptance, chosen weapon, alignment, contact-processing delay, launch, termination and resume-route behavior.
3. **Authorization:** Weapons Tight/Free and each enemy doctrine setting; verify unauthorized offensive engagements cannot bypass policy through a separate native path.
4. **Sensor policy:** ordinary EMCON, periodic formation scans, contact investigation and observed-inbound emergency alert.
5. **Emergency interruption:** evasion/collision avoidance while a route is leased; observe whether normal behavior resumes without reissuing every tick.
6. **Contact loss:** ensure identification/engagement/search stops or degrades correctly without hidden current positions/classes entering commander observations or target admission.
7. **CAP:** create/attach/move a zone, assign an airbase, observe reserve launches, target assignment, pursuit limits and recovery.
8. **Airstrike:** explicit assets/target, preparation through retreat, support branches and save/load; reject unsupported/stubbed mission types.
9. **Submarine:** speed/depth orders during wire guidance, reacquisition, evasion and emergency surfacing; retain essential local overrides.
10. **Lifecycle:** task/controller cancellation, ownership release, morale/RTB departures, scene transitions and save/load.

Trace native state, active task, ordered versus actual movement/posture, engagement queue, controller owner and interruption reason. Prefer event-driven outcome feedback over interpreting the text displayed in the UI as proof of success.

## Bottom line

The commander should usually choose **mission intent + formation/asset allocation + sector/route + autonomy policy**. It may authorize a native contact engagement or delegate to a verified patrol/airstrike controller. Preserve player-available steering, weapon execution, contact processing and eligible safety/defense mechanics, but explicitly allocate missing player-manual responsibilities. An implemented opponent reaction is not proof of player-side delegation.

For the current evaluation, the main integration work is **fair player observations, reliable generic task execution and repeatable outcome measurement**. Player/opponent automation differences constrain that work **now**: determine which decisions the player must supply rather than assuming all short-term execution is native. Any added local controller is declared/evaluated harness assistance. Actual enemy-role integration remains later work for newly authored adversary scenarios after the capability gate.
