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
4. **For AI play**, run `npm run copilot:login` in your own terminal and complete GitHub Copilot device sign-in. To observe without AI, turn **Play with AI** off in Live before starting the mission. It defaults to on.

## Play and review

Start the companion first, then launch Sea Power from Steam or **Live → Launch Sea Power**. For a custom game path, start the companion with `SEA_POWER_GAME_DIR` set. Select a scenario and start the simulation; the briefing appears before the first live plot. **Message Theater** addresses the lead commander. **Settings** saves role and model preferences for the next mission.

The host keeps recording when you close the browser. Reopen the local URL to rejoin; use **Replays** to open saved matches from `.companion/matches/`. If Live shows **Reconnect**, the bridge is ready to reopen the link. If you launched the game before the companion, exit and relaunch it with the companion running.

### Watch in cinematic mode

With the current bridge installed, enable **Live → Cinematic mode** before or during play. The director selects camera subjects, follows launches and hits, reveals identified hostile contacts and mixes orbit, push-in, wide, flyby and trailing shots. **Ctrl+F11** toggles the director in a live scene (configurable in the bridge's BepInEx config). Moving the camera or selecting a unit gives you the current shot. Cinematic mode stays on: radio and captions continue, and the director resumes on the next fresh shot after you release the controls. Camera direction also works with **Play with AI** off.

The companion remembers **Cinematic mode**, **Commander voices**, and **Captions** across restarts. Quiet coverage stays with the formation. A missile salvo or new hostile identification can motivate a cut; a unit hit or loss takes precedence. If the casualty has already disappeared, the director can frame its last player-plot position. General commander chatter stays over the current view. To review what happened, look for `cinematic_director` rows in the match `.jsonl`: proposed shots, camera receipts, and radio playback are recorded separately.

**Captions** appear near the bottom center of the **companion browser**. **Commander voices (online)** sends addressed commander dialogue to Microsoft's speech service through [rany2/edge-tts](https://github.com/rany2/edge-tts). Each speaker keeps a US English male voice for the match and speaks at the voice's default speed. Analysis requests and worker replies stay off the radio. Native radio takes priority. Audio and camera cuts continue when the browser is closed. If speech or playback is unavailable, captions still work.

For commander audio, install `mpv` and the Python `edge-tts` CLI on the companion host, e.g. `pipx install edge-tts==7.3.1`, and ensure both commands are on the host's `PATH`. A checkout-local Python environment also works: `python3 -m venv .tools/cinema-radio && .tools/cinema-radio/bin/pip install edge-tts==7.3.1`. Updating an older install requires rebuilding and reinstalling the bridge with the game closed.

**Update or remove:** With the game closed, run `npm run bridge -- remove --live` from the same checkout and data directory you used to install. For an update, rebuild and reinstall; for removal, also remove the companion’s Steam launch option. Keep `.companion/install.json` until removal completes. If setup reports a file collision, it found an existing loader or mod file; inspect it before changing anything. **⋯ → Stop** stops the companion without closing Sea Power.

**Optional GNOME shortcut:** Run `npm run build` and `npm run desktop:install`, then open **Sea Power Commander** from the app list.

[Developer guide](docs/DEVELOPMENT.md) · [Commander tools](docs/COMMANDER_TOOL_REVIEW.md) · [Research and live results](research/README.md)

## Credits

[Captain Hat by icon 54](https://thenounproject.com/browse/icons/term/captain-hat/), Noun Project, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); reframed and recolored for the app. [NTDS Icons attribution and license](companion/web/public/fonts/ntds/SOURCE.txt). This private hobby project has no public distribution license and is unaffiliated with Triassic Games or MicroProse.
