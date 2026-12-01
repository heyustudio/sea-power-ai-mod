# 3D shot playground

A standalone, local development view for the live director. Play a real match edit, stop on a cut, and compare framings of the same recorded movement. Runs without Sea Power, Steam, the companion host, or model access.

From the repository root with Node and .NET 10 installed:

```sh
npm ci
npm run playground:models   # optional; fetch once, then work offline
npm run playground
```

Open <http://127.0.0.1:4178> and choose a match `.jsonl` from `.companion/matches/`. The browser reads the selected file locally in a worker. Alternatively, start with a clip ready to play:

```sh
npm run playground -- .companion/matches/<recording>.jsonl 240
```

That form reads the named recording and serves a compact projection in memory; the second argument limits the clip in spectator seconds (default 240). Add more recording paths after the limit for a **Review recording** selector. `?clip=0&t=1800&speed=0.5` opens the first edit at 30 preview minutes with half-speed playback. The static server exposes the built playground and these projections, not the matches directory. `SHOT_PLAYGROUND_PORT` changes the port. Ctrl+C stops it. `npm run playground:build` rebuilds the preview and its camera tables without starting a server.

## Try a comparison

**Producer’s desk** shows the narrative, on-air action and ranked pictures at the playhead. A score button auditions that candidate on the same 3D stage; select **Follow director edit** to return. A tracking shot marked **+ wing** looks past the foreground aircraft toward the nearby formation member. An empty standby list means there wasn't another fresh picture in contention.

For a scale comparison, store **wake** on a surface ship, then try **hull-close** or **deck-rake** at the same instant. Both use a planted Free camera scaled to the proxy hull; `deck-rake` holds its lens and pans its aim aft. Start with neutral trims.

To see the telephoto pass, choose an aircraft **fly-by** cut, reset trims, and replay it. The tripod stays planted at a constant 10° field of view. Its pan eases up to 90°/s: a close aircraft can outrun the frame, then come back into view as it recedes. Scrubbing or replaying the crossing reproduces the same lag. Stock **pass** uses its own tracking and the same fixed lens.

On a ship missile release, compare **launch-quarter** with **launch-close**. The quarter view leaves room for the hull and plume; the close view puts the eye beside the firing mount. The live game supplies the exact mount position at release; the preview uses the proxy deck. For **weapon-lookback**, choose a missile or torpedo and its launching platform as the second subject: the body stays in the foreground while the platform recedes. On a ship-launched helicopter, **helo-lift** looks aft across its departure deck. These inserts vary by action and yield to normal coverage when the subjects cannot be framed.

On a missile or torpedo, compare **weapon-chase-tele** and **weapon-chase** at the same instant. The 10° telephoto view stays close on one rear quarter so you can see the side of the projectile; toggle shake to compare its subtle vibration. The closer 32° action view follows a slow, continuous oval with a seeded starting point and no shake. For sea-skimming missiles the loop lifts above the water. **Torpedo-chase** uses a steady 46° underwater angle on final approach. It leaves space ahead of the torpedo and can pan toward an identified target; choose one as the second subject to audition the composition. The preview uses a flat sea, while the live bridge allows for sea state.

**Firing-quarter** puts an aircraft low and off-centre under a fixed long lens so a burst or rocket trail has somewhere to go. **Bomb-glide** stays with one exact bomb from release through impact. Its fixed 46° lens and aircraft-sized stand-off leave room for nearby stores and the launching plane to leave naturally. It holds a look down the attack line instead of following the bomb's pitch or roll. The preview can reconstruct the short gap from the release cue to the first recorded bomb position. A missile chase starts on final approach with the 32° **weapon-chase** view. Some locked missiles get **weapon-chase-reveal**, a short 10° opening that widens to 32° while following the same round. The Free camera carries the chase's momentum and eases to a stop without turning or changing its lens. Once the round ends or passes, the camera holds for 3.2 spectator seconds. For a confirmed hit with a nearby identified target, the preview can reconstruct the last fraction of flight, mark the approximate hit, and retain the target's last reported pose through the hold. Historical traces do not contain the rendered camera transform or explosion effects.

Choose **overhead** for a ship or plane, or **underside** for an airborne plane. For a shallow submarine, **sub-silhouette** looks obliquely upward toward the light. The preview uses a fixed light and has no seabed mesh. In game the bridge checks depth, seabed clearance, weather and the actual sun or moon. **Backlit** frames across the low sun with the horizon in view; if the native camera distance cannot clear the waves at a shallow angle, it keeps the original composition. A **wreck** preview marks the last reported position; only the game can verify a visible, sinking hull.

