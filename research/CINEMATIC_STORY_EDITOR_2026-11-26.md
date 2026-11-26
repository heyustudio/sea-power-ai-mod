# Choosing a story before choosing a shot

**Story editor, bridge 0.12.2.** The deterministic editor asks: **which developing activity is worth watching, and what would the viewer learn by cutting now?** A narrative connects related actions; an action is an event on one unit or formation and can supply several shots. A launcher view and a chase of its exact missile share an action ID. Standby pictures compete across narratives while one [native camera](CINEMATIC_DIRECTOR_2026-11-24.md) is on air. No LLM or mission scripts participate.

## The editorial problem

In the reviewed *Carrier at War* run the launch shown at 29:58 and the missile shown at 30:03 belonged to different ships. The chase then hid a newly severe fire. At 55:17, by contrast, a routine station cue produced a good ingress shot: nearby aircraft and effects were already telling the story. At 56:02 the camera caught the collision and immediately acquired the last fix, then held the emptying scene for almost 30 seconds. The problem isn't well described by any single ranking of “launch,” “station” and “loss.” It depends on what the audience has just seen and what is still visible.

## 1. Find developing activity before it becomes a cut

Observe the spectator side’s plot deltas and native presentation cues even during a shot hold. Give a cue two lifetimes: the **visual opportunity** (a flash may be gone immediately) and the **context** (the people or platforms involved may still be worth following). An expired flash can never play from a queue. A reported fire can still be shown while it persists. Quiet updates that merely repeat a state do not make that state novel again.

| Activity | Early indication: where a picture might develop | Confirmation or next filmable beat |
|---|---|---|
| Deck departure / forming up | A change in the deck’s pending-group phase or launch activity can nominate the deck for an establishing shot. A held group alone is weak. | Native roll/liftoff; then an observed flight forming up. Cover several departures as one passage. Carry continuity to the airborne actors when their identities are known. |
| Transit / ingress | A flight already introduced changes height or converges with an ongoing, located encounter over successive fresh observations. Prefer a view that can show the movement developing. | A nearby formation mate in frame, an inbound alert on a member, or an observed release gives the flight a new beat. Flight direction alone does not establish attack intent. |
| Air defence / exchange | An owned unit receives a missile warning, comes under fire, or reports an engagement phase. The threatened unit is already a useful subject even when the source can't be filmed. | Actual discharge, launcher and exact released shot, then an observed intercept, damage change or survivor. Repeated tracers, warnings and rounds sustain the encounter without each earning a cut. |
| Release / impact | A reported preparation or an already-acquired view of a participant can put the camera there *before* release. | Preserve a visible launch. Follow only the matching, still-filmable shot. Coalesce hits on one recipient; damage escalation, new fire or confirmed loss supplies a consequence. A store jettison supplies aircraft context, not a missile chase. If the store kind is unknown, stay with the releasing platform. |
| Recovery / aerial refueling | Reported landing activity can nominate the deck. A previously introduced aircraft returning to view creates continuity. | Native short final on the exact receiver/host; actual landing ends the passage. Positive fuel transfer nominates the exact tanker/receiver pair; continued transfer is one scene. Tanker capability or waypoint arrival doesn't establish refueling. |
| ASW search | The first observed buoy deployment can introduce a search aircraft, even when there is no visible contact. | Further drops by that aircraft sustain one search. A new player-reported detection can change the scene; a mast/surfacing transition can be a story of its own. A bearing alone gives the camera an observer, not a submarine to reveal. |

The host uses [plot changes](../adapter/SeaPowerAi.Contracts/BattlefieldTelemetry.cs) such as newly active deck launches, a low-altitude crossing by a fast aircraft, formation stationing and worsening damage. These are editorial indications, not proof of intent. The [producer-only native path](../adapter/SeaPowerAi.PlayerBridge/CinemaNativeCues.cs) also sees opposing releases and changes in actual seeker focus. An unseen shooter can ready a view of its owned recipient. The presentation link carries a cue on that recipient, not a selectable hidden weapon. The bridge validates the primary and optional formation partner from the live side registry/identified plot. These cues do not enter either commander's reports.

## 2. Associate cues with a story, without joining the whole battle

