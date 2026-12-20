# <img src="icon.png" width="48" height="48" alt=""> Sea Power Commander

Let an AI command either side in *Sea Power: Naval Combat in the Missile Age*, follow the action with the cinematic camera, or review a recording. The camera and replays work without a model account.

## Install from Steam Workshop

1. Subscribe to [Sea Power Commander](https://steamcommunity.com/sharedfiles/filedetails/?id=3848399147) and its required item, [R.A.T.S. Keel](https://steamcommunity.com/sharedfiles/filedetails/?id=3835527459).
2. Complete [Keel’s one-time Windows setup](https://github.com/SEARATS/RatsSeaPowerKeel/blob/v0.8.0/docs/install.md). On Steam Proton, use [Keel’s Linux instructions](https://github.com/SEARATS/RatsSeaPowerKeel/blob/v0.8.0/docs/install.md#linux-steam-proton).
3. Enable **Keel** and **Sea Power Commander** in Sea Power’s Mods menu and restart the game. Launch Sea Power normally from Steam. Commander includes its runtime; there is no separate companion to install or start.

## Play from the game

Open **Commander OFF** or **Commander ON** on the main menu (the panel starts open on first launch and remembers its main-menu state) and choose **Enable Commander**. Commander remembers this switch, both commander switches, **Delegate all units to AI at mission start**, **Cinematic camera**, and **Record tactical replay** when you restart. With Commander off, there is no Commander capture or recording. Camera and replays need no provider.

Commander stays inactive in the **Encyclopedia**. Browsing units does not start AI, take over the camera, or create a recording. Your settings still apply to the next playable mission.

For AI play, choose **Connect a provider…**. Configure your account or OpenAI-compatible endpoint inside Sea Power. For Azure OpenAI, choose **Azure** and enter your endpoint URL and API key. Add a deployment mapping if the deployment name differs from the model ID. Provider sign-in and other third-party links open in your regular browser; return to the game to finish. If in-game setup cannot open, choose **Open in browser**.

Commander automatically chooses an available chat model and maintains editable built-in profiles (**Aggressive**, **Balanced**, and **Cautious**), selecting **Balanced** for both sides on first setup; updates add new built-in profiles and refresh their instructions unless you have edited them (use **Reset instructions** to restore defaults, or **Duplicate** for a custom-named copy). Turn on **Player commander** or **Opponent commander** and pick each side’s profile directly in the Commander panel. In **Providers & profiles…**, customize Theater and the **Fleet**, **Strike**, and **Submarine** task commanders. Profile edits apply to the next mission.

Theater reviews the mission regularly. Task commanders respond to events and Theater directives. **Idle review interval** sets how many real-world minutes a task commander waits without new input before reviewing its orders. On upgrade, built-in profiles and the older **Default** profile using the previous Fleet interval adopt the new default once. Strike and Submarine use Fleet’s model settings and idle interval by default and have their own additional instructions. Background analysis uses Theater’s model settings, even when a task commander requests it.

In the provider list, open the row’s **⋯** menu to clear saved credentials or remove a custom endpoint. At the briefing, review your choices and press the game’s **Play** button. **Test model** checks a tool round trip without mission data. During play the provider receives that side’s reports and your instructions; hosted usage may incur charges.

When **Opponent commander** needs opening orders, its provider receives one separate, tool-free request to write them. Even with **Player commander** off, this request can include the player’s opening briefing and objective text, the opponent’s own force and routes, and the mission’s complete trigger scripts, including future events and referenced unit names and map labels. Opponent Theater receives the resulting orders. Custom orders or a detected mission-authored opposing opening take precedence. If the writer is unavailable, the opponent continues from its own picture, assignments and released messages. Sea Power decides the result.

Open **Commander** from the main menu, scenario selection, a mission or campaign briefing (where it opens automatically when enabled), or the pause menu. Enabling during play starts capture from the current picture. A commander can replace existing waypoints, including ones set before it was enabled. By default, **Delegate all units to AI at mission start** is enabled; uncheck it to keep your fleet under direct control at mission start and hand over only chosen units. With **Player commander** on, right-click any own unit or formation and toggle **Delegate to AI** (or **Delegate formation to AI**) to hand it to Theater or take direct control—including its flight deck and aircraft launched from it. At mission briefing and in-mission pause, provider and profile editing opens in the system browser; a running mission keeps its profile. Suspending a commander prevents new orders without cancelling orders already issued. Suspending the opponent does not hand its assignments back to the stock commander. The cinematic camera follows the player’s side by default, or both sides when **See both sides** is enabled (turn off **Hide Unidentified In 3D** in Sea Power’s Gameplay options), and can also be toggled with **F6**; selecting a unit or identified contact focuses cinematic coverage on it for 30 seconds before returning to autonomous directing.

During a mission, open **Event Log → Commanders** to browse **All commanders**, **Theater**, and each task commander with their latest message, and select a row to open its feed (**<** returns to the list). With **Player commander** on, enter a message above the list and press **Enter** or click **Send** to reach your Theater commander. Commander colors match the live and replay feeds. From the pause menu, choose **Commander → Open live game** to follow the live map and message the active commander for either side in the companion browser’s **Play** tab. Select and launch missions in Sea Power itself.

In the companion’s **⋯** menu, enable **Auto-exit on completion** to quit Sea Power after victory or defeat. If the scenario allows continued play, Commander selects **Continue**, dismisses mission messages and keeps recording for 10 more minutes of mission time. Pauses stop the countdown. Scenarios with a forced ending keep their own timing.

For a timed launch, ask Theater to prepare aircraft and hold them for a later order. Select the carrier or airfield on the companion map and expand **Weapons & flight deck** to see held flights, assigned ground crews and estimated preparation time when available. Aircraft may still need to wait for a clear deck or runway after preparation.

## Review a recording

Choose **Commander → Open replays** outside a running mission, even with capture off. Closing the browser tab leaves the companion running; exiting Sea Power stops it. **Record tactical replay** keeps the side-specific map for replay. With it off, a completed mission keeps its transcript. Sea Power’s own Tacview recording is controlled separately in its settings.

In **Replays**, choose a saved match or **Import recording** for a `.jsonl` trace or a Tacview `.acmi`, `.zip`, or `.gz`. **Side plot** shows the recorded side’s picture; **Tacview** shows the recorder’s perspective. Commander attaches the mission’s native Tacview recording when it can verify the file. A match with both sides appears once. Switch between **Player** and **Opponent**, or select a message timestamp to seek. Click the scenario title in **Play** or **Replays** to view the active side’s briefing; **⋯** on the replay bar lets you jump to the playhead or attach Tacview manually.

## Update or remove

Exit Sea Power and let Steam update the Workshop items before restarting. Keel’s **What’s New** shows the Commander release number. The same number and build ID appear at the bottom of the in-game **Commander** menu and the companion browser’s top-right **⋯** menu. If Commander reports a version mismatch, check that Steam has finished downloading the update and the game is on the supported build. To remove Commander, disable it in Mods, exit and unsubscribe. Keep Keel if other mods use it. Windows settings and recordings stay in `%LOCALAPPDATA%\Sea Power Commander`, outside the Workshop item.

[Developer guide and isolated Linux/Proton setup](docs/DEVELOPMENT.md#isolated-development-environment) · [Commander tools](docs/COMMANDER_TOOL_REVIEW.md) · [Research and live results](research/README.md)

## Credits

[NTDS Icons attribution and license](companion/web/public/fonts/ntds/SOURCE.txt). The source repository has no public code license. The Workshop package includes [third-party notices](workshop/NOTICE.txt). This project is unaffiliated with Triassic Games or MicroProse.
