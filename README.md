# Sea Power Commander

A local companion for *Sea Power: Naval Combat in the Missile Age*. Let an AI commander play your side, play against it, or watch two AI commanders in one battle. Send instructions or review a recording. **Replays work without Sea Power or a model account.** Live play currently supports Linux with Steam and Proton.

## Start the companion

Install Node.js **22.19 or later** and npm. From the repository root:

```sh
npm ci
npm start
```

Open the local URL printed in the terminal (normally <http://127.0.0.1:34731/>). To try a replay, choose **Replays → Import recording** and select a `.jsonl` bridge trace, a Tacview `.acmi`, `.zip` or `.gz`, or both. **Snapshot** shows the player-side picture; **Tacview** shows the recorder’s perspective.

## Connect the game (one-time setup)

1. **Exit Sea Power.** You’ll need Sea Power **0.9.3 / build 261116**, the **.NET 10 SDK**, and `curl`. Extract [`BepInEx_win_x64_5.4.23.6.zip`](https://github.com/BepInEx/BepInEx/releases/tag/v5.4.23.6) into `.tools/bepinex-5.4.23.6` in this checkout, **outside** the game directory. `winhttp.dll` and `BepInEx/core` should be directly inside that folder.
2. **Build and install the bridge.** In a terminal at the repository root, adjust the game path if Steam uses a different library:

   ```sh
   export SEA_POWER_GAME_DIR="$HOME/.local/share/Steam/steamapps/common/Sea Power"
   export COMPANION_BEPINEX="$PWD/.tools/bepinex-5.4.23.6"
   dotnet build adapter/SeaPowerAi.PlayerBridge/SeaPowerAi.PlayerBridge.csproj -c Release \
     -p:GameDir="$SEA_POWER_GAME_DIR" -p:BepInExDir="$COMPANION_BEPINEX/BepInEx/core"
   npm run bridge -- install --live
   npm run -s bridge -- steam-options
   ```

3. **Set the Steam launch option.** Copy the line printed by `steam-options` into **Steam → Sea Power → Properties → General → Launch Options**. Replace any earlier companion loader option; keep unrelated options. If you use a custom `COMPANION_PORT`, use the same value for `steam-options` and the host.
4. **For AI play**, run `npm run copilot:login` in your own terminal and complete GitHub Copilot device sign-in. Only the player commander is enabled by default. To start without AI, turn **Enable commander for my side** off in Live before launching.

## Play and review

With Sea Power closed, open **Live**, choose a stock scenario, and select **Launch selected scenario**. Use **Open game menu** if you prefer to choose the mission in-game. For a custom Steam library, start the companion with `SEA_POWER_GAME_DIR` set.

Turn on **AI opposing side** in the scenario picker to see stock missions with prepared opposing orders. Disable **Enable commander for my side** to play against the AI, or leave it on to watch both commanders. No opposing orders need to be typed for these missions. The normal stock list is unchanged when the filter is off, and Sea Power still decides the result.

In Live, select **Player view** or **Opposing view** to see that side's map and message its Theater. The opposing commander does not inherit the player's objectives or warnings. For a custom mission such as [Northlight Passage](scenarios/README.md), choose **Open game menu** and enter **Opposing orders** in Live before starting it in Sea Power.

Turn either commander off to suspend its turns without canceling orders already sent. Its attached map and recording continue, and re-enabling it reviews the current picture. Suspending the opponent does not hand its assignments back to the stock commander. Opposing orders are set per mission; enable the opponent before starting if it needs the opening trigger messages. If you have an older bridge, rebuild and reinstall it before using the opposing mode.

The companion can warn a ship’s commander about land ahead and help plan coastal detours. It does not automatically steer or stop the ship. Keep watch when navigating close to shore, especially under time compression.

When AI is on, use **Message Theater** to send instructions to the lead commander. You can ask commanders to break off an attack with Cease Fire and keep aircraft on cover instead of recalling them. To switch scenarios, exit the mission and start another in Sea Power; the companion reconnects automatically. **Settings** saves role and model preferences for the next mission.

Open **Mission briefing** using the icon beside the title in Live or in a replay that contains a briefing. The Live feed follows new messages until you scroll up; scroll back to the bottom to resume.

The host keeps recording when you close the browser. Reopen the local URL to rejoin; use **Replays** to open saved matches from `.companion/matches/`. If Live shows **Reconnect**, the bridge is ready to reopen the link. If you launched the game before the companion, exit and relaunch it with the companion running.

### Watch in cinematic mode

Turn on **Live → Cinematic mode** to follow the player-side action. Switching the companion map to Opposing view does not change the in-game camera's perspective. With the player commander off, your unit selections take priority. Turn Cinematic mode off for full manual camera control, or toggle it in-game with **Ctrl+F11** (configurable in BepInEx).

## Manage the companion

**Update or remove:** With the game closed, run `npm run bridge -- remove --live` from the same checkout and data directory you used to install. For an update, rebuild and reinstall; for removal, also remove the companion’s Steam launch option. Keep `.companion/install.json` until removal completes. If setup reports a file collision, it found an existing loader or mod file; inspect it before changing anything. **⋯ → Stop** stops the companion without closing Sea Power.

**Optional GNOME shortcut:** Run `npm run build` and `npm run desktop:install`, then open **Sea Power Commander** from the app list.

[Developer guide](docs/DEVELOPMENT.md) · [Commander tools](docs/COMMANDER_TOOL_REVIEW.md) · [Research and live results](research/README.md)

## Credits

[Captain Hat by icon 54](https://thenounproject.com/browse/icons/term/captain-hat/), Noun Project, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); reframed and recolored for the app. [NTDS Icons attribution and license](companion/web/public/fonts/ntds/SOURCE.txt). This private hobby project has no public distribution license and is unaffiliated with Triassic Games or MicroProse.
