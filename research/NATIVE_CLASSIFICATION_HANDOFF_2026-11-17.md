# Classification handoff: status-corrected comparator and scoped native probe

17 November 2026. Tracking [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33); [protocol / separate frozen profiles](../docs/CLASSIFICATION_HANDOFF_EXPERIMENT.md); [static native-order audit](NATIVE_ORDER_HANDOFF_AUDIT_2026-11-17.md). This extends, not overwrites, [the initial v4 evidence](NATIVE_EXECUTION_PROBE_2026-11-17.md).

**Outcome:** V8 demonstrates a narrow native movement handoff: the own waypoint runs under native Sprint with matching command position, a roughly **15° right turn** is observed and corroborated by selected-own Tacview, exact-task removal is verified and classification is allowed to resume. This is **not** waypoint arrival, a general exclusive-route capability, a threat-response validation or a performance-budget pass.

## Shared setup and limits

Same installed native submarine workload, `Sub Duel Pacific Shield 1971.ini`, SHA-256 `23360062d4b4261c08de89fbe06297a9d406a795f6838a78dd2f0a5b6da3a541`; managed assembly `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`. Existing Linux/Proton/Unity/BepInEx setup, one own submarine, 1×, user-selected 1920×1080 windowed and enabled Tacview recording retained. Unchanged native opponents/scripts/objectives/scoring; no model calls or weight updates.

Desktop GNOME window targeting recovered during follow-up. Actual game-window identity/focus, screenshots and normal Scenario/briefing/start-overlay UI were verified. No automatic logout, untargeted input, mission-load shortcut or forced unpause was used. The Unity game exposes no useful control tree; the tool sometimes returned unrelated terminal accessibility nodes even with a resolved game window, so those nodes were **not** used to control the game. Pointer actions targeted the verified game window and scaled screenshot coordinates only.

Whole-side native-AI opt-in remains a broad experimental lease. The new handoff intervenes only in one registered own actor's classification-entry transition. Native sensor/contact producers and all other native state transitions remain untouched. Unexercised emergency, collision, wire, guidance, surface and air behavior is not promoted into a runtime pass.

## Setup-only v5: preserve the failed attempt

Diagnostic 0.1.1 repeated v0 with a 110-wall-second window after initial simulation advancement. The mission advances about two seconds before its scripted **Start mission** overlay pauses it. That overlay was not acknowledged before the bound expired. Result: **2.001 simulation seconds**, no native-gate/waypoint sequence, normal exit return 0. Not a behavioral success.

This also corrects the interpretation of the old `simulation-started` detail: detecting initial advancement does not prove that all native UI overlays were acknowledged. New telemetry says so explicitly. V6 onward used a recorded 180-wall-second post-advancement limit, keeping the separate 600-second plugin / 660-second host ceilings and recording actual simulation time. A longer wall limit does not turn paused time into gameplay evidence.

## V6: native-running waypoint still lacked movement ownership

Diagnostic **0.1.1**, unchanged **`native-ai-execution-v0`** profile. **161.530 simulation seconds**, 203 samples including paused samples; normal exit return **0**.

| Event | Simulation time |
|---|---:|
| Native broad gate enabled | 25.440 s |
| Exact own waypoint admitted | 55.644 s |
| Exact-task delete call returned | 85.895 s |
| Last observed simulation / stop | 161.530 s |

The corrected reader captures admission status **Resting**, followed by **29 waypoint Running samples while the active native state remains ClassifyContact**. No task-running/actuator-ownership equivalence is assumed. The old delete call did not independently verify task absence; later diagnostics add that check.

Selected own Tacview entity hex **1**, original `_12.acmi`, 82 transforms, 0–162.03 s. During waypoint presence, exported yaw was only **4.8° → 5.4°**, derived course over ground **3.41°**, corroborating the persistent control gap. These repeated native outcomes are not identical random-seed paired trials or statistical tactical scores.

- Raw trace SHA-256: `585ea4303f7e9d57b846bdc0192ba12ddd2d75a16b864566ddaa09e129374702`.
- Original Tacview SHA-256: `3ea70cc240deae1744351fae679a372d577941ece03e0570d76d207ba8e10ed7`.
- No torpedo/missile alert samples; no evasion/guidance validation.
- Whole Unity-frame p95 bucket **17 ms**; worst diagnostic update **9.5555 ms**; dropped diagnostic records **0**. Not adapter-budget compliance or attribution of the enabling-native-AI cost.
- All **21 hash-matching deployment files rolled back** before installing the separately profiled candidate; generated files and recording originals retained.

## V7: conservative classification-only handoff interrupted on native Sprint

Diagnostic **0.2.0**, DLL SHA-256 `c28d6c5666c19dbb23909558dede8b9c37d1c7a9a36444eb795cb2d9b428e68d`, explicit **`native-ai-classification-handoff-v1`** / `handoff-sequence`. **153.580 simulation seconds**, 221 samples including pauses; normal exit return **0**.

- At **55.877 s**, native task membership was confirmed, the selected own actor's single classification-entry transition was gated, and native `ClassifyContact → Default` exit/entry was invoked once.
- At **56.894 s**, native **Sprint** was observed. V1 conservatively recognizes only Default as route-compatible, so it reported interruption, cancelled only the recorded task, freshly confirmed its absence, and restored the original transition entry. No retry/default forcing/rudder reassertion followed.
- This verifies a narrow **fail-closed interruption/cleanup case**, not sustained waypoint control, completion, native emergency preservation or a general exclusive-route implementation.
- V7's one boundary sample contains pre-intervention unit state alongside post-intervention gate/task fields. Later diagnostics withhold unit records at mutation boundaries and verify effects in subsequent samples instead of mixing those timestamps.
- Raw trace SHA-256: `251af8a0588850221ffeeaf910a14b416ebff13fbdb827d4f7844c94ce817dae`.
- Whole-frame p95 bucket **17 ms**; worst diagnostic update **9.9536 ms**; queue drops **0**. No performance-budget pass.
- Gate restoration was logged, final broad native flag false, and **21 hash-matching installed files rolled back**. Original recordings preserved.

