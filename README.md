# Sea Power Commander

A local companion for *Sea Power: Naval Combat in the Missile Age*. Let an AI commander play your side, play against it, or watch two AI commanders in one battle. Send instructions or review a recording. Replays do not require a model account.

## Play on Windows (Workshop build)

1. Subscribe to [Sea Power Commander](https://steamcommunity.com/sharedfiles/filedetails/?id=3848399147) (currently a friends-only beta) and [R.A.T.S. Keel](https://steamcommunity.com/sharedfiles/filedetails/?id=3835527459). Complete [Keel’s one-time Windows setup](https://github.com/SEARATS/RatsSeaPowerKeel/blob/v0.8.0/docs/install.md), enable both items in Sea Power’s Mods menu, and restart. Commander includes its Windows runtime and browser UI. No other installer or launch options are needed.
2. In the main menu choose **Commander → Configure providers & profiles…** for model setup. AI sends its side’s reports and your instructions to the provider you select; hosted providers may charge for use. You can record or use the camera without connecting a model.
3. Before starting a mission, open **Commander** and turn on **Enable Commander**. With it off there is no Commander snapshot capture or recording. Choose **Player AI**, **Opponent AI**, **Cinematic camera** or **Save snapshots** independently. Opposing orders are optional. Choose a saved profile or Lite mode for either side. At the opening briefing, review the choices and press **Play** yourself.
4. Open **Commander** from the pause menu to change the AI or camera during play. Suspending AI leaves existing orders in place. **Open Replays** opens the local library in your browser and also works with capture off. Closing the tab leaves the host running; exiting the game stops it. Settings and recordings are stored under `%LOCALAPPDATA%\Sea Power Commander`, outside the Workshop item. To remove the mod, disable it, exit and unsubscribe; keep Keel if other mods use it.

## Start the companion from source (Linux/Proton development)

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
4. **For AI play**, open **Commanders → Providers** and sign in to GitHub Copilot or configure another provider from Pi’s catalog. Existing Copilot sign-ins work, including `npm run copilot:login`. For providers that need endpoint or cloud settings, set [Pi’s environment variables](https://www.npmjs.com/package/@earendil-works/pi-ai/v/1.6.0#environment-variables) before starting the companion. **Test model** runs an optional live tool check. Only **Player commanders** is on by default; turn it off before launch to command your side yourself.

## Play and review

With Sea Power closed, open **Play**, choose a stock scenario, and select **Launch scenario**. Use **Open game menu** if you prefer to choose the mission in-game. For a custom Steam library, start the companion with `SEA_POWER_GAME_DIR` set.

Press **Play** on the opening briefing when ready, regardless of which commanders are enabled. With **Player commanders** on, later informational mission popups can still be acknowledged automatically after 30 seconds. Manual pauses and menus stay under your control.

For unattended runs, turn on **⋯ → Auto-exit on completion** in the companion header. After victory or defeat, Sea Power finishes the debrief and quits; the companion stays running and the recording is available in **Replays**. The setting is remembered and works with the browser tab closed. It’s off by default, so you can normally choose **Continue** to keep playing and recording the same match.

Turn on **Opponent commanders** in the scenario picker to play against the AI, or enable both sides to watch them play. An exact match to a prepared stock mission supplies its opposing orders. Otherwise the opponent uses its own picture, existing assignments, and messages released to its side. Sea Power decides the result.

In **Play**, select **Player** or **Opponent** to see that side's map and message its Theater. The opposing commander does not inherit the player's objectives or warnings. For a custom mission such as [Northlight Passage](scenarios/README.md), choose **Open game menu**; you may enter opposing orders before starting the mission in Sea Power.

Turn either commander off to suspend its turns without canceling orders already sent. Its attached map and recording continue, and re-enabling it reviews the current picture. Suspending the opponent does not hand its assignments back to the stock commander. Opposing orders are set per mission; enable the opponent before starting if it needs the opening trigger messages.

Within about 20 nautical miles of a charted coast, the companion checks a moving surface ship’s actual course for land 10 nautical miles ahead and can warn its commander. It does not automatically steer or stop the ship. The chart can miss small islands; keep watch near shore, especially under time compression. Commanders can request terrain detail and submit waypoints anywhere.

Task commanders get contact notices for tracks in their plans and for hostile contacts relevant to their assigned units. A relevance notice includes the plot facts and the visual or encyclopedia range evidence behind it. Other contacts remain on the shared plot for scheduled reviews.

When AI is on, type an order at the bottom of **Play** to message Theater. An idle Theater receives it immediately; a busy Theater receives it after its current tool round. To revise one of your pending messages, select it in the composer before sending the replacement. **Placed** means the message reached the conversation.

You can ask commanders to break off an attack with Cease Fire and keep aircraft on cover instead of recalling them. To switch scenarios, exit the mission and start another in Sea Power; the companion reconnects automatically.

In **Commanders**, open **Profiles** or select **Change profile** on either side. Pick a profile on the left, or select **New profile**. Edit Theater and Task settings on the right. Each role lists your configured providers; choose **Add providers…** to set up another without leaving your draft. Select **Use for player**, **Use for opponent**, or both, then **Apply** for the next mission. Opening from a side preselects it. **Save as copy** keeps the original profile. A mission keeps its original settings when you reconnect.

**Lite mode** uses only the profile’s Theater commander, with batched game updates and the full immediate-order, waypoint and flight-deck tools. Set **Lite** on each side’s card for the next mission. The Play switches still decide which sides are enabled. Lite uses the scenario description and in-game orders and updates, skipping the player’s XML briefing pane.

Lite works with hosted providers too. To use a local model, choose **Add endpoint URL** in the Lite banner or **Providers**. Enter the OpenAI-compatible API base URL on this computer or another inference machine, an optional API key, and the per-request context window configured on the server. Save to load its model list, then select the endpoint and a tool-capable model in the Theater profile. **Test model** checks a tool round trip without sending mission data.

Play and Replays show messages inline and group consecutive game events and tool calls into expandable activity summaries. In Play, expand or collapse the latest activity summary to set how new summaries open. Use **Show more** to read long messages. In Replays, select a message timestamp or an individual activity record to seek and inspect it. The live feed follows new messages until you scroll up; scroll back to the bottom to resume. It shows when a commander is waiting on its model and when it recovers. Existing game orders continue; after a timeout the commander reviews the latest picture automatically. In a replay, open **⋯** beside the feed tabs to view the recorded briefing, go to the playhead, or attach Tacview.

The host keeps recording when you close the browser. Reopen the local URL to rejoin; use **Replays** to open saved matches from `.companion/matches/`. When both sides were recorded, they appear as one match. Switch between **Player** (blue) and **Opponent** (red) without losing your place in the battle. In Play and Replays, drag the divider to resize the map and feed.

**Save snapshots** in Play is off by default and remembers your choice. When you exit a mission with it off, the companion removes the snapshots and keeps the commander transcript. Turn on Tacview recording in Sea Power’s settings to include a map. If the companion can’t find the Tacview file, open the replay and select **Import Tacview…**. Turn **Save snapshots** on to keep the side-specific map as well.

In the replay library, hover over a finished recording and choose **⋯ → Delete recording…** to remove its companion snapshots from both sides. Sea Power’s Tacview file stays on disk and can be imported again. For imported replay entries, deletion removes only the browser’s copy.

The companion connects automatically when it detects the running game’s bridge. If the bridge is waiting for a manual connection, select **Connect** in the top-right header on any page. If Sea Power started without loading the bridge, relaunch it with the companion running.

On live and Snapshot replay maps, confirmed destroyed units appear grey at their last reported position. Select a marker to see when the loss was confirmed. Tacview maps keep their recorded presentation.

### Watch in cinematic mode

Turn on **Play → Cinematic** to give the director control of the in-game 3D camera. With **Player commanders** on, the bottom panel follows the filmed subject when it can be selected. Your own selection takes priority for 30 seconds; auto-selection also waits for open order menus and targeting interactions to finish. With **Player commanders** off, unit selection stays entirely under your control. The director films your units, their weapons, and identified contacts, even if the companion is showing **Opponent**. Turn **Cinematic** off for full manual camera control, or toggle it in-game with **Ctrl+F11** (configurable in BepInEx).

## Manage the companion

**Update or remove:** Live play requires a matching companion and game bridge. If Play reports a version mismatch, close the game, remove the old bridge with `npm run bridge -- remove --live` from the checkout and data directory you used to install it, then [build and install](#connect-the-game-one-time-setup) the bridge from the current checkout. For removal only, also remove the companion’s Steam launch option. Keep `.companion/install.json` until removal completes. If setup reports a file collision, it found an existing loader or mod file; inspect it before changing anything. **⋯ → Stop** stops the companion without closing Sea Power. Older recordings still open in Replays; newer details may be unavailable.

**Optional GNOME shortcut:** Run `npm run build` and `npm run desktop:install`, then open **Sea Power Commander** from the app list.

[Developer guide](docs/DEVELOPMENT.md) · [Commander tools](docs/COMMANDER_TOOL_REVIEW.md) · [Research and live results](research/README.md)

## Credits

[Captain Hat by icon 54](https://thenounproject.com/icon/captain-hat-2062091/), Noun Project, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); reframed and recolored for the app. [NTDS Icons attribution and license](companion/web/public/fonts/ntds/SOURCE.txt). The source repository has no public code license. The Workshop package includes [third-party notices](workshop/NOTICE.txt). This project is unaffiliated with Triassic Games or MicroProse.
