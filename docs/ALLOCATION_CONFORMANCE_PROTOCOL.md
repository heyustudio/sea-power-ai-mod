# Allocation conformance: bounded diagnostics and proposed verification

Tracking [#41](https://github.com/heyustudio/sea-power-ai-mod/issues/41), informing [#4](https://github.com/heyustudio/sea-power-ai-mod/issues/4)/[#23](https://github.com/heyustudio/sea-power-ai-mod/issues/23). [Offline metadata findings](../research/MONO_ALLOCATION_COMPATIBILITY_2026-11-17.md). **Plan only for native verification: no game launch, profiler install/attach or Mono runtime call occurred in this step.**

## Evidence boundary and candidate

The actual 0.3.0/v9 result remains `counter_probe_failed`, with no measured allocation samples. It contains no raw probe readings. Do not infer a zero stub, API absence or a GC implementation from that result or the runtime DLL filename. Metadata shows a public native internal-call entry point, not its behavior.

Candidate **0.4.0**, measurement **`bounded-operations-v2`** (schema 2), retains execution-controller profiles unchanged. It versions stricter probe semantics/observer cost rather than silently relabeling v1. Existing `--operation-metrics` arming remains explicit and off by default. It binds only the public `System.GC.GetAllocatedBytesForCurrentThread` entry point, caches the delegate once and exposes framework assembly/version/MVID, binding/implementation category and fixed probe diagnostics. No alternative backend is auto-selected.

`allocation_conformance` is a cold diagnostic object, **not allocation samples from normal scopes**. Its read/result fields distinguish an unavailable/throwing read (null), a negative sentinel, actual diagnostic zero, no growth, insufficient/oversized growth, baseline contamination, rewind and scaling mismatch. `completed_payload_bytes` counts only successfully returned **requested control payload**, not all allocated bytes or evidence of zero allocation after a failed allocation action.

The one-shot routine uses one 256-byte allocator warmup, a no-allocation pair, and 256/4096-byte retained/touched controls: at most **6 reads**, **3 fixed step slots**, **4608 bytes confirmed payload plus headers/setup metadata**. Candidate per-array overhead bound **256 bytes**, size-scaling error bound **64 bytes**; these are conservative admission rules pending runtime evidence, not known Mono header facts. Failure stops allocation reads, never triggers retries/heap-delta substitution, and leaves timings functional. The owner-thread guard also rejects foreign reads and counter rewinds across scopes.

Production code creates no conformance worker, calls no `GC.Collect`, touches no Unity/game API and enables no profiler. GC correctness and runtime API thread locality remain **`not_tested`**, distinct from basic byte-control success and from the guard's mechanical ownership checks. Native byte-budget acceptance requires evidence beyond the basic capability label.

## Proposed native gate A — only after separately recorded authorization

1. Record run ID, user authorization, source/diagnostic/host hashes and measurement/control-profile IDs against #41 and #4/#23. Do not reuse/overwrite v9 outputs. Confirm unchanged supported assembly and mission hashes, protected saves/settings/recording inventory, no collisions and existing reversible install/rollback constraints.
2. At most **one fresh observer trial**, same unchanged `Sub Duel Pacific Shield 1971.ini` (SHA-256 `23360062d4b4261c08de89fbe06297a9d406a795f6838a78dd2f0a5b6da3a541`), one own submarine, **1×**, normal native Scenario/briefing/start UI. No commands, side/debug-gate changes, manually saved game, model/service calls or altered opponents/objectives/scoring.
3. Retain existing **180-wall-second post-initial-advance**, **600-second plugin / 660-second launcher** bounds. No native loop to retry a failing counter or force GC. Preserve chosen windowed display/Tacview settings; counter probes are cold/bounded setup only, not a normal-play worker/optimizer.
4. Compare the **loaded** framework identity/MVID to the offline evidence; absent/different identity is not silently trusted. Read the actual ordered probe results and compare raw deltas/payload/scaling assumptions. A failed or partial probe means allocations stay **unknown/unmeasured**, including when diagnostics contain literal zero returns. Do not tune against this single result and keep calling it untouched acceptance evidence.
5. If basic byte controls pass, still report GC/thread isolation as untested. Verify normal-scope coverage counts, nullable means/percentiles, timing integrity, bounded exports and final metrics immediately before stop. Use the existing lifecycle-aligned sampler checks: pinned PID/start identity, read/CPU intervals, host-observed boundaries, terminal footer/end reason and explicit endpoint gaps; do not equate host observation with exact plugin emission/UI readiness.
6. Verify normal exit/cleanup and hash-matching rollback; preserve original saves/settings/recordings, disclose generated-state changes and retain setup-only/partial/negative attempts. No API-read result or small elapsed-time number certifies the overall performance budget.

## Proposed later GC / thread-locality gate B — not automatically implemented or enabled

Specify a separate conformance profile and observer-effect review before adding this to any native trial. The current production report must not claim these checks ran merely because they passed on the SDK runtime.

- **Collection semantics:** retain known objects, compare cumulative allocation counts across a declared collection boundary and released/live-heap differences. Prefer naturally observed collection evidence where adequate. Any forced collection would be an explicitly authorized **cold/menu-only** action, never an automatic operation in normal gameplay; record its stall/observer cost separately. Heap/RSS differences are controls for detecting the wrong quantity, not allocation substitutes.
- **Thread isolation:** at most one pure managed worker with fixed payload (candidate maximum **64 KiB**), precreated synchronization, bounded waits/joins (candidate **5 seconds**), no busy loop, no Unity/game objects or calls, no I/O/network/inference, no thread pool/process pool. Measure owner bookkeeping/no-allocation control separately from a worker-owned counter and known worker payload. An owner guard refusing a foreign caller does not establish that the underlying API is thread-local; a global counter can pass byte controls while other threads are quiet.
- On timeout/failure/contamination, terminate the conformance attempt safely, keep allocation status unavailable and preserve timing data with explicit coverage limits. Never `Thread.Abort`, force rudder/state/default/orders, or turn on an alternative profiler to manufacture success.

## Alternative-backend decision gate

Unity `ProfilerRecorder`/thread filters and native Mono allocation-profiler exports were found in **metadata only**. Before any use, document release-player availability, exact metric/units, byte/event/frame semantics, thread scope, recording capacity/disposal and instrumentation-on/off overhead. A per-frame/all-thread counter must have a separately named lane/measurement; it is not automatically a per-operation counter.

No public/engine profiler enablement, native callback hook/P/Invoke, external attach/install, permanent launch setting or high-volume allocation log is authorized by this plan alone. No private-BCL reflection or live-heap/RSS-delta fallback. If no bounded trustworthy source is established, **retain unavailable** and leave #41/#4/#23 allocation acceptance open.

## Offline evidence in this change

The game-free tests use scripted readings and the SDK runtime only, including negative/constant/oversized/rewinding/partial cases, no fabricated measurements, immutable-prefix diagnostics, fixed budgets, owner misuse and one SDK-only GC/worker-isolation sanity check. C# encoder -> Python review fixtures distinguish raw diagnostic zeros from zero measured allocation samples and null reviewed allocation means. Existing native v9 decoding remains v1 with **no reconstructed diagnostic object**. Native Windows and real Mono behavior need actual future evidence; hosted CI must not launch the game or run paid models.