## Why v2 delegates native transit instead of disabling it

The interruption prompted **static investigation before changing the allowlist**. On the same assembly, native Sprint/Drift steering consumes command position (unless another course command has precedence), retains grounding avoidance and manages native transit speed/depth/sensors. SelectMovementType selects that native transit behavior. Those are compatible route executors under the stated conditions, not automatically a second commander to disable.

The separately recorded **`native-ai-classification-route-v2`** / `handoff-route-sequence` therefore keeps the exact same **single classification gate**, allows only audited Default/SelectMovementType/Sprint/Drift while the own task is Running and its command target matches, and cancels/releases on a foreign course or any other controller. No extra transition, native speed/depth/sensor routine, priority or essential reaction is suppressed. This is native tactical delegation, not a promise to preserve every actuator value from before the native maneuver.

Broader controller mapping and interruption/threat coverage remain open in #33. V2's result below is established from its own trace/selected-own recording, not inferred from the policy tests or V7's successful cleanup.

## V8: actual movement response under native route execution

Diagnostic **0.2.1**, DLL SHA-256 `58299969c82f03662f2b757e9b26e980e9b3b93a10faa6e4ad89a38a7ac1338f`, explicit **`native-ai-classification-route-v2`** / `handoff-route-sequence`. **153.397 simulation seconds**, 223 samples including pauses; normal exit return **0**, no post-stop host termination needed.

| Event / evidence | Observed result |
|---|---|
| Enable broad native gate | 25.370 s |
| Waypoint admission + one classification exit/gate | **55.615 s**; exact task present, initially Resting |
| Subsequent held own-unit samples | **29 Running samples**, all native **Sprint**, all command positions match the issued target, no overriding CourseCommand |
| Native pose response | Unity yaw **347.440° → 2.769°**, a wrapped **+15.329°** turn between 56.615 and 84.858 s; native rudder feedback changes from about +4.93° to +2° |
| Scheduled exact-task cancellation | **85.875 s**; task absence freshly confirmed, gate restored, no waypoint retry/reassertion |
| Native task list | Count **2** during handoff, **1** after cancellation; only the recorded task is targeted by the delete path |
| After cancellation | Native ClassifyContact resumes; no forced Default transition or rudder writes |
| Stop | 153.397 s; classification lease released, native broad flag **false** |

The protocol deliberately cancels before reaching the 0.5-nmi waypoint. No arrival/route-completion claim follows from a turn. Native transit speed/depth/sensor behavior is delegated and can change actuator values: the diagnostic's admission wording about unchanged speed/depth/posture describes the **waypoint parameters**, not a guarantee that enabled native routines will never maneuver those actuators.

### Independent selected-own Tacview check

Original **`2026-11-17_tacview_14.acmi`**, entity hex **1**, **78** selected transforms spanning **0–154.03 s**. Reference time `1971-03-04T10:00:00Z`, recording UTC `2026-11-16T19:07:52.50Z`. Association uses the same workload/own ID, matching native time span and yaw history; it is not cryptographic cross-stream synchronization.

During waypoint presence, 15 selected transforms span **56.01–84.02 s**. Exported Euler yaw changes **347.1° → 2.3°**, a wrapped **+15.2°** turn, corroborating the diagnostic pose response. Independently derived course over ground for that interval is **350.865°**. COG and exported Euler yaw are different measurements and are not interchanged.

Using only the selected own positions and the diagnostic's commanded target, geographic distance to the waypoint decreases **0.499003 → 0.463099 nmi**; target bearing from those endpoints is **12.083° → 13.818°**. This supports a response toward the commanded route, not exact alignment or completion. No opposing position, hidden state or raw trajectory is published or sent to a model.

- Raw V8 trace SHA-256: `1d3aa3374880310e46c49ae9898b99fb651412b5e0c5421e84688ddb45dcf926`.
- Original Tacview SHA-256: `0e71f7dd9b159936f1c40e525c7ac5d9d495871751279746bfdd2210910780c2`.
- Whole Unity-frame p95 bucket **17 ms**; worst diagnostic main-thread update **8.7465 ms**; queue drops **0**. Cold native graph/state work is not separately attributed. **No budget compliance** is certified, and these different runs are not an adapter-overhead baseline.
- No captured torpedo/missile alerts. Essential native transition code was left untouched, but combat, emergency/guidance interrupts and manual override still require actual bounded verification. V7 supplies only the specific transit-interruption/cleanup evidence above.
- After stop, **21 hash-matching installed loader/plugin files rolled back**. Original 64-file protected inventory: **no missing files or changed save files**; only the user's prior `usersettings.ini` display/Tacview change remains. All original recordings and generated files retained. No persistent Steam/Proton options changed.

## Offline verification

Framework-only candidate contracts: **96 managed contract/arbitration checks**, plus independent flag-lease, transition-slot identity/conflict/lifecycle and transit-policy boundary checks. **41 Python offline tests** include explicit profile/actor opt-in, inherited-consent isolation and profile-preserving summary tests. Game-free solution and separate native diagnostic build with zero warnings/errors; no build deploys. These are boundaries/mechanics checks, not native performance or tactical capability scores.

Raw plugin traces, own/opposing Tacview trajectories, native extracts and captures stay ignored/local, never model input or Git artifacts. Publish only authored aggregates. Frozen v1 model evaluation remains a separate unchanged artifact set; no held-out rerun or paid model call is part of this follow-up.
