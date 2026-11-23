# Project direction and agent instructions

## The goal

**Build a capable, adaptable AI commander for Sea Power that can serve as an adversary to a human player.** One model-assisted commander should understand mission intent, direct its forces, react to changing situations and pursue mission-level success through reusable tasks and native game execution.

This is not primarily a human-input bot, UI automation project, observation exporter or naval simulation built outside the game. Those are at most supporting mechanisms. A working waypoint pilot is a milestone, not the destination.

**This is a private personal hobby project, not a production service or a broadly distributed product.** Optimize for useful gameplay progress, clear code and low development/CI cost—not enterprise process or hypothetical release requirements.

## Product goal versus current proving ground

- **Destination:** human-versus-AI play in newly authored scenarios, with explicit objectives/directives for the AI-controlled side. The human uses the UI; the AI commander must not need its own UI, selected units, visible panels or human navigation to reason and issue gameplay orders.
- **Current development stage:** evaluate and improve one commander in the player role of unchanged native missions against their original opponents. These missions provide ready-made tasks, opposition and outcome rules. Player-role restrictions are properties of this test setup, not permanent product requirements.
- Demonstrate a supported capability profile before authoring the adversary scenarios. Do not convert native missions or take over their enemy scripts as a shortcut. Human-versus-AI is the intended product; two opposing **model-driven** commanders, self-play and league infrastructure remain deferred, not prerequisites.
- Improve prompts, task representations, candidate generation and harness behavior; no model weight updates. Prefer generic improvements that transfer between missions over mission-name branches or hand-coded tactical walkthroughs.

## Architecture: commander above native execution

