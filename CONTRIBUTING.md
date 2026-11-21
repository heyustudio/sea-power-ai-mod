# Contributing

This is a private personal-gameplay project. Plans and acceptance criteria live in [issues](https://github.com/heyustudio/sea-power-ai-mod/issues); start there before expanding scope.

- Read [AGENTS.md](AGENTS.md) and [development instructions](docs/DEVELOPMENT.md).
- Run `npm test` and `npm run build` at companion integration checkpoints. For adapter or contract changes, run the game-free .NET build and relevant checks in the [development guide](docs/DEVELOPMENT.md#checks-and-ci).
- Cover Linux/Proton development and future native Windows compatibility. State what was actually tested versus inferred.
- Runtime changes require bounded-work/performance consideration; provide measurements or explain which performance issue is blocking them.
- Do not commit credentials, game DLLs/assets, mission copies, saves or raw private experiment traces.
- No network/model/game calls in ordinary unit tests or CI. Billable/native testing needs explicit permission.
- Preserve benchmark splits and frozen artifacts; distinguish authored snapshots from real game observations/outcomes.
- Link the issue in a focused PR. Do not implement native-scenario conversion or two-sided play as incidental prerequisites.

No public distribution license is selected. Review ownership/licensing before copying third-party mod code or preparing releases.
