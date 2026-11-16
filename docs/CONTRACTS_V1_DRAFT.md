# Candidate-v1 contracts and actuator admission — draft

Tracking: [#3](https://github.com/heyustudio/sea-power-ai-mod/issues/3), [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33). This is an offline-tested **candidate**, not a frozen production wire API or native handoff implementation. `ProtocolVersion.Draft` remains 0; `CandidateV1` is 1. No transport, model client or paid evaluation is added by these contracts.

## Runtime and trust boundaries

`SeaPowerAi.Contracts` targets **netstandard2.0**, builds for the net472 consumer and references only framework libraries. It has no Unity/game/BepInEx references, reflection over game implementation, filesystem/network I/O, native commands or model/provider dependencies. Serialization/validation/ledger operations belong on bounded external/adapter-worker paths, **not** per-frame callbacks.

- The authenticated native adapter is the observation producer and command-admission authority. The model/service is not allowed to assert actor ownership, capabilities, native-controller state, snapshot age or profile configuration.
- `AdmissionContext` is **never decoded from caller JSON**. Construct it from trusted bounded retained-snapshot, current lifecycle/actor, capability, controller and owned-task registries. It is actor-specific even if the controlled-side registry contains several units.
- Current player-side test and eventual adversary roles use the same conceptual protocol. Legally known information is scoped to the **controlled side**, not obtained by changing player identity or calling a true-object query.
- Snapshots have separate controlled-side, diagnostic and referee lanes. Model-bound validation requires `ControlledSideKnowledge`. Raw plugin JSONL, Tacview, fixture labels/oracles, hidden true state, unreleased objectives and future trigger information are **not model payloads**. A lane label cannot repair a dishonest producer; actual source filtering still needs #6's audited implementation/tests.

## Envelopes, identities and clocks

All operational messages carry explicit `schema_version`, `session_id`, positive `scene_generation`, nonnegative `objective_generation`, and immutable `execution_profile_id`. Session IDs are fresh per connection/run; scene generations invalidate reset/load/ownership-era work. Objective generation invalidates affected pending decisions when released intent changes. Native simulation time alone is not a lifecycle identity.

Observations add positive `snapshot_sequence`, finite nonnegative `simulation_s`, `simulation_rate` (zero is paused), own units and controlled-side contact records. Native actor handles and plot track handles are different namespaces; do not substitute underlying enemy object IDs. IDs/reason codes are bounded opaque ASCII tokens, not reflection paths or executable method names.

Commands cite a retained known snapshot. `max_snapshot_wall_age_ms` is measured by the adapter from **its own monotonic publication time for that snapshot**, not the client's clock or an asserted capture timestamp. Apply the smaller allowed policy ceiling; the candidate default maximum is 10,000 ms. `valid_until_sim_s` is a finite **admission** deadline, bounded by trusted policy (default horizon 60 simulation seconds). Expiry prevents late admission; it does not silently erase accepted irreversible/native work. Native accepted-task termination and commitment have their own semantics.

Validate at worker admission, then recheck lifecycle, profile, actor authority, deadline and current actuator owner at the safe **main-thread application boundary**. A newer snapshot does not necessarily invalidate a retained one within its permitted age, but an unknown/expired snapshot or changed session/scene/objective/profile must not execute.

Coordinates are WGS84 **latitude/longitude degrees**, explicit field names and ranges; speeds are nonnegative **knots**; uncertainty radii are **nautical miles**; time fields are **seconds** or explicitly named milliseconds. Candidate navigation preserves native height/depth, speed and posture. Reverse-speed, explicit depth/altitude, sensor, attack and hail commands are not accidentally inferred from this minimal body.

## Profile/capability declaration

The immutable cached `ExecutionProfileDeclaration` is a trusted handshake/profile-change artifact, not repeated static data on every tick and not a model-controllable setting request. It declares game assembly fingerprint, controlled side, player-benchmark/adversary role, controlled-unit/whole-side-experiment scope, resolved native settings and platform-scoped automatic behaviors.

Unknown settings have `known=false` and no invented value. Automatic `Eligible` is **not** a reliability/combat pass; `native_observed` is separate. This represents the v0 finding that classification was observed while torpedo evasion was only statically eligible. Change the profile ID whenever settings, feature gates, delegated controllers or added assistance change. Commands echo that ID; they cannot configure a debug flag by adding a JSON member.

Per-unit observations separately advertise navigation/speed availability, waypoint capacity, explicit-handoff support and **current** movement owner. Availability of a native action/automatic producer, controller ownership and observed effects are not one Boolean.

## Knowledge representation

Own-unit pose/speed may be absent/unknown. Contact affiliation and its basis are distinct: sensor assessment, released intelligence and operator designation must not be presented as confirmed underlying faction truth. Radio hailing, visual identification and sensor classification are separate future action/knowledge mechanisms, not a generic truth-identification setter.

Position contacts expose an **estimate** and optional uncertainty radius; a missing radius means unknown accuracy, never an exact fix. Bearing-only records have no invented position/range and must identify a controlled observing actor. Unknown location carries neither a fabricated point nor bearing. Contact `age_sim_s=null` means unknown freshness; do not replace unavailable native timestamps with zero or the time the adapter first noticed an old plot entry.

## Commands and arbitration

Minimal candidate commands are `Navigate`, `SetSpeed` and `CancelOwnTask`, with mutually exclusive bodies. The protocol ceiling is eight waypoints; the actor's advertised/trusted limit can be one. Cancellation targets a recorded broker task owned by this **actor/session/scene**, not an arbitrary native/user task. Profiles and commands contain no arbitrary native method invocation or side-control escape hatch.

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

Candidate hard caps: **64 own units, 384 contacts, 8 protocol waypoints** (actor caps may be smaller), **64 queued commands, 256 idempotency entries**, 128-character opaque tokens/settings, 64 settings/behavior declarations. Command/feedback payload cap **16 KiB**, observation **1 MiB**, profile declaration **64 KiB**. These are resource caps, not measured performance promises.

`ContractJson` uses a fixed DTO whitelist, a bounded UTF-8/JSON syntax pass and worker-side framework JSON/XML-reader APIs. It checks bytes before decoding; validates member names, duplicates, required members, exact primitive JSON kinds, finite numbers, depth, string and per-array bounds **before typed deserialization**; rejects null roots, trailing roots/commas, non-JSON number grammar, type-injection fields/annotations and unknown nested members; bounds encoding before emitting a payload. Enums are explicitly numbered integer codes, not locale-dependent names. Any alternative decoder must enforce the same rules. Decoding/encoding does not replace the message-specific semantic validators or trusted admission context.

The default `DataContractJsonSerializer` by itself is **not** the protocol decoder: it can ignore unknown/duplicate/coerced input and creates an empty `ExtensionDataObject` even for ordinary valid objects. Framework readers also accept some syntax extensions and may stop before trailing bytes; their success alone is not strict JSON validation. The codec preflights syntax/structure then clears only proven-empty extension containers without private-BCL reflection. Validators reject non-null opaque extension data if a caller bypasses the codec. Never use general CLR type names, `BinaryFormatter`, object activation from JSON or reflection-based native RPC.

No credentials occur in these DTOs or model snapshots. Future local transport binds/authenticates separately per run, restricts payload/rate/concurrency/ownership, uses bounded mailboxes, and stays off Unity's main thread. Native/Windows compatibility, actual controller handoff and source-information filtering require evidence beyond these offline tests.
