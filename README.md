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
4. **For AI play**, run `npm run copilot:login` in your own terminal and complete GitHub Copilot device sign-in. To observe without AI, turn **Enable commander for my side** off in Live before starting the mission. It defaults to on.

## Play and review

With Sea Power closed, open **Live**, choose an installed stock scenario, and select **Learn more** to read its briefing. Set **Enable commander for my side** and **Cinematic mode**, then choose **Launch selected scenario** to start it directly. **Open game menu** keeps the usual in-game selection flow. For a custom game path, start the companion with `SEA_POWER_GAME_DIR` set. In a live game, the back arrow opens the scenario browser without stopping play; use **Return to live feed** to resume watching. To switch scenarios without closing Sea Power, exit the current mission and start another **in the game**. The companion reconnects automatically. **Message Theater** addresses the lead commander. **Settings** saves role and model preferences for the next mission.

The host keeps recording when you close the browser. Reopen the local URL to rejoin; use **Replays** to open saved matches from `.companion/matches/`. If Live shows **Reconnect**, the bridge is ready to reopen the link. If you launched the game before the companion, exit and relaunch it with the companion running.

### Watch in cinematic mode

Enable **Live → Cinematic mode** before or during play. The companion remembers the switch across restarts. While it is on, the director owns the 3D view: clicks, drags, zoom and camera-mode keys do not take it over. Turn the switch off to return to manual camera control, or use its in-game toggle **Ctrl+F11** (configurable in BepInEx). Camera direction also works with the commander off.

Event shots hold for at least **10 real seconds**; roster shots hold for at least **5**, independent of simulation speed. At **30 seconds**, the director cuts to a fresh event or rotates to another eligible subject. It uses own-unit list order, then identified hostile plot order, with duplicate classes grouped into one slot. Event cuts do not reset the rotation. If no different subject is available, the director holds the view. The game supplies its own sound. Match recordings contain `cinematic_director` rows for proposed shots and actual camera receipts.

For ships the Free camera can sit low alongside the hull (**hull-close**), look down and pan from fore to aft (**deck-rake**), or let the ship sail past. Both close-ups scale to the ship’s length and can frame a stationary hull. Wake, bow and wide shots give the viewer the whole ship again. The editor chooses among suitable angles using the last two acquired views, including native fallbacks. Related cuts retain the same side. Aircraft get planted fly-bys, tight side tracking, rear-quarter chases, and stock Flyby. A close, fast aircraft pass can buffet the camera when the game’s **Camera Shake** setting is on.

On a planted aircraft fly-by the lens zooms **in**, from 23° to 10° vertical field of view at the expected crossing. It stays tight as the plane recedes. Stock Flyby also tightens to 10°. As the director zooms in, it reduces shake so the aircraft stays readable. These are the default lenses, with no playground trim needed.

For an occasional change of elevation, **overhead** follows ships or planes from about 76° above the horizon; **underside** looks up at airborne planes or submerged submarines from about 75° below. Both hold their starting bearing as the subject turns, with a small framing pan and no added cant. The bridge checks clearance at the intended camera position and returns to a side view when the terrain, sea surface, or seabed leaves too little room. The editor leaves at least two other acquired shots between these steep views.

Two shake-free telephoto shots ride alongside the action: **bow-escort** looks back from ahead and off a surface ship’s bow at a fixed 10° lens; **wingman** follows a fixed-wing aircraft from the rear quarter at 12°. The camera slides slowly in or out. A wingman rises and settles as it holds station; the escort lifts gently with an imagined swell. These are spectator viewpoints, so neither requires another unit to be in formation.

Following shots pan left-to-right, right-to-left, fore-to-aft or aft-to-fore and hold their destination. Each shot draws bounded motion keys once from a presentation-only seed: sweep, reach, pace, headroom, cant, elevation and range. The keys are recorded and repeatable; no per-frame randomness shakes the camera. Each sweep follows a shallow arc as the moving viewpoint adds parallax. The tighter waterline and two-subject shots move less; planted cameras keep their fixed vantage. The [recorded-scenario audit](research/CINEMATIC_CADENCE_AUDIT_2026-11-24.md) describes how the movement and editing cadence were checked.

When the evidence supports it, the director can film a contact's observing platform before revealing the contact, frame a launch wide and then an owned missile side-on with room for its trail, stay with the ship that intercepted a reported inbound, or frame deck approach, a buoy drop line, surfacing or mast deployment, confirmed tanker transfer, and a unit settling into formation.

During a lull, a confirmed waypoint arrival can move the camera to the arriving unit. Once an aircraft arrival is filmed, allow 30 wall seconds before another aircraft arrival. Repeated arrivals of the same known flight remain one passage until 75 seconds of quiet. Other events and the roster keep their usual timing.

If the current subject disappears, the director waits out the hold, then looks for a confirmed outcome, a surviving launcher, or a wider view of your force. A deliberate last-position aftermath shot can stay on screen.

**Update or remove:** With the game closed, run `npm run bridge -- remove --live` from the same checkout and data directory you used to install. For an update, rebuild and reinstall; for removal, also remove the companion’s Steam launch option. Keep `.companion/install.json` until removal completes. If setup reports a file collision, it found an existing loader or mod file; inspect it before changing anything. **⋯ → Stop** stops the companion without closing Sea Power.

**Optional GNOME shortcut:** Run `npm run build` and `npm run desktop:install`, then open **Sea Power Commander** from the app list.

[Developer guide](docs/DEVELOPMENT.md) · [Commander tools](docs/COMMANDER_TOOL_REVIEW.md) · [Research and live results](research/README.md)

## Credits

[Captain Hat by icon 54](https://thenounproject.com/browse/icons/term/captain-hat/), Noun Project, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/); reframed and recolored for the app. [NTDS Icons attribution and license](companion/web/public/fonts/ntds/SOURCE.txt). This private hobby project has no public distribution license and is unaffiliated with Triassic Games or MicroProse.
