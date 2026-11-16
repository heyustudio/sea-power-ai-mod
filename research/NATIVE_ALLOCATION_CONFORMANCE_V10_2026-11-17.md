# Native allocation conformance v10: observed zero readings, unavailable allocation measurement

17 November 2026. Run **`observer-conformance-v10`**; [#41](https://github.com/heyustudio/sea-power-ai-mod/issues/41), informing [#4](https://github.com/heyustudio/sea-power-ai-mod/issues/4)/[#23](https://github.com/heyustudio/sea-power-ai-mod/issues/23). [Registered protocol](../docs/ALLOCATION_CONFORMANCE_PROTOCOL.md), [offline compatibility investigation](MONO_ALLOCATION_COMPATIBILITY_2026-11-17.md). Actual native observations are separate from authored test fixtures and the earlier [v9 smoke](NATIVE_OBSERVER_METRICS_SMOKE_2026-11-17.md).

## Outcome and important execution limit

**The loaded public allocation API bound successfully, but returned `0 → 0` across the retained 256-byte control.** The cold probe failed with **`no_increase`** and disabled normal allocation reads. Allocation series remain **unmeasured**, not measured zero. Loaded framework identity matches the inspected metadata. No replacement backend was selected or enabled.

**The mission advanced only 2.000 seconds.** The scripted **Start mission** overlay was not acknowledged before the 180-wall-second post-initial-advance deadline. A screenshot confirmed the overlay at mission time 10:00:02Z; the attempted acknowledgment was refused because the bounded game process/window had already exited. No input was sent to another window. This is **cold-probe and predominantly paused-session evidence**, not sustained gameplay or completion of all native gate-A criteria. The failure is retained, not relabeled a successful gameplay trial or silently repeated.

Final timing export, the host-observed sampling boundaries, normal exit and rollback were recorded, but they describe this paused session. **No allocation, main-thread performance-budget, matched-calibration or #33 emergency/guidance/manual-override pass follows.**

## Pre-registered scope and provenance

The user explicitly requested one bounded 0.4.0 observer conformance trial. Before install/launch, the run ID, source/DLL/mission fingerprints, probe admission bounds and prohibited actions were recorded in #41/#4/#23. The plan and inventories used create-new files. Runtime source and thresholds were not changed during or in response to the trial.

- Source/tooling **`6f83b04`**, diagnostic **0.4.0**, DLL SHA-256 **`f783540c62f944af7c6c9f71be8d39506c6acdefee625ed574bd14488e82e336`**.
- Mode **`observe`**, execution tag **`native-ai-execution-v0`** without flag acquisition. Requested, loader-declared and launch-result measurement IDs all **`bounded-operations-v2` / schema 2**; conformance **`retained-byte-controls-v1`**, host sampler **`process-lifetime-v2`**.
- Unchanged `Sub Duel Pacific Shield 1971.ini`, SHA-256 `23360062d4b4261c08de89fbe06297a9d406a795f6838a78dd2f0a5b6da3a541`; supported game assembly `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`. Both hashes verified before and after the trial. No full mod/graphics-stack audit or representative-workload claim.
- Installed game **0.9.2 / build 261113**; loader log reports BepInEx **5.4.23.6**, Unity string **6000.0.85.11544624**, Windows Mono CLR **4.0.30319.42000**, plugin 0.4.0 loaded and chainloader startup complete. Same Linux/Proton setup as v9: Linux **7.3.0-10-generic**, Ryzen AI MAX+ 395/Radeon 8060S, **32 logical CPUs**, Proton Experimental `experimental-11.0-20261112-x86_64`, Steam Linux Runtime 4 depot `4.0.20261021.265997`.
- One own submarine; unchanged chosen **1920×1080 windowed/Tacview-enabled** settings. Requested **1×** when advancing, but paused time dominates. Normal Scenario/briefing navigation only; no direct mission-load bypass or forced unpause.
- Recorded bounds: **180 wall seconds after initial advancement**, **600-second plugin / 660-second launcher** ceilings, at most **6 probe reads / 4608 bytes confirmed control payload**. Actual initial-advance-to-stop interval **180.280 wall seconds**, within one 1-Hz deadline-check interval of the requested cap.
- **No commands, native/debug gate changes, manual saves, paid/model calls, conformance worker, forced GC, profiler enable/attach, native callback hook or persistent Steam/Proton option changes.**

## Actual cold probe, not reconstructed v9 data

The native diagnostic object was identical across all **73** exported metrics snapshots; this is one startup probe copied into periodic records, **not 73 independent conformance attempts**.

| Diagnostic field | Observed value |
|---|---|
| Binding / implementation | `bound` / `native_internal_call` |
| Framework | `mscorlib`, version `4.0.0.0` |
| Loaded module MVID | `b614edc3-7372-4a61-a1d1-a1bf528f0724` — matches inspected metadata |
| Outcome / reason | `failed` / **`no_increase`** |
| Read attempts | **4** of maximum 6 |
| Successfully returned requested payload | **512 bytes**: allocator warmup 256 + retained control 256, excluding headers/setup metadata |
| Owner guard | `enforced`; mechanical guard, not runtime thread-locality proof |
| Runtime GC control / thread isolation | **`not_tested` / `not_tested`** |

| Ordered control | Before | After | Valid delta | Result |
|---|---:|---:|---:|---|
| No allocation action between reads | 0 | 0 | 0 | `passed` |
| Retained/touched 256-byte array | **0** | **0** | **0** | **`no_increase`** |
| Retained 4096-byte array | null | null | null | `not_run` |

The 256-byte control failed before size-scaling or the 4096-byte control could run. The allocator returned its requested payload, but the counter did not demonstrate the required increase. No retry, threshold adjustment, synthetic replacement sample, GC forcing or heap/RSS-delta substitution followed.

This establishes **literal zero diagnostic readings for the tested pairs**, unlike v9's ambiguous failure status. It does **not** prove an invariably constant-zero implementation, native GC root cause, behavior on another thread, 4096-byte behavior or cumulative semantics across GC. Framework MVID agreement is identity evidence, not proof of API correctness. Every final-epoch byte series has **0 measured samples**, null reviewed means and null percentile bounds. Zero raw probe values are not normal-scope zero-allocation measurements.

## Timing/export integrity — paused session only

The native reviewer accepted v2 schema, bounded control prefix/readings/reason and cumulative timing histograms. **231** own-unit samples, all `Default`; native flag false throughout/final false; no owned task or command/profile-acquisition event. Compression samples: **229 paused (0)**, **2 at 1×**. Last observed simulation time **2.000022599 s**; stop and metrics retain the last sampled simulation time, not an exact termination-time simulation read.

- Final **epoch 2**, recorder enabled, reset not pending; **0 faults, queue/sample drops or invalid timing samples**. Final metrics immediately precede the final `stop` record, including terminal Cleanup.
- Final epoch: **10,812 Update**, **178 Capture**, **178 Apply/check**, **36 MetricsExport** measurements. The two native lease/release wrappers occur once each during **unleased cleanup**, not native flag/gate mutations.
- Descriptive inclusive elapsed times: Update mean **2.913 µs**, maximum **1053 µs**, p95/p99 upper bounds **2/125 µs**; Capture mean **102.335 µs**, maximum **201.6 µs**, p95/p99 upper bounds **250/250 µs**. Cleanup has one **583.3-µs** sample, not a population p99. Capture self mean **72.753 µs**. Parents overlap children; do not sum them.
- Legacy setup/sample maximum **3.3567 ms**, whole Unity-frame p95 bucket **17 ms**: different windows/scopes from final-epoch operation timing, not an adapter budget or regression comparison. Cold probe cost occurs before these scopes and is not independently attributed.
- Largest raw metrics record **6292 bytes**; native trace **630735 bytes**, below configured caps. The final metrics export cannot measure its own full cost.

These numbers primarily describe a paused overlay; they are **not a gameplay baseline, 0.3.0-versus-0.4.0 regression comparison, allocation observer-effect calibration or representative capture/apply acceptance**. No cold task/command/handoff operations were exercised.

## Host sampling and exit

**369 process samples**, **368 known CPU intervals**, **369 known RSS observations**, one pinned PID/start-time pair; first CPU rate null. Footer present; terminal reason **`process_exited`**, no lifecycle errors. Requested/runtime measurement IDs match. Host-monotonic launch-relative times:

| Boundary | Seconds |
|---|---:|
| First process sample completion | 2.016721 |
| Initial simulation-advance observation | 190.052133 |
| Stop observation | 370.119184 |
| Final process read start / completion | 370.119552 / 370.119938 |
| Sampler / launcher end | 370.984532 / 370.984705 |

`observed_window_sample_bracketed=true`, zero observed shutdown tail gap, maximum sample interval **1.015185 s**. The final read began only about **0.368 ms after the host stop observation**; bracketing is about those observed host boundaries, not exact plugin emission times or atomic stat/status reads. It neither proves native UI acknowledgment nor converts paused samples into running-gameplay coverage. No full-gameplay-window acceptance is claimed.

Launcher return **0**, **`normal-exit`**, no host watchdog termination. Stop reason `running-trial-duration-complete`, cleanup reports both native leases restored-or-unleased; they were unleased in this observer trial. No second trial was launched to replace the paused result.

## Rollback and preservation

Rollback used **`install-v10.json`**, removed all **21 hash-matching loader/plugin additions**, and all manifest paths were verified absent. Generated logs/config/cache were left in place. Protected comparisons and native/mission/BCL/runtime fingerprints were checked after exit:

- Immediate **91-file pre-v10 inventory**: settings/saves unchanged. **Five generated CrashDiagnostics/Sentry files disappeared** and **four generated bookkeeping/analytics files changed**. The harness did not delete/restore them; the full generated inventory is not falsely described as unchanged.
- Original **64-file protected inventory**: none missing; no changed original save files. The only difference from that older inventory is the user's earlier `usersettings.ini` display/Tacview choice; that immediate pre-v10 setting was preserved.
- **All 10 pre-existing ACMI recordings remain present and byte-identical**. No raw trajectory or opposing-state review was needed. New generated files were not deleted; recordings remain referee-only, not model inputs.
- Game assembly/mission hashes above unchanged; installed `mscorlib.dll` SHA-256 **`34640ee7a1d04a7163a48a0e504b88ec830110fea882114ea8e7344453534b94`**, Mono runtime DLL SHA-256 **`61fe54f7274ac8b607bc0598219bc1939664c558b03800ba54890e46c83268cf`** unchanged.
- V9 raw trace SHA-256 **`86faee94147f5075fee1600e052ea63803fe44183357dc2c1d16101ad1a34477`** unchanged. V10 diagnostics are not synthesized into v9 or a rewritten held-out evaluation.

## Evidence and remaining decisions

Raw telemetry/process/loader artifacts, inventories and authored review calculations remain ignored/local under `artifacts/integration-v0/`. Only this authored aggregate is published; no game DLL/assets/native scenario copy/save/raw trace enters Git or model input.

| Artifact | SHA-256 |
|---|---|
| `observer-conformance-v10.jsonl` | `b439b63a45ded149b7e40639c52b40df691774ae47f69038aab0d9b43ecfc7fa` |
| Process log | `737e7baaa2a8b7d9d5ffdd7b921e0b8ba177f2b04c8718b8b6e2de60a3f9e80f` |
| Launch result | `ddc0b1f3468aefa559ade269002a9d0afe0473f593b0160de38f7cfaaeb596bf` |
| Preserved loader log | `76c7909f730055fb679a97a8410b3234480f9886a3af84fa3b6d131b9732a298` |

**Decision:** retain the current runtime's normal-operation allocation source as **unavailable**. The failed known-payload control is sufficient to reject this source for byte-budget claims; longer gameplay does not repair that failure. No universal Mono/GC root cause or safe alternative backend is established.

Remaining gates: native allocation backend/observer-effect decision; any separately scoped GC/thread/alternative-profiler verification; actual sustained 0.4.0 gameplay and matched on/off baselines; #4/#23 representative/native-Windows/service budgets; #33 native reaction/controller coverage. Future tests require separately recorded scope, including a reliable human/UI startup handoff without extending bounds or forcing game state. This result itself authorizes none of them and does not complete the epic.

## Repository verification

The actual raw trace passed the existing v2 offline schema/conformance/timing reviewer. Independently checked: immutable startup probe across all exports; null/unmeasured allocation aggregates; requested/runtime measurement-ID agreement; final metrics before stop; no commands/gate acquisition; process identity/footer/coverage and normal exit. The review calculations and preservation inventory are create-new local aggregates, not model inputs or replacements for raw evidence.

After the trial, **87 Python offline tests** passed; repository sanity **90 files / 0 problems**. Game-free managed solution and separate native diagnostic builds succeeded with **zero warnings/errors**. **64 allocation-conformance**, **70 metrics** and **96 contract** assertions passed, alongside lease/transit checks. Their SDK-only GC/thread controls are not native validation. Frozen v1 evaluation suite/cases/source fingerprints/grades/stored summary were verified read-only unchanged; no held-out/model evaluation was rerun.
