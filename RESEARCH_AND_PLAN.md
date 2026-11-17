# Sea Power AI Commander — feasibility and development plan

**Planning status:** historical feasibility research, not the current work queue. The [canonical roadmap #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1) and linked issues own actionable scope, acceptance and status; [COMMANDER_EVALUATION_PLAN.md](COMMANDER_EVALUATION_PLAN.md) preserves the later research rationale.

**Latest delivery correction:** phase1 is **Terra-only direct group commands/programs** at60-simulated-second routine reviews, medium reasoning and272K compact context. It has no Decision-1 or option-menu dependency. #58/#60/#57 advance feasibility and harness/native integration; the theater-plus-group-Decision-1 target below is later #59 for cost/responsiveness, not an initial capability gate. One call remains in flight while valid native programs continue. Preserve old pilots and useful WIP; do not restart feasibility probes, execute generated code unsafely or treat planned scripts as supported native APIs.

**Command-format correction:** phase1 uses strict structured-output **JSON programs** and a small bounded trusted interpreter (#58/#60), not arbitrary Python/Lua in JSON or a required source-code worker/sandbox. Sequence, supported calls, waits, typed conditions and result/task references give composable behavior; add constructs only as needed. JSON/helper composition is not a closed catalog of tactics, and valid structure does not prove native capability/effect or tactical quality. This replaces the earlier arbitrary-script isolation direction; no hidden `eval`/source escape is planned.

**17 November architecture correction:** the decision-only global candidate-composition recommendation below is historical. The current [hierarchy](docs/ARCHITECTURE.md#hierarchical-planning-policy--agreed-direction-not-yet-integrated) makes Terra the theater commander and author of described executable courses of action, with one persistent logical Decision-1 commander per group selecting/continuing programs or requesting updated options. Programs compose supported native operations through a controlled external runtime; skills/templates are references, not a closed tactical menu. Medium reasoning, 300-simulated-second routine option reviews, group-driven early updates and 272K compact context remain agreed; review is not automatic program expiry/restart. Implementation is #58/#60/#59/#57 under #11. No old snapshot/API result establishes generated-code execution or that hierarchy. Preserve useful existing code, but do not freeze an assignments-only prototype or restart old feasibility probes as the current plan.

Research date: **15 November 2026**. Scope: a private, single-player entertainment mod for the installed copy of **Sea Power: Naval Combat in the Missile Age**.

Follow-up native AI audit: **[NATIVE_AI_CAPABILITIES.md](NATIVE_AI_CAPABILITIES.md)** documents the installed unit/formation/taskforce behaviors, player-only policy controls, incomplete mission primitives, and the proposed command/autonomy boundary.

**Scope clarification — 16 November:** **[COMMANDER_EVALUATION_PLAN.md](COMMANDER_EVALUATION_PLAN.md)** records the agreed development/evaluation direction, now tracked in [roadmap #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1). Use unchanged native scenarios and individual campaign-mission instances as a player-side benchmark; tune prompts and harness without updating weights; assess whether the model is capable for the tasks. Only after an evidence-based capability gate, design **new scenarios** with the commander as adversary. **Native-scenario conversion and enemy-script takeover are not goals. Two-sided play/self-play is excluded from the current plan and recorded only in [FUTURE_FOLLOWUPS.md](FUTURE_FOLLOWUPS.md).** The corpus research covers 123 mission definitions, with 95 in the main analysis set. No live runner, game modification or automated optimization has been performed. Later user-authorized synthetic model API requests are documented in [the probe report](research/DECISION_MODEL_PROBE_2026-11-16.md).

**Grounded evaluation update:** [snapshot evaluation v1](research/GROUNDED_TASK_EVALUATION_V1.md) completed 27 authored cases grounded in nine native mission families. The validation-selected method passed 23/24 held-out presentations, including correct raw preference but over-abstention in one presentation. The snapshot harness is implemented; no game executor, live episodes or iterative prompt search were exercised. This is an early screen, not the final capability gate.

## 1. Executive conclusion

**Proceed with capability evaluation, not an assumption of model competence.** Reading tactical state and issuing native orders has strong feasibility evidence. The immediate deliverable is a player-side commander and experiment runner, using the original scenarios as fixed environments. Tune and compare prompt/harness versions, diagnose model versus integration limitations, and determine a supported task profile. The eventual gameplay application is an adversary in newly authored scenarios, after it demonstrates sufficient capability.

The recommended system is **a high-level commander above the existing unit execution**, not a replacement for the simulation, weapon guidance, point defense, flight controls, or every crew decision. Leave the benchmark opponent, scenario triggers, reinforcement schedules and objective/scoring rules unchanged.

Recommended architecture:

1. A small **C# game adapter**, loaded through BepInEx and optionally packaged with Anchor Chain.
2. A separate **local Python commander service** that maintains mission intent and contact memory, generates feasible candidate orders, and calls a pluggable decision provider.
3. **Microsoft-Decision-1 evaluates a batch of atomic questions about those candidates**, using explicit game-state evidence and supplied rubrics. Code composes the answers into coordinated assignments rather than asking one broad question to solve the whole situation.
4. Deterministic validation and a narrow command executor apply approved orders using the game's own task/order methods.
5. Existing game AI continues to perform low-level combat and emergency reactions.

There is also a **native JavaScript/TypeScript scripting route** in the installed game. Investigate it briefly before writing the adapter, but do not assume it eliminates the need for C#. Static inspection found concrete incompleteness and information leaks.

### Confidence by component

| Component | Assessment | What remains to prove |
|---|---|---|
| Load custom C# code | Strong feasibility: established community approach | Compatibility of loader/Harmony with this exact Unity/game build under Proton |
| Issue movement, sensor, posture, engagement orders | Strong feasibility: multiplayer source provides concrete implementations | Reliable explicit player-role execution and interaction with authored player behavior |
| Export own-side units and contacts | Strong feasibility | Correct uncertainty, classification, processing-delay and side-sharing semantics |
| Native scripting-only implementation | Possible for a restricted demonstration | Initialization, incomplete calls, data quality, browser/network restrictions, ownership |
| Decision-1 bounded action selection | Fits its documented interface | Naval-game quality, calibration and latency on representative snapshots |
| Model capability on representative commander tasks | Unproven; primary current research question | Repeated held-out player-role evaluation and model/harness ablations |
| Broad task coverage across benchmark missions | Substantial project | Generic skills, live objectives, observation fidelity, execution, reset and reliable scoring |
| Adversary in newly authored scenarios | Conditional later application | Capability gate plus tested enemy-role integration; not native-scenario conversion |
| Weight training / reinforcement-learning replacement | Excluded | Improve prompts and harness only |

The initial feasibility research did **not** launch or modify the game, install a mod, alter Steam settings or create a paid deployment. A subsequent user-authorized synthetic probe successfully called the configured model endpoint; see the probe report. Game runtime compatibility, end-to-end command execution and tactical model performance remain untested.

## 2. Verified facts about this installation

Game directory:

```text
/home/yu-he/.local/share/Steam/steamapps/common/Sea Power
```

Local evidence:

- Steam application ID: **1286220**.
- Steam manifest build ID: **26651831**.
- Installed changelog: **0.9.2, build 261113, public release, 13 November 2026**.
- The 0.9.0 changelog records an update to **Unity 6000.0.85f2**. The installation includes `MonoBleedingEdge` and managed assemblies, including `Seapower-Scripts.dll`; it is not an IL2CPP-only integration target.
- The game code assembly is `Sea Power_Data/Managed/Seapower-Scripts.dll`, not the commonly assumed `Assembly-CSharp.dll`.
- Assembly SHA-256 at inspection: `eeced41ce3be33f63d640990dafe8f9206c2826529cd1a35375ea54366439468`.
- This is a Windows game installation on Linux, with Proton Experimental installed. Loader behavior under Proton needs explicit testing.
- No `BepInEx` directory or `winhttp.dll` was present at the game root when inspected.
- Host CPU: **AMD Ryzen AI MAX+ 395 with Radeon 8060S**; 32 logical processors; approximately **91.7 GiB system RAM**. Local inference is a credible later option, but AMD backend support, actual model memory requirements and competition with the game for shared memory/GPU bandwidth must be benchmarked.
- `python3` is available. `git`, `dotnet`, `mono` and ILSpy CLI were not on PATH. The C# build toolchain needs setup before implementation.

### Current stock AI is not a blank slate

Do not base the project on old discussions saying the game has no commander or no scripting. The current installation and multiplayer source expose taskforce-level assignment, unit AI, contact processing, carrier functions and specialized submarine missile logic. The installed changelog also describes multiple sides, configurable relations and sensor sharing.

The mod must cooperate with these systems or selectively take ownership of them. A blanket disable of `AI.OnFixedUpdate` risks removing detection, contact processing and useful autonomous behaviors along with commander decisions.

## 3. What the multiplayer reference actually establishes

Inspected source snapshot: [`8c429c540f2c873e5a2f40cb49528be8975a190f`](https://github.com/malfboi/SeaPowerMultiplayerMod/tree/8c429c540f2c873e5a2f40cb49528be8975a190f). This is a reproducible research reference, **not a certification of compatibility with the installed November game build**. Other branches exist and should be checked when implementation starts.

### Concrete integration evidence

`src/SeapowerMultiplayer.csproj` targets **.NET Framework 4.7.2**, references installed BepInEx/Harmony and game DLLs, and explicitly identifies `Seapower-Scripts.dll` as the game assembly.

`src/Messages/PlayerOrderMessage.cs` defines orders for movement, speed, depth, altitude, weapon status, EMCON, individual/group sensor control, aircraft launches, formations, attack designation and more.

More importantly, `src/Sync/StateSerializer.cs`, in `OrderHandler.Apply`, actually executes orders through game methods:

| Intent | Demonstrated game call/pattern |
|---|---|
| Speed preset | `ObjectBase.setTelegraph(...)` |
| Waypoint | `ObjectBase.setWaypointTask(new GeoPosition { ... })` |
| Engagement task | `ObjectBase.AddEngageTask(new EngageTask(...))` |
| Weapon posture | `ObjectBase.SetWeaponStatus(...)` |
| EMCON | `ObjectBase.setEMCON(...)` |
| Sensor groups | `EnableAirSearchRadars`, `DisableSurfaceSearchRadars`, etc. |
| Clear navigation | `ObjectBase.RemoveWaypoints()` |
| Aircraft preparation/launch | `FlightDeck.createLaunchTask(...)` |

These are internal game interfaces, not a supported stable SDK. Their signatures and behavior must be checked against the installed assembly.

### Lessons worth retaining

- Use native orders and task queues, rather than teleporting units or directly setting transforms.
- The mod handles missing task graphs, recycled/pooled objects, entity-ID confusion and coordinate conversions. Those are relevant even without multiplayer.
- Message-field comments can be misleading: a nominal `DestX/Y/Z` position is converted into geographic longitude/height/latitude in the waypoint handler. Use explicit geographic types and units in the new protocol.
- `src/Gameplay/SuppressionPatches.cs` shows why an external commander can fight stock AI: taskforce assignment sweeps, investigation, carrier scheduling and individual-unit routines can overwrite orders.
- The same file explicitly preserves automatic engagement in some suppression modes. Selective ownership is practical in principle; copying multiplayer suppression wholesale is not the right implementation.
- `src/Sync/ContactSyncManager.cs` demonstrates that the taskforce plotting table is an important observation boundary. It also shows uncertainty-bearing fields and Unity ECS dependencies.
- `src/Gameplay/AttackDesignationSync.cs` is relevant to high-level attack designation without replacing weapon execution.

### What not to reuse

Do not build the commander as a fake second multiplayer client. One game instance plus a local service is much simpler. Avoid importing network authority, save swapping, replica units, missile synchronization, Steam P2P, analytics, telemetry and reconciliation.

Do not run the reference project's build unmodified: it has automatic copy targets, including developer-specific secondary game directories. Our project should build into its own output directory and deploy only through an explicit, reversible step.

The README claims MIT licensing, but the inspected root tree did **not** contain the linked `LICENSE` file, and the GitHub license endpoint returned 404. Treat the repository as an implementation reference; verify licensing/attribution before copying or redistributing code. No reference code was copied into this project during research.

## 4. Additional finding: the installed native scripting runtime

The game ships a considerable JavaScript/TypeScript runtime under:

```text
Sea Power_Data/StreamingAssets/original/scripts/
```

Relevant artifacts include:

```text
launch.html
runtime.js
modules/@seapowerspruntime-1.0.0.zip
modules/@seapowerspai-0.1.0.zip
script_infrastructure~/packages/spruntime/src/protocol/method_defs.ts
script_infrastructure~/packages/spruntime/src/protocol/types.ts
script_infrastructure~/packages/spruntime/src/protocol/client_runtime.ts
script_infrastructure~/packages/spai/src/unit.ts
script_infrastructure~/packages/spai/src/index.ts
```

The protocol declarations expose taskforce/unit queries, contact-area queries, game-time waits, waypoints, weapon posture, sensors, attack designation and aircraft launch calls. Static managed-assembly inspection confirms a `ScriptRuntime`, `RPCServer`, `SeaPower.CoreService` and `SeaPower.UnitScriptRuntime` implementation.

`ScriptRuntime.LoadScriptModules` reads mission `[Scripts]` entries matching `Script<number>` and optional version keys. This suggests a mission-scoped module is a reasonable place for an initial scripting experiment. It does **not** establish an automatically available, stable global-mod entry point.

### Important limitations found, not merely hypothetical

1. **Declared calls and implementation do not fully match.** `ClearWaypoints` and `GoToPosition` appear in the TypeScript protocol, but no methods with these names were found in the installed game's method definitions. There is a native `GoToWaypoint` implementation. The zipped declarations also lag some loose source definitions.
2. **Some tempting state calls are stubs.** Native `CoreService.GetSystems` and `GetWeapons` iterate system collections without returning useful system/weapon data. Do not design ammunition-aware command selection around them.
3. **EMCON is asymmetric in the exposed call.** `CoreService.SetEMCON(unitid)` calls the native setter with `true`; it does not expose a Boolean on/off argument. Separate sensor calls may help, but equivalence must be tested.
4. **Fog-of-war leaks are present.** `CoreService.VehiclesInArea` iterates the requested taskforce's plotting table and returns a position estimate, but also fills `name`, object ID and destroyed status from the underlying actual object. Its region-membership test uses `Vehicle.Position`, whereas its returned location uses `PositionEstimate`. That difference warrants an explicit fairness test. A contact query must not automatically be treated as a sanitized sensor report.
5. **Available contact metadata is thin.** The declared `VehicleInfo` has no explicit confidence, observation timestamp or uncertainty region. It is insufficient on its own for a rich non-cheating commander without further work.
6. **Example AI is visibly unfinished.** Shipped `spai` examples contain TODOs, commented-out handlers and hardcoded taskforce/unit examples. These are development clues, not production behavior to import.
7. **External connectivity is not established.** A WebSocket transport source file exists, but it is excluded from the client transport exports. Its existence does not prove a public externally reachable server or a supported port. Embedded-browser loopback access/CORS/security policies and Proton behavior remain untested.
8. **Serialization needs care.** The runtime includes promise/continuation serialization and save/load support. External HTTP/model requests may not survive that mechanism. Keep model work outside the game and explicitly restart/reconcile pending work on load.

### Integration decision

Time-box a native-script probe to roughly **one or two focused days**. If it can load a custom module, observe legitimate contacts, talk to a loopback service and reliably issue persistent orders, it may support the first demonstration.

For the intended longer-term commander, **plan on a C# adapter unless the probe proves otherwise**. Rich own-unit state, clean contact sanitization, selective AI ownership, speed control and precise engagement limits are likely to need it. Keep the external commander independent of the adapter so either route can be used.

Do not edit `original/scripts/runtime.js` or replace the game's global AI module as the first experiment. Use a copied test mission and a separate module/mod layer.

## 5. Microsoft-Decision-1: fit, limits and access

According to the Microsoft model card and deployment documentation:

- It is a **decision-scoring model**, post-trained from **Qwen3.5-9B**.
- Input is text/JSON with bounded questions and explicitly supplied answer options.
- The context limit is **32,768 tokens** according to the catalog.
- `choice` returns one selected option and per-option probabilities.
- `noul` returns a probability for a Boolean condition.
- `score` returns a score over an ordered rubric and a distribution over levels.
- Related questions can share one request/state.
- It does **not** generate plans, arbitrary order objects, coordinates, explanations, dialogue, or justifications.
- It is text-only; it is not a tactical-map vision model.
- Microsoft documentation explicitly advises representative evaluation and warns about wording sensitivity and weaker reliability outside familiar task types.
- The catalog page inspected labeled it **Preview**. Do not assume a stable model/version contract indefinitely.

### Correct role in this mod

Good question:

> Given this side's known contacts, objective, own-unit readiness, current plan and these feasible command packages, which package best satisfies the stated game rubric?

Bad assumption:

> Send the entire world state to Decision-1 and it will invent a complete competent naval plan and executable commands.

Candidate generation, geometry, legality, resource conflicts, objective interpretation and memory belong in our software. Supply game-relevant capabilities in the input; do not rely on the model's real-world platform knowledge to match modded game databases.

**A probability of 0.85 for a choice is not an 85% chance of winning the engagement.** It is the model's answer probability under that question/option formulation. In-game outcome probabilities require a separate validated outcome model. Likewise, a rubric score is not automatically expected tactical utility. Do not confuse an option probability with a provider's separate `confidence` statistic, which can summarize concentration of the answer distribution rather than calibrated correctness.

### Verified API shape

Azure documentation specifies:

```text
POST <foundry-resource-endpoint>/providers/microsoft/v1/systemone
```

Use the **deployment name**, not necessarily the catalog model name, in the request's `model` field. Authentication is Microsoft Entra ID or an API key. This is not a normal chat-completions request.

Minimal single-question illustration, not a tested production prompt. The normal commander request should batch focused questions as described in section 6, rather than serialize one request per candidate/group or rely on one broad command-selection question:

```json
{
  "model": "<deployment-name>",
  "state": {
    "scope": "Fictional Sea Power single-player scenario",
    "objective": "Protect the scenario's marked convoy until its exit condition",
    "snapshot_id": "example-42",
    "observations": "<sanitized own-side snapshot>",
    "current_plan": "<bounded structured plan memory>",
    "candidate_details": {
      "continue_plan": "<generated feasible command package>",
      "investigate_contact": "<generated feasible command package>",
      "reposition_screen": "<generated feasible command package>"
    }
  },
  "questions": {
    "command_package": {
      "type": "choice",
      "instructions": "Choose one supplied feasible package using only the supplied game evidence. Prefer objective progress and avoid unnecessary plan changes. Choose defer if evidence is inadequate.",
      "criteria": {
        "continue_plan": "Execute the supplied continue_plan package",
        "investigate_contact": "Execute the supplied investigate_contact package",
        "reposition_screen": "Execute the supplied reposition_screen package",
        "defer": "Insufficient evidence; leave immediate control to the fallback policy"
      }
    }
  }
}
```

The returned label selects a locally stored immutable package. Never interpret model text as executable code or accept invented identifiers/coordinates. The subsequent synthetic probe verified `choice`, `noul`, `score`, probability and confidence fields, plus the top-level `model`, `answers` and `usage` structure. The probe includes defensive validation; a production parser still needs explicit compatibility/error handling rather than assuming every response will remain valid.

### Access and local hosting

Microsoft advertises Foundry and OpenRouter access. The Foundry documentation was accessible; the linked OpenRouter model page returned 404 during this research. Prefer the verified Foundry path initially and confirm actual account/region availability before committing to it.

No official downloadable Decision-1 weights or self-hosting procedure was located. Its open-weight **base model** does not imply Microsoft's post-trained model is downloadable. Treat Decision-1 as a hosted dependency. Do not plan local Decision-1 inference, fine-tuning or online learning without a separately verified offering.

A local alternative can be added later behind the same provider interface. Validate that alternative independently; ordinary Qwen weights are not interchangeable with Decision-1's scoring/calibration behavior. Hardware capacity alone does not establish usable latency while Sea Power is running.

### Indicative inference cost

Microsoft's launch announcement quotes **US$0.042 per million input tokens**, with free output. Recheck deployment pricing before use.

At that rate, for one aggregate commander request every 15 wall-clock seconds using 5,000 billed input tokens:

```text
240 requests/hour × 5,000 tokens = 1.2 million tokens/hour
1.2 × $0.042 = $0.0504/hour
```

Ten independently queried groups at the same rate would be about $0.504/hour. Conversely, 100 units queried every second at 5,000 tokens each would be about $75.60/hour. Those are deliberately unbatched counterexamples, not the recommended architecture. Batch questions sharing a snapshot to avoid unnecessary requests and context repetition; verify actual provider billing rather than assuming an exact discount. The service should make grouped/event-driven decisions, not one model call per unit per frame.

These are token-only illustrations, not price guarantees. More questions/options may change usage; inspect actual usage accounting, quotas and any applicable infrastructure/provider charges. Time compression increases request demand if the schedule is based on simulation time. Enforce wall-clock rate limits and a session cost cap.

## 6. Proposed commander architecture

```text
Sea Power — one instance under Proton
  Existing simulation and low-level combat AI
       ↕ native order/task APIs; selective ownership gates
  Game adapter (prefer C#; native-script experiment first)
       ↓ immutable, sanitized observations
       ↑ bounded command packages / acknowledgments
  Loopback-only authenticated connection
       ↕
Local commander service (Python)
  Observation history + current plan + objective configuration
       ↓
  Side-specific belief grid / sector summaries
       ↓
  Deterministic candidate generator and capability checks
       ↓
  Batched atomic judgments: rules baseline / Decision-1 / later model
       ↓
  Deterministic score composition + coordinated assignment
       ↓
  Precise position/route planning + validation + expiry checks
       ↓
  Execution tracking, fallback policy, JSONL decision journal
```

### Grid-based spatial abstraction

Use stable, geographically anchored grid cells as the commander's spatial vocabulary. The model selects or evaluates **group + sector + intent** candidates; conventional code resolves these into precise reachable positions, formation orders and routes. A cell center is not automatically a valid or useful waypoint.

A coarse grid supports taskforce assignment; finer candidate positions can be generated locally where needed. Choose cell sizes through scenario tests, not as a universal constant. Sector summaries represent a side-specific **belief state**, including unknown areas and aging contact uncertainty, not omniscient occupancy. A camera move must not move the grid or relabel its cells.

### Parallel atomic decisions — revised after TypeSafe patterns review

The user's TypeSafe reference changes the preferred inference structure: **one snapshot, many focused judgments, deterministic composition**, not one model request per unit or a serial chain of high-level questions. This revision also supersedes the earlier conversational suggestion of a global one-outstanding-request restriction as an architectural requirement.

Relevant patterns and their application:

| Pattern | Application to this mod |
|---|---|
| Speculative fan-out | Ask relevant and potentially relevant questions against the same immutable snapshot in one request. Ignore answers whose applicability conditions do not hold. |
| Companion Noul | Alongside a bounded Choice, ask whether any offered candidate is supported by sufficient evidence. If not, ignore the selection and continue/fall back. |
| Composite scoring | Ask separate, explicitly defined rubric questions for distinct subjective dimensions; normalize and combine in code using editable weights. |
| Routing by probability | Use empirically validated, action-specific thresholds. Reversible repositioning and an expensive commitment need not use the same threshold. |
| Cheap screen before expensive processing | Use only when it avoids genuinely expensive new context, planning or a slower model. Do not add a sequential gate if the same-state questions could all be asked in the original batch. |

Illustrative question panel for one group with several prevalidated sector/action candidates:

- For each candidate: how strongly does the supplied evidence support its stated mission purpose? (`score` with concrete levels.)
- For each candidate: how much does it compromise the supplied ongoing assignment? (`score`.)
- For each candidate: is its stated justification supported by the observations, rather than hidden or assumed facts? (`noul`.)
- For the group's bounded alternatives: which candidate best satisfies one explicitly defined preference? (`choice`, where useful.)
- Companion gate: does any proposed change have adequate evidence to justify considering it instead of continuing the current assignment? (`noul`.)

Do not ask the model to calculate distances, determine whether ammunition exists, or enforce unit ownership. Those are deterministic checks. Provide complete question instructions identifying the group/candidate/state fields; do not rely on a question ID alone to communicate its meaning.

**Composition and coordination:** Normalize rubric levels consistently and combine the answers with deterministic travel/resource costs and switching penalties. Select compatible assignments jointly, preventing incompatible actuator/controller ownership and conflicting reservations while permitting simultaneous compatible duties. Mission-level requirements such as escort adequacy come from natural-language directives and joint-plan evaluation, or validated declarative policies for explicit checkable rules—not scenario-specific hardcoded constraints. A small problem can use enumeration or greedy selection with repair; add an optimizer only if warranted. Treat weighted ordinal scores as a tunable heuristic, not validated expected utility.

Parallel questions are not coordinated orders. Two independent answers may both prefer the same scarce asset or both abandon the same protected objective. Resolve those conflicts in code before execution. Likewise, parallel evaluation does not establish statistical independence of model errors: do not multiply a Companion Noul probability and a Choice probability as if they were independent reliability estimates.

The authority layers are mechanical legality, mandatory commander directives, mission preferences, then personality. Ground directive references to actual roles/units/sectors. Keep ambiguous requirements such as "adequately protected" as contextual judgments unless the author supplies a precise definition; do not invent a "one escort" constraint. Decision-1 can evaluate explicit joint plans against focused directive questions. It cannot generate a policy language; an optional generative setup-time translator would need separate validation and should not silently discard unsupported directives.

**Real dependencies:** All questions in a batch read the original state; one answer is not automatically available to another. If code can enumerate plausible branches cheaply, ask branch-specific questions speculatively and select applicable answers afterward. Use another request only when an earlier answer is genuinely required to construct new context/options, or when exhaustive speculation would exceed the useful size budget. Re-run checks if composition produces a materially different package from the one evaluated.

**Provider distinction:** TypeSafe documents parallel per-question evaluation and favorable marginal latency/context billing for its Jev models. Microsoft's Decision-1 documentation confirms multiple questions per shared state, but does not establish identical latency scaling, question limits, statistical behavior, `confidence` fields, or billing rules. Transfer the architectural pattern, not unverified provider guarantees. TypeSafe is a design reference here, not a decision to switch model providers or add its SDK.

**Benchmark before fixing batch size/concurrency:** Test representative panels of 1, 8, 32 and 64 questions, subject to actual API limits, with realistic state sizes. Measure end-to-end p50/p95/p99 latency, token billing, rate limits, output quality and error rates. Compare one shared-state batch with bounded concurrent partitions when useful. Keep the 32K Decision-1 context budget in view and avoid scoring every group against every map cell.

### Observation boundary and fog of war

- Know our own controlled units' actual status, equipment, ammunition, damage and orders where available.
- Read other units through the controlled side's legitimate plotting/sensor picture, respecting side relations and configured information sharing.
- Preserve estimated position, uncertainty, classification level, contact age, processing availability and lost-contact state. Do not substitute current true enemy positions.
- Do not leak actual class/name, inventory, destruction status or hidden identity merely because the game internally has an `ObjectBase` reference.
- Use opaque commander contact IDs, distinct from native vehicle/ECS IDs and actual object IDs. Resolve IDs privately inside the adapter at execution time.
- Do not use global taskforce/unit enumeration to discover hidden opponents. Reserve omniscient data for isolated diagnostic/evaluation mode, clearly marked and never fed to the fair commander.
- Static platform capability tables may describe known game classes, but selecting the actual enemy class from hidden metadata is still cheating.
- Test uncertainty explicitly. If a necessary field is unavailable, emit `unknown`; do not manufacture precision.
- The native contact area's membership test may reveal information even when its returned data is sanitized. Query strategy itself needs a fairness audit.

### Candidate generation and memory

- Start with a small bounded set, for example 4–12 feasible packages per controlled group, not a combinatorial list of all orders for every unit.
- Always support **continue current plan** and **defer/fallback** in the controller. A focused Choice may use a separate Companion Noul rather than a catch-all label; test this against an explicit abstention option on Decision-1. Abstention should not mean freezing units indefinitely.
- Generate coordinates, routes, reachability, range checks and resource budgets deterministically from the game state.
- Exclude impossible orders before model evaluation, and re-check them just before execution.
- Coordinate groups with a central resource/target reservation layer and deterministic assignment step. Multiple questions sharing a request are the preferred default where they share context; their answers are not guaranteed to be jointly consistent.
- Maintain current objective, assignments, last plan change, observed outcomes, resource commitments and contact history outside the model. There is no implicit long-lived model memory between API calls.
- Add minimum commitment periods, switching penalties and meaningful-change triggers so noisy probabilities do not cause repeated course changes.
- Start with user-authored scenario objectives and controlled-unit whitelists. Arbitrary mission briefing interpretation and automatic extraction of every scenario's victory logic are later features.

### Command contract

Each package should carry:

```text
protocol_version
session_id / scene_generation
observation_id / simulation_timestamp
command_id / plan_id / package_id
controlled_side_id
unit_ids + opaque_contact_ids
action + typed parameters with explicit units
preconditions + resource reservations
simulation-time expiry + wall-clock deadline
```

Validation includes side/ownership, active scene, object generation, contact validity, relation/ROE, available ammunition, readiness, route bounds, achievable speed/depth, formation consistency, expiry, duplicate commands and maximum command rate.

Attack commands need stricter validation than movement. Retain the game's own contact-processing, targeting and weapon-feasibility gates; do not reuse multiplayer exceptions that deliberately bypass them for remote players.

Acknowledgment states should distinguish **received**, **rejected**, **queued**, **applied** and **observed effect**. Queuing a task does not prove the unit followed it or that a weapon launched. Reconcile with subsequent observations and log why orders are overridden.

### Threading, transport and security

- Capture game/Unity state and apply commands on the main thread at safe lifecycle points.
- Copy values into immutable DTOs; perform networking and model calls outside the simulation/main thread.
- Use bounded queues and latest-snapshot replacement. A request can contain many atomic decisions; do not confuse request concurrency with decision parallelism. Allow bounded concurrent requests for useful partitions/urgent work once measured, without permitting overlapping responses to race into execution. Never accumulate an unbounded stale command backlog.
- A simple loopback HTTP polling/long-polling client in the adapter is sufficient for the prototype. WebSockets can be added if needed; multiplayer UDP is unnecessary.
- Bind the service to `127.0.0.1`, use a per-run token, and expose no arbitrary code execution or unrestricted reflection endpoint. Browser-based loopback APIs also need origin validation and CORS discipline.
- Keep Azure secrets in the external service's environment/secret storage, not game scripts, scenario files, savegames, DLL config committed to source control, or logs.
- Send only the minimized fictional game-state snapshot to the model provider. Cloud usage is opt-in. Logs remain local by default.

### Ownership of stock AI

- Begin with observe-only mode, then one bounded player-side command in an unmodified native mission or a separate diagnostic smoke-test mission.
- Build an ownership table by side, unit, subsystem and plan generation.
- Lease only authorized player-side command responsibilities. Leave the original opponent and all authored scenario triggers/effects intact; do not build an enemy-script replacement mechanism for benchmark missions.
- Preserve point defense, weapon mechanics, collision/navigation safety, contact processing and appropriate emergency reactions.
- Avoid changing enemy units into player units as a shortcut; many code paths depend on `IsPlayerObject` and taskforce identity.
- Trace native execution and authored player orders that interact with commands. Preserve scenario semantics; any generic native execution option used by the harness must be explicit, consistent and logged. Report unsupported interactions rather than changing the benchmark opponent or scripts.
- On service loss, invalid build, load/scene transition or user disable: stop new commands, invalidate pending responses, release leases and deliberately reconcile native AI. Re-enabling a method alone may not restore a coherent plan.
- Initially do not support simultaneous use with the multiplayer mod or other AI-overhauling mods. Detect conflicts and opt out rather than silently competing.

The native audit refines this boundary: reuse actual formation/waypoint, engagement, CAP/SAR and selected airstrike controllers where verified. Broad `AIController`/`TaskForceAI` update methods are stubs in this installed build; do not treat those names as a complete native commander. Several standing-order consumers are player-only: use the actual player role now and revisit enemy-role differences only for later newly authored scenarios. Other patrol enum types do not imply working area controllers. Maintain per-responsibility autonomy and report emergency/recovery/retreat departures rather than repeatedly forcing units back into a command. See `NATIVE_AI_CAPABILITIES.md` for the evidence and live-test matrix.

### Real-time scheduling

Initial design targets, to be tuned by measurement:

- Lightweight local state sampling roughly every 1–2 simulation seconds, subject to a wall-clock cap.
- Start broad commander refreshes at roughly 30 simulation seconds (tune within approximately 15–60), plus debounced important events. Each refresh evaluates many atomic questions, not just one order.
- Between full refreshes, important changes can trigger a smaller batch for affected groups/sectors. A global five-real-second interval or one-request lock is not a necessary consequence of using a decision model; choose rate/concurrency limits from measured latency, quotas, cost and useful freshness.
- Separate inference frequency from order frequency. Ordinary movement assignments can initially have 60–180 simulation-second commitment periods, interrupted when their assumptions fail; long transits may persist much longer. Repeated evaluation often means continuing the current plan.
- Speculatively evaluate relevant branches together to avoid serial request chains, but do not assume batch latency remains constant as question/context size grows.
- Instantaneous defenses remain native/local; no cloud dependency for intercept timing.
- Enforce a measured wall-clock throughput/concurrency budget and an explicit per-session token/cost budget. Keep capacity for important events rather than flooding the provider with routine refreshes.
- Stamp batches with snapshot and assignment generations. Serialize the final assignment commit locally; an older response must not overwrite newer accepted work. If an urgent request overlaps routine work, supersede the affected assignments rather than blindly executing both.
- In live mode, do not call the model repeatedly on an unchanged paused state. In explicit experiment checkpoint mode, pause at a safe boundary, evaluate one player's batched questions, apply validated commands and resume. Validate outstanding responses on resume.
- Response age is evaluated in **simulation time as well as wall time**. A one-second cloud response at 10× compression can be ten simulation seconds old; at 100× it can be a hundred seconds old.
- In live mode, drop stale packages and continue native/fallback behavior, without automatic thinking pauses by default. Experiment checkpoint pauses are a separate declared evaluation mode; do not confuse their results with live-latency performance.
- Measure end-to-end p50/p95/p99 latency on real snapshots. Provider-relative speed marketing is not a guaranteed game-loop latency budget.

## 7. Recommended first playable scope

**One commander playing the authored player role in a small native scenario, with the original opponent, scripts, objectives and scoring unchanged.** This is the first integration milestone, not the final task profile.

Features:

1. The legitimate player briefing, current objectives/directives and authorized player assets.
2. Honest own-side contact observations.
3. Continue/reposition/investigate/engage-known-contact/disengage command packages, limited to verified capabilities.
4. Waypoints, speed, sensor posture and weapon posture; add explicit bounded engagement only after targeting/processing gates are verified.
5. Native defensive behavior retained.
6. Shadow/advisory and model-control modes using the same snapshot/action contract; optional simple deterministic selection as a diagnostic baseline, not a bespoke scripted solution for each scenario.
7. A local decision journal and a simple status display: provider health, latest snapshot age, selected package, confidence, commands actually applied and fallback state.

Decision-1 supplies no rationale. Display scores and deterministic reason codes, not a fabricated account of the model's thoughts. A later optional generative model may narrate logged events, clearly labeled as narration rather than causal explanation.

The active development target then expands through representative task families and held-out tests. Native-scenario conversion, enemy-script takeover and weight updates are excluded. Two-sided play/self-play/league infrastructure is future follow-up only, not a current phase or prerequisite. Whole-campaign strategy, multiplayer compatibility and elaborate UI are also unnecessary to evaluate individual mission capability.

## 8. Development phases and go/no-go gates

The authoritative detail is in `COMMANDER_EVALUATION_PLAN.md`. Earlier estimates for an enemy-takeover/league project no longer apply. Estimate the current adapter, runner and task curriculum after the first integration tests; do not promise model capability or a completion date before experiments.

### Phase 0 — environment and player interface probe

- Record exact game/assembly versions and preserve test saves/settings before any later installation.
- Inspect available current loader releases; do not blindly assume the reference mod's historical binaries match Unity 6.
- Native-script probe: custom module in a copied test mission, one harmless read, one reversible waypoint/sensor order, and loopback connectivity if permitted.
- If that route fails or lacks required data, load a minimal C# plugin using BepInEx 5.4.x as the reference starting point, with the appropriate Windows x64 proxy under Proton.
- BepInEx documentation requires configuring the `winhttp` DLL override under Proton/Wine; apply it to this game's prefix only, after reviewing/preserving existing launch options.
- Set up a Linux .NET SDK and .NET Framework reference assemblies if building `net472` on Linux. Do not install Windows .NET into Proton merely to run a Unity Mono plugin unless an actual dependency requires it.

**Gate:** load/reload/disable the integration, identify the actual player role, obtain a fair observation and produce a bounded reversible player order without changing the opponent or scenario semantics. Stop and investigate if neither interface route works on the installed build.

### Phase 1 — player observations, live objectives and journal

- Define versioned snapshot and command schemas.
- Export own units and sanitized contacts; audit hidden-information leakage.
- Add scene/session generations, explicit units, lifecycle guards, contact-ID mapping and local JSONL capture.
- Add health/status and observe-only mode.
- Mirror native player objective/intel updates and bind generated runtime assets. Keep hidden/future mission content out of the model input.

**Gate:** a no-contact test exposes no hidden opponents; degraded/lost contacts are represented correctly; a 30-minute capture survives pause, speed changes and mission restart without growing queues or major frame-time cost.

### Phase 2 — generic task harness and automated episode runner

- Implement the smallest command set and execution acknowledgment.
- Add player-command ownership, precondition checks, expiry, deduplication and fallback, preserving original scenario behavior.
- Build load/start/pause/advance/result/reset automation, local traces and watchdogs with isolated saves.
- Verify native execution and task outcomes. Use a simple deterministic selector only where useful to separate bridge failures from model failures.
- Establish a capability-aware skill curriculum covering relevant movement, identification, protection, engagement, air/recovery, ASW and logistics tasks without mission-specific tactics.

**Gate:** invalid/stale/cross-side orders are rejected; normal orders produce observed effects; killing the commander service leaves a playable scenario; the mod never repeatedly queues the same attack.

### Phase 3 — bounded model experiments and prompt/harness tuning

- Confirm actual Foundry deployment availability, endpoint, request/response schema, quotas and cost.
- Implement a provider interface and Azure adapter, timeouts, finite retries/backoff and a circuit breaker.
- Replay recorded snapshots offline and compare model choices with rules and hand-reviewed acceptable action sets.
- Evaluate wording/order sensitivity, abstention and reliability; configure thresholds empirically rather than assuming a universal 0.8/0.9 cutoff.
- Compare batched atomic scoring/coordination with narrow package Choices. Benchmark question-count scaling and shared-state batches versus bounded concurrent partitions; verify provider-specific usage and limits before setting scheduler defaults.
- Run repeated player-role episodes against unchanged original opponents. Version prompts and harness independently; use controlled ablations to attribute gains and failures.
- Automate bounded prompt/configuration search from execution feedback. Review code-level changes through isolated tests; never optimize by changing observation privileges, mandatory objectives or the evaluator. Do not update model weights.

**Gate:** model outputs parse reliably and execute legally; tuning produces repeatable validation improvements or identifies concrete limitations. If progress stalls, report model-versus-harness evidence rather than endlessly adding hand-coded tactics or claiming capability.

### Phase 4 — frozen held-out capability assessment

- Freeze the candidate/harness and evaluate held-out scenario families, grouping near-duplicate variants to prevent leakage.
- Assess objective following, changed situations/objectives, resource/recovery behavior, execution reliability, fairness, cost and live latency.
- Test 1× correctness, routine 5× and validated 10× separately from paused-checkpoint evaluation. Above 10× the installed game enters a physics-approximation path.
- Report each task family as supported with evidence, unreliable, untested or harness-blocked; an honest limited/negative capability result is valid.

**Gate:** the model/harness demonstrates the agreed supported task profile on held-out episodes with reliable execution and acceptable latency/cost, without hidden-information or rule changes. Define numerical thresholds from measured baselines and desired gameplay before final assessment.

### Phase 5 — new scenarios with an AI adversary, only after the gate

- Author new scenarios around demonstrated skills and explicit natural-language adversary objectives/personalities.
- Test enemy-role adapter/policy differences while retaining native local combat autonomy.
- Human-playtest coherent, enjoyable adversary behavior, with reversible packaging and documented unsupported tasks.
- Do not retrofit or convert native scenario scripts. Two-sided play is not part of this phase.

**Future follow-up only:** two-sided play/self-play/league evaluation is recorded in `FUTURE_FOLLOWUPS.md`, with no current milestones or implementation prerequisites. Full campaign economy/navigation automation and headless scale-out are not needed for individual mission evaluation either.

## 9. Evaluation: prove usefulness, not just API success

Candidate and incumbent commanders play the **same authored player role in separate runs against the original scenario opponent**. Keep benchmark scripts/objectives/scoring unchanged. Compare prompt variants with a fixed harness and harness variants with a fixed prompt; optionally compare a simple selector with model selection through identical observations/candidates/execution to determine where the model contributes.

Use the built-in scenario/campaign-mission corpus as the main task curriculum, with separate training, validation and held-out scenario families. Tiny synthetic tests can diagnose interfaces but do not establish broad competence. Repeat stochastic runs using resolved starting setups where possible; do not assume bit-exact determinism or that a single win proves improvement.

Measure:

- Objective completion and time, friendly losses, resource expenditure, wasted/duplicate assignments and successful disengagement/recovery where relevant to the scenario.
- Stability: crashes, exceptions, frame-time percentiles, allocation/queue growth, late responses and order thrashing.
- Command reliability: requested/queued/applied/observed-effect ratios and reasons for rejection/override.
- Model reliability: agreement with acceptable-action labels, abstention usefulness, option-order sensitivity and confidence-vs-correctness on representative examples. Small subjective datasets do not establish universal calibration.
- Cost, actual billed token counts, provider errors and p95/p99 latency.
- Fairness: hidden-unit appearance, leaked type/name/status, perfect tracking through contact loss, and unintended sharing across sides.
- Capability: whether task success actually depends on sound model judgments rather than hidden-information advantages, benchmark changes or a hand-coded tactical substitute. Later new-scenario adversary playtests add the enjoyment criterion.

Suggested prototype acceptance targets: zero accepted invalid/cross-side commands in negative tests; no hidden-contact leaks in dedicated tests; no gameplay freeze on provider failure; no monotonically growing backlog; and a stable 30–60 minute representative session. Performance and tactical targets should be set from measured baselines, not invented in advance.

## 10. Repository layout to create when implementation is approved

```text
RESEARCH_AND_PLAN.md
COMMANDER_EVALUATION_PLAN.md
FUTURE_FOLLOWUPS.md
docs/
  compatibility.md
  observation-contract.md
  command-contract.md
  decision-rubric.md
adapter/
  SeaPowerCommander/          # C# if needed
  native-script-probe/       # separate disposable experiment
commander/
  state/
  candidates/
  policies/
    rules/
    decision1/
  executor/
  service/
schemas/
tests/
  fixtures/                  # synthetic/sanitized snapshots, not game DLLs
  replay/
  integration/
evaluation/                  # benchmark manifests, run logs, splits, optimizer artifacts
scenarios/                   # diagnostic tests; later new AI-adversary scenarios, not native conversions
tools/                       # explicit deploy/undeploy and capture helpers
```

Keep proprietary DLLs, copied game scripts/assets, model credentials and private saves out of source control. Build locally against the installed game and do not bundle game binaries in a distributed mod.

## 11. Main risks and mitigations

| Risk | Mitigation |
|---|---|
| Unity/game update breaks hooks | Exact assembly/version manifest, startup capability checks, narrow adapter, fail disabled on incompatible builds |
| Model makes plausible but poor choices | Strong candidate generator; explicit evidence/rubric; rules baseline; shadow mode; measured calibration |
| Native AI overwrites orders | Trace command producers; subsystem leases; selective patches; observed-effect tracking |
| Disabling native AI breaks combat | Preserve low-level execution and emergency reactions; never blanket-disable AI initially |
| Unfair omniscient commander | Side-scoped sensor API, sanitized fields, private ID map, lost-contact memory, dedicated negative tests |
| Cloud latency/time compression | Sim-time expiry, wall-clock caps, event coalescing, asynchronous work, native fallback |
| Scene/save/load invalidates pending work | Generation IDs, cancellation, checkpoint/reconcile, discard all old responses |
| Scope creep or unproven model competence | Player-role evaluation first, task-family capability gates, no native conversion, no opposing-commander infrastructure |
| API spend or quota surprises | Actual usage accounting, per-session cap, no per-frame/per-unit calls, finite retry policy |
| Local inference hurts game performance | Benchmark AMD-compatible backend under real gameplay; configurable CPU/GPU/memory limits |
| Reference code licensing ambiguity | Original adapter implementation where possible; confirm missing MIT license before code reuse |

The installed EULA licenses private entertainment and explicitly excludes professional military/defense/government training and operational simulation without a separate license. The stated personal-gameplay objective fits the entertainment scope. This is not a general legal clearance for redistribution or other uses; review current terms if scope changes.

## 12. Sources and evidence trail

### Primary online sources

1. Multiplayer reference repository: <https://github.com/malfboi/SeaPowerMultiplayerMod>
2. Inspected source snapshot: <https://github.com/malfboi/SeaPowerMultiplayerMod/tree/8c429c540f2c873e5a2f40cb49528be8975a190f>
3. Native order execution reference: <https://github.com/malfboi/SeaPowerMultiplayerMod/blob/8c429c540f2c873e5a2f40cb49528be8975a190f/src/Sync/StateSerializer.cs>
4. AI ownership/suppression reference: <https://github.com/malfboi/SeaPowerMultiplayerMod/blob/8c429c540f2c873e5a2f40cb49528be8975a190f/src/Gameplay/SuppressionPatches.cs>
5. Contact/plotting reference: <https://github.com/malfboi/SeaPowerMultiplayerMod/blob/8c429c540f2c873e5a2f40cb49528be8975a190f/src/Sync/ContactSyncManager.cs>
6. Anchor Chain: <https://github.com/SeaPower-Modders/AnchorChain>
7. Anchor Chain architecture: <https://seapower-modders.github.io/AnchorChain/modder-documentation.html>
8. Anchor Chain plugin guide: <https://seapower-modders.github.io/AnchorChain/writing-a-basic-plugin.html>
9. BepInEx on Proton/Wine: <https://docs.bepinex.dev/articles/advanced/proton_wine.html>
10. Decision-1 official catalog: <https://ai.azure.com/catalog/models/Microsoft-Decision-1>
11. Decision-1 official deployment/API guide: <https://learn.microsoft.com/en-us/azure/foundry/foundry-models/how-to/use-foundry-models-microsoft-decision>
12. Microsoft announcement and quoted pricing: <https://commandline.microsoft.com/microsoft-decision-1-model-foundry>
13. TypeSafe patterns overview: <https://docs.typesafe.ai/patterns>
14. Speculative fan-out: <https://docs.typesafe.ai/patterns/fan-out.md>
15. Companion Noul: <https://docs.typesafe.ai/patterns/companion-noul.md>
16. Composite scoring: <https://docs.typesafe.ai/patterns/composite-scoring.md>
17. When to screen before a more expensive step: <https://docs.typesafe.ai/patterns/noul-screen.md>
18. Multi-question semantics and real dependencies: <https://docs.typesafe.ai/primitives>
19. Confidence versus probability: <https://docs.typesafe.ai/confidence.md>
20. Action-specific probability routing: <https://docs.typesafe.ai/patterns/probability-routing.md>

### Local primary evidence

Paths below are relative to the installed game directory unless otherwise stated:

- Steam manifest: `/home/yu-he/.local/share/Steam/steamapps/appmanifest_1286220.acf`.
- `changelog.txt`: release/version, Unity update, AI changes, multi-side features.
- `Sea_Power_EULA.pdf`: entertainment license scope.
- `Sea Power_Data/Managed/Seapower-Scripts.dll`: managed metadata and targeted static method-body inspection for the native scripting claims above. No game code was executed for this inspection.
- `Sea Power_Data/StreamingAssets/original/config.ini`, `[Scripting]`.
- `Sea Power_Data/StreamingAssets/original/scripts/` and the TypeScript/package files listed in section 4.
- `Sea Power_Data/StreamingAssets/original/reference/AI/`: design/reference pseudocode, **not established executable mod scripts**. Do not confuse these `.txt` files with the actual scripting runtime.

Research-only third-party source archives and inspection libraries were stored under `/tmp/opencode/seapower-research/`, not installed into the game or global Python environment.

## 13. Immediate recommendation

The next implementation milestone is **Phase 0**: read a fair player observation and issue one bounded reversible player command while the original mission/opponent continue normally. A separate diagnostic copy is permissible, but native-scenario conversion is not a deliverable. Verify a model deployment with synthetic input only when credentials/billing are available and explicitly authorized.

Do not begin with a large AI rewrite, native-script replacement, opposing-commander runner, weight training or elaborate UI. Prove the player adapter, then build repeatable prompt/harness experiments and assess model capability before designing new AI-adversary scenarios.
