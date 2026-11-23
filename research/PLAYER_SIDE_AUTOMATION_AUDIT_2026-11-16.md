# Player-side actions and automation — static role audit

Date: **16 November 2026**. Tracking: [audit #29](https://github.com/heyustudio/sea-power-ai-mod/issues/29); parent [roadmap #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1).

## Finding

**An implemented native AI behavior is not necessarily player-side automation.** The current integration needs an explicit player-role responsibility inventory, not an assumption that opponent local behavior supplies every subordinate decision.

- **Both player submarines and surface ships are excluded from the inspected automatic torpedo-evasion and counter-launch transitions by default.** The shared gate is the misleadingly named debug flag `DM._subAIAppliesToPlayer`, initialized to false.
- That gate also excludes player submarines from several contact-prosecution, battery/snorkeling, guidance-positioning and post-attack behaviors. It is not a narrow “enable evasive maneuvers” switch.
- **Aircraft missile evasion is different:** its player gate is the normal `AircraftMissileEvasion` option, whose constructor default is true. It is not governed by the experimental-aircraft-AI gate used by other transitions.
- **Radio identification is an actual player action**, with ownership, submerged-state, LOS/horizon and compliance checks. An automatic CAP identification-request path also exists, but its request branch is restricted to a player-owned patrol zone. This does not establish general enemy hailing.
- Other mechanics remain native and potentially active for players: eligible collision avoidance, depth/speed wire protections, automatic damage-control allocation, configured weapon defense, and conditional aircraft recovery/refueling. Each has its own admission conditions.

**No debug/ownership flags were changed. No game code was executed. No player runtime behavior or performance has been validated by this audit.**

**Subsequent design decision (17 November):** this report preserves the stock-path static findings, not a requirement to reproduce human-player micromanagement. The user approved [native-ai-execution-v0](../archive/mvp-python/docs/NATIVE_EXECUTION_EXPERIMENT.md), tracked in [#32](https://github.com/heyustudio/sea-power-ai-mod/issues/32), to explicitly reuse native AI execution for player-side tests of the eventual AI-side commander. Its declared broad debug-gate lease is a prototype, not complete role parity. Recommendations below against *silent* assistance remain; replacing native reactions is not the preferred default. Runtime outcomes are recorded separately and must not be retroactively presented as findings of this static audit.

## Scope, provenance and method

Target: installed **Sea Power 0.9.2 / build 261113**, matching the earlier audit. Assembly: `Sea Power_Data/Managed/Seapower-Scripts.dll`.

SHA-256: `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`.

Read-only metadata/IL indexing used `dnfile 0.18.0` and `dncil 1.0.2`, already isolated in the local research directory. The index contains **6,079 types, 50,589 method definitions and 50,143 decoded method bodies**, with no decoder failures. A screen found **313 methods** referencing selected player/taskforce/order/automation gates. These counts describe discovery coverage, **not manual verification of every method or every behavior**.

Targeted inspection followed update/event callers, compiler-generated state predicates, their delegate registration, execution bodies, policy consumers, initializers and known setters. A local verification script checked **41 instruction/reference anchors**, plus selected defaults and symbol searches, against the new index. These are static evidence checks, not game tests or a complete formal reachability proof.

Local-only evidence:

- `/tmp/opencode/player-autonomy-audit/`: decoded index, focused IL/reference reports and `verified-anchors.json`.
- `/tmp/opencode/player_autonomy_inspect.py`: read-only index/query helper.
- `/tmp/opencode/verify_player_autonomy_evidence.py`: selected evidence-anchor verification.

Extracted implementation material stays outside Git. This is an authored summary, not a game-source dump. The frozen model evaluation was not rerun or tuned. Current saved preferences, debug state and a running game were **not** inspected; initializer defaults are not assertions about the user's effective session settings.

## Capability and responsibility matrix

**Player action** means explicit command execution, not automatic selection. **Conditional native** means the inspected path admits players under its gates, not runtime-certified reliability. **Default-excluded** means the inspected transition rejects players with the relevant initializer value. **Non-player path** refers to that producer/controller, not every subordinate action. **Unresolved** means end-to-end availability remains open.

| Area / behavior | Player-side finding | Commander / harness implication | Evidence |
|---|---|---|---|
| Role / simulation authority | `IsPlayerObject` tests taskforce side; `HasControl` is separate. `AcceptsOrdersFromAI` checks controllability/authority, not “enemy.” | Never turn off authority to acquire external ownership; native AI is not one opponent-only subsystem. | E01 |
| Routes / formation movement | Player-commanded native movement and formation execution exist. Individual/follow-leader/synchronized propagation differ. | Delegate steering, but record formation mode, station independence and actual progress. | E02 |
| Manual steering / speed / depth | Player input sets override/height-control flags; individual speed changes can detach followers. | Direct field/setter writes may omit UI action semantics. Define override/release, detach and speed-intent behavior. | E03 |
| Collision / grounding / depth safety | Eligible avoidance/depth-keeping paths do not share the blanket torpedo-evasion player exclusion. Global enablement, state priority, manual overrides and state-specific callers still matter. | Preserve tested guards; do not promise every manual/route state receives every AI precaution. | E04 |
| Radio request-identification | **Player action**: player-taskforce actor, surfaced participants, LOS/horizon and target compliance. | Separate hail command/result; not a truth-query or “identify now” setter. It can disclose the caller. | E05 |
| CAP identification request | **Conditional native**: communication request branch is player-zone-specific; remaining contacts can receive identification assignments. | Avoid duplicate hails/task ownership; this is not general enemy hailing. | E06 |
| Visual identification / affiliation marking | Explicit Identify orders/visual states and operator affiliation overrides are distinct from radio communication. | Do not merge hail, visual ID, sensor classification and operator belief into one action/result. | E02, E05 |
| Underwater classify / identify / solution maneuvers | Relevant submarine and surface-vessel automatic state transitions are **default-excluded**. | Contact processing can continue without an automatic maneuver to improve the solution; supply missing maneuver decisions explicitly. | E07 |
| “Likely hostile” sensor shortcut | `SensorUtils.CheckForLikelyHostile` explicitly returns false for a player observer. | Do not transplant opponent affiliation inference into player observations. This does not disable all sensor classification. | E08 |
| Formation periodic radar scans | The inspected periodic air/surface scan scheduler skips the player taskforce; target distribution is a separate branch. | Do not assume the opponent's emissions scheduling runs for player formations. | E09 |
| Alerts / EMCON breaks | Native alert code can activate sensors/change weapon posture under mission/configuration and observed-inbound conditions. Initialization treats some radar-routine flags differently for players. | Observe actual changes; player EMCON, scenario Force-EMCON and emergency alert policy are not interchangeable. | E10 |
| Weapon preparation / admitted engagement | Shared native pipelines exist, with player-specific defense coordination and contact/posture/doctrine/readiness gates. | Preserve execution; explicit authorization/admission and feedback are still required. Do not disable the entire unit AI loop. | E01, E11 |
| Player weapon-doctrine exceptions | Ship Weapons-Tight air engagement, SAM-vs-surface, anti-ship auto-use, AAW salvo and fighter anti-ship-missile restrictions have player-specific consumers. | Snapshot resolved settings and audit each consumer; no uniform cross-role doctrine assumption. | E11 |
| CIWS / automatic chaff | Native mount/defense paths have no blanket player rejection. Chaff release checks defense enablement, posture, threats and range; CIWS has its own operational/task pipeline. | Missing torpedo maneuver automation does not make all player defense manual. | E12 |
| Ship/submarine torpedo evasion / counter-launch | **Default-excluded** on both platforms. Gates include defense enablement, threatening torpedo, state priority and non-player status unless the debug override is enabled; counter-launch adds cooldown. | Do not wait for an opponent-only state to take over, or promise automatic player counterattack. | E13 |
| Acoustic countermeasures | Evasion states call the noisemaker routine; an explicit player weapon-entry command also exists. | A manual release command does not prove that the evasion-linked automatic schedule runs for players. Other independent release paths are not certified here. | E14 |
| Submarine snorkeling / battery management | Inspected low-battery snorkeling transition is **default-excluded**; explicit player mast controls exist. | Track battery/mast/depth and allocate the operational decision; do not enable broad debug AI. | E15 |
| Sub clear-datum / reacquire / firing-range / missile-guidance positioning | Inspected transitions and `HoldCuedFiringConnection` are **default-excluded**. | Preserving weapon guidance does not supply all positioning/prosecution decisions. | E15 |
| Sub automatic towed-array maintenance | `KeepTowedArrayStreamed` rejects default player boats; explicit player controls exist. | Deployment is an explicit responsibility, not assumed free AI housekeeping. | E15 |
| Automated wire-guided torpedo corrections | `TorpedoWireController.CanControl` explicitly rejects player submarines independently of the broad submarine-AI override. | Preserve physical guidance/explicit wire commands; do not assume AI dogleg/layer/speed correction operates for players. | E16 |
| Wire speed / clearance protections | Separate `TryGetWireLimits` consumers in speed state/depth keeping lack that wire-controller player exclusion; particular command/state cases bypass limits. | Distinguish shared protections from automatic torpedo control. Wire preservation is not unconditional. | E17 |
| Aircraft attack/interception state selection | `CanUseAIStates` uses experimental-aircraft-AI on its player consumers; other transitions use `AllowAI`, backed by another debug flag initialized true. | No single master “aircraft AI” capability. Advertise the actual task/transition profile. | E18 |
| Aircraft missile evasion | **Conditional native** via normal `AircraftMissileEvasion` (constructor default true), with separate advanced/legacy branches, threat, platform/profile and priority gates. | Record the option and actual interruption. Do not confuse it with experimental aircraft AI or promise it for every aircraft. | E19 |
| Aircraft/helicopter recovery | Native bingo/RTB and Winchester machinery depends on recovery destination, flight/controllability state, role/loadout and doctrine. | Recovery can interrupt assignments, but is not unconditional or a complete logistics planner. | E20 |
| Emergency aerial refueling | A **player-specific** routine can select a reachable compatible tanker when called by the low-range/recovery predicate. | Useful automation is not exclusively opponent-side. Do not race native refueling with conflicting return orders. | E20 |
| Carrier AEW/CAP/MPA/strike auto-launch producer | `HandleCarrierFunctions` explicitly exits for the player taskforce. | Plan/manage player launches or use a separately verified player controller; flight-deck execution still exists. | E21 |
| Formation/taskforce ASW / VID producers | Inspected AI assignment/launch entry points exclude the player taskforce and civilian paths. | Reuse subordinate execution where verified; task allocation/launch decisions remain ours. | E21 |
| Automatic jammer movement | `UpdateJammerPositioning` skips the player taskforce; separate ECM activation/soft-kill paths exist. | Do not assume player jammers choose their own stations. Audit internal ECM target information before exposing observations. | E22 |
| Weapons-expended retreat | Specialized surface-boat producer rejects players and has configuration/weapon-history gates. | Player withdrawal/replenishment intent is not a guaranteed native fallback. | E22 |
| Damage-control allocation / repairs | `Compartments` initializes AutoDC true; fixed update calls the allocator, with no player rejection in the traced entry. Repair/completion and explicit team commands exist. | Preserve working damage control; report actual setting/team state instead of replacing it by default. | E23 |
| Survivor pickup / supply transfer | Native proximity execution is permission/equipment/operational/capacity/speed/altitude/range-dependent. | Pickup/transfer is not a rescue/rendezvous planner. Surface logistics and aerial refueling are separate paths. | E24 |
| Mine removal / wider logistics | Role-gated removal caller exists; broad role/mission coverage and runtime semantics were not completed here. | **Unresolved** beyond the narrow path; no universal mine-countermeasure or campaign automation claim. | E24 |
| Native script/RPC functions | Some handlers expose true positions and scenario-wide operations; actor ownership/player visibility is not enforced at every handler. | Native scripting is privileged machinery, not a ready-made fair player API. Follow async handlers into generated state machines. | E25 |

## Critical details and corrections

### Radio contact is not a truth-query API

The UI binds request-identification to a callback. `CommunicationResult` resolves the **selected** source object, including map-selection fallbacks, then requires the player taskforce. It rejects submerged participants, checks LOS and horizon-derived range, reports communication failure and evaluates target compliance.

The request reveals the source to the target through the game's communication mechanism before a successful reply is guaranteed; a compliant response reveals the target back. Internal object references/geometry are engine implementation inputs, **not permission to export true positions, names or affiliation** to the model. The adapter needs an explicit player actor, an admitted known-contact handle and observed results—not arbitrary `RevealContactToObject` calls.

The CAP route is `PatrolZone.OnFixedUpdate → ProcessCAP → ProcessCAPIdentification`. Only its **player-zone** branch issues `RequestCAPIdentification` under the inspected self-identification/response-state conditions. This helper is not the selected-object UI handler, and its body does not reproduce all UI LOS/horizon checks. Do not use it to bypass manual ship-hailing restrictions. A remaining unresolved contact can receive an identification assignment. Neither route proves a universal enemy hailing policy.

### The submarine debug flag is broad, and also affects surface ships

`DM._subAIAppliesToPlayer` is assigned false in its static initializer. The identified explicit mutating UI path is the debug tools window's “Subs AI for Player” button. Surface-vessel transitions read it too. Enabling it is **not** a normal per-task autonomy contract and changes much more than evasion.

Registered evasion predicates are submarine `<initStates>b__27` and vessel `<initStates>b__30`. Both reject players while the flag is false even with a threatening torpedo. The execution states can command movement and launch noisemakers. Submarine execution also examines internal weapon characteristics and geometry; it is not automatically an information-safe controller to transplant into a model-facing harness.

Do not silently enable this flag, change side/player identity or blanket-disable native AI. Missing player responsibilities need explicit commands or separately designed, declared and measured local assistance. **This audit does not implement or authorize that assistance.**

### Wire control and wire protection are different

The automated `TorpedoWireController` is explicitly non-player. Separately, `TryGetWireLimits` derives limits from the boat's own live on-wire torpedoes; speed state and depth keeping consume them. The speed path has explicit exceptions for command/state cases. Neither “all AI guidance assistance is available” nor “no native wire protection exists for players” is correct.

**Earlier evidence correction:** `ApplyWirePreservationLimits`, named in the older audit, was not found among this assembly's 50,589 method definitions or earlier local text extracts. Treat it as an unsupported earlier reference, not a verified callable API. Actual verified consumers are `Submarine.TryGetWireLimits`, `SpeedState.SetSubmarineSpeed` and `Submarine.DepthKeeping`. `TorpedoWireController.WireSpeedLimitKnots` exists, but no direct caller was found; existence alone does not establish enforcement.

### Aircraft settings are independent

- `AircraftMissileEvasion`: normal player option, constructor default **true**; used by both evasion predicates.
- `Globals.useAdvancedEvasion`: initializer **true**; selects advanced versus legacy evasion.
- `Globals.useExperimentalAircraftAI`: loaded from a configuration key with false fallback; consumed by specific paths, **not** either inspected missile-evasion predicate.
- `DM_TestTools._aircraftAIWorksForPlayer`: initializer **true**; returned by `Aircraft.AllowAI` for several identification/engagement/alignment transitions.

Effective session values were not read. Platform size, attack mode, threat state, recovery priority and explicit speed intent still matter. `AllowCombatSpeedControl` respects a player-set speed. Enabling an unrelated debug/global setting to “fix aircraft AI” changes the experiment rather than establishes parity.

## Evidence register

Tokens/offsets identify the fingerprinted build only, not public APIs or installation hooks. Offsets use the local decoder's method-body convention. Generated submarine predicates are on `SeaPower.Submarine/<>c__DisplayClass123_0`; vessel predicates are on `SeaPower.Vessel/<>c__DisplayClass45_0`; aircraft predicates are on `SeaPower.Aircraft/<>c__DisplayClass120_0`.

| ID | Primary inspected implementation anchors |
|---|---|
| E01 | `ObjectBase.get_IsPlayerObject` (`0x06008b11`), `get_AcceptsOrdersFromPlayer` (`0x06008b14`), `get_AcceptsOrdersFromAI` (`0x06008b15`); `AI.OnUpdate/OnFixedUpdate` (`0x06007631/7632`, authority gate IL `0x20` and shared contact/weapon work). |
| E02 | `Vessel.initStates` (`0x0600ba54`), `Submarine.initStates` (`0x06009a0f`), formation/visual-ID predicates/states; prior audited `Order.setOrder` and waypoint machinery. |
| E03 | `InputHandler.handleVesselInputs` (`0x060088ef`, manual override `0x109` and parallel submarine path); `ObjectBase.get_AllowCombatSpeedControl` (`0x06008b2f`, `_speedSetByPlayer` at `0x0a`). |
| E04 | Submarine predicate `b__29` (`0x06009a97`), vessel `b__32`; `ObjectCollisionAvoidance.CheckCollisionAvoidance` (`0x06008eac`); `Submarine.DepthKeeping` (`0x06009a2f`), `UpdateGroundingAvoidance` (`0x06009a29`) and its state-specific callers. |
| E05 | `MapUnitViewModel.GetContextMenuItems` (`0x060016d1`), `CommunicationResult` (`0x060016d2`: player taskforce `0x95`, LOS `0xcf`, horizon `0x120`, compliance `0x1c8`), callback `b__240_5` (`0x060016da`); `Utils.RevealContactToObject` (`0x0600b9e0`). |
| E06 | `PatrolZone.ProcessCAPIdentification` (`0x060078bd`, player zone `0x115`, request `0x148`), `RequestCAPIdentification` (`0x060078be`), `ProcessCAP`, `OnFixedUpdate`. |
| E07 | Submarine predicates `b__33/35/37` (`0x06009a9b/9a9d/9a9f`); vessel `b__36/40/42` (`0x0600babb/babf/bac1`). |
| E08 | `SensorUtils.CheckForLikelyHostile` (`0x0600a41f`, player check `0x14` followed by false return). |
| E09 | `UnitFormation.CheckAutomation` (`0x0600a995`, player branch `0x2c` skips to `0x80`; target-distribution work follows). |
| E10 | `AI.CheckForRaiseAlert` (`0x06007684`), `ObjectBase.HasObservedIdentifiedInboundWeapon` (`0x06008ba8`), `SceneCreator.SetAdditionalParameters` (`0x060096be`), related setters/callers. |
| E11 | Shared preparation/engagement methods; `ShipsOnWeaponsTightCanEngageHostileAircraft` (`0x0600769d`), `ShipSAMAntiSurfaceAutoEngagementBlocked` (`0x0600769e`), `ShipAntiShipMissileAutoEngagementBlocked` (`0x0600769f`), `FighterAntiShipMissileEngagementBlocked` (`0x060076a2`), `AutoAttackSalvoSize` (`0x0600764d`), `MissileDefenseHandled`. |
| E12 | `WeaponSystemChaff.OnUpdate` (`0x0600a6b8`, defense gate `0x6d`, release `0x153`); `WeaponSystemCIWS.OnFixedUpdate` (`0x0600a6a5`, acquisition `0x302`), `AquireTarget`, `ResolveFireTick`. |
| E13 | `DM..cctor` (`0x06008396`, false/store `0x269/0x26a`); submarine `b__25/27` (`0x06009a93/9a95`), vessel `b__28/30` (`0x0600bab3/bab5`): flag `0x26`, player check `0x33`, rejection `0x38`; registered delegate/`AtAny` pairs in each `initStates`; `DM_TestTools.ToolsWindow`. |
| E14 | `SubmarineStates.TorpedoEvasion.onFixedUpdate` (`0x060005a1`, noisemaker call `0x148`), vessel evasion enter/update; player weapon-entry callback to `ObjectBase.LaunchNoisemaker` (`0x06008cc7`). |
| E15 | Submarine `b__39/41/43/45/47` (`0x06009aa1/9aa3/9aa5/9aa7/9aa9`); `HoldCuedFiringConnection` (`0x06009a50`), `AI.KeepTowedArrayStreamed` (`0x0600767b`); selected submarine missile-targeting/volley consumers. |
| E16 | `TorpedoWireController.get_CanControl` (`0x06009ad4`, player check/rejection `0x15/0x1a`); `OnFixedUpdate` (`0x06009ad5`), called by `Submarine.OnFixedUpdate`. |
| E17 | `Submarine.TryGetWireLimits` (`0x06009a15`); `SpeedState.SetSubmarineSpeed` (`0x06007a84`, consumer `0x67`); `Submarine.DepthKeeping` (`0x06009a2f`, consumer `0x2f`). |
| E18 | `Aircraft.get_CanUseAIStates` (`0x06007bba`), predicates `b__38/39`; `Aircraft.AllowAI` (`0x06007bc9`); `DM_TestTools..cctor` (`0x060084a8`, true/store `0x12/0x13`), `DM.OnStart` (`0x06008338`). |
| E19 | Aircraft `b__58/60` (`0x06007c4f/7c51`, option `0x1e`); `CanEvadeMissiles` (`0x06007bfc`), `ShouldEvadeMissile` (`0x06007bff`); `OptionsManager..ctor` (`0x06008fb7`, true/store `0x6d/0x6e`); `Globals..cctor` (`0x060088bf`). |
| E20 | `Aircraft.CheckWinchester` (`0x06007bd7`), `Helicopter.CheckWinchester` (`0x06007ddb`); bingo predicates including aircraft `b__51` (`0x06007c48`); `TryStartEmergencyRefuel` (`0x06007bca`); RTB/Winchester state entries. |
| E21 | `AI.HandleCarrierFunctions` (`0x06007638`, player taskforce `0x45`, early exit `0x4c`); `Taskforce.CheckAI` (`0x0600a829`) and ASW/VID consumers; `UnitFormation.CheckAI` (`0x0600a996`). |
| E22 | `AI.UpdateJammerPositioning` (`0x060076b2`, player-taskforce gate); separate `UpdateAutoJamming` (`0x060076a6`), `TryStartDefensiveJam` (`0x060076a9`) and ECM consumers; `CheckRetreatAfterWeaponsExpended` (`0x06007633`, player check `0x35`), `Morale.AssignRetreatWaypoint`. |
| E23 | `Compartments..ctor` (`0x06009b5c`, true/store `0x94/0x95`), `OnFixedUpdate` (`0x06009b6e`, allocator `0x30`), `CheckDCTeamsAllocation` (`0x06009b64`), `CheckDamageControl` (`0x06009b65`); DamageControlViewModel team commands. |
| E24 | `ObjectBase.CheckForRaftPickUp` (`0x06008b98`) and role admission in `OnLazyUpdate`; `SupplySystem.OnUpdate` (`0x0600a4ee`), `CanAerialRefuel`; `ObjectBase.CheckForMineRemoval` (`0x06008b97`) and role-gated caller. |
| E25 | `CoreService.GetUnitPosition` (`0x060079a9`, direct Position `0x07`), `GetObjectInfo` (`0x060079a8`), `SetEMCON` (`0x060079c0`); async `CoreService/<AttackVehicle>d__39.MoveNext` (`0x06007a08`); script-service operation inventory. |

## Development and evaluation consequences

1. **Contracts (#3):** distinguish action availability, automatic producer, resolved settings, controller/override and observed effect. Capabilities need role/platform/task/settings conditions and unavailable/unknown reasons. Added local reactions must be identified as harness assistance.
2. **Observations (#6):** export player plot/alerts and own-unit state, not internal targets, true positions, hidden compliance/weapon attributes or future scenario state. Engine use of truth inside a legitimate handler does not make that truth an admissible observation.
3. **Commands/trace (#7–#8):** preserve explicit actor and UI-equivalent semantics without selection/keyboard dependencies; report rejection, takeover, actual posture/movement, completion and recovery. No blanket AI disablement or repeated route reassertion.
4. **Task harness (#11):** allocate missing player responsibilities explicitly: sensing/ID maneuvers, battery/masts, launches, withdrawal and fast threat handling where unsupported. The first movement smoke test stays narrow; no combat controller is implemented here.
5. **Evaluation (#17/#19):** freeze native options, debug flags, mission settings, delegated controllers and added reaction logic; attribute decisions to model, harness or engine. Player-legal actions are not automatically human-equivalent timing. Unchanged scenario files alone do not ensure an unchanged automation profile.
6. **Performance (#4/#23):** do not duplicate native controllers or expose continuously scanned world state as a shortcut. Added local execution needs bounded/event-driven work and separate latency/CPU/allocation evidence. No overhead compliance is claimed.

## Remaining runtime acceptance tests

Tracked separately in [#30](https://github.com/heyustudio/sea-power-ai-mod/issues/30); this is not a requirement to implement every task family before the narrow one-ship movement smoke test.

These require separately authorized native observation/testing after loader/performance prerequisites, not more billable snapshot probes:

- Record effective flags/settings and native state transitions for representative player ship, submarine, fighter, large aircraft and helicopter; do not alter defaults to make tests pass.
- Separate threat alerts from maneuver/countermeasure effects: detected/undetected/no/lost threats, priorities, overrides, cancel/recovery and unchanged opponent behavior. Begin at 1×; compression is separate.
- Hailing: admitted actor/contact, submerged/LOS/range failures, ignore/refuse/comply, source disclosure, contact update and selection independence. Test CAP identification separately.
- Test wire/control protections, explicit speed/depth and formation overrides, collisions/grounding, weapon posture and native defensive execution.
- Test recovery/refueling, launch responsibility, damage control and permission-gated pickup/transfer; report task-family failures and unsupported coverage.
- Recheck actual dispatch after game updates. Missing direct callers, reflection, engine scheduling and state priority limit static conclusions.

No adapter/reaction implementation, debug override, native test, patch, game launch, save modification or model request is part of this completed static investigation.
