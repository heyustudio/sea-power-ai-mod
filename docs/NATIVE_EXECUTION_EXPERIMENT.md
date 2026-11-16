# native-ai-execution-v0 integration experiment

Tracking: [#32](https://github.com/heyustudio/sea-power-ai-mod/issues/32); static findings [#29](https://github.com/heyustudio/sea-power-ai-mod/issues/29); runtime follow-up [#30](https://github.com/heyustudio/sea-power-ai-mod/issues/30).

Actual [initial results](../research/NATIVE_EXECUTION_PROBE_2026-11-17.md) confirm flag activation but **do not** confirm waypoint actuator control: native `ClassifyContact` persisted. [#33](https://github.com/heyustudio/sea-power-ai-mod/issues/33) owns arbitration/effect-feedback follow-up. Criteria below are protocol/design, not claims that every behavior or budget passed.

The separately consented [classification-only handoff probe](CLASSIFICATION_HANDOFF_EXPERIMENT.md) uses **`native-ai-classification-handoff-v1`**, not a silent change to v0. It is limited to one actor/transition and does not promise a general exclusive-route capability or validated emergency responses.

## Decision and authorization

The release goal is an **AI-side commander with native AI execution**, not reproduction of vanilla human-player micromanagement. Player-side native missions are test environments. The user approved this profile and explicitly authorized isolated SDK setup, reversible BepInEx/diagnostic-plugin installation, a process-only Proton DLL override, game launch and bounded unchanged-mission tests. No model calls, permanent Steam launch-option edits, replacement of existing files or manual saves are authorized by this experiment.

Static audit conclusions remain valid. The policy response changes: reuse suitable native execution before building replacement reactions. Freeze/attribute the execution profile and compare candidates under the same profile. A stock-player configuration is a comparator, not an immutable requirement for the final stack.

## Three configurations

1. **Stock:** ordinary game, no experiment plugin/flag override. External CPU/RSS evidence only unless a separate frame-time collector is available.
2. **Observe / native:** the diagnostic plugin captures the same metrics; `observe` leaves automation unchanged, `native` leases `DM._subAIAppliesToPlayer=true`. Treat observer instrumentation separately from truly stock behavior/cost.
3. **Driver:** the same native profile, with one recorded 0.5-nmi own-unit waypoint followed by cancellation of that exact task after 40 simulation seconds. No order reassertion or model calls.

For a bounded **within-run coupling probe**, `sequence` observes stock automation for the first 25 simulation seconds, enables the native gate at 25, inserts the deterministic task at 55, and cancels that exact task at 85. This reduces repeated loading for initial compatibility work, but is **not** an independent paired A/B comparison or evidence that the profile improves tactics. The world has advanced between phases. Independent fresh-start repetitions and a representative performance baseline remain separate work.

**Scope:** the debug flag affects the whole player side, including surface ships. `SPAI_SIDE_WIDE_CONSENT=yes` is required. This first diagnostic is not an ownership-scoped production adapter. It does not patch automatic wire corrections, periodic scan gates, carrier/taskforce launch/assignment producers or player identity. Do not equate enabling this one flag with complete opponent-role parity.

Native steering, formation, engagement execution and immediate reactions can be delegated where verified. Mission priorities, assignments and offensive commitments stay with the commander or explicitly delegated task controller. Additional native producers must not silently become a second commander.

## Diagnostic limits and controls

- Supported game assembly SHA-256: `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`. A worker verifies it before any lease/command; unknown builds fail closed.
- Plugin is **disabled by default** without explicit environment arming and output path. Output uses create-new semantics.
- `sequence` is the fourth, explicitly selected integration-probe mode described above; it requires the same whole-side consent. No mode is a general model/game service.
- Capture only the current player taskforce's list, at 1 Hz, with a 64-own-unit admission limit and at most 16 unit records per sample. No world scan, opponent state or model input generation.
- Main-thread game access; background-only hash/file I/O. Queue bounded at 64 records, capped file output, one-second sampling and 600-second hard process-session ceiling. Trial duration defaults to 120 wall seconds after **actual simulation advancement**, not merely loaded/paused mission data; the first running sample resets frame/work metrics. No automatic unpause or skipped dialog callback.
- Frame-time buckets are instrumentation observations, not proof of game-only frame times. Main-thread stopwatch cost, managed heap/GC counts and external process CPU/RSS have different attribution limits; heap size is not allocation rate.
- Sparse cumulative 1-ms frame buckets allow interval subtraction within a running segment; the 1000-ms bucket saturates. They describe whole Unity frame intervals, not adapter CPU. Capture copies a bounded histogram at 1 Hz, never shares mutable Unity/game objects with the writer.
- The driver selects the first eligible own ship/submarine of the explicitly configured kind that is not following a formation and still has simulation authority/controllability. It uses native `Task.Create<GoToWaypointTask>(graph)` plus explicit `AddTaskNow(task)` rather than selection-dependent insertion or appending behind a long authored route. It preserves UI selection, speed/depth/posture and existing authored tasks. It records admission, native task status and observed motion separately; partial admission is registered for exact-task cleanup before the call.
- `NoChange` waypoint height policy and geographic-heading conversion are explicit. The driver never commands an arbitrary numeric height enum or confuses Unity yaw with geographic heading.
- Restore a leased flag only while its value still matches our applied value. An external conflicting change is preserved and stops the trial. Lifecycle/timeout/error releases our exact recorded task and flag lease where possible. Restoration does not undo maneuvers, sensor disclosure or weapons expenditure; reload normally between comparisons.
- Errors, unsupported layouts, output/hash failures and force/lifecycle limits stop mutation. No inference/networking, release packaging or automatic deployment from build targets.

## Build and arm

The game-free solution builds/tests the lease logic, not the native plugin. The separate diagnostic project requires explicit local references:

```text
dotnet build adapter/SeaPowerAi.Experiment/SeaPowerAi.Experiment.csproj --configuration Release -p:GameDir="<game install>" -p:BepInExDir="<staged BepInEx/core>"
```

Required launch environment (passed only to the experimental game process):

```text
SPAI_NATIVE_EXPERIMENT=observe|native|driver|sequence
SPAI_EXPERIMENT_OUTPUT=<new absolute output JSONL path; Windows/Wine-accessible>
SPAI_SIDE_WIDE_CONSENT=yes
SPAI_EXPERIMENT_SECONDS=120
SPAI_ACTOR_KIND=Vessel|Submarine
SPAI_EXPERIMENT_MISSION=<absolute original installed native mission path; expected workload only>
SPAI_MISSION_SHA256=<required exact fingerprint>
SPAI_EXIT_WHEN_DONE=yes
WINEDLLOVERRIDES=winhttp=n,b
```

Install/launch is an explicit separate operation, never a build side effect. Record every added file and original hashes; refuse collisions. Do not copy game DLLs into outputs or commits. User save/settings fingerprints are captured locally before testing; never manually save or overwrite an existing save. Report any game-generated changes honestly.

Load the fingerprinted workload and acknowledge its briefing through the **normal native UI**. Capture/mutation waits for matching mission identity and saving readiness. An earlier diagnostic shortcut calling `OpenMission` / `DoLoad` produced loaded but paused data without a valid running/UI session and was removed, not counted as a behavioral result. The current plugin never auto-loads a mission or forces unpause. Native trials refuse mutation when automatic saving is enabled. Optional normal game exit is requested only after restoring the lease and finishing the writer. This is diagnostic orchestration, not a general episode runner.

Explicit local operations are in `tools/native_experiment.py --live install|rollback|sample|launch`. Launch takes explicit existing Steam/Proton/runtime paths, strips cloud-secret environment variables and sets the DLL override/profile on the test process only; no stored launch options change. It never logs the complete environment. A bounded host watchdog allows 15 seconds after the plugin's flushed stop record for normal shutdown, then terminates only the owned trial processes if Proton/game shutdown stalls; that outcome is recorded rather than called a normal exit. Install/rollback refuse a running game or collisions. Rollback removes only hash-matching installed files and empty directories; generated logs/config/cache and unknown files are preserved, not recursively deleted. The manifest precedes any game-directory addition. Linux process sampling never reads command lines/environments. Desktop permissions are separate user-approved sessions and should be closed when no longer used.

The host-only `--live acknowledge-startup` command records a trusted operator's verified native startup-UI dismissal against an active trace; it sends no game input and changes no deadline/order/profile. [Startup-readiness and sustained-advancement validation](STARTUP_READINESS_PROTOCOL.md) remain separate from initial advancement, cold-probe diagnostics, process-window bracketing and performance acceptance. Missing readiness is never inferred from paused samples or applied retroactively to v10.

The explicitly registered [v11 observer verification](../research/NATIVE_STARTUP_READINESS_V11_2026-11-17.md) exercised that readiness workflow with sustained advancement, final metrics, normal exit and rollback. It used no commands/native gate acquisition and does not establish allocation capability, matched performance budgets or new native reaction/controller coverage.

The [lifecycle-bound host sampler](OPERATION_METRICS_PROTOCOL.md#host-process-sampling-across-setup-and-gameplay) now shares the launcher's 660-second deadline and supervision lifetime instead of a `seconds+60` timer from discovery. It records process identity, intervals, lifecycle observation clocks and explicit coverage/end reasons; source-clock lag and shutdown sample gaps remain visible. Its offline-tested change was followed by the separately authorized [v9 observer smoke](../research/NATIVE_OBSERVER_METRICS_SMOKE_2026-11-17.md), which brackets one actual native window and verifies timing/final metrics/normal exit/rollback, but finds allocation capability unavailable. Older truncated captures remain partial and no budget acceptance follows.

## Acceptance evidence, not promises

Record game/loader/plugin/SDK/Proton versions, hardware, native mission identity, actual units/settings, achieved simulation advancement, capture overhead and timing mode. Begin at 1×. Surface/submarine threat, wire, sensor, air, logistics and interruption behavior remain unsupported until actually exercised; a loader message or moving ship is not proof of all reactions. Raw screenshots/native traces stay local/ignored; publish only authored summaries. No performance-budget compliance or tactical capability is implied by build/unit checks.
