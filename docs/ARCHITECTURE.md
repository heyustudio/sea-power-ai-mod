# Architecture and platform boundaries

Goal: a capable AI adversary for a human player, with one commander above native execution. Unchanged player-role missions are the current proving ground, not a requirement to automate the human UI. Actionable scope and acceptance criteria live in [GitHub issues](https://github.com/heyustudio/sea-power-ai-mod/issues); durable direction is in [AGENTS.md](../AGENTS.md). Narrow integration/task pilots exist, not an autonomous whole-mission product.

```text
Windows Sea Power process (native Windows OR Proton)
  existing simulation, opponent, missions and native local autonomy
       ↕ bounded capture/apply at safe main-thread boundaries
  C# adapter — narrow player-side bridge
       ↕ versioned, bounded, authenticated local transport
  external commander process — Python initially
       ↕ explicit async model calls, no game-thread waiting
  decision provider (cloud initially)

  Separate cold path: experiment runner / prompt and harness optimization
```

## Responsibilities

- **Adapter:** controlled-side observations and mission intent, lifecycle IDs, explicit native task parameters, command admission and execution feedback. Prefer direct native data/events/caches; no dependency on selected units or rendered UI panels. UI is an audit/cross-check, not the information contract. No cloud credentials, model inference, expensive planning or unbounded serialization on the main thread.
- **Contracts:** portable versioned envelopes, explicit units and timestamps, no proprietary references. Current draft marker is not a frozen API.
- The [candidate-v1 contract/arbitration specification](CONTRACTS_V1_DRAFT.md) and game-free validators/codecs distinguish controlled-side knowledge, profile settings, mechanical validity, native task-running and actuator ownership. They do not themselves implement native handoff or a network service.
- [Portable local transport primitives](LOCAL_TRANSPORT.md) provide authenticated bounded worker-side framing and Python/managed interop checks. The optional [read-only observer bridge](READONLY_BRIDGE.md) applies strict DTO/knowledge validation. The separately armed [surface task backend](SURFACE_COMMAND_BACKEND.md) and [bounded commander task loop](SINGLE_COMMANDER.md) have narrow native pilot evidence; broader mission/adversary capability remains unproven.
- **Commander:** directive-aware task/candidate selection, grid/sector summaries, batched atomic judgments, commitment and coordination. One commander per benchmark episode.
- **Evaluation/optimizer:** immutable run manifests, original scenario opponent/rules, leakage-safe splits, failure diagnosis and bounded prompt/harness experiments. No weight updates. Do not run optimization concurrently with ordinary gameplay by default.

## Player-role automation is not opponent automation

The [static player-role audit](../research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md), tracked in [#29](https://github.com/heyustudio/sea-power-ai-mod/issues/29), found default player exclusions in ship/submarine evasion, several submarine tasks and higher-level assignment/launch producers. Other player automation remains native or setting-dependent; aircraft missile evasion has a separate normal option. An implemented AI routine is not a capability guarantee.

Contracts must distinguish **available action**, **automatic producer**, **resolved settings**, **current controller/override** and **observed effect**. Preserve verified native execution, expose missing manual responsibilities explicitly and mark unknown paths unsupported pending evidence. Radio hailing, visual identification and operator-assigned affiliation are distinct actions. Do not invoke hidden-state helpers as model observations or rely on selected-object/keyboard UI state to identify an actor.

The goal is an AI-side commander with reusable native execution, not vanilla human-player micromanagement. Under an explicitly authorized, frozen profile, player-side test units may opt into verified native AI behaviors. The initial [native-ai-execution-v0 experiment](NATIVE_EXECUTION_EXPERIMENT.md) leases a broad debug gate with its whole-player-side scope declared; it is not the final ownership-scoped interface or complete opponent parity. Do not silently enable unrelated planners, change player identity or disable an entire unit AI loop. Preserve one commander authority; delegate bounded execution first rather than writing replacement reactions by default. Added local controllers still need their own information/ownership/timing/performance decision. Attribute model, native and harness contributions and freeze this automation profile in evaluation manifests. Static findings still require native confirmation; unchanged mission files alone do not establish an unchanged execution profile.

## Windows from the start

- Managed integration target follows the game runtime (`net472` for now), not the external service's SDK.
- No Linux absolute paths, POSIX-only sockets/signals, shell quoting or WSL assumptions in runtime interfaces. Use process-environment configuration and `Path`/`Path.Combine` as appropriate.
- Transport is selected through an issue/measurement decision. Loopback TCP/HTTP is a portable starting candidate; Unix sockets are not the only transport.
- Start with source-based Python development; decide a Windows end-user distribution strategy before release. Do not assume users have Python or a .NET SDK.
- Keep Steam library discovery, Proton DLL proxy setup, service launch and install/uninstall platform-specific. Never copy or replace loader/proxy files silently.
- Linux and Windows hosted CI check portable code; manual in-game compatibility/performance tests remain mandatory on each supported platform.

## Data and authority

Use the controlled side's sensor picture, objectives/intelligence and explicitly declared information privileges, without requiring that a human render them first. AI-side permissions need not equal vanilla human controls. Keep cross-side private state and evaluator/future-event truth separate unless explicitly granted by the scenario/profile; preserve uncertainty and native contact/reaction mechanics. Commands carry session/snapshot/objective generations and explicit ownership; reject stale, duplicate or unauthorized work. Distinguish queued orders from observed effects and allowed native interruptions.

Natural-language directives define mission intent. Generic code enforces mechanical constraints and compatible actuator/controller ownership. Avoid per-scenario tactical branches. Benchmark scripts and success conditions are not modified to increase scores.

See [performance](PERFORMANCE.md), [development](DEVELOPMENT.md) and [security](../SECURITY.md). Two-sided play is [deferred](../FUTURE_FOLLOWUPS.md); current work must not depend on opposing-controller infrastructure.