A **story** is a short-lived record of one developing activity: its anchor (a flight, deck passage, search aircraft or local encounter), known participants and their roles, strongest fresh evidence, last meaningful change, and what has actually been shown. Keep identity longer than urgency: a returning flight can be recognizable after minutes off camera without reserving those minutes of screen time. A story may start in the middle or end without a payoff.

- **An exact relationship supports an edit that implies cause.** Examples: launcher → `shot_id`; reported hit → affected actor; short final → deck; tanker ↔ receiver. Join direct and snapshot reports by sequence where present. Coalesce other reports by participant, cue family and episode, so one launch, one salvo or one transfer doesn't vote several times.
- **A contextual relationship supports an edit that shows surroundings.** Use current formation membership plus local spacing, or fresh nearby activity with compatible motion and timing. Neither shared geography nor a common deck proves two aircraft share a mission. A ship can participate in a recovery story and a defence story at the same time. Do not merge them through that ship; briefly cross between them if both become legible in one picture.
- **End the association when its evidence ends.** A lost contact stops being a live camera candidate immediately. A flight splitting spatially can offer two local pictures; a dispersed member doesn't force the camera to widen. Expire stale relationships and split independent episodes after a quiet gap. Bound the number of active stories and candidate subjects; evict cold, unshown candidates first.

There is no compulsory takeoff → ingress → release → hit sequence. These are names for observed beats. They give a viewer a through-line when the links exist without making the editor anticipate an unobserved outcome.

## 3. Choose between holding, cutting within a story, and leaving it

On a cue, snapshot change or editorial deadline:

1. Update all affected stories, including those off camera. Within each, retain the strongest **distinct** live beats. Ten hits on one ship count as one burst; a transition to severe fire adds different evidence. A lone refueling or ASW passage can lead when nothing more consequential is developing.
2. Find each story’s **best picture available now**, including the current picture. Prefer showing a new development, a recognizable participant or a relationship the viewer hasn't seen. Discount a repeated angle, a tiny or missing subject, or an effect that ended before the camera could arrive. For formation coverage, try a nearby pair with distinct projected silhouettes; otherwise choose a readable single. Small subjects still work when the surrounding action explains the wide view.
3. Compare the gain to the cost. **Hold** if a new cue is already covered by the current view. Make a **related cut** if it adds a perspective (for example release → reaction). **Switch stories** only if a challenger offers materially more: a sustained developing activity, or one decisive, filmable event. Changing location and abandoning a still-developing image cost more than changing angle within it. In a near tie, keep the current story; use stable IDs to break remaining ties. Decay the continuity advantage when nothing new develops.
4. If interrupted, retain the old story’s participants and last *shown* beat. Return only if there's a fresh next picture: a flight now on short final, for example. Never replay a missed launch. When the scene cools, reconsider quiet subjects; a static base might establish a location once, then need a visible change to earn another turn. A 30-second review need not cut.

This can start as a small comparison table rather than a fitted scoring model: **strongest fresh change + corroborating change + readable new picture − repetition − cost of leaving**. Keep the corroboration contribution bounded; raw event count is not importance. Record the winning reason and best alternative at cuts and meaningful holds. If a second engagement never gets coverage, the trace should distinguish “no admitted subject,” “already visible,” “not yet readable” and “lost to a stronger story.”

**Example: three activities at once.** The camera is on a pair actually transferring fuel. Elsewhere a patrol aircraft drops another buoy in a line already seen, and a ship receives an inbound warning. The buoy refreshes the search story but buys no cut. The warning opens a defence story: if the ship is filmable and the transfer picture has been established, cut to the ship *while waiting for a visible reaction*. If it fires in that composition, hold for the plume. A later shot of that exact missile or of a smoking ship may add something; another release from the same mount may not. If the warning passes without visible action, cool the defence story. Return to the tanker if a new receiver is taking station and that is observed; otherwise choose the best live picture now. No participant owes the camera a turn.

## 4. Set pace by what the viewer needs to read

Use **spectator seconds from native acquisition** for shot age; use observation time and current plot validity for whether an event is still happening. At high simulation rates, skip spent beats. On pause, freeze editorial time; on resume revalidate. Clear state on side/scene change and baseline retained events on reattach. A proposal, rejection or duplicate receipt never counts as a shown beat.