- **The TypeScript v2 companion is the active commander** ([epic #98](https://github.com/heyustudio/sea-power-ai-mod/issues/98)). It uses Pi Durable and GitHub Copilot, with one Theater conversation per match and separate durable conversations for task commanders. Theater sets priorities and delegates combat units; task commanders execute their assignments and coordinate decisions. The observation picture is shared, but each unit has one current commander. The single-session Terra implementation, old context targets and proposed Decision-1 selector are historical v1 work; see the [MVP archive](archive/mvp-python/README.md).
- **Keep decisions and execution separate.** Role policies describe what warrants action; review packets carry current facts and whether a scheduled review is due. Use baseline/delta updates, preserve observation age, and coalesce wakes rather than queuing stale reviews. Review intervals and model profiles are configurable per role and fixed for the match. Valid native work continues through inference and handoffs; a review is not an order expiry or a request to regenerate a program.
- Make bounded **native waypoint plans** the default for maneuvering assignments, with a separate immediate-action tool for route-preserving orders. A plan is executable intent, not an assignment or arbitrary source code. Validate typed steps and references, check ownership and capabilities, and release only exact owned tasks. Treat a native formation as one assignment unit; logical groups do not create native formation or platform capabilities. Reuse native formation attacks rather than fanning out per-unit orders. Stock detected-only Auto Attack Area is a declared native selector; do not expose its private target geometry or undetected option to the model.
- Reuse native navigation, steering, sensors, weapon execution, guidance and immediate reactions where supported. Do not rebuild human micromanagement or a parallel tactical AI merely because a player-role benchmark does not enable every native behavior by default.
- **Commander discretion:** expose the owned inventory and advertised native operations rather than imposing a tactical whitelist. Do not add a blanket native affiliation or class-label requirement on top of mission rules and native capability constraints. Return compact failure/unknown feedback rather than replaying uncertain orders. Keep the mechanical boundaries: side and unit ownership, native references/arguments, bounded work and exact cleanup.
- Verify role/settings/controller differences before relying on native automation. Consult `research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md` and the selected issue. Native execution may be enabled under an authorized, recorded profile; stock human-player automation is a comparator, not the target architecture. Never silently enable broad debug/side-control flags or introduce a competing commander.
- Keep observations, mission intent and commands side-scoped and independent of presentation. Use explicit native APIs, reported state, engine events/caches and authored directives—not keyboard/selection-dependent gameplay paths. Do not build a general opposing-side framework before the current single-commander loop needs it.
- No UI dependency is different from running the game engine without graphics. Rendering-disabled engine operation and multiple simultaneous game workers are not prerequisites.

## Information and mission intent without UI dependence

- **Use the controlled side's information and declared execution profile, not a requirement that every fact first be rendered for a human.** Useful inputs include owned-force state, contacts/estimates, orders, objectives, intelligence, areas and task/controller capabilities. AI-side permissions need not be identical to vanilla human controls.
- UI code and screenshots can help interpret or cross-check native semantics. They are not the exclusive source of truth or a runtime release gate. Prefer direct, bounded native data sources; do not require a briefing window to be opened or construct view models to obtain mission intent.
- Define the information privileges of each source/profile explicitly. Preserve meaningful uncertainty, freshness and identification state. Keep another side's private knowledge, unreleased future scenario events and evaluator/oracle data separate unless a scenario explicitly grants that information. Avoid accidental omniscience, not useful non-UI game data.
- Current benchmark briefings and objectives ground the tested role. Later authored adversary directives should enter the same commander-facing representation, not be inferred by inverting the human's victory conditions. Do not turn mission ingestion into a full scenario converter or UI reconstruction project.

## Choosing and completing work

- Read `README.md`, the selected GitHub issue and relevant implementation/docs before changes. [Epic #98](https://github.com/heyustudio/sea-power-ai-mod/issues/98) tracks the companion; [roadmap #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1) records the original MVP plan. This file records durable direction. Apply the user's latest explicit correction and update conflicting plans rather than continuing an obsolete interpretation.
- Target the playable end state. Wire related MVP-backed controls together, reuse their existing native evidence, and verify the host integration in bulk at gameplay-sized checkpoints. Information audits, generic frameworks, telemetry and packaging must not become substitute goals.
- Resolve the boundary needed for the current capability, test it proportionately, record remaining limits and move on. Do not require exhaustive UI parity, every contact field, every task family or every platform to be certified before advancing a useful supported loop.
- Continue within the user's authorized scope without asking for routine decisions. Pause for genuinely required intervention, missing authorization or a consequential unresolved scope change. Existing scoped authorization covers relevant bounded work, not unrelated tests or permanent system changes.
- Issues hold plans, findings, acceptance evidence and blockers. PRs submit concrete changes; do not create report-only PRs or automatically merge/close work. Distinguish planned, implemented, offline-tested and actually exercised behavior. Preserve unrelated user changes and frozen outcomes.

## Development discipline: proportionate checks, low overhead

- Make the smallest coherent change that advances the current capability. Avoid speculative abstractions, production hardening, broad packaging/platform work and elaborate diagnostics unless an actual use case or failure calls for them. Native Windows remains a portability direction, not a release-certification gate for every iteration.
- **Do not add locks, guards, integrity checks or verification layers by default.** Prefer clear ownership and straightforward control flow. Use a lock only for genuinely shared mutable state with a concrete race; do not lock single-owner/main-thread state or build a synchronization framework around it.
- Validate at the actual boundary that needs it, then use the validated internal representation. Do not repeatedly revalidate trusted DTOs, assert the same invariant in every layer, rehash unchanged files or add speculative tamper defenses to this local personal tool. Keep a check only when its failure is plausible and the check prevents a meaningful error; explain that reason when the design is non-obvious.
- During iteration, run the affected companion test module, relevant build or one focused probe. Reuse valid evidence until a relevant change invalidates it. Batch related edits before rerunning broader checks.
- Run `npm test` and `npm run build` at meaningful companion checkpoints. Build/check managed code when managed code or contracts changed; see [development checks](docs/DEVELOPMENT.md#checks-and-ci). Documentation/instruction-only changes need diff/link review, not runtime suites or native probes. Archived Python checks are available on demand, not part of active scripts or CI.
- Add a regression test for a real bug or meaningful new behavior. Prefer a few representative cases and targeted boundary checks over repetitive assertions, combinatorial matrices, new test frameworks or tests whose main result is a larger count. Do not remove useful existing coverage just to reduce numbers.
- **Keep CI small and occasional.** Batch commits/pushes at coherent checkpoints. Do not run hosted CI on every local edit, draft/stacked-branch push or documentation-only update, or repeatedly monitor/retrigger unchanged jobs. Routine verification uses Node and .NET on Linux; add Windows or extended checks only for relevant work or by request.
- Live game/model runs must resolve a specific unanswered question. Do not repeat a successful smoke test, spin up a formal benchmark campaign or spend quota just to produce more evidence. Fix and verify the relevant failure, record the result briefly and return to implementation. On explicit authorization, a mission-length attempt can omit aggregate time, review and token cutoffs; keep the per-request deadline, context accounting, native work bounds and a clear operator stop path.
- Preserve the few safeguards with real consequences: credentials, user files/saves, reversible installs, owned-command cleanup, side authority and bounded game-thread work. Implement these at the appropriate boundary without redundant layers. Hobby scale reduces ceremony, not care for the user's environment.

## Testing, evaluation and performance

- Test against unchanged native opponents, mission rules, triggers and scoring during the current benchmark stage. Diagnose model judgment, missing information/candidates, harness policy and native execution failures separately. Attribute model, harness and native contributions; do not label a scripted solution model competence.
- Distinguish queue admission, native task Running, actual effect, task satisfaction and mission success. Observe interruptions and release only owned work; do not blindly resend orders every snapshot or suppress native guidance/emergency behavior. Added local reactions are explicit harness capabilities.
- Use a local binding/plugin/interop check when the changed boundary needs it, not all probes by default. Report unavailable tooling and untested behavior honestly. Hosted tests stay game-free and make no external service calls or use provider credentials.
- Use live game/model tests when they answer a concrete task-scoped question under authorization. Keep request, command, runtime and artifact settings explicit; stop when sufficient evidence is obtained. Use a short watchdog for focused probes, not as an implicit limit for authorized mission-length runs. Do not repeatedly re-prove a solved narrow result without a relevant change or regression question.
- Read `docs/PERFORMANCE.md` before runtime changes. Bound CPU, allocations, queues, payloads, candidate expansion and logs; avoid busy loops and per-frame whole-world scans. Keep expensive optimization off the gameplay hot path.
- Investigate concrete slowdowns and measure before claiming performance compliance. A formal timing/allocation campaign is not a prerequisite for the next working capability. Synthetic tests are useful diagnostics, not substitutes for claimed in-game results.
- Keep authored fixtures, captured observations, evaluator truth and outcomes distinct. Never feed fixture labels/oracles to the model. Do not tune against held-out results and continue calling them untouched tests.

## Runtime and platform boundaries

- Linux/Proton is the initial development environment; native Windows x64 is the future release target. Use portable paths and subprocess argument lists; do not require WSL or shell-specific quoting in runtime interfaces.
- Managed adapter: Unity Mono / `net472` unless a documented compatibility decision changes it. Keep shared contracts usable by that runtime and free of proprietary game references. The external TypeScript companion requires Node 22.19+; CI uses Node 24.
- Keep model credentials, inference and expensive planning in the external host. No inference/network/disk I/O on Unity's main thread. Copy bounded detached data across thread/process boundaries; do not pass mutable native objects to workers.

## Authority, preservation and private data

- Never print, source, commit or expose `.env`, keys, tokens or local credentials in commands, logs, artifacts, issues or model inputs. Keep provider credentials outside the game process.
- Game launch/install/patch operations, model calls, Steam/Proton changes and save modifications require applicable user authorization; live tooling must remain explicitly armed (`--live` and any model-specific consent). Credentials, old experiment approval and passing tests do not independently authorize new operations.
- Builds never deploy automatically. Refuse collisions, record reversible installation manifests and use hash-checked rollback. Preserve saves, settings, existing recordings, unknown files and unrelated mods; no silent permanent launch-option changes or destructive cleanup.
- Launcher errors never authorize quitting Sea Power. Leave the game playable by default after commander shutdown; only an explicit successful-close option may request a guarded close after confirmed cleanup. Defer install rollback while the game is open.
- Keep proprietary game DLLs/assets, native scenario copies, saves and raw private traces out of Git and releases. Keep frozen evaluation artifacts intact; publish only appropriate authored summaries. See `SECURITY.md`.

## Before handing off

State what commander capability advanced, what was verified, what remains unsupported and the next useful step. If work primarily expanded an audit or scaffold without enabling a capability or resolving a concrete blocker, explain why it was necessary and stop expanding it. Never upgrade a narrow smoke test into a claim of capable adversary play.
