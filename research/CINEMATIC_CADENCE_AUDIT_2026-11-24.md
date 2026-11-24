# Following motion and cut cadence — 0.9.8

**Scope.** Re-edited four existing stock-mission recordings before and after tuning. The editor saw only the snapshots. Spectator time is estimated from successive simulation timestamps divided by the preceding rate; paused frames contribute zero elapsed time. Start a fresh segment at a scene/session change, explicit reattachment/gap, reversal or gap over five inferred seconds. Assume immediate camera acquisition. This measures editorial proposals; it does not measure rendered frame times, prove native clearance or reproduce a live camera receipt. No game was launched for this audit.

| Recording | Snapshots | Cuts | Median interval | Back-to-back uses of the same move, before → after |
|---|---:|---:|---:|---:|
| Showdown off Guam – Blue | 1,089 | 49 | 30.08 s | 0 → 0 |
| Caron at Grenada | 1,246 | 68 | 16.11 s | 1 → 1 |
| Strawberries Can Kill – Blue | 12,343 | 449 | 10.73 s | 27 → 5 |
| Hormuz | 4,030 | 173 | 30.21 s | 10 → 0 |

**Cadence.** Across 18,708 snapshots (about 3 h 48 min of inferred spectator time), none of the 739 cuts broke the preceding shot’s 5 s roster or 10 s event minimum within a segment. The longest measured interval was 30.97 s using only snapshot ticks, without the live host’s 30 s deadline timer. In the busiest recording, five successive releases used the same `launch-wide` view, and four consecutive takeoffs used stock Flyby. After filming a release wide, allow an elevated or wide view of the next launcher; after a Flyby, cover another takeoff with side tracking or chase. The longest repeat fell from five shots to three there. Cut counts, beat counts and median intervals stayed the same in all four edits.

**Motion findings and fixes:**

- Both moving-platform shots previously locked relative height and always slid outward over 16 s. They now have four deterministic takes, selected by shot ID. The slide can go either way over 14–20 s. `wingman` makes an unhurried vertical correction (bounded to ±0.22 airframe lengths); `bow-escort` rides a shallow imagined swell (±0.006 hull lengths). These move the eye in space, keep the horizon level, and keep native shake disabled. They do not read or change sea state.
- Chase, side tracking, wake/bow, overhead/underside, orbit, waterline, push, weapon and launch coverage now layer a small lateral/vertical change and a range variation of at most 1.4% onto the main pose. Quiet holds used to freeze their programmed movement after the initial ease and the 30 s pose clamp. A seamless 48 s secondary motion continues through long holds; its relative phase changes by take. Waterline, paired shots and narrow weapon profiles use smaller amplitudes. The cut and lens clocks are independent of this motion.
- Aiming native Follow at the midpoint between two subjects actually moves the *eye around the selected pivot*, rather than moving the pivot. Pair coverage now holds a composed angle and leaves enough distance to include a nearby partner, with a margin inside the vertical field of view. The stock pivot distance limit can still constrain the native result. Planted passes and close-ups use the subject’s movement or their existing intentional pan; no artificial heave on the tripod. Native Flyby and last-position aftermath retain their own distinct motion/hold.

**Checks.** The managed projection checks sample the platform takes through 90 s (including the wrap), verify bounded vertical speed/travel and mirrored lateral offsets, and check the variation on other following shots. The playground samples the same curves by take and wall time. Its terrain, camera damping, platform dimensions and noise remain approximations; in-engine visual confirmation is separate.
