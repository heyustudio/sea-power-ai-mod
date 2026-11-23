# Side-scoped radio identification

Historical MVP bridge profile.

Tracking: [commander grounding #12](https://github.com/heyustudio/sea-power-ai-mod/issues/12), [knowledge boundary #6](https://github.com/heyustudio/sea-power-ai-mod/issues/6), [JSON programs #60](https://github.com/heyustudio/sea-power-ai-mod/issues/60). **Disabled by default; offline/native-metadata/authored-interop evidence only. No native hail or model judgment result yet.**

## Supported increment

`finite-radio-identification-v1` adds JSON `call radio_identify`, wire command kind6. Each request supplies an explicit currently controlled surface `actor_id` and a current controlled-side `track_id`. One selected caller and **one attempt per episode** initially; no selector/UI dependence, arbitrary world IDs, broadcast target search, extra opposing commander or broad AI flag. Radio arming is independent of weapon arming.

The Terra host requires `--live --live-model --live-radio-identification` and applicable game/model/radio authorization. The private process-only profile/consent is separate from ordinary navigation/engagement consent. Building does not install, launch or hail. A request can disclose the caller and cannot be undone. These instructions, tests, credentials and previous weapon-case approval do not authorize a live radio request.

The existing broker owns citation/side/profile/command-ID admission and main-thread application. Native execution rechecks caller ownership/control and the current admitted plot's table/side/visibility/handle/presence before resolving a target handle. Bearing-only known plots may be hailed without inventing target range or a position fix. Friendly/neutral/unknown/hostile beliefs are not silently changed as prerequisites. An accepted historical command ID returns its detached prior result, never another hail. The native one-attempt budget also holds against an older eligible snapshot or a new program/command ID. Caller/contact authority rejection does not query target state.

## Native execution and information boundary

The pinned native UI request has no suitable explicit-caller entry point: `CommunicationResult` resolves selected units, and the CAP helper skips parts of its communication checks. The adapter calls neither and does not construct UI objects. `NativeRadioIdentification` instead composes native communication primitives in the inspected ordering:

1. Require the explicit owned controllable caller; unavailable/submerged participants cannot communicate.
2. Apply native terrain LOS using caller visible altitude, then the native1.2× communication horizon using comm positions and terrain horizon altitude. Compare separation in the same native Unity coordinate units. LOS and horizon failure share one coarse communication-failed outcome, not range/obstacle telemetry.
3. Use native `Comms` reveal execution to disclose the caller when the recipient passes the native unit check, **before** compliance is evaluated. No response/refusal does not imply the caller stayed concealed.
4. Preserve native ignore/refuse/follow behavior, including the no-controller/biologic no-response branch. Only a compliant reply invokes the reciprocal native reveal to the caller. The adapter does not directly set `Identified`, class, side or hostility.

Geometry, underlying handles, native type checks and compliance are privileged **execution inputs only**, necessary to perform that specific admitted action. They are never previews/candidates or model observations; neither raw target pose/name/class/side/compliance nor LOS/range values appear in the result. Capture/capability projection never accesses those target inputs. Any released identity/relation arrives through normal current-side capture after native processing; a reply is not a guaranteed immediately identified plot or weapon authorization. No unrestricted reveal RPC is exposed.

The attempt is spent before native processing. A fault after possible disclosure/reply is `effects_unconfirmed`; native effects may persist, and neither broker nor interpreter blindly retries or claims rollback. A radio request creates **no cancellable owned task** and accepts no result-bound `release`. Existing routes/engagement requests are not removed or replaced. Native reactions to disclosure remain native behavior.

Main-thread work is one due command, bounded current-side/owned-registry lookups and a fixed set of native calls; no host world scan, model/network/disk I/O, per-frame discovery or new synchronization layer. Native terrain/ECS costs have not been measured in-game.

## Typed outcomes and programs

Feedback contains only the normal command stamps plus `radio_identification: {track_id, outcome}`. Normal communication results use stage8/`completed` without a fictional task ID. The enum is1`unavailable`,2`communication_failed`,3`no_response`,4`refused`,5`reply_received`,6`effects_unconfirmed`. The last uses stage7/`interrupted`. Rejection before an attempt has no radio result. The strict receiver accepts these shapes only under the producer's declared radio profile; ordinary/read-only receivers and extra hidden-identity fields reject.

JSON can compose `radio_identify` → wait for task-result `completed` → branch on `radio_outcome(result, outcome)` → optionally wait for `contact_identified(track)`. A missing typed result is unknown, not a false/else decision. A reply is separate from identification, affiliation and mission success. An effects-unconfirmed result interrupts the program without a fake cancellation; irreversible native effects remain possible. `radio_outcome` cannot reference an unrelated navigation/weapon result.

## Evidence and limits

- Authored native doubles exercise explicit caller/contact selection, no target reads during projection, reciprocal disclosure ordering, ignored/refused/replied outcomes, LOS/horizon failure before disclosure, hidden submerged-state ambiguity, partial-effect faults, idempotency, spent native budget and stale/foreign/lost-authority rejection. Hidden geographic/name/class readers are poison sources; execution geometry is confined to the separate allowed transform/native-call path.
- Python regressions cover strict profile/result admission, default/read-only refusal, explicit caller/current track, a bearing-only contact without a fabricated fix, all six typed outcomes, no release-able radio resource, unknown-result branching and full Terra program composition with later reported identification but unchanged affiliation.
- The submission checkpoint passed `python3 tools/dev.py check`:215 tests, sanity171 files/0 problems, plus the authored managed checks. These are offline checks; existing native engagement outcomes are not reclassified or rerun.
- Current-build metadata binding succeeds without calling Capture/communication/Unity methods. The optional0.8.0 plugin builds but is not deployed by verification.
- `surface_bridge_interop.py --radio-identification` passes authenticated managed-worker/Python exchange with authored native doubles: two validated snapshots/two feedback records, typed reply, exhausted capability, no owned task, invalidation and cleared knowledge. This does **not** prove actual radio LOS/range, native disclosure/response capture, game performance or model contact judgment.

Next useful evidence is one separately authorized bounded native radio case, not another guided-weapon smoke test. Direct sensor-reported velocity/uncertainty remains separate; apparent plot motion is not its substitute. A larger hail/command budget, more caller families, response timing and actual native response observation should be extended only as useful commander behavior requires them.