Initial timings to **audition**, not cut deadlines:

| Picture | First useful decision |
|---|---|
| Establishing / quiet transit | Give the viewer roughly 8–20 s of readable motion. A genuine development elsewhere can interrupt sooner. A deadline offers another look, not mandatory roster rotation. |
| Developing activity | A related view may add something after 4–8 s. Keep a planted formation pass through its crossing, or a landing through touchdown, while the key action is actually developing in frame. |
| Fast exchange | Allow a 2–3 s related insert after acquisition when it shows a *different* beat. A decisive unrelated event can also break into a quiet shot this early. After several short inserts, prefer a re-establishing view or hold; sustained gunfire alone cannot maintain rapid cutting. |
| Weapon cutaway / aftermath | Reassess a chase around 6–8 s; normally leave by 12–15 s without a new visual development. Mark the shot as covered so the same lock cannot immediately reclaim the camera. For a filmed aerial loss, hold the outgoing eye for roughly 1–3 s, then prefer a live participant. Smoke or a burning hull can justify a longer aftermath. |

Invalid pictures are a separate case: repair or replace immediately rather than serving out a readability timer. A changing shot that already contains an aircraft, crossing fire and its consequence may be the best picture throughout a fast exchange. Fast action *permits* fast cuts; it doesn't demand them.

## Implementation and offline review

The [switcher](../companion/host/cinematic-editor.ts) compares ready shots from fresh actions with the value of holding. Brief native bursts collect for 35 ms; snapshots and cut-window timers also trigger decisions. A native acquisition receipt starts the shot clock. The [bridge](../adapter/SeaPowerAi.PlayerBridge/CinemaCamera.cs) snaps the selected pivot before applying distance, angles and lens. It intercepts a native Flyby’s first repeat placement and continues on the same subject. Two poor samples of viewport position/span can repair an aircraft portrait or planted wide to tighter tracking; a planted pass gets to complete its crossing first.

In the November 26 Argentina recording the final carrier hit coincided with a pause. The offline edit retained the loss and proposed an 8.35-second wreck view on resume. The same edit covered the four tanker/receiver hookups in four 16-second takes; repeated transfer samples no longer extend them. These are proposals: old recordings cannot show the wreck mesh, a native flyby reset, the first rendered frame of a cut, or native sunlight/weather. In game the wreck shot requires the previously admitted hull to remain present above the waterline; the director can return on an actual sinking transition or visible list.

The [playground](../tools/shot-playground/README.md) re-edited four private recordings using immediate simulated acquisitions. The old baseline used its original importer; the new importer also visits sub-snapshot cut windows. Historical receipts were not used to approve counterfactual shots. The new producer-only signals and Unity framing repairs cannot be recovered from old traces.

| Recording | Snapshots | Old → new cuts | Old → new idle land roster visits | Longest lock shot, old → new |
|---|---:|---:|---:|---:|
| Carriers At War – Argentina | 3,515 | 217 → 235 | 12 → 0 | 75.9 → 12.0 s |
| Caron at Grenada | 1,246 | 68 → 62 | 8 → 0 | — |
| Showdown off Guam – Blue | 1,089 | 49 → 59 | 2 → 0 | — |
| Hormuz (Tarawa), first 3,999 spectator seconds | 3,985 | 226 → 262 | 20 → 0 | 53.3 → 12.0 s |

In the new Argentina edit the ship at 29:58 and the following weapon share the release ID; the view returns to Trinidad for impacts at 30:13 and worsening damage at 30:18 (mission clock). During the final raid, the collision aftermath gives way to another aircraft in about 2.2 s. The historical filmed hold was 29.9 s. The 12:09 and 13:20 standbys now select a specific nearby wing for tracking. These are edit decisions; the old film is evidence of the original pictures, not of how Unity will render the replacements.

Across these runs the p95 host editor call was below 0.1 ms on the review machine, excluding file parsing, rendering and transport. One authenticated loopback probe took 37 ms from a producer cue to the new shot on a simulated bridge with no intervening snapshot. Neither measures live cue-to-render latency. The next filmed check is an actual launcher-to-weapon cut and a two-aircraft shot: can the viewer read both silhouettes, and does a framing repair improve the picture without spoiling a good crossing?
