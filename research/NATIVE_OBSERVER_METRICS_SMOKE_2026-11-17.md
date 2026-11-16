# Native observer timing/allocation and process-window smoke

17 November 2026. Run **`observer-metrics-v9`**; [#4](https://github.com/heyustudio/sea-power-ai-mod/issues/4), [#23](https://github.com/heyustudio/sea-power-ai-mod/issues/23), under the user-authorized unchanged-mission experiment [#32](https://github.com/heyustudio/sea-power-ai-mod/issues/32). [Protocol](../docs/OPERATION_METRICS_PROTOCOL.md). This is actual native evidence, separate from the earlier authored counter/sampler fixtures.

## Outcome

**Timing export, lifecycle-aligned process sampling, final metrics, normal exit and rollback were exercised successfully. Allocation capability was not established.** Mono returned `allocation_counter_status=counter_probe_failed`: the known-allocation probe did not establish the required increase. All allocation series correctly remain **unmeasured**, not measured zero. The result is a limited timing/sampling capability smoke, **not #4/#23 performance-budget acceptance**.

The trace records **155.114 seconds of observed simulation advancement** during a bounded observer trial. There were **no commands, native-AI gate changes, model calls, weight updates, manual saves or persistent Steam/Proton option changes**. This did not test #33 emergency/guidance/manual-override preservation or general commander competence.

## Recorded scope and provenance

The user explicitly requested this documented observer smoke after PRs #38/#39 passed all six Linux/Windows offline CI jobs. The run ID, bounds, hashes, observer mode and rollback protocol were posted to #4/#23 **before installation/launch**; the local authored plan and pre-run file inventory were create-new artifacts.

- Source/tooling commit **`5d4142f`**, diagnostic **0.3.0**; DLL SHA-256 `3000ed3d72ece12a6cb6113beec61d14b73b99248e94bd28328989693c0c3abe`.
- Execution tag **`native-ai-execution-v0`**, mode **`observe`**: the tag does not imply enabling the native-AI flag. Measurement **`bounded-operations-v1`**, host sampler **`process-lifetime-v2` / schema 2**.
- Unchanged `Sub Duel Pacific Shield 1971.ini`, SHA-256 `23360062d4b4261c08de89fbe06297a9d406a795f6838a78dd2f0a5b6da3a541`; game assembly `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`. Both fingerprints verified before and after the trial. Full virtual/mod asset stack was not independently audited.
- Installed game **0.9.2 / build 261113**. Loader log: BepInEx **5.4.23.6**, Unity version string **6000.0.85.11544624**, Windows Mono CLR **4.0.30319.42000**, plugin 0.3.0 loaded and chainloader startup complete. The version string is reported as logged, not interpreted as a different game build.
- Linux **7.3.0-10-generic**; AMD **Ryzen AI MAX+ 395 with Radeon 8060S**, **32 logical CPUs**. Existing Proton Experimental `experimental-11.0-20261112-x86_64`; Steam Linux Runtime 4 depot `4.0.20261021.265997`; isolated SDK **10.0.404**. Native diagnostic build: zero warnings/errors; no build deployed anything.
- **One own submarine**, **1×** when advancing, reported screen **1920×1080**. The user's windowed display and enabled Tacview setting were preserved; no graphics-option changes were requested. Other graphics settings were not separately re-audited for a fair baseline.
- Requested **180 wall seconds after initial advancement**, existing **600-second plugin / 660-second host** ceilings. Recorded interval from initial-advancement event to stop: **180.412 wall seconds**; the 1-Hz deadline check accounts for the small overrun.

Normal Scenario selection, native briefing Play and the scripted **Start mission** overlay were acknowledged through a verified focused game window and fresh screenshots. No direct mission-load shortcut, skipped callback, automatic logout, untargeted input or forced unpause was used. Initial advancement occurred before a later overlay pause, as anticipated by the protocol.

## Native trace and final metrics integrity

- **235** own-unit samples, all `Default`; native flag **false throughout**, final false. No profile-acquisition, command-admission or handoff events; no broker-owned task was present.
- Compression sample counts: **81 paused (0)** and **154 at 1×** across the loaded/briefing/start-overlay/running capture. These are correlated samples, not independent episodes or 180 seconds of uninterrupted gameplay.
- Stop/metrics records retain the last sampled simulation time; the final cached value is not an exact simulation timestamp of process termination.
- **70** metrics snapshots across setup and gameplay; final **epoch 2**, recorder enabled, reset not pending, **zero faults, dropped samples or invalid timing samples**. The offline schema/histogram/cumulative reviewer accepted the actual native records.
- Final metric record is **immediately before `stop`**. The final epoch contains **10,818 Update** measurements and **178 capture cycles**, including the later overlay pause. There is one measured Cleanup, so terminal cleanup was not silently omitted with the last gameplay sample.
- Largest encoded metrics record: **5,583 bytes**, below the bounded payload limit. Entire native trace **558,468 bytes**, below the raw-output cap; diagnostic queue drop count **0**.

### Descriptive main-thread timings, not budget approval

Values below are **inclusive** per-operation final-epoch elapsed times. Histogram percentiles are nearest-rank **upper bounds**; maxima/means come from raw tick aggregates. Parents overlap children, so these rows must not be added together. Clock frequency **10,000,000 ticks/s**.

| Scope | Samples | Mean µs | Maximum µs | p95 upper µs | p99 upper µs |
|---|---:|---:|---:|---:|---:|
| Update | 10,818 | 2.747 | 969.0 | 2 | 125 |
| Capture cycle | 178 | 94.772 | 138.6 | 125 | 250 |
| Apply/check wrapper | 178 | 0.587 | 1.1 | 1 | 1 |
| Telemetry preparation/enqueue | 178 | 27.819 | 50.6 | 64 | 64 |
| Metrics export | 36 | 44.667 | 57.8 | 64 | 64 |
| Cleanup | 1 | 510.9 | 510.9 | 750 | 750 |

Capture self/exclusive mean: **66.367 µs**. No native task creation, insertion, cancellation or handoff was requested, so none of those cold command-path costs was exercised. The one `NativeProfileLease` and `NativeGateRelease` sample each is an **unleased/no-op cleanup wrapper**, not flag acquisition or a classification gate change. A one-call cleanup bucket is descriptive, not an established population p99.

The legacy helper's **2.8565-ms** maximum comes from loaded/paused **setup** (simulation time zero), outside the final epoch. Its last sample's post-reset maximum is **0.1417 ms**, before terminal cleanup. Neither is the same window/scope as final-epoch Update's 0.969-ms maximum. Whole Unity-frame p95 bucket: **17 ms**, instrumented, not adapter p95 or an uninstrumented frame baseline.

### Allocation limitation: unknown, never zero

All 70 snapshot statuses were `counter_probe_failed`; allocation series in the final epoch have **0 measured samples** and null reviewed allocation percentiles/means. This is not a zero-allocation pass. The probe tests a retained 256-byte managed allocation via a non-inlined helper; the status establishes failure to demonstrate the expected increase, **not the exact returned values or underlying runtime cause**. No public-API absence, specific Mono GC implementation or silent-zero return is asserted without further evidence.

No heap-size-delta fallback was used. Existing heap/GC observations remain distinct from allocation counts. A trustworthy native allocation source requires a scoped compatibility investigation/conformance gate before #4/#23 allocation acceptance; no intrusive profiler or replacement backend was installed here.

## Actual host sampling-window coverage

The new sampler produced **354** process samples, **353** known CPU-rate intervals and **354** known RSS observations, retaining one PID/start-time pair. First CPU-rate value is null as designed. Terminal reason **`process_exited`**; footer present; lifecycle errors **none**.

| Host-monotonic launch-relative boundary | Seconds |
|---|---:|
| First process sample completion | 1.012 |
| Initial simulation-advancement observation | 172.047 |
| Plugin stop observation | 352.103 |
| Last process read start / completion | 354.104 / 354.104 |
| Sampler / launcher end | 354.368 |

The observed lifecycle interval is conservatively sample-bracketed: **true**, with **zero observed shutdown tail gap** and maximum completion-to-completion sample interval **1.0153 s**. This means the reads bracket the **host-observed** markers, not exact plugin emission times or atomic stat/status instants. Source plugin clocks are retained separately; source flushing/observation lag was not equated to zero.

The former 180+60-second sampler would have expired around launch-relative **241 seconds** when measured from this process's discovery, omitting roughly the last 111 seconds before the observed stop. The new sampler remained active through setup, advancement, pauses and shutdown. It did not trigger sample/output/iteration/host caps or PID-reuse/read errors.

Whole-process descriptive context across **startup + gameplay + shutdown**: interval-weighted CPU **160.508% of one logical CPU**, peak RSS **3,706.516 MiB**. These are **not adapter/service-attributed** costs or steady-gameplay/on-off baseline comparisons. No external service or active model commander existed in this trial; no service CPU/RSS budget is certified.

## Exit, rollback and preservation

Launcher return **0**, cleanup **`normal-exit`**, total launch wall time **354.368 s**. Stop reason `running-trial-duration-complete`; classification and native-profile cleanup paths were unleased. No host watchdog termination was needed. Game-window disappearance and process-exit sampling agree with the launcher outcome.

Rollback removed **21 hash-matching loader/plugin files**; all manifest installation paths are absent afterward. Generated loader logs/config/cache and all recording originals were retained. No persistent Steam/Proton options changed.

- Original **64-file** protected user inventory: **no missing original files or changed save files**. Its only historical settings difference remains the user's earlier display/Tacview choice.
- Immediate **91-file** pre-v9 inventory: settings and saves unchanged; **five pre-existing generated CrashDiagnostics/Sentry files were no longer present**, and **four generated session/analytics bookkeeping files changed**. These are recorded as generated-state changes, not falsely counted as a fully unchanged inventory; the harness did not restore or delete them.
- Prior selected Tacview originals `_10`, `_12`, `_14`: **all three recorded SHA-256 hashes unchanged**. This smoke did not inspect opposing transforms or feed any referee data to a model.

## Evidence hashes and remaining gates

Raw data stays in ignored `artifacts/integration-v0/` and the game's own directories, never Git/release/model inputs. Authored aggregate/acceptance calculations are separate from raw observations and from the pre-run protocol.

| Preserved local artifact | SHA-256 |
|---|---|
| Native diagnostic `observer-metrics-v9.jsonl` | `86faee94147f5075fee1600e052ea63803fe44183357dc2c1d16101ad1a34477` |
| Process samples `observer-metrics-v9-process.jsonl` | `72eb6a2348e49340b214b363eea32fd961007e6de412ca2cf119971a3a3a065a` |
| Launch result | `a8d30397eeadf1b4bdc081d39486f0e898b02c633dbbf3fbfa1ef9d0d87db9f7` |
| Preserved loader log | `9ce4edf7f72c57c09c6c86538f924ccb2c32b5dc677f317a6abea191b362f0cb` |

**Still open:** allocation-counter compatibility, matched same-build instrumentation-off/on calibration, game-only/native-enabled/adapter/service attribution, representative counts and higher compression, native Windows, and #33 threat/manual/guidance coverage. This single observer smoke does not approve any proposed budget or complete the epic. Further native runs need their own recorded scope; none is silently authorized or launched by these findings.
