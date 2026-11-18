# Native execution integration probe — initial results

Date: **17 November 2026**. [Experiment #32](https://github.com/heyustudio/sea-power-ai-mod/issues/32); [movement arbitration follow-up #33](https://github.com/heyustudio/sea-power-ai-mod/issues/33).

## Outcome

**Native execution opt-in works, but an admitted waypoint did not demonstrate movement control.** The player submarine changed from native `Default` to `ClassifyContact` after the profile gate was enabled. The native waypoint insertion/cancellation APIs returned successfully, but classification remained the active movement state and the intended approximately 25° turn did not occur during the bounded observation interval. Tacview corroborates the user's observation.

This is infrastructure/compatibility evidence, **not** a model capability result, mission victory, proof of evasion or a performance-budget pass. No model calls, weight updates, scenario conversion, opponent-script/objective/scoring edits or manually saved game were used.

## Setup and provenance

- Installed Sea Power **0.9.2 / build 261113**, Unity **6000.0.85f2**, Windows Mono CLR 4.0 through Linux/Proton.
- Linux **7.3.0-10-generic**, AMD **Ryzen AI MAX+ 395 with Radeon 8060S**. User selected windowed **1920×1080** and enabled Tacview recording; those choices were preserved.
- Existing Proton Experimental: `experimental-11.0-20261112-x86_64`; Steam Linux Runtime 4 depot `4.0.20261021.265997`.
- Official Windows-x64 BepInEx **5.4.23.6**, archive SHA-256 `6c57a714a892efb4e9e1fef63d608a3391f30ec984031c465404e4ee381a0755`; isolated build SDK **10.0.404**. Dependencies were verified/staged under ignored `.tools/`, not redistributed.
- Native workload: `missions/NATO/Sub Duel Pacific Shield 1971.ini`, SHA-256 `23360062d4b4261c08de89fbe06297a9d406a795f6838a78dd2f0a5b6da3a541`. One own submarine was captured. Loaded via the normal Scenario/briefing UI and run at **1×**. Installed mission source unchanged; the full virtual/mod asset stack was not independently audited.
- Managed game assembly SHA-256 remained `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`.
- Tested diagnostic plugin **0.1.0**, DLL SHA-256 `a08824612a1e9a507d92fc62256dba63022d2c38e2a0d5109c30b2ee983eba4f`. Subsequent **0.1.1** corrects task-status field reading; that telemetry correction is not retroactively claimed as part of this native capture.

The loader log identifies BepInEx, Windows x64, Mono/SRE support and successful diagnostic-plugin loading. Install/rollback used an explicit manifest and refused collisions; no build target deployed anything. `WINEDLLOVERRIDES=winhttp=n,b` and profile configuration were passed to the test process, not saved in Steam launch options. Cloud-secret environment variables were removed from the child environment.

SDK first use also created its standard **untrusted** ASP.NET development certificate/cache; no certificate was trusted, system package installed or global PATH configured. Subsequent invocations disabled certificate generation. This is separate from the game experiment.

## Running sequence and observations

The successful `sequence-sub-v4` capture contains **118 own-unit samples** (including initial paused samples) and **109.765 seconds of observed simulation advancement**. Its protocol is a within-run coupling probe, not fresh-start paired A/B trials.

| Event | Observed simulation time | Evidence |
|---|---:|---|
| Simulation advancement detected | 0.883 s | Native UI had been acknowledged; instrumentation window reset |
| Lease native gate on | 25.084 s | `DM._subAIAppliesToPlayer`: false → true; recorded original false |
| Insert one own waypoint | 55.306 s | Native task factory + immediate insertion returned; no route clearing/reassertion |
| Cancel that recorded task | 85.542 s | Native exact-task deletion call returned |
| End running trial | 109.765 s (last observed) | Stop reason `running-trial-duration-complete`; gate recorded restored false |

Before enabling the gate, running samples were `Default` with the native “Heading to Waypoint” order. After enablement, `ClassifyContact` became active and persisted through the waypoint/cancel intervals. Own weapon posture remained `Tight`; captured EMCON remained true. No torpedo or missile alert was captured at the 1-Hz sampling resolution. Surface ships, air operations, threat-response/evasion, acoustic countermeasures and wire-correction behavior were **not** validated by this run.

The gate is broad and affects the entire player side. The run did not selectively patch automatic wire control, carrier/taskforce planners, side identity or whole-unit AI updates. It is not complete opponent-role parity or a production ownership interface.

## Tacview review

The user's recording is at the game's native `Sea Power_Data/Logs/2026-11-17_tacview_10.acmi` path. Original recording preserved; SHA-256:

`a9bc2ab94bbd7baf101dd7c835852152f67cd5fe019d6a97bcbd368bae4291de`.

Reference time `1971-03-04T10:00:00Z`, recording UTC `2026-11-16T17:21:56.78Z`. The local filename uses the next local date. Selected own entity hex ID **1**, 56 selected transform records, **0.00–110.01 s**. Association with the diagnostic uses the workload, own ID, matching time span and matching yaw history; the old diagnostic header did not contain a recording UTC timestamp, so this is not cryptographic cross-stream synchronization.

| Interval | Selected records | Exported yaw, first → last | Course over ground from selected geographic endpoints |
|---|---:|---:|---:|
| Observer, before native gate | 13 | 0.0° → 0.0° | 0.00° |
| Native, before our waypoint | 15 | 0.3° → 1.4° | 1.13° |
| Our waypoint present | 15 | **1.5° → 2.2°** | **2.27°** |
| After cancellation | 13 | 2.2° → 2.8° | 2.39° |

Sea Power's exporter writes longitude/latitude and transform Euler yaw; the exported yaw must not simply be relabeled geographic course. Course over ground above is derived independently from the selected positions. No raw trajectory, opposing positions, native scenario content or recording is committed. `tools/review_tacview.py` requires an explicit selected entity and emits only a bounded authored interval summary. Raw recordings are privileged **referee-only**, never policy/model inputs.

## Why a waypoint on the map was insufficient

Static follow-up on this same assembly confirms two distinct control paths:

- `GoToWaypointTask.OnExecute` / `OnUpdate` write the unit's command position.
- `SubmarineStates.ClassifyContact.onFixedUpdate` independently commands telegraph/depth and directly writes rudder angle (method token `0x06000530`).

This is a concrete competing actuator controller, not an absence of waypoint data. The trace alone does not establish every internal task-graph transition or prove classification is the sole possible cause; explicit actuator ownership/handoff and native task lifecycle feedback are required before declaring the waypoint applied/executing.

The diagnostic's queried `status` property was unavailable. Metadata inspection found **`NodeCanvas.Framework.ActionTask.status` is an inherited field** and `isRunning` is a property. The 0.1.1 source fixes that read. “Native task running,” “owns the movement actuator” and “observed motion toward the assigned target” remain separate facts even after the read is corrected.

Follow-up #33 therefore specifies conservative arbitration: preserve native emergency/guidance/manual overrides, defer navigation when permitted native prosecution owns movement, and require a supported explicit handoff for exclusive navigation. Inspect normal native order/cancel semantics before introducing narrow owned-unit gating. Do not solve this by repeating waypoints, forcing rudder every tick, changing player identity or disabling all AI.

## Performance and shutdown limits

- Last recorded **whole Unity-frame p95 bucket: 17 ms** (1-ms bins). It is instrumented frame timing, not adapter p95 or uninstrumented frame time.
- Worst measured diagnostic main-thread update: **8.5954 ms**, including native task/graph operations and cold work. This needs attribution/optimization; it is not evidence that proposed main-thread p95/p99 budgets pass.
- Diagnostic queue drop count: **0**. Capture/queues/output/duration were bounded; hash/file output stayed on the writer thread. Native/game engine work and loader startup are distinct from the adapter's own explicit I/O.
- Short stock **menu** process sample: 31 samples, peak RSS **1487.9 MiB**, mean whole-process CPU about **45.8% of one logical CPU**. Running sequence process sample includes startup/menu/mission/shutdown: 170 samples, peak RSS **3772.0 MiB**, mean about **209.4% of one logical CPU**. These workloads are **not comparable adapter-overhead measurements**. No steady service-memory budget or allocation-rate compliance is claimed; heap/GC counters are not allocation attribution.
- Plugin flushed its stop/flag-restore record and requested normal exit, but Proton/game shutdown stalled. The explicit host watchdog used the recorded owned-process identity/group for bounded termination after the stop grace period; launcher result was `-15`, cleanup `post-stop-shutdown-stall`. This is a shutdown issue, not a clean-exit pass.

Performance baseline #4 and broader regression gate #23 remain open. No native Windows runtime test was performed; managed cross-platform compilation/CI is separate evidence.

## Failed/setup-only attempts and safety evidence

Earlier observer attempts retained loaded/paused data with zero advancement; an initial UI trial advanced only about two seconds because the timer wrongly included the briefing wait. The optional direct mission-load shortcut was removed. A setup watchdog attempt expired before gameplay. Those artifacts were preserved under distinct ignored names and **not promoted into behavioral successes**. The corrected timer starts only after actual simulation advancement and keeps a separate hard session limit.

GNOME/Wayland XTEST input was ineffective. User-consented portal inspection and then the installed computer-use/uinput backend allowed normal UI navigation. The window-control extension later stopped serving its API and setup reported a required logout/login. No automatic logout, unsafe desktop bypass or untargeted input was used; the user started the final trial manually. Further unattended UI validation needs a working backend or a separately verified normal native-UI orchestration path.

Original 64-file user-state hash inventory had **no missing files and no changed save files** after the probe. Only `usersettings.ini` differed, consistent with the user's explicit windowed/Tacview option changes; those settings were not reverted. Original mission/managed-assembly fingerprints and frozen v1 snapshot evaluation evidence remained protected. Raw data stays local in ignored `artifacts/integration-v0/` and the game's own log directory.

## Reproducible checks and remaining work

`python tools/dev.py check` validates offline source/doc/data guardrails and unit tests. The game-free solution builds the managed placeholders and runs pure lease invariants. The separate diagnostic project compiles only with explicit local Unity/BepInEx references and never auto-deploys. The authored trace/Tacview reviewers do not call the game or a model.

Next: #33 controller arbitration and effect feedback; #3 versioned contracts reflecting those distinctions; fresh-start repetitions, actual surface-ship coverage, and scoped threat/interrupt/recovery tests after prerequisites. Do not treat this initial negative-control result as a completed capability gate or an invitation to optimize against frozen held-out model results.
