# Native observer v11: explicit startup readiness and sustained-advancement review

17 November 2026. Run **`observer-readiness-v11`**, tracking [#4](https://github.com/heyustudio/sea-power-ai-mod/issues/4)/[#23](https://github.com/heyustudio/sea-power-ai-mod/issues/23), allocation limitation [#41](https://github.com/heyustudio/sea-power-ai-mod/issues/41), under the unchanged-mission experiment [#32](https://github.com/heyustudio/sea-power-ai-mod/issues/32). [Startup-readiness protocol](../docs/STARTUP_READINESS_PROTOCOL.md). Actual evidence is separate from authored fixtures and the preserved [v10 paused result](NATIVE_ALLOCATION_CONFORMANCE_V10_2026-11-17.md).

## Outcome

**One native observer case exercised the complete readiness-review workflow:** the startup overlay was acknowledged normally, a live operator sidecar was recorded, and **143.223 simulation seconds** of contiguous advancement followed its source anchor. The final enforcing reviewer and launch result both report **`ready_and_sustained` / `eligible_for_gameplay_review=true`**. Total observed simulation advancement was **163.063 seconds**. Final metrics, host sampling, **normal exit (code 0)** and **21-file rollback** were verified.

This establishes a **post-attestation gameplay-review prerequisite in this one case**, not a performance budget, full 180 seconds of gameplay, mission/command success, general startup automation or #33 native reaction coverage. **Allocation measurements remain unavailable**, not zero, after the unchanged 256-byte control failed with `no_increase`.

## Pre-registered scope and provenance

The user explicitly requested one separately scoped observer verification after PR #44 CI passed. All six Linux/Windows jobs passed for source **`3339f51`** ([run](https://github.com/heyustudio/sea-power-ai-mod/actions/runs/43966291182)); run ID, bounds, hashes, fixed validation thresholds and exclusions were posted in #44/#4/#23/#41 **before install/launch**. No thresholds, native source or orders were changed during the trial.

- Host/source **`3339f51`**, diagnostic **0.4.0**, DLL SHA-256 **`7cde422ee391571fe821af81e3c68d7253abd33d3d6c84b9020daf974489bf69`**. Diagnostic runtime source is unchanged from the 0.4.0 conformance candidate; the rebuild records its current source-revision metadata. It is not described as byte-identical to the earlier v10 build.
- Execution tag **`native-ai-execution-v0`**, mode **`observe`**, with no gate acquisition. Measurement **`bounded-operations-v2` / schema 2**, host sampling **`process-lifetime-v2`**, readiness validation **`startup-readiness-v1`**.
- Unchanged `Sub Duel Pacific Shield 1971.ini`, SHA-256 `23360062d4b4261c08de89fbe06297a9d406a795f6838a78dd2f0a5b6da3a541`; supported game assembly `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`. Original native mission/opponents/objectives/scoring unchanged.
- One own submarine, **1×** when advancing; chosen **1920×1080 windowed/Tacview-enabled** settings retained. **91** user-state files and **11** existing ACMI originals fingerprinted before the trial. Native game/BCL/runtime fingerprints matched the registered values; no full mod/graphics-stack audit was substituted for a proper baseline.
- Same Linux/Proton development setup as v10; installed game **0.9.2 / build 261113**. Preserved loader log reports BepInEx **5.4.23.6**, Unity string **6000.0.85.11544624**, Windows Mono CLR **4.0.30319.42000**, plugin 0.4.0 loaded and chainloader startup complete. This is runtime-log evidence, not inferred from offline CI.
- Host/version metadata checked: Linux **7.3.0-10-generic**, AMD **Ryzen AI MAX+ 395 / Radeon 8060S**, **32 logical CPUs**; Proton Experimental **`experimental-11.0-20261112-x86_64`**, Steam Linux Runtime 4 depot **`4.0.20261021.265997`**. No native Windows or other hardware tier was tested.
- Hard bounds retained: **180 wall seconds after initial advancement**, **600-second plugin session / 660-second launcher deadline**. Readiness acknowledgment never resets or extends any bound.
- **No commands, native/debug gate changes, manual saves, paid/model calls, conformance worker, forced GC, profiler enable/attach, callback/P/Invoke hooks or persistent Steam/Proton options changes.** No new allocation backend was selected.

## Actual startup UI acknowledgment and live readiness

Normal Scenario selection and native briefing Play were used. A fresh, focused game-window screenshot confirmed the scripted **Start mission** overlay at mission time **10:00:02Z**. It was acknowledged with a targeted pointer click; the returned play view showed the overlay gone. A subsequent fresh screenshot showed time **10:00:11Z** and **1×**, rather than assuming that a returned click meant readiness. Unrelated accessibility-tree nodes were not used as game controls.

After that observation and the fixed recent advancing-sample warmup, the live `acknowledge-startup --confirm-startup-ui-dismissed` command succeeded. It created a new **operator-authored** `observer-readiness-v11-readiness.json` sidecar, bound to the exact active trace prefix/anchor:

- Source wall anchor **151.208844096 s**.
- Source simulation anchor **19.840131778 s**.
- At acknowledgment, sustained advancement was explicitly **`not_yet_validated`**.

The UI observation is a trusted operator assertion, not an automatically detected native event or cryptographic proof that a person/agent saw the UI. Prefix binding establishes correspondence with captured data, not exact source/UI timestamp synchronization. Writer flush/observation lag is not assumed zero.

An initial live check at **22.184635 source-wall / 22.184024 simulation seconds after the anchor** correctly reported `advancement_unconfirmed` and `eligible_for_gameplay_review=false`: the 30-wall/25-simulation-second threshold and terminal record had not yet been established. This intermediate result was not called a completed gameplay pass.

A later fresh screenshot showed mission time **10:02:12Z** at **1×**, without the start overlay. The independent live reviewer then observed **125.056266 source-wall / 125.056264 simulation seconds** after the anchor across **124 subsequent samples**. It reported `sustained_advancement_observed=true` but still **`eligible_for_gameplay_review=false` / `session_incomplete`**, because a final stop record did not yet exist. Neither live check replaced the required terminal review.

## Allocation limitation retained

The unchanged cold probe reported `counter_probe_failed` / **`no_increase`**: bound native internal call; loaded `mscorlib` **4.0.0.0**, MVID **`b614edc3-7372-4a61-a1d1-a1bf528f0724`**, matching inspected metadata. No-allocation control **0 → 0** passed; retained/touched 256-byte control **0 → 0** failed. Four reads, 512 bytes confirmed requested payload including warmup; 4096-byte/scaling/GC/thread-locality controls did not run.

This is cold diagnostic evidence, not measured zero allocation in gameplay. Normal byte series remain **unmeasured/null**. No retry loop, larger control, forced collection, profiler fallback or threshold adjustment was used to manufacture a pass. Literal tested zero readings do not establish an invariably constant-zero implementation or native GC root cause.

The completed review confirms **0 measured inclusive/self allocation samples** and null reviewed allocation means/percentiles for all recorded scopes. The startup conformance object is identical across all **59** exported metrics snapshots: one cold probe repeated in reports, not 59 independent probes. GC/thread-locality remain explicitly **`not_tested`**.

## Final readiness and advancement review

The live sidecar was created while the trace was active; it was not added after process exit. The completed trace still matches its **240,504-byte prefix**, SHA-256 **`2d5bca6dc915fb9a4b47f8539404fb592e3961d510e5c62a0520dd93891e9835`**, and its exact source-sample anchor. Both the launch result and independent `summarize --readiness ... --require-gameplay-evidence` review agree; enforcing summary exit **0**.

| Final evidence | Observed value |
|---|---:|
| Total observed simulation advancement | **163.063310 s** |
| Initial-advance-to-stop source-wall interval | **180.495451 s** |
| Subsequent samples after readiness anchor | **142** |
| Post-anchor source-wall / simulation advancement | **143.228734 / 143.223178 s** |
| Maximum post-anchor sample gap | **1.017566 s** |
| Minimum / maximum adjacent simulation-to-wall rate | **0.994794 / 1.000913** |
| Last sample to stop source-wall gap | **1.017694 s** |

Every post-anchor sample remained at compression **1×**, zero reported dropped telemetry and a valid own capture. No pause, clock rewind, lifecycle restart or unsupported compression broke that interval. One final duration-complete stop follows the last sample with the same cached simulation value. These satisfy the **unchanged** registered policy, not thresholds fitted after seeing the run. The ~0.5-second wall overrun is within one 1-Hz deadline-check interval; no timer was reset or extended.

Across the whole loaded trace there are **195** own-unit samples: **33 paused (0)** and **162 at 1×**. The earlier paused/menu/overlay observations remain in the record rather than disappearing from totals. The 143-second eligible interval starts at the readiness anchor; it does not retroactively convert earlier time or all 180 requested wall seconds into gameplay. Stop/metrics retain the last sampled simulation time, not an exact engine-time read at process termination.

## Timing and final-export integrity

**59 metrics snapshots**, final **epoch 2**, recorder enabled, reset not pending, **zero faults, dropped records, dropped operation samples or invalid timing samples**. The existing offline reviewer accepted the actual v2 conformance/timing schema and cumulative histograms. Final metrics are **immediately before `stop`**, with terminal Cleanup included. Requested, loader-declared and launch-result measurement IDs all match `bounded-operations-v2`.

Final-epoch **inclusive** descriptive timings below include pre-attestation/overlay time in that epoch. They are **not re-windowed post-readiness distributions**. Parents overlap children; do not sum them. Percentiles are nearest-rank histogram upper bounds; a one-call cleanup bucket is not an established population p99. Native Stopwatch frequency: **10,000,000 ticks/s**.

| Scope | Samples | Mean µs | Maximum µs | p95 / p99 upper µs |
|---|---:|---:|---:|---:|
| Update | 10,825 | 2.926 | 1159.5 | 2 / 125 |
| Capture cycle | 178 | 95.439 | 133.8 | 125 / 125 |
| Apply/check wrapper | 178 | 0.597 | 1.0 | 1 / 1 |
| Telemetry preparation/enqueue | 178 | 27.817 | 43.0 | 64 / 64 |
| Metrics export | 36 | 45.300 | 58.6 | 64 / 64 |
| Cleanup | 1 | 566.5 | 566.5 | 750 / 750 |

Capture self/exclusive mean **67.025 µs**. Native profile/gate release wrappers each occur once during **unleased cleanup**, not flag acquisition or classification mutation. No task creation, insertion, cancellation or handoff was requested/exercised. All own samples remained **Default**, native flag **false**, with no broker task, command admission or profile-acquisition event.

Legacy helper maximum **3.0348 ms** and whole Unity-frame p95 bucket **17 ms** are different windows/scopes from the operation table. Largest raw metrics record **6290 bytes**; native trace **510,104 bytes**, within the configured bounds. Cold probe cost and final export's own full cost are not independently attributed. No matched on/off, game-only/native-enabled, service or representative-workload budget is accepted from these numbers.

## Host sampling, exit and rollback

**300 process samples**, **299 known CPU intervals**, **300 RSS observations**, one pinned PID/start pair. First CPU-rate value is null. Footer present; terminal reason **`process_exited`**, no lifecycle errors, maximum interval **1.019263 s**. The actual host-observed lifecycle boundaries are conservatively sample-bracketed with **zero observed shutdown tail gap**:

| Host-monotonic launch-relative boundary | Seconds |
|---|---:|
| First process sample completion | 1.012645 |
| Initial-advancement observation | 119.034118 |
| Stop observation | 300.102821 |
| Last process read start / completion | 300.103209 / 300.103568 |
| Sampler / launcher end | 300.767841 / 300.768056 |

Bracketing is about **observed host boundaries**, not exact source emission or UI-action timestamps or atomic stat/status instants. It complements, rather than substitutes for, the UI attestation and source continuity review. Whole-process CPU/RSS remains un-attributed to adapter versus native engine and is not an external-service budget measurement.

Launcher return **0**, **`normal-exit`**, no watchdog termination. Original duration-complete reason; both native leases remained unleased. Rollback used **`install-v11.json`**, removed all **21 hash-matching loader/plugin additions**, and every manifest installation path was verified absent. Generated game/loader files were not recursively deleted. No further native run was launched.

## Preservation and evidence hashes

- Immediate **91-file pre-run inventory**: settings and saves unchanged. **Five generated CrashDiagnostics/Sentry files disappeared** and **four generated bookkeeping/analytics files changed**; disclosed, not misreported as a fully unchanged inventory. The harness did not delete or restore them.
- Original **64-file protected inventory**: none missing, no changed original save files; its only historical settings difference remains the user's earlier display/Tacview choice. The immediate pre-v11 choice was preserved.
- All **11 pre-existing ACMI recordings remain present and byte-identical**. No opposing-transform review or model input generation was needed. New generated files/recordings were retained.
- Native mission/game/BCL/runtime fingerprints unchanged after exit: installed `mscorlib.dll` SHA-256 **`34640ee7a1d04a7163a48a0e504b88ec830110fea882114ea8e7344453534b94`**, Mono runtime DLL SHA-256 **`61fe54f7274ac8b607bc0598219bc1939664c558b03800ba54890e46c83268cf`**, mission/game hashes above.
- V9 raw trace **`86faee94147f5075fee1600e052ea63803fe44183357dc2c1d16101ad1a34477`** and V10 raw trace **`b439b63a45ded149b7e40639c52b40df691774ae47f69038aab0d9b43ecfc7fa`** unchanged. V10 remains its original paused, unconfirmed attempt; v11 does not overwrite or retroactively acknowledge it.

Raw telemetry, process/readiness/loader artifacts, inventories and authored review calculations remain ignored/local under `artifacts/integration-v0/`. Only authored aggregates are published; no game DLL/assets/native scenario copy/save/raw trace or readiness sidecar is committed or sent to a model as player knowledge.

| Preserved local artifact | SHA-256 |
|---|---|
| Native trace | `a2a699a333a332edca6f28d30ed86d352cb708b525c97c55011e0e5559f35070` |
| Operator readiness sidecar | `c59fab7ae3567e01a4fd67a91c1cd8afff834ce4b794c73f8ad40719efbe81e9` |
| Process log | `19a30ddfbaa181f63ac7207b3e36c142a7f4a8d61612544a3dbe5f1b4431080b` |
| Launch result | `96fe63446f627248f24a3be78708d12feb18baef36def925830ecb622294d202` |
| Loader log | `76c7909f730055fb679a97a8410b3234480f9886a3af84fa3b6d131b9732a298` |

The loader log's digest equals the v10 loader-log digest because the same loader/version messages were emitted; it is **not a unique run identifier**. Source/DLL/native trace/sidecar/process hashes and the registered run association supply separate provenance.

## Remaining gates

This one case verifies actual use of the startup-readiness workflow plus an independently sustained source interval, final export/sampling/normal-exit/rollback mechanisms. It does not establish a universal UI detector, full 180-second gameplay window, latency-free synchronization, gameplay strength or mission victory. No threshold was tuned to the result.

Allocation source remains **unavailable**; #41 backend/observer-effect/GC/thread decisions, #4/#23 matched phase-specific/representative/Windows/service budgets and #33 emergency/guidance/manual-override coverage remain open. No alternate profiler, paid/model call, matched-calibration series or arbitrary further native trial is authorized by this report.

## Repository verification

After the native trial and rollback, **111 Python offline tests** passed, including **24 startup-readiness cases**; repository sanity **94 files / 0 problems**. Game-free managed solution and separate native diagnostic builds succeeded with **zero warnings/errors**. Existing **64 allocation-conformance**, **70 metrics** and **96 contract** assertions passed, alongside lease/transit checks; SDK-only GC/thread tests remain distinct from native evidence. Frozen v1 evaluation suite/cases/source fingerprints/grades/stored summary were verified read-only unchanged, with no paid/model or held-out rerun.

The final actual native review independently checked sidecar prefix/anchor binding and post-anchor rates/gaps, launch/summary verdict agreement, unchanged conformance across snapshots, unmeasured byte series, metrics integrity/final ordering, no commands/gate acquisition, process identity/footer/coverage and normal exit. Review calculations and preservation comparisons are create-new local aggregates, not replacements for the raw evidence.
