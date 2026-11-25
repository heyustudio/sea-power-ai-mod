# Sea Power Commander

A local companion for *Sea Power: Naval Combat in the Missile Age*. Watch an AI commander play the player side of a stock mission, send it instructions, or review a recording. **Replays work without Sea Power or a model account.** Live play currently supports Linux with Steam and Proton.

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
4. **For AI play**, run `npm run copilot:login` in your own terminal and complete GitHub Copilot device sign-in. AI Commander defaults to on. To start without AI, turn **Enable commander for my side** off in Live before launching.

## Play and review

With Sea Power closed, open **Live**, choose a stock scenario, and select **Launch selected scenario**. Use **Open game menu** if you prefer to choose the mission in-game. For a custom Steam library, start the companion with `SEA_POWER_GAME_DIR` set.

During play, use the **AI Commander** switch in Live at any time. With AI off, the live map and recording continue, but commanders stop taking turns and **Message Theater** is unavailable. Turning AI off does not cancel orders already sent to Sea Power. Turn it back on to review the current situation without restarting the mission.

The companion can warn a ship’s commander about land ahead and help plan coastal detours. It does not automatically steer or stop the ship. Keep watch when navigating close to shore, especially under time compression.

When AI is on, use **Message Theater** to send instructions to the lead commander. You can ask commanders to break off an attack with Cease Fire and keep aircraft on cover instead of recalling them. To switch scenarios, exit the mission and start another in Sea Power; the companion reconnects automatically. **Settings** saves role and model preferences for the next mission.

Open **Mission briefing** using the icon beside the title in Live or in a replay that contains a briefing. The Live feed follows new messages until you scroll up; scroll back to the bottom to resume.

The host keeps recording when you close the browser. Reopen the local URL to rejoin; use **Replays** to open saved matches from `.companion/matches/`. If Live shows **Reconnect**, the bridge is ready to reopen the link. If you launched the game before the companion, exit and relaunch it with the companion running.

### Watch in cinematic mode

Turn on **Live → Cinematic mode** to let the camera follow the action, including units that receive an **Under fire!** alert. With the AI commander off, your unit selections take priority: the director waits 30 seconds after you select a unit before switching again. The companion remembers this setting. Turn it off for full manual camera control, or toggle it in-game with **Ctrl+F11** (configurable in BepInEx).

## Manage the companion

**Update or remove:** With the game closed, run `npm run bridge -- remove --live` from the same checkout and data directory you used to install. For an update, rebuild and reinstall; for removal, also remove the companion’s Steam launch option. Keep `.companion/install.json` until removal completes. If setup reports a file collision, it found an existing loader or mod file; inspect it before changing anything. **⋯ → Stop** stops the companion without closing Sea Power.

**Optional GNOME shortcut:** Run `npm run build` and `npm run desktop:install`, then open **Sea Power Commander** from the app list.

[Developer guide](docs/DEVELOPMENT.md) · [Commander tools](docs/COMMANDER_TOOL_REVIEW.md) · [Research and live results](research/README.md)

## Credits

[Captain Hat by icon 54](https://thenounproject.com/browse/icons/term/captain-hat/), Noun Project, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); reframed and recolored for the app. [NTDS Icons attribution and license](companion/web/public/fonts/ntds/SOURCE.txt). This private hobby project has no public distribution license and is unaffiliated with Triassic Games or MicroProse.
