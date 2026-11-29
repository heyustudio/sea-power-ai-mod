# Working on Sea Power Commander

## What we are building

The goal is one adaptable AI commander that can eventually play **against a human** in newly authored scenarios, with its own objectives. Today we evaluate it **as the player** in unchanged stock missions against their original opponents. Keep the mission, triggers and scoring intact. Improve the prompts, tools and native integration rather than tuning model weights or scripting a route for one named mission. Self-play and running multiple game engines are separate projects.

## Decisions that should survive a refactor

- The commander decides intent; Sea Power executes it. Prefer native routes, formation tasks and reactions over a second simulation or a bot operating the UI. Check the [player-role audit](research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md) before assuming an opponent’s automation also runs for player units.
- Share one side’s picture. Preserve what is estimated, stale or unknown. A native report can be useful without appearing on screen. Other sides’ private state, future scenario events, Tacview truth and evaluation labels belong outside model input unless an authored scenario explicitly grants the information.
- Keep one writer per unit, whole native formations under one commander, and deck launch authority with Theater. A handoff changes who may issue the next order. Let valid native work continue through handoffs and reviews, release only exact owned work, and reconcile uncertain receipts against a fresh observation before acting.
- Expose what a unit can actually do. Enforce side, ownership, fit, reference and native argument constraints at the execution boundary. Leave choices among valid operations to the commander under the mission’s rules. Keep inference and I/O outside Unity’s main thread; see [performance guidance](docs/PERFORMANCE.md) for runtime changes.
- Support one live companion–bridge revision. Bump it on both ends when the live contract changes incompatibly. Check it at connection and tell the player how to update a mismatch. Keep unit and runtime capability checks on the current bridge. Keep replay readers independent of the live revision: show recorded maps, timelines and transcripts where the data permits, and leave missing details unknown.

## Writing system prompts and tools

- **Put each fact where it is useful.** A role prompt says *who decides and when to act*. A tool description says *what the call does and how to use it*. The schema carries fields, types and bounds; reports carry changing facts. Prefer one clear statement to the same rule in four places.
- **Give the model an action.** Use short, positive instructions and exact field names: “Use the last battlefield report’s `snapshot_sequence` as `since`.” When a distinction matters, say where to verify it: “`radio_results` reports the hail outcome. Check the player plot for identification.” Drop a negative sentence if the rest already makes the boundary clear. Keep a prohibition when it prevents a consequential mistake.
- **Give each role its own job.** Share instructions only when they apply to both roles. Give a task commander one short objective and its binding limits; let it choose how to carry it out. Use messages between Theater and a task commander for a needed decision or changed commitment rather than restating the shared plot.
- **Keep routine reports small.** Show decision-relevant state and changes. Put profile-dependent estimates and supporting evidence behind explicit reads; preserve observation time. Coalesce wakes and advance the cursor only with a complete report. A review is not an order expiry.
- **Return what changes a decision.** Use commander-facing outcomes. Keep meaningful limits, uncertainty and unavailable states; leave engine distinctions internal when they lead to the same decision.
- **Match the unit of work.** Batch related reads against one observation. Bound the batch and return a result for each requested item, including unavailable ones.
- **Edit at the requested scale.** Preserve the owner’s wording and thresholds when asked for a surgical change. A request to review language calls for quoted findings and suggested edits; apply the choices the owner accepts. Avoid turning a wording change into a new host rule. Check the effective role/tool registration, including worker paths when relevant.

## Working agreements

- Keep the root README focused on setup and everyday use. Update it when a change affects what a player needs to know or do. Keep tuning values, implementation details and test results out of it. For other docs, revise the existing passage that serves the reader rather than appending a change summary or repeating it elsewhere.
- Optimize for playable progress in a private hobby project. Prefer the smallest coherent change, one check at the real boundary, and a focused regression for a real failure. Use [development checks](docs/DEVELOPMENT.md#checks-and-ci) proportionately. Review links, commands and diffs for docs-only work.
- Launching or modifying the game, deploying the bridge, changing Steam/Proton or saves, and calling live models require applicable authorization. Builds are not installs. Preserve user changes, saves, unrelated mods and frozen recordings. A launcher failure does not authorize closing the game. Keep credentials, game assets and private traces out of Git and model inputs; see [SECURITY.md](SECURITY.md).
- Use issues for open work and PRs for concrete changes. Merge or close only when requested. Separate model decisions, harness behavior and native execution in findings: an accepted order, observed effect and mission outcome are different evidence. Report what you verified offline versus in-game, and whether the user needs to install or restart anything.
