# Sea Power AI Mod

Private development of a model-assisted commander for **Sea Power: Naval Combat in the Missile Age**, for personal gameplay.

**Current objective:** evaluate one commander playing the **player's role in unchanged native scenarios**, tuning prompts and harness—not model weights. After demonstrated capability, author **new scenarios** with it as the adversary.

Native-scenario conversion and enemy-script takeover are not goals. Two-sided play/self-play is deferred, not a prerequisite. The game, native opponents, objectives and scoring remain unchanged during benchmark runs.

## Status

- Native AI and scenario corpus research completed for installed game 0.9.2 / build 261113.
- [Player-role automation audit](research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md): several native AI behaviors are gated off for player units; native autonomy must be verified per role/settings/task, not inferred from opponent behavior.
- Azure Decision-1 connectivity, primitive shapes and batching probed.
- Mission-brief-grounded snapshot evaluation v1: **23/24 held-out presentations**, from 12 authored cases—not game victories or evidence of closed-loop competence.
- **No production bridge, model-driven game commander or episode runner yet.** A separately built, explicitly armed diagnostic BepInEx plugin and reversible local tooling support the [native execution integration experiment](docs/NATIVE_EXECUTION_EXPERIMENT.md) (#32). Game-free [candidate-v1 contracts and actuator-admission rules](docs/CONTRACTS_V1_DRAFT.md) remain a draft, not native controller handoff. Building never deploys into the game. The Python package CLI only provides metadata/help.
- [Scoped classification-handoff evidence](research/NATIVE_CLASSIFICATION_HANDOFF_2026-11-17.md): one own submarine turns under native route execution after an explicitly profiled controller handoff; task cancellation/gate restoration are verified. Not general navigation, combat reliability, model competence or a performance-budget pass.
- [Native observer metrics smoke](research/NATIVE_OBSERVER_METRICS_SMOKE_2026-11-17.md): actual timing/final-export and lifecycle-bound host sampling with normal exit/rollback; Mono allocation capability remains unavailable. Not a performance-budget or allocation pass.
- [Native allocation conformance v10](research/NATIVE_ALLOCATION_CONFORMANCE_V10_2026-11-17.md): retained-256-byte control read **0 → 0**, leaving allocations unmeasured. Only 2.000 simulation seconds advanced before timeout at an unacknowledged start overlay; paused-session exports/exit/rollback are not a gameplay or budget pass.
- [Startup-readiness evidence gate](docs/STARTUP_READINESS_PROTOCOL.md): explicit active-run UI attestation plus independently sustained advancement. [V11](research/NATIVE_STARTUP_READINESS_V11_2026-11-17.md) exercised one native observer case (143.223 simulation seconds after readiness), final review/exit/rollback verified. This is not allocation capability, matched performance or reaction coverage; initial progress and wall time alone remain insufficient.

## Plans live in issues

Use the [issue tracker](https://github.com/heyustudio/sea-power-ai-mod/issues) for the roadmap, acceptance criteria, dependencies and work status. [Milestones](https://github.com/heyustudio/sea-power-ai-mod/milestones) group deliverables. Research documents preserve evidence; they do not override issue scope or authorize implementation.

- **[Canonical roadmap — #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1)**
- Next foundation work: [player contract #3](https://github.com/heyustudio/sea-power-ai-mod/issues/3) and [measured performance baseline #4](https://github.com/heyustudio/sea-power-ai-mod/issues/4).

- [Development workflow](docs/DEVELOPMENT.md)
- [Architecture and platform boundaries](docs/ARCHITECTURE.md)
- [Performance budgets and measurement](docs/PERFORMANCE.md)
- [Repository and data safety](SECURITY.md)
- [Evaluation design](evaluation/README.md)
- [Research index](research/README.md)

## Quick start — offline, no game or Azure key required

Python **3.11+**; the current tests and tooling use the standard library.

```text
python tools/dev.py doctor
python tools/dev.py check
python tools/dev.py version
```

On Linux, use `python3` if `python` is unavailable. The same Python entry points work in PowerShell; shell-specific Make/bash scripts are not required. Checks must not launch Sea Power or call a model. Game-source checks skip when the installation is absent; the remaining contract/fixture/unit checks still run.

Managed scaffold, using a **.NET 10 SDK**:

```text
dotnet build SeaPowerAi.slnx --configuration Release
```

The solution targets `net472` for the eventual Unity Mono adapter and `netstandard2.0` for shared contracts. Public .NET Framework reference assemblies permit Linux builds. No proprietary game DLLs are needed for the scaffold or hosted CI. Building does **not** copy files into a game installation.

## Platforms and performance

Development and first game tests: **Linux + Proton**, loading the Windows game's managed plugin. Future release target: **native Windows x64**. Keep host paths, game discovery and packaging platform-specific; keep protocol, policy and task logic portable. Linux-hosted Python is acceptable for local development; Windows users must not require Proton, WSL or a Linux launcher.

The game is CPU-demanding. Runtime design must be idle-efficient and bounded: no network or disk I/O on Unity's main thread, no busy polling, no per-frame world scans/reflection, bounded queues and candidate sets, and a separate cold-path optimizer. Initial performance budgets are proposed in [docs/PERFORMANCE.md](docs/PERFORMANCE.md) and must be measured, not assumed.

## Credentials, game files and API calls

- `.env` is local and ignored. `.env.example` contains placeholders only.
- Live model tooling requires an explicit `--live` invocation and permission for billable work. CI has no Azure credentials and makes no model calls.
- Never commit game binaries/assets, native mission copies, saves, raw private traces or generated release archives. Public research summaries and authored evaluation fixtures are separate from proprietary files.
- Set `SEA_POWER_GAME_DIR` in the process environment for local read-only game discovery; paths with spaces are supported. Do not embed a developer's home directory in runtime code.
- Optional local managed references are described in [adapter/README.md](adapter/README.md); they are not redistributed.

## Rights

No public distribution license has been selected. Do not infer MIT/open-source licensing from dependencies or the multiplayer reference. Sea Power and its assets remain the property of their respective owners; this project is not affiliated with Triassic Games or MicroProse. Private entertainment is the intended scope.
