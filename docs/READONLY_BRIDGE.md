# Read-only native observation bridge

Tracking: [#9](https://github.com/heyustudio/sea-power-ai-mod/issues/9), [#6](https://github.com/heyustudio/sea-power-ai-mod/issues/6); candidate contracts are still unfrozen. This integrates the existing producer with the authenticated worker transport **without native commands or model/provider calls**.

## Pipeline

```text
Unity main thread: bounded player capture, detached DTOs only
adapter worker: strict controlled-side validation/encoding
managed background transport: authenticated profile + latest snapshot + invalidation
Python service: strict read-only DTO boundary + monotonic session/scene/profile checks
consumer: defensive-copy knowledge, cleared on profile/invalidation/disconnection
```

The opt-in observer's bridge configuration is a fixed localhost port plus 32-byte run key, generated and supplied in host memory/child-process environment. No CLI key argument, credential artifact, raw exporter diagnostic or model input contains that key. The worker clears its native environment bootstrap entry and key byte copy; the shared transport clears its own key when stopped. This is local run authentication, not an OS/root/same-process security boundary. Azure credentials/inference remain outside Unity.

All network/authentication/serialization/drain/stop joining stays on workers. A command received by this **read-only** publisher is a failure, never an executed order. No native command backend is wired. Profile/invalidation use reliable bounded frames; only snapshots replace obsolete pending observations. The worker drains sent bytes before normal close; the Python service drains received reliable terminal barriers while discarding stale latest observations, then clears exposed knowledge on disconnect. This is transport delivery, not native task admission/acknowledgment.

`ReadOnlySession` checks exact schemas, duplicate/unknown fields, finite numbers, depth/string/array bounds, player-known information lane, expected game fingerprint, unavailable command capabilities, profile immutability and monotonic session/scene/snapshot/clock values. It returns detached copies. A model cannot mutate the trusted source registry through its returned data. No arbitrary JSON/CLR type activation or reflection RPC exists.

The source now projects reported UI affiliation and cached last-detection age, optional identified display detail, displayed ellipse/bearing-sector geometry, partial UI state/identification and the admitted normal/shared passive-sonar signal at displayed dB precision. Per-observer reports are schema-supported but **not yet captured** (`detections_known=false`); estimated-only detection age and delete-component/Lost precedence remain incomplete. The [UI-led boundary inventory](PLAYER_KNOWLEDGE_BOUNDARY.md) records these distinctions. All new projections/bootstrap remain offline/static-checked, not new native fidelity evidence. No additional Whale run occurred.

## Bootstrap and execution

The explicitly installed own-code bundle now contains **four** DLLs (observer, adapter core, contracts, transport), plus the independently verified loader. Builds still never install. Existing old manifests remain rollback-compatible because their exact file lists are preserved. No existing mod/user file is overwritten.

`tools/run_readonly_bridge.py` provides a Linux/Proton development host for one already-installed matching run: fresh distinct private output/stop/evidence paths, a fresh ephemeral loopback service/key, process-only launch, guarded scenario replay, validated observation capture, evidence-requested stop, explicit validated `hostrequested` native export footer, then normal PID-bound UI close. A separate host watchdog bounds a silent/broken producer; samples cannot accumulate across profiles/scenes/paused windows. Disconnect, watchdog expiry or a clean but unrelated footer is not success. It never installs/builds, makes model calls, issues orders or force-kills a game. On unexpected UI/native failure it leaves the game for normal explicit cleanup rather than silently deleting or terminating it. Preservation and hash-checked rollback are still required around live operation. The transport/DTO interface remains portable; GNOME/Proton launch/UI is not a native-Windows installer. This new host has offline guard/criterion tests and has **not** been run natively.

No live operation occurs by importing modules or running ordinary checks. The host runner requires `--live`; supply the same explicit game/bundle/runtime/Proton/UI recipe arguments as the component tools. A profile/snapshot counter is an integration criterion, not a tactical, source-fidelity, performance or mission-success verdict.

## Offline evidence

```text
python3 tools/dev.py check
dotnet build SeaPowerAi.slnx --configuration Release
dotnet run --project adapter/SeaPowerAi.Experiment.Tests --configuration Release --no-build
python3 tools/readonly_bridge_interop.py --dotnet <dotnet-executable>
```

The real managed publisher → Python receiver probe passes a key only through private stdin, validates an authored player snapshot, preserves generic/detail classification, neutrality, known age and ellipse geometry, keeps unmapped observer reports unknown, receives lifecycle invalidation, and confirms knowledge is absent after connection closure. It uses no game/model/external network. Receiver tests also cover the reliable invalidation arriving before any snapshot (all latest snapshots coalesced away), lifecycle/sequence binding, immutable profiles, mutation isolation, hostile shapes and geometry/report limits. Hosted Windows/Linux managed CI runs the probe alongside the framing probe. Optional native plugin compilation is separate; new bootstrap/mapping code is **not called native-validated merely because the older observer or offline bridge passed**. No additional native Whale test was run for these changes.