For **refuel-quarter** or **refuel-aft**, select the tanker and its receiver. The camera holds its station relative to the tanker, leaves space toward the receiver and makes one slow move. New receiver hookups can earn another take. Native **pass** finishes after one crossing in game; the bridge replaces an unreadable aircraft wide with tracking on the same aircraft.

For the stable moving-platform shots, compare **bow-escort** with **bow** on a ship, or **wingman** with **trail** on an aircraft. The camera slides sideways while slowly varying elevation: a vertical station adjustment in the air, a shallow swell at sea. The lens stays fixed and the shot has no shake. Watch the subject within the frame as well: the operator pans L→R, R→L, fore→aft or aft→fore along a shallow arc with changing cant. The slate shows which path the editor drew. Direction, endpoint reaches, pace, headroom, cant, eye elevation and range are seeded per shot. Replaying a cut or recalling A/B reproduces the same take. **Mirror side** swaps the observer to the opposite quarter.

1. In **Follow director edit**, select a cut and **Play**. The labels show its reason, applied preview profile, shot age, lens angle, simulation timestamp and recorded rate. **Recorded event** jumps to the snapshot where a native event was first observed, including events that didn't win a cut.
2. Choose a subject and profile to switch to **Manual audition**. Scrub to plant the shot at another instant. Select the second subject for `pair`. Adjust lens offset, distance, camera height, side or near-pass shake. **Replay shot** returns to its start; **Loop shot** repeats the cut (up to 30 seconds in manual).
3. Pause, **Store A**, adjust the framing, **Store B**. Recall either to compare with its stored subject, time, shot origin and trims. Takes stay in the current segment and browser tab; editing them doesn't change production settings.

## What the preview reproduces

- Uses the production `FilmEditor` to re-edit snapshots, recorded native presentation cues and seeker-lock changes. Cut windows can open between snapshots. Cuts assume immediate acquisition; historical camera receipts are not reused for new shots. Older recordings lack some native cues. Pauses collapse on the timeline; spectator time is inferred from successive simulation timestamps and recorded rates. Segments split on scene/session change, reattach, gap, reversed time or a sample gap over five inferred seconds. Imports stop at a bounded number of retained positions.
- Reads the player plot: located own units and weapons, plus currently tracked, identified hostile contacts with reported positions. Bearings have no 3D location. The thin line shows the selected subject's previous fixes; it ends where the subject disappears. Heights/speeds come from the trace when available; a missing height is displayed as a sea-level proxy. Positions and headings interpolate only between adjacent fixes of the same subject. No flight, weapon or sensor simulation.
- The build samples the actual C# `CinemaFraming` functions for lens curves, tracking poses and pass placements. The browser interpolates these tables. Relative camera distance, pivots and terrain clearance depend on native assets; here they use proxy dimensions and a sea plane. Stock Flyby, Free-camera pan/drift, native shake, roll and effects are not exact Unity playback. Use the playground for composition and rhythm; judge final clearance, damping and feel in-game.
- **Models:** `playground:models` fetches original OBJ files plus the upstream license from [Vyrtuoz/Tacview, pinned revision](https://github.com/Vyrtuoz/Tacview/tree/721e362bf1568b7eeebe076bf8b7b5208cdffce5/3D%20Models/Data/Meshes). Frigate, A-7, UH-60, Project 877, missile and torpedo meshes stand in for their respective domains. The slate names the proxy; it does not assert a class match. No OBJs or recordings are committed or included in the companion build. Simple meshes work without downloads.
- **Surface formations:** `ship-formation` composes the leader and up to two nearby members; `ship-line` compresses an aligned pair with a low long lens. Both prefer distinct, readable silhouettes, keep a fixed lens and make one slow lateral adjustment. If the hulls won't fit, the director favors a leader portrait or a pass over a remote wide shot. The preview fits proxy hulls, so the exact station and any fallback can differ from Unity. In manual audition, choose a surface ship as the second subject.
- **Flight formations:** `flight-quarter` looks along a co-moving flight from a distant quarter, keeping the lead aircraft in front and trying up to two wingmates. The fixed 7° lens and slow lateral slide compress the existing spacing without zooming or moving any aircraft. If the silhouettes won't stay readable, the live camera returns to the lead's `wingman` view. Playback uses proxy airframes and recorded positions, not live terrain or banking.
