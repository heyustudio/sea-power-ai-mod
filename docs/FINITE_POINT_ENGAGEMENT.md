# Finite native surface point requests — initial offline implementation

Tracking: [#66](https://github.com/heyustudio/sea-power-ai-mod/issues/66), with [Terra #58](https://github.com/heyustudio/sea-power-ai-mod/issues/58) / [JSON runtime #60](https://github.com/heyustudio/sea-power-ai-mod/issues/60). This is a separately armed experimental profile, **disabled by default**. It has authored/native-double, metadata and interop evidence, not native firing/hit/mission evidence.

## Supported boundary

- One explicitly selected independent surface actor, one scheduling request per episode, exactly one carried round in that request.
- Only owned native `Missile` entries with primary `ASuW` target type and `targetRequired=false` are offered. `surface_weapons` is this supported subset, not a complete loadout. Labels/counts come from owned cached data; opaque weapon IDs replace native ammunition names on the wire/model boundary. Readiness, geometry and actual execution remain native.
- The destination is the current admitted controlled-side contact position estimate, not the underlying target object or true position. Bearing-only, vanished, foreign and unpermitted tracks reject. The issued point does not chase later reports and is not an entity lock. Native seeker behavior can still acquire within its search area; no target or hit guarantee follows.
- `finite-hostile-point-v1` requires a **reported** hostile contact. The separately declared `finite-known-point-v1` additionally permits an unidentified known-position contact. Neither permits a reported friendly/neutral contact, infers true allegiance or changes the plot's belief. Uncertain-target permission is never asserted by model JSON.
- Initial admission requires independent/native-default movement, no manual/external-course override, no other native order and an empty native engagement queue. Native preparation, weapon execution, alignment, seeker/guidance and immediate defenses remain the game's work. No broad AI gate, state forcing or new steering controller is added; existing speed/posture intent is preserved.

`NativeSurfaceEngagement` constructs a finite native **point** `EngageTask` with explicit ammunition, one round, native manual-point priority and auto/formation flags off, records its exact object before `AddEngageTask`, then inspects membership in the bounded actor queue. It does not call the generic Order/AttackTask path that reads UI-selected ammunition/modifier keys. Neither `Vehicle.Object` nor true target fields are bound by this executor.

The existing broker owns admission/idempotency/feedback and prevents conflicting owned movement/request work on that actor. Current side/profile/controller/weapon/track authority and the native one-request budget are checked at the real boundary. Native collection work is bounded:64 cached ammunition entries,8 supported options,16 retained weapon references per scene and64 engagement requests. Sampling remains the existing due boundary, not a per-frame world scan; no main-thread network/disk/model work or new locks.

## Programs, outcomes and cleanup limits

In its armed profile, strict JSON `call engage_estimate` takes `actor_id`, `track_id`, `weapon_id`, `rounds: 1` and a result name. It composes with existing sequence/wait/branch/release nodes. The same operation is unsupported in ordinary navigation profiles; unavailable weapon/target references cannot manufacture authority. Reviews/continuation do not renew the native request budget.

Queued, admitted and native-request pending are **not a launch**. Feedback stage8 / result state `completed` means the native salvo counter was processed and this scheduling request was exactly released. It does **not** prove launch, ammunition expenditure, hit, kill or mission success. Unexpected disappearance without a processed salvo is interruption, not success. Actual weapon-effect acceptance remains a native test question.

Release removes only the exact owned scheduling object through the native object overload; no index-based or blanket queue clear is used. It preserves unrelated native requests and retains authority through observation invalidation only while the original actor is still controlled. A partial admission keeps its exact resource; no-op/fault cleanup stays unconfirmed and is not blindly retried.

**Native effects may continue after request release.** A weapon system may already have accepted execution, or a weapon may already be launched/guided. Queue removal is not rollback and does not guarantee no later effect. JSON release of an already released processed request is idempotent and emits no fictitious second cancellation. The interpreter reports `native_effects_may_continue` rather than claiming an undo.

## Arming and current evidence

The ordinary `--live --live-model` host still has no weapon authority. `--live-engagement` separately requests the single-actor profile; `--engagement-target-permission` defaults to `reported-hostile`. `known-unidentified` requires applicable explicit authorization for the additional uncertainty. The game receives an ephemeral exact-mode/consent flag, not provider credentials or permanent settings. Building does not install, launch or fire anything.

Authored checks cover finite explicit parameters, subset inventory, no target-object/UI reads, default-unarmed rejection, uncertain/friendly/neutral target limits, stale plot handles, actual native-boundary budget against an older eligible DTO, partial admission, exact/foreign ownership, no-op release, processing-versus-launch and program cleanup. The actual metadata constructors and plugin build pass. The authenticated managed-worker/Python point probe checks three snapshots/four feedback records and explicitly claims no game launch/weapon effect. **No native firing/model engagement test has been performed.**

The preserved native proving-ground contexts currently have unknown-affiliation contacts. A useful live firing case therefore needs either a suitable legitimately reported-hostile target or a separately authorized one-request known-unidentified profile—not silent permission widening, hidden-faction selection, a syntax-only paid probe or another passed navigation repetition.
