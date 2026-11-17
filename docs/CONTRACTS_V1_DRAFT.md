# Candidate-v1 contracts and actuator admission — draft

Tracking: [#3](https://github.com/heyustudio/sea-power-ai-mod/issues/3), [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33). This is an offline-tested **candidate**, not a frozen production wire API or native handoff implementation. `ProtocolVersion.Draft` remains 0; `CandidateV1` is 1. No transport, model client or paid evaluation is added by these contracts.

## Runtime and trust boundaries

`SeaPowerAi.Contracts` targets **netstandard2.0**, builds for the net472 consumer and references only framework libraries. It has no Unity/game/BepInEx references, reflection over game implementation, filesystem/network I/O, native commands or model/provider dependencies. Serialization/validation/ledger operations belong on bounded external/adapter-worker paths, **not** per-frame callbacks.

- The authenticated native adapter is the observation producer and command-admission authority. The model/service is not allowed to assert actor ownership, capabilities, native-controller state, snapshot age or profile configuration.
- `AdmissionContext` is **never decoded from caller JSON**. Construct it from trusted bounded retained-snapshot, current lifecycle/actor, capability, controller and owned-task registries. It is actor-specific even if the controlled-side registry contains several units.
- Current player-side test and eventual adversary roles use the same conceptual protocol. Legally known information is scoped to the **controlled side**, not obtained by changing player identity or calling a true-object query.
- Snapshots have separate controlled-side, diagnostic and referee lanes. Model-bound validation requires `ControlledSideKnowledge`. Raw plugin JSONL, Tacview, fixture labels/oracles, hidden true state, unreleased objectives and future trigger information are **not model payloads**. A lane label cannot repair a dishonest producer; actual source filtering still needs #6's audited implementation/tests.

## Envelopes, identities and clocks

The [direct Terra command-program contract #58](https://github.com/heyustudio/sea-power-ai-mod/issues/58) lives in external host state as **strict structured-output JSON**. The [initial interpreter](JSON_COMMAND_PROGRAMS.md) binds immutable program ID/version, group/actor scope, requirements, execution identity and explicit result/task references. It supports sequence, navigate/release calls, waits and typed branches over owned state/results, objective state, reported contact identification and action availability. Contact-estimate references use admitted side-plot data; the separately armed [finite point profile](FINITE_POINT_ENGAGEMENT.md) adds one scheduling operation. Stock visual-ID/radio and target-object-locked engagement orders remain unsupported. #60 is a **bounded trusted JSON interpreter**, not a source-code sandbox; there is no arbitrary source, expression-string evaluation/reflection or trusted-wire script RPC. Add concrete constructs/primitives only when supported behavior needs them; keep the mechanical adapter wire separate. Phase1 issues one chosen program/group without options/Decision-1; later #59 selects these same artifacts. Reviews60s (later300) do not expire programs or replace command deadlines. JSON shape conformance does not validate logic, description or native effect; acceptance separately grounds references and supported operations. Reuse #57/native command boundaries rather than a speculative cross-language program framework.

All operational messages carry explicit `schema_version`, `session_id`, positive `scene_generation`, nonnegative `objective_generation`, and immutable `execution_profile_id`. Session IDs are fresh per connection/run; scene generations invalidate reset/load/ownership-era work. Objective generation invalidates affected pending decisions when released intent changes. Native simulation time alone is not a lifecycle identity.

Observations add positive `snapshot_sequence`, finite nonnegative `simulation_s`, `simulation_rate` (zero is paused), own units and controlled-side contact records. Native actor handles and plot track handles are different namespaces; do not substitute underlying enemy object IDs. IDs/reason codes are bounded opaque ASCII tokens, not reflection paths or executable method names.

Commands cite a retained known snapshot. `max_snapshot_wall_age_ms` is measured by the adapter from **its own monotonic publication time for that snapshot**, not the client's clock or an asserted capture timestamp. Apply the smaller allowed policy ceiling; the candidate default maximum is 10,000 ms. `valid_until_sim_s` is a finite **admission** deadline, bounded by trusted policy (default horizon 60 simulation seconds). Expiry prevents late admission; it does not silently erase accepted irreversible/native work. Native accepted-task termination and commitment have their own semantics.

Validate at worker admission, then recheck lifecycle, profile, actor authority, deadline and current actuator owner at the safe **main-thread application boundary**. A newer snapshot does not necessarily invalidate a retained one within its permitted age, but an unknown/expired snapshot or changed session/scene/objective/profile must not execute.

Coordinates are WGS84 **latitude/longitude degrees**, explicit field names and ranges; speeds are nonnegative **knots**; uncertainty radii are **nautical miles**; time fields are **seconds** or explicitly named milliseconds. Candidate navigation preserves native height/depth, speed and posture. Reverse-speed, explicit depth/altitude, sensor, attack and hail commands are not accidentally inferred from this minimal body.

## Profile/capability declaration

The immutable cached `ExecutionProfileDeclaration` is a trusted handshake/profile-change artifact, not repeated static data on every tick and not a model-controllable setting request. It declares game assembly fingerprint, controlled side, player-benchmark/adversary role, controlled-unit/whole-side-experiment scope, resolved native settings and platform-scoped automatic behaviors.

Unknown settings have `known=false` and no invented value. Automatic `Eligible` is **not** a reliability/combat pass; `observed` is separate, with mandatory `source` attribution (`Native=1`, `Harness=2`; unknown is invalid). This represents the v0 finding that classification was observed while torpedo evasion was only statically eligible. Historical observation does not establish current eligibility or every task's reliability. An explicitly declared harness producer is never native/model competence, nor does declaring it authorize implementation or enablement. Change the profile ID whenever settings, feature gates, delegated controllers or added assistance change. Commands echo that ID; they cannot configure a debug flag by adding a JSON member.

Per-unit observations separately advertise `navigation`, `speed`, `cancel_own_task` and `exclusive_navigation_handoff` as required `ActionCapability` objects, with waypoint/speed limits and **current** movement owner/formation state. There is no blanket native-AI capability. Profile role and each automatic behavior's platform kind/task code scope that producer; per-actor availability reflects the resolved backend/settings/role/platform/task. `UnitKind.Unknown` cannot advertise an automatic producer. Cache static capability metadata; do not reconstruct it every frame.

Each capability and automatic behavior carries an explicit `Availability` (`Unknown=0`, `Unavailable=1`, `Eligible=2`) and a machine-checked reason:

| Availability | Allowed `CapabilityReason` values |
|---|---|
| Unknown | `Unverified=0`, `SettingUnknown=7` |
| Unavailable | `BackendNotImplemented=2`, `PlatformUnsupported=3`, `RoleUnsupported=4`, `TaskUnsupported=5`, `SettingDisabled=6`, `ActorUnavailable=8` |
| Eligible | `Supported=1` |

Missing, null, invalid-enum or contradictory declarations fail closed. Native method existence alone is not a supported backend. Eligible means the action path is supported under that declaration, **not** that the actuator is currently available or that an effect occurred. The current controller, lifecycle, task ownership, formation and command body are independently checked. Unknown actions reject with `action_availability_unknown`; unavailable actions reject with `unsupported_action`. Handoff is supported only when its capability is explicitly Eligible and navigation is also Eligible; unknown never implies consent or support.

Only eligible navigation advertises a positive waypoint capacity (1–8); otherwise it is zero. Eligible speed requires a known finite nonnegative `maximum_speed_knots`; unknown limits remain null, not an invented zero. A disabled action may retain a separately known physical speed limit. These limits are trusted native/backend constraints, not model-provided settings.

**Breaking candidate revision:** the old `navigation_available`, `speed_available`, `exclusive_navigation_handoff_available` Booleans and `native_observed` member are replaced, not accepted as fallbacks. Older candidate messages lack required members or contain unknown members and are rejected. CandidateV1 remains an unfrozen draft, not a released compatibility promise; update both endpoints together before any future connection.

## Knowledge representation

Own-unit pose/speed may be absent/unknown. Contact affiliation and its basis are distinct: sensor assessment, released intelligence and operator designation must not be presented as confirmed underlying faction truth. Radio hailing, visual identification and sensor classification are separate future action/knowledge mechanisms, not a generic truth-identification setter.

Position contacts expose an **estimate** and optional uncertainty radius; a missing radius means unknown accuracy, never an exact fix. Bearing-only records have no invented position/range and must identify a controlled observing actor. Unknown location carries neither a fabricated point nor bearing. Contact `age_sim_s=null` means unknown freshness; do not replace unavailable native timestamps with zero or the time the adapter first noticed an old plot entry.

Optional `classification` is a **display-level assessment**, with a required nonblank printable Unicode `label` (at most 128 UTF-16 code units) and `basis`: `ControlledSidePlot=1`, `ReleasedIntelligence=2`, or `OperatorDesignation=3`. Absence means unknown/unmapped. Unknown/invalid basis, control characters, malformed surrogate pairs and unknown nested fields reject. Older candidate observations without this optional object remain representable; older decoders will not silently accept the new member.

This is separate from affiliation, physical domain, individual identity, identification mechanism and truth. A plot label **Whale** does not imply a particular species, neutral/friendly affiliation, an exact fix, or verified radio/visual identification. **Never export raw native class/asset IDs or the actual object's folder/type/variant as classification**: those can reveal detail hidden behind a generic UI label. A label must follow the controlled side's actual knowledge gate and display-level metadata; underlying actual-class fallbacks are forbidden. UI text remains data, not an instruction to the commander.

The contact-details UI can release more than the map caption. Optional `classification.detail_label` carries that displayed detail (for example **Humpback whale**) through the same bounded printable-text validation. It is not suppressed just because the generic map class is Whale. `AffiliationBasis.ControlledSidePlot=4` represents the reported UI relationship without inventing whether its original mechanism was sensor assessment, released intelligence or manual designation. Contact age is a known reported-epoch age when mapped, not automatically null.

Optional bounded `details` carries track state (unknown/tracking/dormant/lost), identification level (unknown/detected/classified/identified), nullable finite `signal_strength_db` and at most eight observer/sensor reports with separate ages. Observer handles must refer to controlled actors; an independently released observer label can represent a shared report. These schema fields do not claim all native detail mappings are implemented.

Optional `uncertainty_ellipse` preserves displayed semi-major/minor axes in nmi, true heading and nullable confidence probability; it requires a position estimate and cannot also claim a circular radius. `bearing_sector` preserves an origin estimate, true bearing, angular half-width and nullable **display extent**, without inventing target range/position. Display geometry is not silently reinterpreted as a calibrated confidence region. See the [UI-led inventory](PLAYER_KNOWLEDGE_BOUNDARY.md).

`ObservationInvalidation` is a stamped adapter lifecycle barrier with a positive last-source snapshot sequence and bounded reason code. It clears pending model-visible knowledge, not accepted native tasks. The read-only integration uses this plus connection termination to prevent stale scene/profile observations from surviving disconnection.

Explicit profile feature `player_objectives_ui=ui-visible-v0` adds required `player_objectives` to that producer's snapshots and a positive objective generation. It contains only bounded current UI-released Text/Status entries, with local IDs and complete `text_chunks`, unknown versus known-empty explicit. Native Complete/Fail defaults, hidden goals, raw IDs, trigger thresholds and scoring fields are not wire members. A revision invalidates citations/affected decisions, not accepted work/idempotency history. Older undeclared read-only/surface modes stay at objective_generation=0; unknown extra fields do not silently enable this feature. See the [projection/generation boundary](PLAYER_OBJECTIVES.md).

### Current controller and owned tasks

`movement_owner_reason_code` is a bounded diagnostic token about the own actor (for example `classification_active` or `unmapped_controller`), not an arbitrary native type dump, target identity or hidden threat detail. An unknown controller remains `MovementOwner.Unknown`, regardless of its descriptive code. `formation_control` is `Unknown=0`, `Independent=1`, `Leader=2` or `Follower=3`; do not infer independence from missing membership data.

Each own unit has `owned_tasks_known` plus at most **eight** `owned_tasks`, from the broker's actor/session/scene registry only. False requires an empty list and prevents advertising eligible cancellation; it means unknown, not “no tasks.” True with an empty list means no retained broker tasks. Never substitute native/user task handles, truncate a nonempty registry and call it authoritative, or discover cancellation authority from caller JSON. Bound active admission/history before this limit is exceeded.

Each owned task exposes its opaque `task_id`, original `Navigate`/`SetSpeed` kind, state, bounded `reason_code` and nullable `last_update_sim_s`. States are `Admitted=1`, `NativeRunning=2`, `Interrupted=3`, `Completed=4`, `Cancelled=5`; unknown/invalid states are rejected. Unknown update time is null; known time must be finite, nonnegative and no later than the snapshot. Task IDs are unique across actors within the stamped snapshot and must not be reassigned to another actor. Terminal records may remain as bounded history; they are **not cancellable**. The admission authority populates `ActorOwnedTaskIds` only with live, safely cancellable work owned by the cited actor/session/scene. An owned NativeRunning task can coexist with native prosecution owning movement; its presence is not observed route execution.

## Commands and arbitration

Minimal candidate commands are `Navigate`, `SetSpeed` and `CancelOwnTask`, with mutually exclusive bodies. The protocol ceiling is eight waypoints; the actor's advertised/trusted limit can be one. Cancellation targets a recorded broker task owned by this **actor/session/scene**, not an arbitrary native/user task. Profiles and commands contain no arbitrary native method invocation or side-control escape hatch.

The initial movement semantics are **independent-actor only**. Navigation/speed reject Unknown, Leader and Follower formation states with `unsupported_formation_control`: no implicit follower detachment, leader order propagation or group orders. Cancellation still uses exact safe owned-task semantics if membership changed. A future formation feature needs distinct reviewed semantics, not an accidental side effect of a setter.

The native backend must implement these fixed semantics before declaring an action Eligible:

- `Navigate`: explicit actor, ordinary native route/task execution, preserving current speed intent, height/depth and posture. Do not select a UI object, clear a user's/native route, propagate orders to other actors or silently seize a conflicting controller. Replacement/termination of previous broker work must be recorded before new work acquires its actuator lease.
- `SetSpeed`: explicit actor and nonnegative knots within the trusted limit, with the audited native equivalent of explicit speed intent and its release/ownership bookkeeping. Do not bypass guidance/wire protections or use a direct field write that omits native command semantics. Depth/altitude/posture remain unchanged.
- `EngageEstimate` (kind4): only the separately armed single-actor point profile; `track_id`, `weapon_id`, `rounds: 1`, with other operation bodies absent. References come from the current eligible side-plot/owned weapon registry. Optional `surface_weapons` / `engage_estimate` capability data and the `surface_engagement` declaration do not grant authority in ordinary navigation/read-only profiles. Stage8 means native salvo processing/queue release only, not launch/hit/kill; exact release cannot undo accepted native execution or launched weapons. See the [limits/evidence](FINITE_POINT_ENGAGEMENT.md).
- `CancelOwnTask`: exact broker-owned live task only; release only that task's registered native resources/leases. Do not clear every waypoint, cancel prosecution/emergency/guidance/human work, or restore a value another owner changed. It is not a generic native stop command.

These are contract requirements, not a claim that a production command backend exists. Backend/source mappings and native evidence remain #6–#8/#33 work; unverified paths must stay Unknown/Unavailable.

`MovementArbitration` is a pure, allocation-free decision table, **not native gating**:

| Current owner | Cooperative navigation | Exclusive assigned route |
|---|---|---|
| Native route execution | Apply through ordinary native task path | Apply through ordinary native task path |
| Native opportunistic prosecution | Defer | Require explicit supported handoff; reject if unsupported |
| Native emergency/safety | Defer | Defer |
| Native guidance hold | Defer | Defer |
| Human manual override | Defer | Defer |
| Unknown/unmapped controller | Reject | Reject |

Explicit handoff support returns **RequiresExplicitHandoff**, not Apply. A backend must actually suspend/cancel the conflicting routine via verified native semantics and acquire the permitted actuator lease before asserting control. Do not blanket-disable AI, force rudder every tick or suppress emergency predicates. Speed also defers to native prosecution/emergency/guidance/human control. Safe exact-task cancellation is not permission to cancel the native controller.

The native adapter must map actual states into these controller classes conservatively; the mapping and native handoff are **not implemented** by this shared library. Unknown air/submarine/platform states cannot be treated as ordinary route execution merely because their names are unfamiliar. The #32 classification/waypoint interaction is the motivating negative case.

## Feedback and idempotency

Feedback distinguishes **Received → Queued → TaskAdmitted**, native task-running facts, **ActuationApplied**, observed effect, interruption/completion/cancellation/rejection/expiry. These are not one strictly linear success Boolean: a task can report native-running while another controller owns movement. `ActuationApplied`/command-attributed `ObservedEffect` cannot claim success with a conflicting owner. Completion of a mission/task objective can still have native/harness/model contributions, which evaluation must attribute separately.

The command ID is the idempotency key within the authenticated session/scene. The broker computes a canonical semantic-content SHA-256, never trusts a hash from the model, and returns previous acknowledgment/feedback for an identical duplicate rather than reissuing. Same ID/different content is a conflict. `CommandLedger` supplies bounded identity/history checks; feedback storage and authenticated dispatch are separate future transport responsibilities.

The ledger never evicts in-flight accepted work to admit more commands. Retire only terminal history after the source-snapshot/admission-retention window expires; otherwise backpressure when full. IDs must not be reused within a session. Create a fresh ledger on trusted lifecycle reset only after releasing/terminating owned work. Client requests cannot clear the ledger or forge a scene reset.

## Bounds and serialization

Candidate hard caps: **64 own units, 384 contacts, 8 protocol waypoints** (actor caps may be smaller), **8 retained owned tasks per unit**, **64 queued commands, 256 idempotency entries**, 128-character opaque tokens/settings, 64 settings/behavior declarations. Command/feedback payload cap **16 KiB**, observation **1 MiB**, profile declaration **64 KiB**. Owned-task IDs are deduplicated across a bounded maximum of 512 records; the task-array ceiling is enforced before typed decoding as well as by semantic validation/encoding. These are resource caps, not measured performance promises.

`ContractJson` uses a fixed DTO whitelist, a bounded UTF-8/JSON syntax pass and worker-side framework JSON/XML-reader APIs. It checks bytes before decoding; validates member names, duplicates, required members, exact primitive JSON kinds, finite numbers, depth, string and per-array bounds **before typed deserialization**; rejects null roots, trailing roots/commas, non-JSON number grammar, type-injection fields/annotations and unknown nested members; bounds encoding before emitting a payload. Enums are explicitly numbered integer codes, not locale-dependent names. Any alternative decoder must enforce the same rules. Decoding/encoding does not replace the message-specific semantic validators or trusted admission context.

The default `DataContractJsonSerializer` by itself is **not** the protocol decoder: it can ignore unknown/duplicate/coerced input and creates an empty `ExtensionDataObject` even for ordinary valid objects. Framework readers also accept some syntax extensions and may stop before trailing bytes; their success alone is not strict JSON validation. The codec preflights syntax/structure then clears only proven-empty extension containers without private-BCL reflection. Validators reject non-null opaque extension data if a caller bypasses the codec. Never use general CLR type names, `BinaryFormatter`, object activation from JSON or reflection-based native RPC.

No credentials occur in these DTOs or model snapshots. Future local transport binds/authenticates separately per run, restricts payload/rate/concurrency/ownership, uses bounded mailboxes, and stays off Unity's main thread. Native/Windows compatibility, actual controller handoff and source-information filtering require evidence beyond these offline tests.
