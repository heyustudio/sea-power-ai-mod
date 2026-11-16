# Bounded operation metrics and next native verification protocol

Tracking [#4](https://github.com/heyustudio/sea-power-ai-mod/issues/4) and [#23](https://github.com/heyustudio/sea-power-ai-mod/issues/23). Measurement **`bounded-operations-v1`**, diagnostic plugin **0.3.0**. Implemented/offline-tested and locally compiled; **not native-validated, installed or launched by this change**. The verified [0.2.1 handoff result](../research/NATIVE_CLASSIFICATION_HANDOFF_2026-11-17.md) is not retroactively instrumented or replaced by this version.

## Opt-in, not a new controller policy

Instrumentation is off by default. The native launcher strips inherited `SPAI_OPERATION_METRICS` and sets it only for explicit **`--operation-metrics`**. Direct experimental launches require `SPAI_OPERATION_METRICS=yes` in addition to the existing loader/profile/ownership consent. Controls and execution profile IDs remain distinct from the measurement ID. No profiler, game, model or external service is automatically installed/launched by tests/builds.

The recorder has no Unity/game/provider references. It binds a public per-thread allocation-counter delegate once at cold setup, and uses cached delegates/enum-indexed arrays on the hot path. `Begin`/`Dispose` use value-type scopes; no per-frame reflection, strings, collections, disk/network operations or world scans are added by the collector. Native access remains at the existing safe main-thread boundaries.

## What is measured

Each operation records **inclusive** and **self/exclusive** elapsed Stopwatch ticks and allocated managed bytes. A parent includes child work; self subtracts direct child scopes once. Never add inclusive parents to their children or add independently computed percentiles as if they were a combined percentile. Elapsed time includes preemption/stalls: it is **not CPU time**.

| Operation | Attribution |
|---|---|
| `Update` | Main instrumented callback body, including periodic metrics export; no worker/other-engine-callback attribution |
| `Capture` | Capture cycle; self excludes its direct Apply/Telemetry children, retaining own-unit reads, construction and orchestration |
| `Apply` | Broker validation/controller checks and command application; inclusive includes cold native children |
| `NativeProfileLease` | Native broad-profile flag acquire/release wrapper |
| `NativeTaskCreate` | Native task factory call and its reflection invocation wrapper |
| `NativeTaskInsert` | Native immediate task/graph insertion wrapper |
| `NativeHandoffPrepare` | Cold metadata/transition preflight and native transition construction |
| `NativeHandoffApply` | Single transition-slot acquisition and ordinary native state exit/entry |
| `NativeTaskCancel` | Native exact-task delete invocation wrapper; membership verification stays in its parent |
| `NativeGateRelease` | Identity-checked original transition-slot restoration |
| `Cleanup` | Terminal task/gate/profile cleanup, inclusive of its measured children |
| `Telemetry` | Existing main-thread event preparation, heap/GC observations, bounded copy/enqueue; not worker serialization/file output |
| `MetricsExport` | Bounded detached snapshot/copy/enqueue; periodic cost is also inside Update |

These are **instrumented call-path costs**, not pure game-only function costs: reflection arguments, native allocations invoked synchronously, wrappers and some nested measuring overhead belong to the relevant scope. The outer Begin/End bookkeeping, initial allocation-API binding/JIT, final export's own full cost, loader, writer thread and native AI work in other engine callbacks are not fully attributed. On/off calibration and separately scoped native/process evidence are therefore required. A small average cannot erase a cold spike or certify the proposed p95/p99 budgets.

First command/graph/state operations remain in their normal post-start measurements; they are not silently discarded as warmup or averaged only over fast idle frames. Each operation has its own sample count. A one-call native operation has descriptive bucket bounds/maxima, **not an established population p99**. No extra native order is issued just to warm a benchmark.

## Allocation semantics

The optional public runtime API is `GC.GetAllocatedBytesForCurrentThread`. A one-time reflection/delegate bind and cold probe handles its possible absence or unsupported Mono stub. The probe verifies an increase across a known 256-byte managed allocation (kept alive, allocated through a non-inlined helper); a silent zero-returning stub is unavailable, not proof of zero allocations. Runtime failure/negative/non-monotonic counters disable allocation reads without retry loops; timing remains independent. Counter status and each series' measured sample count are explicit.

- **Measured zero:** allocation-series count is positive and values are zero.
- **Unknown:** count is zero or lower than operation count because those samples could not be measured; never present this as zero allocation.
- Existing `GC.GetTotalMemory(false)` and collection counts remain heap/GC observations, **not allocation-rate substitutes**. Other threads' or native/unmanaged allocations are not measured by this API.

## Resource and integrity bounds

- Fixed **13 operations**, **16** nested scopes maximum; no event history/ring buffer grows with play time.
- At most **1,000,000** counted samples per operation/epoch; beyond that report bounded dropped count rather than evicting or resampling successes. Only aggregates are retained, never per-call histories. Totals saturate explicitly instead of wrapping.
- Per-series timing histogram: upper bounds in microseconds **0, 1, 2, 4, 8, 16, 32, 64, 125, 250, 375, 500, 750, 1000, 1500, 2000, 4000, 8000, 16000, 32000, 64000**, plus an unbounded overflow bucket. Boundaries respect actual clock-tick resolution.
- Allocation upper bounds: **0, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576 bytes**, plus overflow. These describe measurement resolution, not allocation budgets.
- At most one detached export every **5 wall seconds**, plus a final export; snapshots use the existing bounded 64-record queue and 8-MiB raw-output limit. The metrics object is ASCII JSON bounded to **65,536 bytes**, plus the small outer diagnostic envelope. Snapshot/encoding allocations are explicit cold/export work, not a zero-allocation path claim.
- Wrong-thread/out-of-order/depth errors or a failed clock-reader/start disable only instrumentation and report faults; backward or inconsistent duration samples are flagged/omitted. Instrumentation does not change order or native-controller policy. A copied/double-disposed scope is harmless. Native exceptions still unwind normally and are counted, not swallowed by the scope.
- Reset requests inside nested callbacks are deferred until the outermost scope closes. The entire reset-boundary callback is discarded together; subsequent samples begin a new **epoch**. Mission readiness/initial simulation advancement requests the same window reset as legacy counters. This still does **not** prove acknowledgment of all native start overlays, nor remove later paused time.
- Snapshots copy only completed scopes. A periodic export inside Update can contain closed child measurements before that outer Update is recorded. The next export captures it; final export occurs after Update/cleanup scopes close. Final export then precedes the final `stop` record, preserving the host watchdog's stop-tail convention. The final export cannot include all of its own observer cost.

`tools/operation_metrics.py` checks schema/bounds/clock/epochs/cumulative histogram integrity and derives nearest-rank p95/p99 **upper bounds**, not exact percentiles. Overflow yields `upper_bound=null, censored=true`; unavailable/no samples yields null with no finite estimate. Saturated totals have no reported mean. `native_experiment.py summarize` includes this authored diagnostic aggregate; older captures return **`operation_metrics: null`**, not invented measurements or a budget verdict.

## Next explicitly scoped verification — planned, not executed here

Record execution approval/run IDs against #4/#23 before native work; this document is **not automatic authorization** for new launches. Do not mix this instrumented build into frozen old results. Proposed local Linux/Proton scope only:

1. **Capability/format smoke:** one fresh unchanged `Sub Duel Pacific Shield 1971.ini` load (SHA-256 `23360062d4b4261c08de89fbe06297a9d406a795f6838a78dd2f0a5b6da3a541`), existing assembly fingerprint, one own submarine, **1×**, mode `observe` with explicit operation metrics. No commands or native-AI gate change. At most **180 wall seconds after initial advancement**, existing **600-second plugin / 660-second host** ceilings. Acknowledge native menus/briefing/start overlay normally; no direct mission-load bypass or forced unpause.
2. Verify actual Mono counter status (unavailable is an honest capability result, not a pass), finite/coherent timing, bounded payloads/queue/drops, epoch reset behavior, disabled-by-default behavior and a final metrics snapshot **immediately before stop**. Confirm timing and allocation counts/coverage independently. A profiler fault, truncated file, missing final export or dropped records invalidates acceptance evidence.
3. **Matched on/off calibration, only after smoke:** explicitly record up to four fresh-start runs: same 0.3.0 observer with metrics off/on, and the same verified `handoff-route-sequence` controller profile with metrics off/on. Each uses the same workload/settings/bounds, 25/55/85-s gate/admit/exact-cancel sequence where applicable, one own command, no model/service, no repeated rudder/default/order assertions. Record source/DLL/loader/Proton hashes, hardware, settings, actual own/track counts, native states, wall/simulation advancement and pauses. Native randomness/seed control is not presumed; no bit-identical or tactical superiority claim from these runs.
4. Inspect capture/self, apply/inclusive and each cold operation separately; keep cold command spikes in Update distributions. Compare observer on/off for observer effect, then handoff on/off for added measuring cost on that path. Native enabled-AI cost outside our scopes still requires matched engine/process baselines. Do not treat different controller profiles as a clean adapter-overhead comparison.
5. Record original user settings/save/recording fingerprints, refuse file collisions/autosave and preserve the chosen windowed display/Tacview option. Tacview remains selected-own **referee-only**. Verify exact-task absence, transition/profile restoration and stop/exit/rollback, retaining setup-only/interrupted attempts rather than relabeling them. Roll back only manifest/hash-matching loader/plugin additions.

The existing host sampler can end `seconds+60` after process discovery, before a long menu/setup plus running window finishes. It must not be presented as complete steady-gameplay CPU/RSS coverage; explicitly bounded aligned sampling or a separately reviewed supervisor improvement is required for #4 acceptance. No external service exists yet, so service idle/steady CPU/RSS and active-commander gates remain unmeasured. Native Windows and >1× performance are separate later gates. No paid calls, permanent Steam/Proton settings, scenario/save modifications or CI game runs are authorized by this protocol.

## Current acceptance evidence

Game-free tests cover nesting, exclusive subtraction, known zero versus missing/failing allocation counters, clock/counter rewind, exact/overflow buckets, coarse-clock resolution, bounded samples/stack, total saturation, detached snapshots, exception unwind and epoch resets. A warmed **10,000-scope** test verifies zero Begin/Dispose allocation **on the test .NET runtime only**. Native compilation establishes API/build compatibility, not Unity/Mono runtime performance. #4/#23 budgets and #33 threat/manual/guidance coverage remain open.

For an authored cross-language wire check, the managed test executable's optional `--operation-metrics-fixture` emits one deterministic synthetic metrics record after its checks. Parse that record with `tools.operation_metrics.summarize_operation_metrics` plus a synthetic final stop. The checked fixture has capture inclusive/self **1500/400 µs**, apply inclusive **1100 µs**, and native-insertion inclusive **1000 µs**. These are authored clock values, not captured game outcomes. Default tests perform no file/game/model operations.
