# Commander capability evaluation, prompt/harness tuning, and scenario audit

**Planning status:** this document preserves research and evaluation rationale. The [canonical roadmap #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1) and linked issues now own actionable scope, dependencies, acceptance criteria and status. Select an issue before implementation; this research is not authorization to install/launch the game or run paid evaluations.

**Current delivery order:** first establish **Terra-only direct group control**, one issued course of action per group with no option menus or Decision-1 dependency; review every **60 simulated seconds**, medium reasoning,272K compact context. Reuse #58's provider/generation work, #60's controlled runtime/API and #57's native group support. Tune prompts/harness/native integration, not weights. The hierarchy below becomes a **later** cost/responsiveness optimization (#59), not a prerequisite for the first supported-capability assessment. Preserve the Terra-only baseline and measure any benefit when Decision-1 is introduced. One review call stays in flight; at achieved10x the nominal interval is six wall seconds, not validated10x behavior or permission to queue calls.

**Phase-1 program format:** strict structured-output **JSON programs**, not arbitrary source wrapped in JSON. #58/#60 start with a small trusted sequence/call/wait/condition interpreter and explicit task/result references over admitted native APIs; add bounded repetition/parallelism only for real needs. This **replaces**, rather than stacks on, the general-purpose language/worker/sandbox proposal. Deterministic interpretation still permits model-authored composition and reusable JSON helpers, not a closed complete-tactic menu. Evaluate structure, reference/capability admission, interpreter progress/unknowns/timeouts/cleanup, native effects and tactical outcomes separately. No `eval`/`exec`/source-code escape node; schema validity or old assignment-JSON probes do not establish this capability. No universal compiler/language/verifier project before the first supported program.

**Architecture update — 17 November:** evaluate **one hierarchical command structure**: Terra is the theater commander/behavior author; each unit group has its own persistent logical Decision-1 commander. Terra generates natural-language courses of action backed by executable programs, not merely assignments or single-unit commands. Group commanders select/continue programs or explicitly request updated options; a controlled external runtime mediates real native operations. Skills/templates are reusable references/helpers, not a closed deterministic tactical menu. Defaults remain medium reasoning, **300 simulated seconds** between routine option reviews plus **group Decision-1 escalation**, and **272K** compact theater/group context. Five minutes is not automatic program expiry or restart. See [architecture](docs/ARCHITECTURE.md#hierarchical-planning-policy--agreed-direction-not-yet-integrated), [generation #58](https://github.com/heyustudio/sea-power-ai-mod/issues/58), [group orchestration #59](https://github.com/heyustudio/sea-power-ai-mod/issues/59), [runtime #60](https://github.com/heyustudio/sea-power-ai-mod/issues/60) and [native group support #57](https://github.com/heyustudio/sea-power-ai-mod/issues/57). Historical snapshot/API results did not generate/run such programs or establish this hierarchy.

**Player-role correction:** the [16 November automation audit](research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md), tracked in [#29](https://github.com/heyustudio/sea-power-ai-mod/issues/29), shows that several opponent-native reactions and task producers are gated off for players. “Keep immediate reactions local” is a design requirement, not evidence that the game supplies every player reaction. Preserve verified automation, explicitly allocate missing manual responsibilities and freeze/attribute any added harness assistance in experiments. No broad debug-AI/ownership toggles are part of the baseline.

Research date: **16 November 2026**. Target: installed Sea Power **0.9.2 / build 261113**, Steam build **26651831**. Scope remains private entertainment and automated testing of a video-game mod, not professional operational simulation.

**Model probe update:** user-authorized synthetic API checks succeeded; see [DECISION_MODEL_PROBE_2026-11-16.md](research/DECISION_MODEL_PROBE_2026-11-16.md). Connectivity, all three primitive shapes and batches up to 64 questions have been exercised. These shallow probes do not establish tactical capability or constitute live game runs.

**Grounded snapshot evaluation v1 completed:** [results](research/GROUNDED_TASK_EVALUATION_V1.md), [design/commands](archive/mvp-python/evaluation/README.md). Twenty-seven authored tabletop cases are grounded in player-visible material from nine native mission families. Direct and atomic methods tied on development/validation; validation selected direct for latency. The selected method passed 23/24 held-out presentations (12 unique cases), with one unnecessary abstention. These are rubric-based snapshot results, not game captures, wins or proof of closed-loop commander competence. The capability gate remains open.

## 1. Recommendation

**Current goal: determine the supported capabilities of Terra-authored behaviors, group Decision-1 selection, controlled execution and native game systems; improve prompts/helpers/harness, not weights.** Let one theater command structure play the authored player role against the original opponent in existing scenarios and campaign-mission instances. Preserve the authored environment, scripts, objectives and scoring.

The built-in content is a **benchmark and learning curriculum**, not material to convert into AI-adversary scenarios. Use a generic controlled game API and program lifecycle without human-coded mission-name tactical walkthroughs. Terra-generated programs tailored to the current mission are legitimate model decisions, not forbidden scenario-specific harness code; record their origin and do not attribute their logic solely to Decision-1 or native automation.

Current scope:

1. Player-side observation/command adapter and automated episode runner.
2. Representative task-family coverage, including changing objectives and legitimate intelligence updates.
3. Controlled planner/tactical prompt and harness experiments, optional later automatic improvement, and held-out capability evaluation.
4. An evidence-based capability gate: report what works, what fails, and whether the model or harness is the limiting component.
5. **Only after that gate:** design new scenarios from scratch with the capable commander as the adversary, rather than replacing scripts in native scenarios.

**Out of scope:** conversion of native scenarios, enemy-script takeover, weight updates, self-play, opposing commander instances and league infrastructure. Two-sided play is a future follow-up, not a phase or prerequisite of this plan; see [FUTURE_FOLLOWUPS.md](FUTURE_FOLLOWUPS.md).

This scope supersedes the earlier takeover/self-play and decision-only global-planning sequences. Narrow native surface-command, operator-task and objective-conditioned no-order pilots now exist; see [README status](README.md#status). They are not autonomous whole-mission or hierarchical two-model results. The historical API/snapshot tooling and frozen split/strategy evidence remain useful within their limits. No weight updates or iterative prompt-search run is implied; the next useful increment is mission-grounded planning/execution, not a broader audit or repeated passed smoke.

## 2. What was actually audited

Read-only work performed:

- Programmatic census of all INIs containing a `[Mission]` section beneath built-in `original/missions` and `original/campaigns`.
- Separate identification of campaign definitions, story events, prototypes, demos and tutorials.
- Enumeration of trigger actions/condition types, objective sections, waypoint macros, air-operation routes, side definitions and dynamic-generation slots.
- Targeted close reading of representative escape, submarine, convoy, carrier, amphibious, air-defense, logistics and changing-objective missions.
- Targeted managed-assembly inspection of triggers, objective loading, mission lifecycle, RNG references and time compression.
- Official developer updates, the developer-authored Task Force Mode guide, Unity player documentation, and primary prompt-optimization/self-play references.

**Not performed by the scenario audit:** game launch, mod installation, live automation, a headless test or a time-compression performance/accuracy benchmark. Static code establishes implementation paths, not measured runtime reliability. A later, separately authorized synthetic model probe made the API requests documented in the linked probe report; no game data was used.

The census parser is an analysis helper, not a fully validated Sea Power INI loader or scenario converter. Counts describe authored files/actions, not how often actions occur during play. Variants/campaign copies are separate files and are not independent scenario families.

### Corpus counts

| Group | Mission-definition files |
|---|---:|
| All files with `[Mission]`, including prototypes/demos/tutorials | 123 |
| Main analysis set after excluding demos, both tutorial groups and two prototype campaign folders | **95** |
| Standalone/intro/legacy/campaign-scenario files in that set | 50 |
| Pacific Strike campaign missions | 14 |
| British South Atlantic campaign missions | 13 |
| Argentine South Atlantic campaign missions | 13 |
| Strike Group Molniya campaign missions | 5 |

The 95-file analysis set contains **1,043 trigger sections**; 94 files have triggers. **89 files have an explicit objective section, but none has objective sections for both opposing sides.** Eighty-eight use `Taskforce1_Objectives`; one uses `Taskforce2_Objectives`. This does not imply the player always controls Taskforce1.

Other findings in that analysis set:

| Authored feature | Files containing it | Occurrences where useful |
|---|---:|---:|
| Trigger-driven route replacement | 25 | 91 `Action_UnitWaypoints` keys |
| Formation disband/reform actions | 13 | — |
| Unit enable/disable actions | 24 | 80 keys |
| Objective unhide/cancel actions | 42 | — |
| Objective unhide specifically | 13 | 14 keys |
| Campaign/event variable set/add | 28 | — |
| Side transfer | 9 | 11 keys |
| Scripted contact reveal | 18 | 23 keys |
| Trigger-launched airstrikes | 4 | 4 keys |
| Dynamic-generation unit fields | 27 | — |
| Waypoint attack macros | 37 | 225 macros |
| Waypoint loops | 39 | — |
| Scheduled air-operation route sections | 9 | — |
| Explicit modern side definitions | 35 | — |
| Loaded native JS module declarations in `[Scripts]` | **0** | — |

Thus the important built-in scripting surface is primarily **INI triggers, waypoint commands, scheduled air operations and native controllers**, not arbitrary JavaScript mission programs.

The six files in this set without explicit objective sections include Dong Hoi, Gauntlet, the three Hormuz variants and the red Strawberries scenario. Player messages/briefing and trigger conditions still matter there; an empty objective list does not mean there is no mission.

## 3. Representative missions and architectural consequences

Paths below are relative to `Sea Power_Data/StreamingAssets/original/`.

| Example | Evidence | Consequence for generality |
|---|---|---|
| `missions/NATO/Better Part of Valor 1988.ini` | Escape area, survival and evasion objectives; different overt/stealth outcome triggers | Reward mission fulfillment, not just kills. Preserve legitimate merchant intelligence and terminal rules. |
| `missions/NATO/Sub Duel Denmark Strait 1985.ini` | Destroy a specified opponent while preserving the player's submarine | A useful initial constrained test; not evidence of broad surface/air competence. |
| `campaigns/pacific-strike-task-force/missions/03B Holding the Lombok Strait.ini` | At 1,200 seconds, a message/intel update and `Action_ObjectivesUnHide=DestroyEnemySub` | Observe actual runtime objective/intel events; do not assume the initial briefing is immutable or reveal future events at time zero. |
| `missions/NATO/Armilla Patrol 1980.ini` | Taskforce3 relations change; a damaged merchant can transfer to the player's side | Relations, ownership, information sharing and controllable-asset lists must update during play. |
| `campaigns/south-atlantic-1982-uk/missions/uk/UK01 Operation Paraquet.ini` | Helicopter/ship landing alternatives, troop delivery, optional submarine objective, variables and a timer | Generic transport/delivery and area-entry skills are needed. Do not remove the triggers that implement landing success. |
| `campaigns/south-atlantic-1982-argentina/missions/AR02 First Blows.ini` | Trigger8 combines withdrawal waypoints, objective completion/unhide, trigger state changes and a recovery timer | Preserve the full authored behavior; evaluate the player commander's response to the recovery-objective transition. |
| `campaigns/south-atlantic-1982-uk/missions/uk/UK07 San Carlos Water Pt2.ini` | **96 triggers**: timed aircraft releases, losses and lift-accounting variables, attack-route rewrites, recovery/despawn handling | An authored defense/endurance benchmark. Keep its waves and accounting unchanged and keep future release schedules out of policy inputs. |
| `missions/Campaign Scenarios/South Atlantic 1982/Operation Blackbuck 1.ini` | Runway task plus bomber/tanker recovery, with twelve supporting tankers described by the release notes | Not every mission is an adversarial duel. Logistics, refueling and recovery need solo task-performance benchmarks. |
| Pacific Strike generated missions | Dynamic roster slots, replaced player hulls, persistent tags, campaign-generated launch copies | Bind objectives/roles to resolved runtime assets, not fixed unit types or source-file indexes. |

### A concrete mixed-trigger trap

In **AR02 First Blows**, Trigger8 reacts to the first sinking in the British bombardment group. It:

- Marks the `drive` objective complete.
- Reveals `recover`.
- Rewrites surviving British ships' routes to withdraw.
- Changes enabled triggers and starts a five-minute deadline leading to victory.

These actions illustrate why the native environment must remain unchanged during evaluation. We observe the objective transition and continue playing the player role; we do not redesign the enemy's withdrawal or the victory timer. Building a converter or interpreting which enemy script effects to replace is **not part of this plan**.

## 4. Environment contract: native scenarios are fixed benchmarks

Preserve the authored opponent, routes, triggers, reinforcement schedules, relationships, objective rules, deadlines and campaign accounting. The commander receives the player role's legitimate inputs and chooses actions available to that role.

The harness may automate observation, explicit native player commands, pause/advance, result collection, safe reset and presentation. It must not grant free resources, bypass game contact/reaction requirements, edit enemy plans or alter success conditions to improve a candidate's score.

Where a native scenario itself changes a player's assignment, treat that as part of the authored environment and log the interaction. Do not silently suppress it. If an environment issue or unsupported mechanic prevents a meaningful test, report the limitation or select another benchmark; do not repair the score by changing the mission.

Scenario-specific factual episode data—briefing text, authorized goal/area references, a frozen campaign-mission launch state and expected terminal conditions—is allowed. Scenario-specific tactical code, walkthroughs or hidden future-event knowledge in the policy are not. Separate observer/evaluator metadata from policy-visible facts.

## 5. Generic mission ingestion and changing objectives

### Runtime mission contract

The commander's authoritative inputs should include:

```text
Side identity and current relationships
Current authorized objectives/directives and their version
Objective state: active / hidden / completed / failed / canceled / superseded
Known locations/areas, referenced assets and temporal conditions
Eligible available units, equipment and attached native controllers
Current legitimate intelligence and observations
Resource, recovery and higher-command restrictions
```

Natural-language objectives/directives remain the source of tactical intent. Structured IDs, areas, timestamps and status fields ground that intent and let generic code execute and evaluate it. They are scenario data, not scenario-specific tactics.

### Important native objective semantics

Static inspection confirms:

- `SceneCreator` clears the runtime objective list and loads **`PlayerSideName + "_Objectives"`**, not a complete objective registry for all sides.
- Objective strings such as `Complete` and `Fail` configure **mission-end defaults**. They are not equivalent to `Completed` and `Failed`, which represent current states.
- Hidden, canceled, main and score fields are explicit.
- `Trigger.ApplyObjectiveActions` changes objective states; some changes are direct field writes, so property notifications alone will miss them.
- `Trigger.TryActionTrigger` also changes variables, relationships, units, routes, messages, timers and victory state in a large combined method.

For the current player-side evaluation, use the native player objective list and maintain a versioned mirror of current goals/directives. Observe relevant native events and reconcile state periodically; some direct field writes will not emit property notifications. A general registry of opposing objectives is not needed.

### Legitimate objective updates

When a relevant event occurs:

1. Apply the mission director's authoritative world/rule effects.
2. Emit a typed, side-scoped event with source, effective time and visibility.
3. Resolve any authorized natural-language directive update against actual assets/areas.
4. Increment the objective/directive version.
5. Invalidate affected plans and pending answers, not every unrelated assignment.
6. Evaluate new options in parallel and coordinate execution.

Do not treat every message as a new order. Distinguish orders, intelligence, narrative flavor and debrief content. Use explicit semantics when available; use setup/event-time generative interpretation only where necessary and validated. Decision-1 can classify/assess supplied alternatives, but it does not generate an arbitrary objective contract.

The commander may reprioritize how to satisfy authorized objectives. It must not rewrite mandatory objectives or declare success merely because a different task became easier.

### Hidden-information boundary

An offline importer can inspect full files to construct the environment, but each commander receives only its own briefing, released directives/intel and legitimate observations. Do not send future waves, hidden targets, unreleased objectives, trigger thresholds or campaign branches to an episode policy unless the scenario deliberately makes them known.

When translating a condition such as "destroy this specified known installation," it is legitimate to ground the authorized target. It is not legitimate to reveal every secret opponent referenced by unrelated trigger conditions.

### Why missing enemy objectives are not a current blocker

The corpus supplies one authored player role per mission, which is exactly the role being evaluated. No enemy-objective inference, antagonist-brief generator or inversion of player victory conditions is required. Later new scenarios will provide the adversary's directives explicitly at design time.

## 6. Required reusable task families

Expose capability-aware native primitives and reusable helper skills that Terra can compose into executable multi-step behaviors. The families below guide native capability coverage, **not a closed catalog of complete tactics or a requirement to implement every family first**. Terra may generate new sequencing/conditions/coordination; it cannot invent a missing native operation or bypass authority/information limits.

| Family | Typical requirements |
|---|---|
| Transit / escape / withdrawal | Reach a named area, survive, respect routes/ROE, recover or leave the play area |
| Protect / screen / escort | Moving objectives, relative stations, threat assessment, temporary detachments |
| Investigate / identify / shadow / search | Uncertain contacts, lost-contact memory, bounded routes and search policies |
| Authorized engagement / interdiction | Known targets or areas, role/resource checks, bounded pursuit, native execution |
| Air tasking | Preparation, launch, CAP/AEW/recon/strike allocation, controller ownership, recovery |
| ASW | Sensors, aircraft/ship/submarine specialization, contact prosecution without defeating native local autonomy |
| Logistics / endurance | Fuel, tanker compatibility, rendezvous/refuel, home base/recovery constraints |
| Transport / delivery / rescue | Eligible cargo/carriers, embarkation/delivery semantics, area/quantity/deadline checks |
| Dynamic command events | New units, ownership transfers, changed relations, new/canceled objectives and aborts |

The action vocabulary is generic. An instruction like "land the special forces" still requires a real supported delivery action and an authorized destination; natural-language flexibility cannot create a missing game mechanic or make a disconnected controller work.

Capability discovery should drive candidate construction. Unavailable skills are reported, not silently replaced with irrelevant attack orders.

## 7. Why player-role automation is the best first stage

Advantages:

- The scenario already supplies a player-facing briefing, objectives, legitimate messages and victory conditions.
- The original opponent is a stable baseline, avoiding simultaneous changes to both policy and scenario semantics.
- Player doctrine settings and player command paths are generally easier to validate than enemy-policy extensions.
- Failures reveal missing generic skills—fuel planning, identification, formation control, recovery—not just weaknesses in a tiny custom duel.
- Baseline command demonstrations can be recorded from normal play or reviewed runs without granting omniscience.

Cautions:

- Player aircraft AI-state execution depends on the game's player aircraft option in the inspected build. Enabling or wrapping a needed behavior is a recorded harness intervention, not an invisible improvement.
- Player/native policy privileges differ from enemy ones. Success as a player proves player-role competence, not automatically enemy-role parity.
- Human UI controls are not all safe automation entry points: some attack paths read current keyboard modifiers/selected ammunition. Use explicit native task parameters.
- Some player scripted orders/convoy routes are essential setup or logistics. Do not erase every initial route indiscriminately.
- Tutorials and heavily guided missions contain instructional assumptions; useful for smoke tests, not representative aggregate win-rate benchmarks.

**Learning here means optimizing the surrounding prompts, policies and harness.** It does not imply training Microsoft-Decision-1's weights. No official Decision-1 weight-download/fine-tuning path has been established in the research so far.

## 8. Capability evaluation architecture

```text
Unchanged native scenario / scripted opponent / mission rules
                         ↕
              Player-side observation and command adapter
                         ↕
              One hierarchical commander + generic task harness
              Terra theater: per-group described executable programs
              Theater memory + persistent group/program commitments
              Logical Decision-1 per group: select/continue/escalate
              Controlled program runtime -> one native-admission owner
                         ↓
              Outcome and failure traces
                         ↓
              Offline prompt/harness optimizer
                         ↓
              New version tested in separate runs
```

Only one model-driven theater command structure participates in an episode; it contains the logical group commanders. Candidate and incumbent versions play the same player role in separate comparable runs against the original scenario opponent. Compatible group judgments may share a deployment/batch without sharing mutable execution state. This is not opposing model commanders or self-play.

The primary question is **whether this hierarchy supports a defined task profile with a reasonable generic runtime/API**. Diagnose Terra strategy/program/description errors, group selection/escalation errors, missing native primitives, runtime/lifecycle/resource defects and native failures separately. Freeze both providers/prompts, reasoning effort, theater/group memory, option/program/helper versions, actual selected executions, cadence/escalation semantics, budgets and native profile. A valid JSON envelope, compilable program or Running task is not effect/satisfaction/mission success. Attribute generated code, authored helpers, Decision-1 selection, host lifecycle and native execution; use targeted comparisons, not an exhaustive campaign.

Use ablations where helpful: the same observations/candidates/executor with a simple deterministic selector versus the model; prompt variants with a fixed harness; and harness variants with a fixed model/prompt. Freeze interfaces, evaluator and privileges for each comparison. An indefinitely expanding hand-coded tactical policy that renders the model irrelevant is not evidence of model capability.

## 9. Reasonable compression: a verified 10× boundary

The installed `config.ini` allows a maximum of **100×**, but this is not a fidelity recommendation.

Audited `GameTime` code establishes:

- A static **`_physicsTimeScaleCap = 10`**.
- `IsPhysicsApproximationEnabled()` returns true when requested compression exceeds that cap.
- Unity's time scale is capped while game time and fixed-step treatment are adjusted above the cap.
- Native vessel/submarine/compartment methods query the approximation flag.
- `SetAdaptiveFixedDeltaTime` selects a different physics timestep when measured frame rate crosses thresholds (approximately 30/40 FPS).
- Radio sequences can force normal time; message/modal and loading paths reference UI services.

Thus **20×/50×/100× is not simply identical 1× gameplay executed faster**. Even at or below 10×, different timing, load and RNG call order can affect outcomes.

Later/as-needed compression validation (not a prerequisite for the first useful1x hierarchy):

1. Establish correctness at **1×** in small representative engagements.
2. Test **5×** only when useful for the selected supported workload.
3. Validate **10×** for the selected supported workload before claiming its outcomes/fidelity; broaden task families only as supported. A300-simulation-second planning interval is30 wall seconds at achieved10x, not a runtime acceptance result.
4. Treat higher compression as a separate approximate test tier until its biases are measured. Never promote a policy solely because it wins at 100×.

Measure achieved **simulation-seconds per wall-second**, not only the UI's requested factor. Fix graphics/settings/time mode per comparison and record timestep adaptation, slowdowns and radio-forced changes.

### Two execution modes

**A. Accelerated checkpoint mode for policy experiments**

- Advance at a validated rate to a scheduled decision point or relevant event boundary.
- Pause at a safe update boundary and capture the player-side observation.
- Evaluate the commander's atomic questions in parallel within a shared-state batch or measured bounded partitions.
- Validate and apply the player's command set before advancing.
- During native execution, keep immediate reactions local. Significant events can end a decision interval early.
- Use a fixed decision schedule/budget across compared versions; the original opponent executes normally during simulation advancement.

This removes network latency as an experimental confound. It is not proof of live asynchronous playability. The actual pause/control transport must be tested: `Trigger.CheckTrigger` skips work while paused, so external reasoning/command intake cannot depend on paused trigger ticks.

**B. Live asynchronous mode for deployment validation**

- The game continues while decisions are in flight.
- Expire stale answers and use local/native fallback.
- Measure real latency, event responsiveness and command reliability under 1×/5×/10×.

Use both. Checkpoint-only optimization can overestimate performance if the live game has no equivalent thinking pauses.

Wall-time model:

```text
episode wall time ≈ simulated duration / achieved acceleration
                  + decision checkpoint waits
                  + loading/reset/recording overhead
```

For illustration only, a two-hour simulated mission at an achieved 10× has a 12-minute simulation component before model waits/loading. Full-match evaluation is expensive enough to favor sample-efficient prompt search and checkpointed subtask tests over large-scale RL.

## 10. Reset, reproducibility, scoring and unattended operation

### Episode initialization

Use an immutable episode manifest containing:

- Game/assembly/mod hashes and configuration.
- Source mission family and resolved generated-launch artifact hash.
- Campaign-state snapshot, deployed forces, stores, proficiency and difficulty.
- Player briefing, authorized objective/event specification and evaluation mode.
- Initial world/randomization settings, known RNG seeds/states where accessible.
- Theater/group provider and prompt versions, reasoning effort, memory/compaction, generated option/program/helper versions and provenance, selected execution identities, runtime/API profile, context/input/output budgets, routine review/group escalation semantics and bounded shared request scheduling.
- Compression mode, decision cadence, timeout and terminal rules.

Dynamic generation can use a separate `System.Random` seeded by `BuildSeed`; campaign mission generation also resolves player slots/rosters. Seed or freeze **generation before launch**, not just the combat RNG afterward. Preserve actual resolved content for paired comparisons, and also test new generations for generalization.

### RNG and saves

The multiplayer reference seeds `Globals._rnd`, AI RNG and Unity RNG, but its own comment says matching seeds does not eliminate drift because calls occur at different times. Do not promise bit-exact determinism.

Native save/load covers units, sensors, decks, triggers, objectives and some task/controller state, but it does not establish a complete serializable simulator snapshot. Some controller state persistence is incomplete. Start with fresh-process/clean-start comparisons; validate save-based checkpoints before using them as counterfactual branches. A cinematic Rolling Replay is not an authoritative simulation restore mechanism.

### Native reset/lifecycle evidence

`MissionManager.UnloadMissionAndReload`, `DoUnload`, `DoLoad`, `SceneCreator.LoadMission`, and `Session` provide implementation leads for automated episode lifecycle. Loading and trigger code reference UI objects, load screens and modal windows. A robust runner must explicitly handle intro/notification/outro messages, stalls, load failures and result collection.

Do not globally suppress messages or all window commands. Preserve their order/intel payloads and any outcome-relevant choices/callbacks while replacing presentation with a runner-controlled interface. Radio sequences and prepare-launch-on-resume behavior also need explicit handling.

### Scoring

- Prefer authoritative mission objective/terminal outcomes and scenario deadlines, supplemented by independently logged losses, mission assets preserved, resource expenditure, recovery and directive adherence.
- Keep referee truth separate from commander observations. The evaluator can inspect hidden truth after the fact; the policy cannot.
- Avoid a universal "maximize enemy kills" reward: escape, protection, restraint, delivery and refueling missions demonstrate why it fails.
- Record a vector of outcomes before choosing an aggregate metric. Use task-family evaluation schemas and scenario-specific goal parameters, not bespoke tactical code.
- Add simulation/wall-time limits and inconclusive/error outcomes. Some files set victory without immediate end, and some tasks otherwise have no natural short finish.
- Keep native rules unchanged. New scenarios authored after the capability gate form a separate deployment/test set, not retroactively altered training benchmarks.

### Unattended runner

Implement a watchdog, episode state machine, local run directory, output quotas and budget caps. Restart cleanly after crashes/stalls. Isolate campaign saves and Steam Cloud-visible user state; never overwrite the user's ongoing campaign. Pause/stop on unexpected human-required modal or unsupported input rather than silently choose an ending.

No Sea Power-specific headless batch runner was verified. Unity supports `-batchmode`/`-nographics`, but that does not prove this game's UI, embedded-browser scripting, terrain/sensor services and plugins work without graphics. Begin with a normal windowed instance and low presentation overhead; test headless only after the runner works. Multiple simultaneous instances, separate profiles/prefixes and Steam behavior require their own validation; do not count on dozens of local workers.

## 11. Automated improvement loop

### What to optimize first

- Atomic question wording and rubrics.
- Candidate descriptions, pruning budgets and task-family selection.
- Directive-to-policy interpretation prompts, with regression cases.
- Spatial/context summaries and memory retention.
- Thresholds, commitment periods, batching and event-trigger policies.
- Generic planning/coordination configuration and native-task wrappers.

Keep the game mechanics, observation access rules, evaluator, mandatory directives, permissions and resource availability fixed during a comparison. The optimizer must not make itself stronger by revealing hidden contacts, changing victory conditions or deleting difficult objectives.

A practical loop:

```text
Versioned commander candidate
    ↓
Offline snapshot/schema/permission regression tests
    ↓
Short bounded task episodes against fixed opponents
    ↓
Full episodes on training scenarios/generations
    ↓
Trace-based failure diagnosis and proposed prompt/config changes
    ↓
Validation on held-out mission families against their original opponents
    ↓
Promote only if improvement and reliability criteria pass
```

The online reasoning planner is **not** this optional between-run optimizer. If automatic improvement is later useful and authorized, use a generative reflection model or coding agent between runs; Decision-1 does not generate its own revised prompts or explanations. GEPA is a candidate framework for textual optimization from rollout scores plus execution feedback, not a requirement for the first commander or evidence of expected gains.

Logs should distinguish perception errors, bad candidate generation, poor model judgments, allocation conflicts, native task rejection, engine/script interference and evaluator defects. Do not train prompts to compensate for a broken actuator or biased score.

Recorded snapshots are useful for cheap regression/ranking tests, but replaying a different decision against an old trace does not reveal the counterfactual game outcome. Important policy changes need actual new rollouts. Snapshot datasets should not pretend there is one objectively correct action when several actions are reasonable.

### Harness code changes

Allow automated configuration/prompt search within explicit bounds first. For code-level harness improvements, use isolated candidate builds, unit/contract tests, negative information-access tests, trace replay and small live runs before promotion. Preserve rollback and a known-good incumbent. Changes to trusted observation guards, scoring or game-writing privileges need separate review, not automatic promotion from the same win-rate metric they could manipulate.

This is **outer-loop prompt/program optimization**, not weight fine-tuning. Updating model weights is excluded from the plan.

## 12. Comparative evaluation and capability gate

For each comparison:

- Candidate and incumbent play the authored player role in separate runs against unchanged native opposition.
- Use paired resolved starting setups and repeat stochastic runs; matching seeds are not a guarantee of matching trajectories.
- Report objective completion, survival/recovery, directive adherence, command reliability, latency and cost by task family and starting setup.
- Keep an immutable test set of scenario **families**, not random near-duplicate files. Hold together red/blue versions, difficulty variants and campaign/standalone copies to avoid leakage.
- Do not let the optimizer see final test outcomes during search. Use separate training/validation data and reserve final tests for capability assessments.
- Validate forces, weather and released-objective changes within the original scenario's legitimate variations; record native generated-launch artifacts.
- Keep live-latency, information-access and objective-adherence regression suites as promotion gates.

Black Buck refueling/recovery is an endurance/coordination task, not a duel. Score it accordingly. Aggregate win rate alone is not a useful definition of commander competence.

Before tuning, define the supported task profile, acceptable error rates, evaluation budget and promotion criteria. After tuning, report a capability matrix: supported with evidence, unreliable, not yet tested, or blocked by a missing harness skill. If the model remains inadequate after bounded prompt/harness experiments, say so and evaluate an alternative model or narrower role rather than claiming success.

The gate for new AI-adversary scenarios is demonstrated performance on representative held-out tasks, reliable legal execution, no information leaks, acceptable live latency/cost and a clear statement of unsupported tasks. The exact numerical thresholds should be chosen from measured baselines and desired gameplay, not invented before any runs.

## 13. Revised development sequence and gates

**Current implementation order:** co-design #58 direct Terra group-command generation/60-simulation-second feedback loop and #60 controlled runtime/API on supported surface primitives; extend #57 native group execution. No Decision-1/option-generation dependency in phase1. Continue #12 grounding and needed #3/#6-#10/#33 boundaries, then #13/#16 outcomes and #17/#19 a declared Terra-only assessment. Introduce #59's group selectors/options afterward and compare against that baseline. Preserve useful provider/bridge WIP without freezing an assignments-only prototype as the final programmable interface. No full ASW/air library, skill catalog, optimizer, compression certification or campaign runner prerequisite. Sections A-E below describe broader evidence progression, not extra gates.

### A. Corpus/specification and task contracts

- Preserve the census and build a preflight report for each episode.
- Define side-scoped briefing/objective/event contracts and action/effect provenance.
- Select a curriculum spanning the task families above; record unsupported skills explicitly.

**Gate:** no future objectives/intel leaks; runtime statuses match native semantics; generated units bind correctly.

### B. Player-role autopilot and episode runner

- Start with a simple mission for integration, then run representative built-in missions through the same generic interface.
- Preserve the opponent and director; add load/start/pause/command/result/reset control.
- Establish fresh-start reproducibility and 1×/5× behavior before 10×.

**Gate:** unattended runs complete or terminate with explicit errors; outcomes come from the game/evaluator, not the model's self-assessment.

### C. Prompt/config improvement against fixed opponents

- Optimize generic behavior on training episodes.
- Use held-out families, generated force variations and checkpoint-vs-live comparisons.

**Gate:** gains survive repeated runs and held-out tests without privilege/scoring changes.

### D. Held-out capability assessment

- Freeze the candidate and harness, then evaluate on held-out mission families and starting states.
- Run task-level ablations and diagnose persistent limitations.
- Validate real-time behavior separately from paused-checkpoint performance.

**Gate:** publish the evidence-backed task capability matrix. Proceed only for tasks the model/harness can actually support; an honest negative or limited result is valid.

### E. New scenarios with the commander as adversary — after the capability gate

- Author new scenarios around demonstrated skills and explicit natural-language adversary objectives/directives.
- Integrate enemy-role command execution and test its differences from player-role execution.
- Preserve native low-level autonomy and provide clear task/resource/termination semantics from the outset.
- Playtest against a human player; do not convert native scenario scripts.

**Gate:** reliable and enjoyable adversary behavior without hidden-information advantages, constrained to the validated task profile.

### Explicitly deferred

Two-sided play, self-play and league infrastructure are a future follow-up only, with no current milestones or implementation prerequisites. Full campaign purchasing/deployment/economy automation and optional headless scale-out are also unnecessary to evaluate individual campaign-mission instances. See [FUTURE_FOLLOWUPS.md](FUTURE_FOLLOWUPS.md).

**Effort implication:** removing native-scenario conversion and opposing-commander infrastructure significantly reduces scope. A small player-autopilot/runner probe remains incremental; broad task support, reliable automated experiments and the capability assessment still need effort estimates after integration tests. Earlier estimates that included takeover/league work no longer apply to this plan.

## 14. Research references

### Installed primary evidence

- All mission definitions under `original/missions` and `original/campaigns`; specific examples listed above.
- The four principal campaign `campaign.ini` files and their generated-force/persistence configuration.
- `original/config.ini`: configured max compression 100.
- `Seapower-Scripts.dll`: `GameTime`, `SceneCreator.LoadObjectives` and the mission loader, `Trigger.CheckTrigger/TryActionTrigger/ApplyObjectiveActions`, `MissionManager`, `Session`, `SaveLoadManager`, `SideRelations`, `AIPlayer`, `DynamicUnitGeneration`.
- `original/documentation/Mission Editor. Triggers and conditions.docx`, as supplementary documentation, not a guarantee of current completeness.

Scratch census: `/tmp/opencode/seapower-native-ai/corpus/census.json`; summary and read-only analysis helper are alongside it. The helper recognizes named condition IDs as well as `Condition1`-style IDs; it is not suitable for editing game files.

### Online primary sources

1. Official November release: <https://www.microprose.com/news/sea-power/sea-power-s-largest-update-is-here-royal-navy-argentina-and-south-atlantic-1982>
2. Official October update (dynamic generation, routes, OODA and mission tools): <https://www.microprose.com/news/sea-power/sea-power-update-0-8-3-campaign-updates-new-command-tools-combat-overhauls>
3. Developer-authored Task Force Mode guide: <https://steamcommunity.com/sharedfiles/filedetails/?id=3756769210>
4. Multiplayer RNG integration reference and its determinism warning: <https://github.com/malfboi/SeaPowerMultiplayerMod/blob/8c429c540f2c873e5a2f40cb49528be8975a190f/src/Sync/RngSeeder.cs>
5. Unity 6 player command-line documentation (engine support, not verified Sea Power headless support): <https://docs.unity3d.com/6000.0/Documentation/Manual/PlayerCommandLineArguments.html>
6. GEPA framework and custom-system adapter: <https://gepa-ai.github.io/gepa/>
7. GEPA paper, accepted ICLR 2026: <https://arxiv.org/abs/2507.19457>
8. DSPy GEPA documentation: <https://dspy.ai/current/api/optimizers/GEPA/overview/>

Developer roadmap statements and framework benchmark claims are not treated as proof of implemented Sea Power runtime capability or expected improvement for this mod.
