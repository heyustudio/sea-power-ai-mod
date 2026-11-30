# Developer guide

For first-time setup and bridge installation, see the [user guide](../README.md). For design decisions and prompt/tool writing, see [AGENTS.md](../AGENTS.md).

## Where to work

| Question | Start here |
| --- | --- |
| How do observations reach a commander? | [Architecture](ARCHITECTURE.md), [player-side contact catalog](NATIVE_CONTACT_INFO.md) |
| How do I change a role or tool? | [Role prompts](../companion/host/commander-prompts.ts), [tool declarations](../companion/host/theater.ts), [tool reference](COMMANDER_TOOL_REVIEW.md) |
| What native operations have evidence? | [Action catalog](NATIVE_ACTIONS.md), [managed adapter](../adapter/README.md), [research](../research/README.md) |
| How do I audition cinematic shots without starting the game? | [Standalone 3D shot playground](../tools/shot-playground/README.md) — `npm run playground` |
| Where are the earlier experiments? | [MVP archive and historical documentation](../archive/mvp-python/README.md) |

Use a scoped [issue](https://github.com/heyustudio/sea-power-ai-mod/issues) for plans, findings and blockers. The [v2 companion epic](https://github.com/heyustudio/sea-power-ai-mod/issues/98) is closed; its comments record the implementation history.

## Staging the Windows Workshop item on Linux

Use the local game references for 0.9.3/build 261116 and the `BepInEx/core` folder from Keel’s clean-install BepInEx 5.4.23.2. Run `npm ci`; download the [official Node 24.22.3 Windows x64 ZIP](https://nodejs.org/dist/v24.22.3/node-v24.22.3-win-x64.zip) and keep it outside the checkout. The packager verifies its digest and stages a new directory without changing the game:

```sh
python3 workshop/package.py --game-dir "$SEA_POWER_GAME_DIR" --bepinex-dir "$BEPINEX_CORE" \
  --node-zip "$HOME/Downloads/node-v24.22.3-win-x64.zip" --output dist/workshop/SeaPowerCommander
```

Use a private local mod or friends-only subscriber test before public promotion. Stage exactly the generated folder for **Mods → Create Mod**, select its `preview.jpg`, use [the item description](../workshop/description.txt), tag it **Scripting**, and set Keel (`3835527459`) as the required item. Keep the prior Linux development host and its bridge installer separate from the Workshop install. The game-facing DLL is built locally and no proprietary references are included in the item.

## Starting an authorized live smoke test

With Sea Power closed, `GET /api/scenarios` lists stock scenario IDs and titles; `GET /api/scenarios/<id>` returns the opening briefing. Set `/api/play` and `/api/cinematic` with `PUT` and a JSON `{"enabled":false}` as appropriate, then send a same-origin `POST /api/scenarios/<id>/launch`. Use the companion's loopback address in the `Origin` header. HTTP `202` means Steam was asked to launch, not that the scenario loaded. Wait for a matching title and advancing observations on `/api/events` (or check `/api/status`). Do not reuse the game's private launch tickets or bypass the installed game's normal launch options. The companion never quits a running game to launch another mission.

## Checks and CI

From the repository root, install host dependencies with `npm ci`. For an individual host change run the affected test module, e.g. `node --experimental-strip-types --test companion/tests/contact-reports.test.ts`. At a companion checkpoint:

```sh
npm test
npm run build
```

For managed code or contract changes, with the .NET 10 SDK:

```sh
dotnet build SeaPowerAi.slnx -c Release
dotnet run --project adapter/SeaPowerAi.Experiment.Tests -c Release --no-build
```

These checks use authored fixtures and scripted providers. They require neither game binaries nor model credentials. Build the [live plugin](../README.md#connect-the-game-one-time-setup) separately when that boundary changes; a build never installs it. Use the optional installed-build metadata probe described in the [adapter guide](../adapter/README.md) when changing native bindings.

For new native orders, exercise successful application through the broker and validate the encoded completion receipt, as in the [flight-deck fixture](../adapter/SeaPowerAi.Experiment.Tests/NativeFlightDeckQueueChecks.cs). Use the broker's `OrderOutcome` for an immediate native request: a command-only completion acknowledges the call, and a later observation establishes its effect.

[CI](../.github/workflows/ci.yml) runs the offline checks on Ubuntu for qualifying `main` pushes; manual dispatch can add Windows. Docs-only changes need command, link and diff review. For runtime changes consult [performance](PERFORMANCE.md); live checks should answer a specific unresolved question and use the owner's authorization.
