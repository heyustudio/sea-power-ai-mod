# Managed adapter scaffold

`SeaPowerAi.Adapter` targets .NET Framework 4.7.2 for the inspected Unity Mono/BepInEx 5 integration path. `SeaPowerAi.Contracts` targets .NET Standard 2.0 and must not reference the game, Unity or BepInEx.

Contracts now include the [candidate-v1 DTOs, strict bounded JSON codec, validators, movement-admission table and bounded idempotency ledger](../docs/CONTRACTS_V1_DRAFT.md), with offline invariant/round-trip tests. Action availability has explicit unknown/unavailable reasons, native/harness producers have separate attribution, and bounded broker-owned task records remain distinct from actuator ownership. Initial movement semantics reject unknown/leader/follower formation control rather than silently propagating or detaching. This revises the unfrozen candidate wire format; the old Boolean capability fields are not accepted. No claim of a native actuator handoff, final wire compatibility, real observation provider or working transport follows from those tests.

`SeaPowerAi.Adapter` remains an integration shell, not a production bridge. The separate optional [player observer](../docs/PLAYER_OBSERVATION_CAPTURE.md) implements a bounded read-only own-unit/player-plot reader in `SeaPowerAi.Adapter.Core` and a fingerprint-armed BepInEx entry point in `SeaPowerAi.PlayerObserver`. Core source/worker tests run without the game; plugin builds require explicit local references and never deploy. The opt-in [read-only bridge](../docs/READONLY_BRIDGE.md) has not itself been run natively. The separate `SeaPowerAi.PlayerBridge` build wires the [one-surface-ship task backend/broker](../docs/SURFACE_COMMAND_BACKEND.md) under a distinct explicit command profile; its 0.1.1 current-build native case confirms narrow transport/task/steering/cancellation/cleanup, not general information-boundary/role/effect acceptance. A separate [bounded model operator-task pilot](../docs/SINGLE_COMMANDER.md) is verified; an autonomous whole-mission commander is not. The candidate schema remains unfrozen.

The separate game-free `SeaPowerAi.Transport` library implements a [bounded authenticated loopback client](../docs/LOCAL_TRANSPORT.md) for a Python service, with a net472 consumer build and real cross-language offline probes. The observer integration rejects received commands; opaque command bytes confer no authority. All network and authentication work is worker-owned.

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
