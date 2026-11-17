# Future follow-ups — outside the current evaluation plan

Actionable scope/status lives in [roadmap #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1). Two-sided play is retained only in [deferred issue #22](https://github.com/heyustudio/sea-power-ai-mod/issues/22), without an active milestone or implementation authorization.

Scope clarified: 16 November 2026. The current plan is [COMMANDER_EVALUATION_PLAN.md](COMMANDER_EVALUATION_PLAN.md): one commander plays the player role in unchanged native scenarios, prompts/harness are tuned without weight updates, capability is assessed, and only then new scenarios are designed with the commander as adversary.

## Two-sided play / self-play

**Deferred.** This is not a current phase, deliverable, architecture requirement, capability criterion or prerequisite for automated prompt/harness tuning.

If explicitly resumed later, investigate:

- Two isolated commander memories, observations, directives and model request contexts in one simulation.
- Fair execution/reaction budgets and player/enemy-role differences in native behavior.
- Explicit objectives for both sides, authoritative result collection and information-leak tests.
- Frozen opponent versions and league/cross-play evaluation only if useful after basic two-sided operation works.

Research lead retained for that future task: [AlphaStar league/self-play explanation](https://deepmind.google/blog/alphastar-mastering-the-real-time-strategy-game-starcraft-ii/). This does not imply a plan for weight training or large-scale RL.

## Other optional later work

- Whole-campaign force purchasing, deployment, repair/rearm and campaign navigation; individual campaign-mission instances suffice for current task evaluation.
- Running the game engine with rendering disabled and multiple simultaneous game workers, only if runtime compatibility and useful throughput are demonstrated. This is distinct from the commander's required independence from UI panels, selection and human input; that architectural requirement is not deferred.

## Not a follow-up objective

Native-scenario conversion and enemy-script takeover have been removed from the project objective. The later gameplay deliverable is **new scenarios authored for an AI adversary**, not retrofitting the built-in scenarios. Model weight updates are also excluded.
