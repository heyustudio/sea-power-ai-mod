# Startup readiness and sustained-advancement evidence

Tracking [#4](https://github.com/heyustudio/sea-power-ai-mod/issues/4)/[#23](https://github.com/heyustudio/sea-power-ai-mod/issues/23); prompted by the [v10 paused-overlay attempt](../research/NATIVE_ALLOCATION_CONFORMANCE_V10_2026-11-17.md). Host validation **`startup-readiness-v1`**. The original implementation in PR #44 was host-only/offline-tested, with **no game launch, installation, UI input, deadline change or allocation backend in that implementation step**. Subsequent native execution has separate registration/evidence below.

The original implementation above was offline-only. The later explicitly authorized, pre-registered [v11 observer verification](../research/NATIVE_STARTUP_READINESS_V11_2026-11-17.md) exercised one actual UI acknowledgment/live sidecar and **143.223 simulation seconds of contiguous post-anchor advancement**; final launch/summary reviews agree on `ready_and_sustained`, with normal exit and rollback verified. This is native evidence for that one readiness-review prerequisite, **not** a performance/allocation budget or universal UI detector. V10 remains its original unconfirmed/paused result; allocation measurements remain unavailable after the failed byte control.

## Separate claims; no automatic readiness from a timer

1. **Loaded/initial advancement:** the plugin's `simulation-started` event means time moved initially. Native scripts can display another paused overlay afterward. A bracketed process window, final metrics, normal exit or many Update samples does not prove UI readiness/gameplay.
2. **Startup UI attestation:** after normally dismissing the native briefing/start UI, a trusted operator inspects the actual play view and explicitly records that observation. The tool does not detect or dismiss the overlay, trust an inaccessible/unrelated accessibility node, or infer the observation from compression alone.
3. **Sustained advancement:** subsequent source telemetry must independently demonstrate a contiguous advancing interval under the fixed policy below. The operator claim alone does not establish this.
4. **Gameplay review prerequisite, not acceptance:** satisfying these two checks makes only the measured **post-attestation interval** eligible for further review. It proves neither the full requested duration nor mission/command success, performance budgets, allocation capability, native reaction preservation or normal process exit.

The host launcher now records `gameplay_validation` independently of process sampling, operation metrics and return code. `summarize` reports the same validation, requiring an explicit readiness sidecar when one exists. Without one it reports **`startup_unconfirmed`**, even for an advancing trace. Historical captures are not retroactively attested or rewritten.

## Fixed conservative 1× policy

`tools/startup_readiness.py` adds no code to Unity's main thread. Its bounded, one-shot host review requires:

- An explicitly confirmed operator observation, a unique verified-loader record, and one valid initial-advance marker before the warmup samples. The latter is necessary but not sufficient.
- At acknowledgment, **4–5 most recent samples**, spanning at least **3 source-wall seconds**, all at compression **1×**, known zero dropped telemetry and an own capture count in **1..64**. Every adjacent sample must have a positive wall interval **≤3 seconds** and simulation/wall advancement ratio **0.8..1.2**. This is a startup warmup check, not the later sustained interval.
- After the recorded anchor, **≥30 source-wall seconds and ≥25 simulation seconds**. **Every** sample/interval from the anchor through the last sample must satisfy those same continuity checks. No selecting only fast samples, filling long gaps, bridging a pause, borrowing pre-acknowledgment time or automatically rearming after an interruption.
- Strictly increasing sample wall clocks and nondecreasing simulation clocks across the entire trace; no scene/lifecycle restart, duplicate loader/start marker or fabricated zero for unknown clocks/compression/capture/loss.
- One final `stop` as the last record, `running-trial-duration-complete` reason, a **≤3-second** gap after the last sample and its same cached simulation value. This validates the diagnostic ending only; process return code/cleanup and process-window coverage remain separate checks.

These are **versioned candidate evidence thresholds**, not measured facts about every mission, a 30-second gameplay-performance budget or a universal UI detector. Other compression profiles need their own declared validation. A later pause or unsupported compression invalidates this strict whole-post-acknowledgment interval even if an earlier segment advanced. A short remaining window is reported insufficient, never extended until it passes.

The policy does **not reset/re-window operation histogram epochs**. Existing epochs can include setup/overlay costs. Readiness is an additional evidence gate, not permission to call those aggregates post-ready measurements. Phase-specific timing attribution and matched baselines remain separate #4/#23 work.

## Operator workflow for a separately authorized future run

This procedure does not authorize or start a native trial. Register the source/DLL/host fingerprints, execution/measurement/validation IDs and bounds before any future run. Preserve current settings/saves/recordings and the normal reversible install/rollback procedure.

1. Start only the scoped unchanged mission through its normal Scenario/briefing UI. Handle the native Start mission overlay promptly with verified targeted input. Inspect a fresh play-view screenshot; obtain subsequent advancing telemetry. Do not equate clicking Play with successful overlay acknowledgment.
2. While the trial is still active, after the recent advancing-sample warmup, explicitly attest:

   ```text
   python tools/native_experiment.py --live acknowledge-startup --input artifacts/integration-v0/RUN.jsonl --confirm-startup-ui-dismissed
   ```

   Replace `RUN` with the registered run ID. This command **sends no game input**. The confirmation is the operator's trusted assertion, not a way to ask the tool to dismiss or inspect UI. It writes one create-new `RUN-readiness.json` sidecar and never modifies the trace/game/save. Missing confirmation, paused/stalled/short warmup, closed trial, partial/changing trace or an existing sidecar is refused. A trace changed during inspection requires a fresh observation/explicit invocation, not an internal busy retry loop.
3. Keep the existing **180-wall-second post-initial-advance**, **600-second plugin / 660-second launcher** bounds. Acknowledgment does not reset or extend them, change orders/native flags or force unpause. If startup leaves too little time for sustained evidence, retain the incomplete result. Do not automatically launch a replacement attempt.
4. Let the original bounded trial exit. Review the launch result and preserve the sidecar separately from captured telemetry. Explicit offline summary:

   ```text
   python tools/native_experiment.py summarize --input artifacts/integration-v0/RUN.jsonl --readiness artifacts/integration-v0/RUN-readiness.json --output artifacts/integration-v0/RUN-reviewed-summary.json --require-gameplay-evidence
   ```

5. Require both `startup_ui_attested` and `sustained_advancement_observed`, and inspect `eligible_for_gameplay_review`, reason, post-attestation wall/simulation durations and sample counts. Also check final metrics, native ownership/effects where applicable, process sampling intervals/footer/identity, actual exit/rollback, whole requested-window coverage and performance/allocation gates independently. Never promote readiness alone into acceptance.

`--require-gameplay-evidence` returns nonzero for missing/insufficient/interrupted readiness evidence **after saving the negative review** when inputs can be decoded. File/decoding errors also fail, without inventing a review or successful readiness. Without that flag, `summarize` success means parsing/review succeeded, not gameplay acceptance. A launch's native `returncode=0` remains a process-exit fact and must not substitute for the independent evidence gate. Neither form certifies performance budgets.

## Sidecar binding and bounded work

The sidecar stores a fixed schema/validation ID/attestation code, trace basename, **SHA-256 and length of the exact captured prefix**, and the latest sample's wall/simulation anchor. Offline review rechecks the prefix and its warmup before accepting subsequent samples. It refuses another trace/basename, altered prefix/anchor, duplicate JSON fields and unknown sidecar fields. The tool refuses new acknowledgment after a flushed stop or an existing launch result; it never creates retrospective readiness for v9/v10.

The sidecar is **authored operator evidence**, not a native event, unforgeable signature, model-produced judgment or proof that the operator actually observed the UI. Its integrity binding prevents accidental cross-run/mismatched evidence reuse, not malicious fabrication by a trusted operator. It contains no screenshot, raw unit state, credentials or command line. Do not send it or raw native traces to a model as player knowledge.

Reported post-readiness durations use the bound **source-sample anchor**, not an exactly synchronized UI-action timestamp. Writer flush/observation lag and kernel/engine scheduling are not assumed zero. Source record order, real UI inspection and subsequent continuity are complementary evidence; this gate does not establish sub-frame UI/telemetry synchronization or phase-attributed timing cost.

Bounds: **10 MiB trace**, **4096 records**, **128 KiB per record**, **4096-byte sidecar**; no per-frame processing or new background poller. Launch performs the review once after supervision ends; acknowledgment performs two bounded prefix reads. Future launch preflight refuses stale readiness artifacts before starting a process. Offline `summarize` uses one captured byte snapshot for raw hash, metrics and readiness review. Malformed/unavailable evidence cannot result in `eligible_for_gameplay_review=true`; neither errors nor missing evidence is converted to zero progress or allocation.

## Verification state and preserved outcomes

Authored regressions cover V10-shaped initial advancement followed by a paused overlay, no operator claim despite long progress, a short burst despite a claim, later pauses, sparse/jumping/stalled/rewinding clocks, wrong compression, loss/unknown own capture, truncated/abnormal endings, phase-only coverage and prefix/anchor/cross-run tampering. CLI tests use synthetic files only; mocked launcher tests ensure stale sidecars refuse before process start and no new deadline/OS input is introduced.

Read-only review of the actual v10 trace remains **not eligible**, with **2.000 simulation seconds**, its original `no_increase`/unmeasured allocation result and raw hash unchanged. The enforcing CLI returned **1** (`startup_unconfirmed`, `eligible_for_gameplay_review=false`) and saved a new separate negative review; it did not create an acknowledgment or overwrite prior artifacts. V9 retains its historical evidence and receives no invented readiness. No native readiness workflow or new gameplay window was executed by these offline tests. Allocation source remains **unavailable**; #41, #4/#23 budgets and #33 reaction coverage stay open.

In the separate v11 native case, the live check initially refused eligibility at only 22.184 seconds after acknowledgment, later reported sustained advancement but withheld eligibility until a final stop, then the enforcing final review returned **0** for a **143.229 source-wall / 143.223 simulation-second** post-anchor interval. All thresholds and original deadlines stayed fixed. Final timing histograms still include pre-attestation time in their epoch; the new review does not retroactively label those distributions post-ready or approve the entire requested window. No further native run is automatically authorized by that result.
