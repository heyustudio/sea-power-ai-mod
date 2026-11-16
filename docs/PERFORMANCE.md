# Performance is a release criterion

The game is CPU-demanding. The adapter and external commander must be cheap when idle, bounded during decisions and measurable independently of the game's own work. These are **initial proposed budgets**, not measured achievements or promises. Establish an in-game baseline and adjust explicitly in the performance issues.

## Initial budget candidates

Reference workloads must be recorded; initial tiers could be small (20 controlled units / 50 known tracks), representative (100 / 250), and stress (250 / 1,000). These are test sizes, not assumed typical mission counts.

| Component | Proposed representative-workload target |
|---|---|
| Adapter main-thread capture + apply | p95 ≤ 0.5 ms, p99 ≤ 1 ms; budget work across frames rather than stall |
| Adapter idle path | No network/disk I/O, whole-world enumeration or per-frame reflection; no polling allocations when nothing is due |
| External service while idle | <1% of one logical CPU; no busy loop; explicit wakeups/timeouts |
| External service steady gameplay work | Aim <5% of one logical CPU averaged over a representative session, excluding authorized local inference/optimization |
| Service working set | Aim ≤64 MiB for minimal cloud-backed runtime; measure Python/transport overhead before treating this as a gate |
| Buffers and work | Latest-observation replacement, bounded command/result queues and payload limits; no unbounded backlog |

Model/network latency is separate from local CPU time. Provider quota is a ceiling, not a reason to process snapshots continuously. A future local inference provider needs its own CPU/GPU/memory budget and is not included in the cloud-backed targets.

## Rules for runtime work

- Capture only when due or dirty, use incremental observations where useful, and cache static capabilities/metadata. Do not scan Unity's whole world every frame.
- Keep Unity access and command application on safe main-thread points; move networking, serialization/planning where safe and expensive policy work off that thread. Never pass mutable Unity objects to background workers.
- Bound candidate generation, spatial expansion, JSON sizes, event coalescing, in-flight inference and log volume. Avoid an all-units × all-cells search on every update.
- Use one lightweight external process initially. No Electron UI, process pool, local model, optimizer, heavyweight ML stack or dashboard during normal gameplay by default.
- Optimize allocations after measuring attribution; do not make pooled mutable state race-prone merely to reduce a benchmark number.
- Prefer quiet idle/event-driven behavior. Wall-clock caps still apply under compression. Drop obsolete observations, not accepted irreversible commands without acknowledgment.
- Verified native defenses, guidance and immediate safety do not wait for cloud decisions. Some player-manual reactions have no equivalent default native automation; see the [role audit](../research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md). Any added reaction controller needs separate authorization/design, bounded local execution and explicit evaluation attribution; do not silently enable opponent/debug AI to fill the gap.
- Prefer verified native execution under a declared profile to duplicating reaction controllers. The [authorized experiment](NATIVE_EXECUTION_EXPERIMENT.md) compares stock/observer/native/driver configurations; record the cost of enabling extra native behavior as well as adapter overhead. Instrumented frame times are not uninstrumented baseline measurements.

## Required measurements

Compare baseline game versus adapter-only versus adapter + idle service versus active commander, on the same recorded settings/workload. Measure frame-time distribution, adapter-attributed CPU and allocations, GC, service CPU/RSS, queue depth, payload size, command admission/apply delay and end-to-end model latency. Report absolute cost and regression, not average FPS alone.

Record game/adapter/service versions, hardware, platform/Proton version, graphics settings, counts, time compression and actual simulation advancement. Validate at 1×, then 5× and 10×. Above the inspected game's 10× physics cap is a separate approximate tier; lower frame rate can also change the game's timestep.

Hosted CI runs cheap offline tests. It cannot certify in-game performance; synthetic throughput is diagnostic only. No automatic perf test may launch the user's game, touch saves or make model calls.

## Optional diagnostic operation attribution

The [bounded operation metrics/proposed verification protocol](OPERATION_METRICS_PROTOCOL.md) separates capture/apply and cold native graph/state calls using nested inclusive/self elapsed-time and optional per-thread allocation histograms. It is explicitly opt-in, offline-tested and compile-tested—not a native performance pass. Unsupported allocation APIs remain unknown; histogram overflow is censored, not a fabricated finite p99. Its on/off calibration and planned workload are distinct from the earlier handoff evidence.

Host CPU/RSS sampling now follows supervised process lifetime under the same launch deadline, with explicit interval/identity/coverage metadata instead of expiring during setup. [Sampling alignment and tail-gap checks](OPERATION_METRICS_PROTOCOL.md#host-process-sampling-across-setup-and-gameplay) are required for native verification; offline clock tests alone do not establish native baseline coverage or adapter-attributed CPU.

Actual [observer smoke v9](../research/NATIVE_OBSERVER_METRICS_SMOKE_2026-11-17.md) exercised native Mono timing/final metrics and a bracketed process window with normal exit/rollback. The allocation capability probe failed and remains **unmeasured**, not zero. Its single tiny workload, overlay pauses, lack of cold command calls and absent matched on/off baseline mean **no proposed budget is accepted** by those descriptive timings. Broader #4/#23 gates remain open.

[#41's offline compatibility/conformance work](../research/MONO_ALLOCATION_COMPATIBILITY_2026-11-17.md) adds versioned bounded diagnostics and [a separately scoped verification plan](ALLOCATION_CONFORMANCE_PROTOCOL.md), not a newly validated native allocation source. Metadata/internal-call presence, basic byte controls, GC semantics, owner guards and actual thread locality are separate evidence. Never turn a failed/partial probe or a heap/RSS difference into measured zero allocation.

Actual [0.4.0 conformance attempt v10](../research/NATIVE_ALLOCATION_CONFORMANCE_V10_2026-11-17.md) observed diagnostic **0 → 0** readings across a retained 256-byte control, so normal allocation series remain **unmeasured**. Only **2.000 simulation seconds** advanced before the deadline with the Start mission overlay unacknowledged. Its final metrics and bracketed process window describe paused/setup time, not gameplay or regression acceptance. Normal exit, rollback, settings/saves and all 10 prior recordings were verified; no repeated run or alternative profiler was enabled to replace that result.

[Startup-readiness validation](STARTUP_READINESS_PROTOCOL.md) now requires an explicit active-run UI attestation plus independently observed sustained 1× advancement before labeling a post-attestation interval eligible for gameplay review. Missing/short/paused/gapped evidence is ineligible; elapsed wall time and process-window bracketing do not establish gameplay. The host-only change is offline-tested, does not re-window earlier timing epochs or alter native deadlines/UI/orders, and establishes no allocation or performance-budget acceptance.

The separately authorized [v11 native observer case](../research/NATIVE_STARTUP_READINESS_V11_2026-11-17.md) now exercises that prerequisite: **143.223 simulation seconds** after live readiness, final metrics/sampling/normal exit/rollback verified. This is one actual workflow case, not a phase-attributed matched baseline or full 180 seconds of gameplay. Allocations remain **unavailable** after `no_increase`; all budgets and reaction/controller coverage gates remain open.
