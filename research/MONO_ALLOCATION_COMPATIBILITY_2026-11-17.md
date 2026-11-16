# Mono allocation API compatibility: offline investigation

17 November 2026. [#41](https://github.com/heyustudio/sea-power-ai-mod/issues/41), prerequisite for [#4](https://github.com/heyustudio/sea-power-ai-mod/issues/4)/[#23](https://github.com/heyustudio/sea-power-ai-mod/issues/23). **Offline metadata/probe-semantics findings and authored tests, not a new game/runtime trial.** No profiler was installed/attached/enabled and no native Mono callback/P/Invoke was invoked.

**Later evidence, kept separate:** [v10](NATIVE_ALLOCATION_CONFORMANCE_V10_2026-11-17.md) ran the subsequently authorized 0.4.0 probe and observed a bound internal call, matching loaded framework MVID, and **0 → 0** across the retained 256-byte control. Allocation measurements remain unavailable. V10 did not acknowledge the mission-start overlay before its deadline, so its session is paused/setup evidence only; it does not supply sustained gameplay, GC/thread/scaling correctness or a runtime root cause. These later diagnostics are not reconstructed v9 readings or a change to the original offline findings.

## What the actual v9 result did and did not establish

The [v9 observer smoke](NATIVE_OBSERVER_METRICS_SMOKE_2026-11-17.md), diagnostic **0.3.0**, exported `counter_probe_failed` with **zero measured allocation samples**. Those historical values remain **unknown**, not measured zero. Its two-read probe accepted a nonnegative before/after pair only when the retained 256-byte array produced an increase of at least 256 bytes. One status conflated:

- `after < before` (rewind),
- unchanged readings (including a constant nonzero reading),
- positive increases smaller than the payload.

It also collapsed absent/mismatched/binding-failed APIs into `api_unavailable`. The trace did not record individual probe readings, so **v9 cannot now be relabeled as an observed zero-returning stub, a specific GC backend defect or a failure of a particular sub-control**. There is no retroactive reconstruction of those values.

## Read-only installed metadata evidence

Mono.Cecil inspected metadata without executing the assemblies. Native PE inspection used `objdump -p`, not runtime loading/callback registration. Raw signatures/member/IL/export extracts remain ignored under `artifacts/integration-v0/`; no native implementation, DLL or proprietary asset is committed.

| Installed component | SHA-256 |
|---|---|
| `Sea Power_Data/Managed/mscorlib.dll` | `34640ee7a1d04a7163a48a0e504b88ec830110fea882114ea8e7344453534b94` |
| `MonoBleedingEdge/EmbedRuntime/mono-2.0-bdwgc.dll` | `61fe54f7274ac8b607bc0598219bc1939664c558b03800ba54890e46c83268cf` |
| `Sea Power_Data/Managed/UnityEngine.CoreModule.dll` | `4a5d7300d9ffe075e0216570689a9f090e04bbf6ace60abc69ea9401c42a0c62` |

In this `mscorlib`, **`System.GC.GetAllocatedBytesForCurrentThread` exists**: public/static `Int64()`, token **`0x060015f3`**, implementation **InternalCall**, **no managed method body**. Assembly identity: `mscorlib, Version=4.0.0.0`, public-key token `b77a5c561934e089`; module MVID **`b614edc3-7372-4a61-a1d1-a1bf528f0724`**. `GC.GetTotalMemory(Boolean)` is another native internal call (`0x06001605`), not a cumulative per-thread allocation substitute.

Therefore an empty managed-IL extraction is **not evidence of a managed constant-zero body**. The runtime binary's name is also not a conformance result. Its export table includes heap/collection and allocation-profiler callback-enablement surfaces; absence of a matching public per-thread byte-counter export would not prove that the internal call is absent or unimplemented. This investigation does not claim a native return value or native GC root cause from metadata alone. A later authorized probe must compare the **actually loaded framework identity**, not assume that an installed file fingerprint alone proves runtime binding.

## Alternative surfaces: inventory, not selected fallbacks

The inspected Unity CoreModule declares `Unity.Profiling.ProfilerRecorder`, including validity/unit/data-type accessors, bounded capacity/sample access, current/last values, start/stop/dispose and thread-filter/all-thread controls (e.g. `FilterToCurrentThread`, token `0x060001d7`). Metadata availability does **not** establish that a desired allocation marker exists in this release player, has byte units, is enabled without an intrusive profiler change, or measures one synchronous operation on the desired thread.

- `Profiler.GetMonoUsedSizeLong`, `GetMonoHeapSizeLong`, `GetTotalAllocatedMemoryLong` and process RSS are heap/reserved/live-memory observations, not interchangeable with cumulative allocated bytes. Their deltas can shrink after collection or include unrelated work. **Rejected as automatic allocation-rate replacements.**
- A frame-level Unity allocation counter, if actually available, would need explicit frame/main-thread/all-thread attribution and a separately named measurement. It cannot be silently written into the existing per-operation byte series.
- Native allocation-profiler enablement/callback exports are potentially intrusive and high volume. No new P/Invoke, allocation-event stream, global profiler toggle or private-BCL reflection was added. Those would require a compatibility/observer-effect decision and separately recorded authorization before use.

**Current native source selection remains unavailable.** No safe replacement allocation backend was established by this offline inventory.

## Bounded conformance diagnostics added for the next candidate

Diagnostic **0.4.0**, measurement **`bounded-operations-v2` / schema 2**, adds a separate **`retained-byte-controls-v1`** diagnostic object. Its implementation change was offline/compile-tested only; the later separately recorded v10 attempt supplies actual cold-probe/paused-session evidence, not a full native validation or allocation pass. Older v1 capture decoding remains supported; v9 has `allocation_conformance: null`, not invented readings.

The cold one-shot probe records binding outcome, framework assembly/version/MVID, implementation category, overall result/reason, at most **three ordered control steps** and **six read attempts**. Each step retains nullable signed raw before/after values and a nullable valid delta; negative sentinels/failed/unattempted reads are not clamped to zero. Exception messages, paths, credentials and world state are not exported.

1. Warm the non-inlined allocator with 256 retained bytes **before** controls, then release that warmup normally.
2. No-allocation control: two reads with no allocation action between them; require unchanged nonnegative readings.
3. Retain/touch a 256-byte array across a read pair, then a 4096-byte array across another pair, keeping each alive through its final read.
4. Require monotonic values within and **between** controls, positive deltas covering each payload, candidate overhead at most **256 bytes per array**, and size-delta scaling within **64 bytes** of the 3840-byte payload difference. A failure remains unavailable with a specific reason (`no_increase`, `below_payload`, `above_bound`, `counter_rewound`, `boundary_rewound`, `nonzero_baseline`, `scaling_mismatch`, read/allocation failure).

These are **conservative candidate admission bounds**, not measured Mono object-header sizes or a proof that a rejected API is inherently wrong. JIT/bookkeeping/noise can cause rejection; diagnostics preserve the evidence instead of automatically retrying/tuning thresholds until success. Confirmed returned control payload is capped at **4608 bytes plus object headers/setup metadata** (warmup 256 + controls 256/4096). The bounded count is not total probe allocation measured by the API.

There is **no production worker creation, forced GC, profiler attachment, retry loop, network/disk operation or Unity/game call** in this probe. A counter-owner guard rejects a foreign-thread read before invoking the cached delegate, and post-start counter rewinds across scopes disable allocation reads. The guard is **not proof that the runtime API itself is thread-local**. `thread_isolation` and `gc_control` remain explicitly **`not_tested`** in production diagnostics even when basic byte controls pass. Timing continues independently of unavailable allocations.

Runtime launch metadata now distinguishes the tool's requested measurement from the loader's bounded declaration; it does not guess the loaded measurement version from current tool source. v1/v2 identities cannot silently change mid-capture. The reviewer validates probe bounds/prefix/nullable readings/deltas/reasons, preserves unknown allocation series, and refuses byte measurements attached to a failed bound conformance result.

## Current verification and next gate

Authored cases cover API absence/signature mismatch/invocation failure, constant zero/nonzero values, baseline noise, undersized/oversized/non-scaling deltas, within/between-control rewinds, negative sentinels, partial/allocation failure, detached diagnostics, one-shot bounds, owner guards and no fabricated measured-zero values. The test .NET runtime additionally checks one bounded GC/cumulative-counter case and a 64-KiB worker-payload isolation case. **Those are SDK-host tests, not Mono/Unity observations**, and do not update production conformance claims.

The [scoped verification plan](../docs/ALLOCATION_CONFORMANCE_PROTOCOL.md) separates basic native diagnostics from later GC/thread/alternative-backend gates. This offline investigation did not execute or automatically authorize them; the subsequent v10 attempt has its own registration, partial/negative outcome and rollback evidence. #41/#4/#23 allocation/performance acceptance and #33 reaction/controller coverage remain open. No alternative backend is selected, and existing native v9/model evaluation artifacts are not reinterpreted using later data.
