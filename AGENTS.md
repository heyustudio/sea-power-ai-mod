# Development instructions

## Scope and work tracking

- Read `README.md`, relevant docs and the linked GitHub issue before implementation. Issues are the actionable source of truth; update the issue/PR with findings, acceptance evidence and blockers.
- Current scope is one player-side commander evaluated in unchanged native missions, with prompt/harness tuning and no weight updates. New AI-adversary scenarios require a capability gate. No native-scenario conversion; two-sided play is deferred.
- This repository scaffold does not authorize implementing or installing the game adapter. Work on a selected issue when requested.
- The user-authorized bounded integration experiment is tracked in #32 and `docs/NATIVE_EXECUTION_EXPERIMENT.md`: native AI execution may be explicitly enabled under a recorded profile for player-owned benchmark units. Vanilla human-player automation is a comparator, not the target architecture. This does not authorize paid model calls, permanent launch-option changes, unrelated planners or arbitrary future native tests.

## Safety and evidence

- Never print/source/commit `.env`, keys, tokens or local credentials. Do not include them in issues, logs, commands or artifacts.
- No live model calls without task authorization; explicit `--live` only. No game launch, patch/install, Steam/Proton changes or save modifications without authorization.
- Keep proprietary game DLLs/assets, native scenario copies, saves and raw traces out of Git and release artifacts. Never automatically deploy from a build target.
- Preserve existing user files and frozen evaluation artifacts. Separate authored snapshots from captured game data and acceptance rubrics from actual outcomes.
- Fixture labels/oracles must never enter model inputs. Do not tune against held-out results and continue calling them untouched tests.

## Platforms and architecture

- Linux/Proton is the initial development environment; native Windows x64 is a future release target. Use portable paths and subprocess argument lists, not shell-specific quoting or WSL assumptions.
- Managed adapter: Unity Mono / `net472` unless a documented compatibility decision changes it. Shared contracts must remain usable by that runtime. External service: dependency-light Python 3.11+ initially.
- Keep Python optimizers, Azure credentials/networking and expensive planning outside the Unity plugin. No inference/network/disk I/O on Unity's main thread.
- Do not reference the game's implementation from shared contracts. Do not make CI depend on a game installation or cloud credentials.

## Performance and verification

- Read `docs/PERFORMANCE.md` before runtime changes. Bound CPU, allocations, queues, payloads, candidate generation and logging. Use events/deltas and a cold path for optimization; no busy loops or whole-world scans per frame.
- Preserve verified player-side contact processing, steering, weapon execution, guidance and eligible emergency reactions. Do not assume opponent automation runs for player units; consult `research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md`. Never silently enable debug AI/side-control flags. Added local reactions are explicit harness capabilities, not native/model competence. Observe interruptions instead of blindly resending commands every tick.
- Run `python tools/dev.py check`; run the managed build when its toolchain is available. Report unavailable tooling honestly.
- Add tests and profiling evidence appropriate to changes. Synthetic microbenchmarks do not replace in-game baseline/regression measurements.
- Keep CI/model probes offline by default. Hosted CI must never run the game or paid evaluations.
