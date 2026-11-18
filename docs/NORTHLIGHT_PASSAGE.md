# Northlight Passage: first authored adversary fixture

`scenarios/Northlight Passage.ini` is an original two-ship surface scenario. The human controls Taskforce 1 and races to the west gate. Terra controls Taskforce 2 and races to the center gate while preserving its patrol craft. The scenario's native triggers adjudicate gate entry and ship loss. The separate [Taskforce 2 orders](../scenarios/northlight-terra.txt) are Terra's declared intent; the bridge does not read or invert the human briefing or objective list.

The opt-in `tools/run_terra_commander.py --northlight-adversary` profile uses the real opposing taskforce's registry and side-matching plot. It requires the authored mission filename, a distinct native player taskforce and enemy taskforce, one eligible independent surface vessel, and enemy debug control off. It reuses the bounded cooperative waypoint and exact-release operations. It does not swap the human role, suppress native AI, read selected units or use map input to issue orders. No weapon, radio or speed order is armed; human UI-visible objectives are not available to the model. Both the standard surface receiver and read-only hosts reject this role by default.

Offline verification: the managed fixture projects the opposing registry and its own plot without reading foreign positions or identities; an admitted command inserts a waypoint only in that vessel's native task root, and exact cleanup leaves the human side untouched. The Python fixture supplies the authored directives and interprets an authored structured response for only the bound actor. Metadata bindings and the game plugin can be built locally without loading a mission. These checks are not proof of an in-game adversary order, native objective completion or an enjoyable human match.

In the first live run (`e55cf2f`, initial geometry), the authenticated role was `Adversary`, bound to `side-3`. Terra received its Osa patrol craft, a reported hostile Pegasus contact, and its own authored orders; the actual human view remained on Pegasus. Navigation was eligible through 3.519 simulated seconds and unavailable from 4.531 to the last snapshot at 90.121s. Both Terra reviews deferred the waypoint, with zero submissions. The trace establishes the capability change, not the exact native controller or reason it entered. The game exited normally, cleanup was confirmed, and the temporary mission and bridge were removed with protected files unchanged.

The revised opening (`ed9560e`) puts the crews farther apart without changing gate/loss scoring or suppressing a native controller. At 33.784s Terra saw navigation eligible on the Osa and authored a waypoint to its gate. The adapter admitted it at 43.868s and verified the exact target Running at 44.876s. Terra continued the same program in the 94.296s review. Across 54 matching Running snapshots, the Osa closed **0.228 nmi in 53.453 simulated seconds** to its issued waypoint. The human Pegasus view was used only to launch the scenario and confirm the human identity; there were **zero gameplay UI orders**. No human briefing/objective data or opponent truth entered the model. There were no contacts in this second run; the first run separately verified a live contact on the opposing plot.

The second run stopped at 100.329s on the review bound, not an objective. Exact release of `navigation-1`, exit 0 and 24-file bridge rollback were confirmed; the temporary scenario copy was removed and pre-existing saves/settings, recordings and logs were unchanged. This establishes that Terra can observe and send a game-native waypoint to its own opposing vessel without issuing human UI orders. It does not establish a contested gate result, adversary weapon control or a completed human-versus-AI match.

## Human playtest handoff

The playtest revision shortens the human and Terra gate legs to 5.2 and 3.2 nmi from their starting positions to gate centers, still with a 0.25 nmi gate radius. The ships start 33.4 nmi apart. The four existing native gate/loss triggers now display distinct result messages in the human UI. The host does not read these messages or human orders into Terra's context.

Start only when the human operator is at the controls. From the repository root, with the local bridge built and the game stopped:

```bash
attempt=artifacts/terra/northlight-human-v1
python3 tools/northlight_playtest.py prepare "$attempt"
python3 tools/northlight_playtest.py run "$attempt" --live --live-model
```

`prepare` does not install, launch, or read model credentials. `run` temporarily installs the authored scenario and bridge and records rollback. In **Scenarios → User Missions → Northlight Passage**, start the mission and confirm the human ship is **Pegasus**. Leave time at **1×**. In a separate terminal, signal the active game before giving orders:

```bash
python3 tools/northlight_playtest.py ready artifacts/terra/northlight-human-v1
```

Play Taskforce 1 normally. Record the first meaningful human order and any subsequent change, with the shown simulation time if known. This can be done after play; the notes are for evaluation only. At a native gate or ship-loss result, **leave the result screen open** and run `finish` with the matching outcome (`human-gate`, `terra-gate`, `human-ship-loss`, or `terra-ship-loss`). Use `unknown` to stop without claiming a result. For example, if Pegasus actually takes its gate first:

```bash
python3 tools/northlight_playtest.py note artifacts/terra/northlight-human-v1 --order 'Set a course to the west gate' --simulation-s 45
python3 tools/northlight_playtest.py finish artifacts/terra/northlight-human-v1 --outcome human-gate
```

The 25-minute wall watchdog and 16 Terra reviews (60 simulated seconds apart, plus up to 120 simulated seconds of tail observation) bound the run. Pausing or leaving the result screen open prevents new review requests or command dispatch. `finish` captures the game window and asks for exact cleanup. The screenshot and operator report remain separate from `trace.jsonl`; verify the reported cause against the screenshot, not the outcome label alone. If the bound expires first, record the result as unverified. When comparing human actions and later Terra reviews, report which changes actually reached Terra through its side plot. If there was no report of the human maneuver, do not claim a reaction to it.

Tracking: [#21](https://github.com/heyustudio/sea-power-ai-mod/issues/21). The standard benchmark path and original missions are unchanged.
