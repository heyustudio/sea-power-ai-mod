# Sea Power AI Mod

Private development of a model-assisted commander for **Sea Power: Naval Combat in the Missile Age**, for personal gameplay.

This is a private hobby project, not a production or broad-distribution effort. Prefer simple implementation, targeted checks and occasional compact CI over defensive scaffolding and exhaustive validation campaigns.

**Goal:** a capable, adaptable AI commander that serves as an adversary to a human player, using native game execution without depending on the human player's UI.

**Current proving ground:** evaluate one commander playing the **player's role in unchanged native scenarios**, tuning prompts and harness—not model weights. After demonstrated capability, author **new scenarios** with it as the adversary. The benchmark role is not the final product architecture; see [agent instructions](AGENTS.md).

Native-scenario conversion and enemy-script takeover are not goals. Two-sided play/self-play is deferred, not a prerequisite. The game, native opponents, objectives and scoring remain unchanged during benchmark runs.

## Status

- Native AI and scenario corpus research completed for installed game 0.9.2 / build 261113.
- [Player-role automation audit](research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md): several native AI behaviors are gated off for player units; native autonomy must be verified per role/settings/task, not inferred from opponent behavior.
- Azure Decision-1 connectivity, primitive shapes and batching probed.
- Mission-brief-grounded snapshot evaluation v1: **23/24 held-out presentations**, from 12 authored cases—not game victories or evidence of closed-loop competence.
- **No production/autonomous whole-mission commander or episode runner yet.** Separately built, explicitly armed plugins and reversible tooling support bounded native integration; [candidate-v1 contracts](docs/CONTRACTS_V1_DRAFT.md) remain unfrozen. Building never deploys into the game. The Python package CLI only provides metadata/help; explicit development hosts are separate tools.
- Initial [read-only player observation capture](docs/PLAYER_OBSERVATION_CAPTURE.md) has game-free poison-source/worker tests and a separately built opt-in plugin. One 0.1.0 native read/serialization/UI comparison completed with normal exit/rollback; the subsequent 0.1.1 capture remains inconclusive for classification. All commands stay unavailable; this is not production transport or a commander loop.
- A later 0.1.2 diagnostic reproduced the display lookup failure; **0.1.3 confirmed the UI-level Whale label** without raw species IDs or inferred affiliation. A guarded ten-step GNOME UI replay started the scenario without MCP/user navigation, and collection stopped on evidence rather than the one-hour watchdog. This narrow result does not upgrade the earlier captures or establish general source/command/model competence.
- [Bounded local transport primitives](docs/LOCAL_TRANSPORT.md) now have an opt-in [read-only observer bridge](docs/READONLY_BRIDGE.md), strict Python knowledge validation and a managed-producer → Python-receiver offline probe. The new 0.2.0 bootstrap/contact mappings have **not** been run natively. The [UI-led knowledge inventory](docs/PLAYER_KNOWLEDGE_BOUNDARY.md) distinguishes implemented projections from remaining mappings.
- A separate, explicitly armed [one-surface-ship navigation/cancellation bridge](docs/SURFACE_COMMAND_BACKEND.md) has bounded worker admission, native task primitives, strict command-profile validation, optional plugin and deterministic host. [One current-build native 0.1.1 case](https://github.com/heyustudio/sea-power-ai-mod/issues/10#issuecomment-6941644387) confirms authenticated snapshots/commands/feedback, actual own movement, exact cancellation/preserved-route checks, nine-step independent UI replay, normal exit and rollback. Speed, exclusive handoff and typed effect/completion remain unavailable/unimplemented; this is not combat/mission/performance acceptance. Read-only operation remains read-only.
- The [single-commander task core](docs/SINGLE_COMMANDER.md) now has one [real-time model operator-task pilot](https://github.com/heyustudio/sea-power-ai-mod/issues/11#issuecomment-6942538533): one bounded provider call selected a native waypoint; the ship entered the explicit goal region, then the harness released only that owned task and confirmed cleanup. This is not live mission-intent extraction, general tactical competence or mission victory. All native/model operations remain explicit-live and bounded; no model/weights/held-out optimization runs occur in CI.
- Initial [UI-visible objective capture](docs/PLAYER_OBJECTIVES.md) is now opt-in/offline-tested, with hidden-text poison tests, separate real status/default semantics and versioned stale-plan/citation handling. Plugin0.2.0/new objective mappings have not been run natively; briefing/intel/map geometry and autonomous whole-mission intent remain incomplete.
- [Native mission briefing/tasking](docs/MISSION_INTENT.md) reads the current-side gameplay cache without UI objects. An optional mission-navigation mode chooses a short maneuver or continues native work using the actual briefing/objectives instead of a fixed operator waypoint. Plugin0.3.0/new mission mode are offline-checked only; broad tactical and whole-mission capability remain unproven.

## Plans live in issues

Use the [issue tracker](https://github.com/heyustudio/sea-power-ai-mod/issues) for the roadmap, acceptance criteria, dependencies and work status. [Milestones](https://github.com/heyustudio/sea-power-ai-mod/milestones) group deliverables. Research documents preserve evidence; they do not override issue scope or authorize implementation.

- **[Canonical roadmap — #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1)**
- Next foundation work: review [player contracts #3](https://github.com/heyustudio/sea-power-ai-mod/issues/3), finish [fair observations #6](https://github.com/heyustudio/sea-power-ai-mod/issues/6) and [bounded transport #9](https://github.com/heyustudio/sea-power-ai-mod/issues/9), then native commands/feedback and the commander loop. Keep work lightweight; a formal measurement campaign is not a prerequisite.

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

On Linux, use `python3` if `python` is unavailable. The same Python entry points work in PowerShell; shell-specific Make/bash scripts are not required. Checks must not launch Sea Power or call a model. Transport tests use local loopback sockets only, with no external network. Game-source checks skip when the installation is absent; the remaining contract/fixture/unit checks still run.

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
