# Managed adapter scaffold

`SeaPowerAi.Adapter` targets .NET Framework 4.7.2 for the inspected Unity Mono/BepInEx 5 integration path. `SeaPowerAi.Contracts` targets .NET Standard 2.0 and must not reference the game, Unity or BepInEx.

Contracts now include the [candidate-v1 DTOs, strict bounded JSON codec, validators, movement-admission table and bounded idempotency ledger](../docs/CONTRACTS_V1_DRAFT.md), with offline invariant/round-trip tests. The schema remains a draft: no claim of a native actuator handoff, final wire compatibility, real observation provider or working transport follows from those tests.

The separate diagnostic also has an explicitly consented [classification-only transition handoff probe](../docs/CLASSIFICATION_HANDOFF_EXPERIMENT.md): one owned actor/transition, identity-checked restoration, normal native state exit/entry and conservative interruption handling. Its v1/v2 profiles are distinct from the original native-execution profile; it is not a production command backend or general controller mapper. Builds never install it.

Diagnostic 0.3.0 adds optional [bounded operation timing/allocation metrics](../docs/OPERATION_METRICS_PROTOCOL.md), selected only by `--operation-metrics` / `SPAI_OPERATION_METRICS=yes`. Shared game-free tests exercise the recorder and worker encoder. The actual [v9 native observer smoke](../research/NATIVE_OBSERVER_METRICS_SMOKE_2026-11-17.md) verifies timing/final metrics and host process-window/exit/rollback mechanisms, but the Mono allocation probe failed and its values remain unknown; no budget is certified. 0.2.1's captured handoff remains separate evidence. No inference or external service is added.

Diagnostic 0.4.0 emits `bounded-operations-v2` with [cold bounded allocation conformance diagnostics](../docs/ALLOCATION_CONFORMANCE_PROTOCOL.md). The [v10 native attempt](../research/NATIVE_ALLOCATION_CONFORMANCE_V10_2026-11-17.md) captured matching loaded identity and a 256-byte control reading **0 → 0** (`no_increase`); normal allocations remain unmeasured. It advanced only 2.000 simulation seconds with an unacknowledged start overlay, so export/sampling/exit evidence is paused-session only, not full native/gameplay validation. No profiler backend or production GC/worker probe was enabled. v1/v9 decoding remains separate without invented diagnostics; budgets stay open.

**These are buildable placeholders, not a loadable plugin or functional adapter.** No entry point, Harmony patches, observation capture, transport or commands have been implemented. The v1 wire schema remains an open issue.

Separate from those placeholders, `SeaPowerAi.Experiment` is the [authorized diagnostic-only native-execution experiment](../docs/NATIVE_EXECUTION_EXPERIMENT.md). It builds only with explicit ignored/local Unity/BepInEx references and is not included in the game-free solution. It defaults disabled, does not call a model or network, and is not a distributable commander. `SeaPowerAi.Experiment.Tests` exercises its pure flag-lease logic offline in the ordinary solution/CI. No build automatically installs any DLL.

Build on Linux or Windows with a .NET 10 SDK:

```text
dotnet build SeaPowerAi.slnx --configuration Release
```

Public `Microsoft.NETFramework.ReferenceAssemblies.net472` enables cross-platform compilation. Hosted CI must not need a licensed game installation. A successful build alone does not demonstrate Unity loader/runtime compatibility.

## Local proprietary references — later, only when needed

Copy `GameReferences.props.example` to ignored `GameReferences.local.props` and set `SEA_POWER_GAME_DIR` in the process environment, or pass `-p:GameDir="..."`. Do not modify the example with local paths, enable references in hosted CI, or commit any referenced assemblies. References use `Private=false` to avoid bundling game/loader DLLs.

No build target deploys to `BepInEx/plugins`, rewrites missions, edits Proton settings or launches the game. Installation/testing must be explicit, reversible and separately authorized.

## Platform boundary

The plugin is loaded in the **Windows game process** on both native Windows and Linux/Proton. Do not compile a Linux-native plugin solely because the development host is Linux. Native injection/proxy setup, host process startup and packaging are separate concerns. Future Windows releases must work without Proton/WSL and without requiring an end user to install a development SDK.
