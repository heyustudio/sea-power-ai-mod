# Commander review: prompts and native tools

This is a readable summary of the companion’s role and tool behavior. Examples use illustrative in-game coordinates and IDs. The connected bridge determines which capabilities are available in a match.

## Role prompts

- **Lite Theater** is the only commander on its side. Its [prompt](../companion/host/commander-prompts.ts) shares Theater’s deck guidance and Task’s waypoint guidance, with the selected profile’s Theater instructions and reasoning setting. It can read `read_report`, `read_changes`, `contact_info`, `read_fuel_range`, and `lookup_reference`, plus `preview_engagement_range` when the bridge advertises native hover range. It retains `plan`, `flight_deck`, and all of `act`. Routine reviews use the profile interval; event notices accumulate while the model is busy and are delivered with the latest report, at most once per five wall seconds between scheduled reviews. Operator messages retain their usual delivery. The opponent keeps its own opening orders and addressed updates.
- **Theater** owns assignment rosters and assigns or releases whole native formations. It leaves maneuver plans and formation handling for assigned units to their task commanders.
- **Task commanders** handle native detachments, maneuvering, and waypoint plans for assigned units. They plan the exit with the attack and decide whether a follow-on engagement warrants changing that exit, within Theater's orders. They use `release_units` to return units they no longer need, keeping native formations whole and reporting ongoing work in the handoff. Theater decides where returned units go next.

Routine review intervals use wall time (defaults: **five minutes for Theater, two for tasks**). Plain intermediate arrivals batch into the next automatic review. Waypoint actions and route outcomes can wake the current owner while the native route continues. Stock missile-inbound and under-fire warnings go to the threatened unit’s owner, including Theater for unassigned units. A busy commander receives them at the next model boundary; an ongoing model call or native order can finish. Recordings retain the event time, prompt admission and queued placement separately.

Theater hears global contact changes and batches comparable repeated air notices. Task commanders follow tracks in their plans. For other hostile tracks, `contact_became_relevant` carries the side's plot at the observation time and the reasons for the wake: an assigned unit's fresh visual detection, a stocked weapon's applicable reference range, or possible armament documented for an identified class. A fresh fix entering 120% of the nominal range qualifies regardless of which friendly sensor supplied it. The listed own weapon is the longest documented applicable one on that actor. A nominal range is neither a live engagement preview nor confirmation of an opposing loadout. Without qualifying evidence, the contact stays on the shared plot for scheduled reviews.

**Source:** [role prompts](../companion/host/commander-prompts.ts), [scheduler defaults](../companion/shared/settings.ts#L5).

## Reading the picture

| Tool | When to use it |
| --- | --- |
| `read_changes` | Pass the last complete report’s positive integer `snapshot_sequence` as `since`. Omit it to recover a baseline. Each conversation has its own cursor; an event-only notice is not a new baseline. |
| `read_report` | Inspect the full current side picture, or select `actor_ids` and/or a `section` (`summary`, `movement`, `formation`, `deck`). Scoped reads leave the conversation’s full-report cursor alone. |
| `read_fuel_range` | Pass `actor_ids` (1–16 unique aircraft or helicopter IDs from your side’s report) to inspect the stock range rings from one observation. Leaves the report cursor alone. |
| `lookup_reference` | Read the game’s encyclopedia for nominal equipment capabilities. Use `query: { reference_id }` or `query: { name, kind? }`. Request the `section` you need inside `query`. |
| `preview_engagement_range` | Read Sea Power’s stock weapon-hover envelope for an owned `actor_id`, its fitted `weapon_id`, and a live, positioned `track_id`. Compare `estimated_contact_distance_nmi` with `min_range_nmi` and `max_range_nmi`; check `limiting_factor` and `observed_simulation_s`. This is a preview, not launch authorization. |
| `sample_terrain` | Sample a 15×15 local grid of the game’s terrain at explicit `center` coordinates. Choose `spacing_nmi` from 0.25 to 5 (default 1). Keep the whole grid below 89.5° absolute latitude. Rows run north to south, columns west to east: `.` water, `#` land, `?` unknown. Coordinates and step sizes come with the samples. |
| `delegate_analysis` | Give a read-only worker one question. The caller continues its turn and receives the result later. The worker can use `sample_terrain` and calculate detour waypoints, but cannot issue orders. |
| `codemode` | Analysis workers use `codemode` to combine read-only calls and calculate in JavaScript. |

Large results from either report tool return `report_page`. Each JSON `entries` item has a `path` (object keys or zero-based array indices) and a `value`. For example, `{"path":["own_units",0],"value":{"id":"actor-2"}}` gives the first unit row. To reconstruct the report, place each value at its path; when `append_text` is true, append to the existing text at that path. Pass `next_page` as `page_token` alone to `read_report` until `next_page` is null. All pages share one `snapshot_sequence`, and delta pages also carry `base_snapshot_sequence`. Starting another explicit report read replaces the unfinished read. An incomplete read never becomes the base for a delta.

Aircraft and helicopter reports show `fuel_remaining_pct` relative to current fitted capacity. `null` means a percentage is unavailable; `fuel_unlimited: true` identifies unlimited fuel. `read_fuel_range` returns `snapshot_sequence`, `observed_simulation_s`, and `results` in requested order. Each result includes `actor_id` and `status`. When `status` is `ok`, `estimate_nmi` is a number or `"unlimited"`. A numeric estimate includes the stock return allowance when a destination is assigned and may be negative. For fixed-wing aircraft, `command_mach` and `altitude_ft` are included when available. `range_unavailable` means the current snapshot has no estimate for that actor.

`electronic_warfare.jammed` reports ECM coverage on own units and identified contacts covered by our emitters. It does not report a radar outage. `jam_bearings_true_deg` gives directions to sources: `own_sensors` comes from the stock own-unit arcs and carries their sample time; `estimated_from_own_emitter` uses the snapshot's live plotted fix and an own emitter's position. `electronic_warfare.jamming` marks a contact recently reported by our ESM as a source of incoming jamming. A bearing-only source stays bearing-only. Use the normal report or updates to check coverage after `jam_point`.

The host uses the bundled land chart to select moving surface ships within about 20 nmi of shore for native `course_terrain` sampling. Offshore the field is omitted; absence does not mean clearance. If the chart is unavailable, moving surface ships use native sampling. The bridge checks 10 nmi ahead along actual motion. Only `land_ahead` wakes the owner, with the approximate distance, intersection and sample time. `unknown` is not a clear path; `clear` means only that the sampled points were water. Requested terrain maps and waypoint land checks work anywhere.

## `contact_info` — inspect one track

Pass `{ "track_id": "track-7006" }` from your side’s current plot. On success, the tool returns the contact detail and observation stamp. A removed track returns `destroyed` with its confirmation event if the event is still in the report, or `track_unavailable` otherwise. The lookup changes no order and leaves the report cursor untouched.

Routine reports include `last_detection_sim_s` when the track's detection time is known. Compare it with the report's `simulation_s` for freshness. The current plotted position can be extrapolated; the timestamp identifies the detection evidence, not when the current estimate was calculated.

`own_unit_destroyed` and `contact_destroyed` confirm losses of units. The bridge observes the native Destroyed flag on owned units and on unit contacts in the side plot. It removes those wrecks from the active roster or contact list. A lost fix, dormant contact, or hit without destruction is not confirmation.

- `detected_signatures` lists up to eight decoded keys, categories and available labels, e.g. `Radar_Weather_Radar` / `ESM` / `Airliner Weather Radar`. `null` means unavailable; `[]` means no decoded signatures in the available state. `detected_signatures_truncated` indicates additional resolved signatures were omitted. These are accumulated side-plot detections, with no per-signature age or observer. Candidate equipment, live emitter status and inferred affiliation are separate.
- `detections` lists bounded local or received reports with observer and age when available. `detections_known: false` means unavailable, `detections_truncated` means more eligible rows than the eight-row cap, and `detections_scan_limited` means the native scan stopped short. Sonar dB and ESM watts are received readings separate from the signature list.
- `history` separates material plot changes, mark/hail receipts and the last fix from current evidence. A receipt is an acknowledgement or outcome, and a past fix is not a current position. Motion detail retains the estimate source, source ages and sampling window where reported.

## `plan` — queue or revise a native route

`plan` writes to Sea Power’s native route queue. Use it to sequence approach, waypoint actions, and exit. You can queue ship waypoints during flight operations; Sea Power keeps the deck’s heading hold until those operations end.

For surface ships and submarines, the bridge samples fixed movement legs against native terrain before changing the queue. A land rejection (`native_route_crosses_land`) leaves the previous route intact and returns `native_receipt.route_land_intersection` with the one-based `leg_number` from the submitted `legs` and `point` (`latitude_deg`, `longitude_deg`) near the first sampled intersection in travel order. For a loop's closing leg, the number is `1` (the return to the first waypoint). Use that point to plan a detour. Only land blocks a route, not shallow water or the submarine's requested depth. Unavailable terrain or an unknown leg origin does not block a route; a fixed destination can still be checked on its own. Admission is not a clearance guarantee: sampling can miss small obstacles, and doesn't cover turns or formation width.

**Example: approach with radar activation, native formation area attack, then continue.**

```json
{
  "actor_id": "actor-2",
  "link_id": "current-link",
  "movement_scope": "formation",
  "legs": [
    { "point": { "latitude_deg": 14.6, "longitude_deg": 142.7 }, "speed": "full", "surface_radar": true },
    {
      "point": { "latitude_deg": 14.8, "longitude_deg": 142.3 },
      "attack": { "area": { "kind": "area_center", "area_id": "area-3" }, "radius_nmi": 12 }
    },
    { "point": { "latitude_deg": 14.6, "longitude_deg": 142.9 }, "posture": "tight" }
  ]
}
```

### Top-level fields

| Field | Required? | Meaning |
| --- | --- | --- |
| `actor_id`, `link_id` | Yes | Address an owned unit using its current ID and link. For a formation route, address its leader. |
| `movement_scope` | On a leader | `formation` for a leader; `unit` is the default otherwise. The host supplies the formation roster; it is not a model operand. |
| `legs` | When planning a route | One to eight for a new route. A revision can supply `[]` to clear only unstarted legs. A running leg retained by a revision counts toward the eight-leg limit. |
| `replace_route_id` | For revisions | Exact native route task ID from `active_tasks`. Replace unstarted owned legs while preserving the active leg, including while native steering makes that leg unsafe to release. |
| `edit` | For a change at one waypoint | Supply `legs` and `{ "placement": "before", "leg_id": "leg-3" }`. Use `before` or `after` to insert, or `replace` to substitute legs for the named waypoint. `waypoint_queue` gives execution order, IDs, source and started state. `queued_waypoints` carries the coordinate list when the editable queue is unavailable or shows different geometry. Scenario and commander legs can be replaced; other native legs can serve as anchors. For a loop, revise the circuit with `replace_route_id`. |
| `loop` | Optional | `true` repeats two to eight absolute navigation legs after verified completion. No attacks, visual ID, relative hold, or terminal action inside a loop. |
| `op` | Instead of `legs` | `return_to_base`, `cancel_rtb`, `return_to_station`, `refuel`, or `release_route`. These issue an order now. |
| `tanker_id` | For immediate `refuel` | Owned compatible airborne tanker. The receiver must advertise `refuel`; `can_receive_fuel` only describes an airborne receiver's fit. |
| `route_id` | For `release_route` | Exact owned navigation task ID from `active_tasks`. |

For example, `{ "op": "return_to_base", "actor_id": "actor-8", "link_id": "current-link" }` starts stock recovery now. A final leg with `finish: "return_to_base"` requests recovery after that leg instead. Recovery blocks new routes, can reset weapons posture, and can prevent attack alignment. Use `cancel_rtb` on an aircraft advertising `can_cancel_rtb` to clear en-route recovery before the landing circuit. Check a fresh `navigation_scope` and `waypoint_queue` before replanning; cancellation itself gives no new course. `BingoFuel` is locked out. `return_to_station` replaces the addressed follower's route with a native station approach. Exact release does not recall launched weapons.

### Fields on each leg

| When | Fields | Meaning |
| --- | --- | --- |
| Destination | **Exactly one of** `point`, `relative`, or `sonobuoy_line` | A point can be coordinates, a published area center, or a current contact estimate. A relative leg follows another owned actor. A buoy line is a separate leg form. |
| Leg start | `speed` | `stop`, `slow`, `half`, `standard`, `full`, `flank`, `reverse`. |
| Absolute leg start | One of `vertical`, `altitude_ft`, `depth_ft` | Aircraft presets: `very_low`, `low`, `medium`, `high`, `very_high`, `cruise`, `ceiling`. Submarine presets: `surface`, `periscope`, `shallow`, `above_layer`, `below_layer`, `deep`, `very_deep`. Numeric altitude: 0–100,000 ft; positive-down depth: 0–10,000 ft. These are input bounds, not a promise of platform performance. |
| Leg completion | `air_radar`, `surface_radar`, `active_sonar`, `towed_sonar`, `emcon` | Optional booleans. The four fitted sensor fields explicitly switch on or off. `emcon: true` requests native silence; `false` does not automatically enable emitters. Use explicit sensor settings for that. `towed_duration_s` is optional when deploying towed sonar: greater than 0, at most 86,400 simulated seconds. |
| Leg completion | `posture`, `visual_track_id` | Stock weapons posture `hold`, `tight`, or `free`, without changing the surface auto-attack override; optional visual identification of a current positioned track. Put sensor/posture preparation on an earlier leg if it must precede the attack. |
| Final leg only | `finish` | `return_to_base`, `return_to_station`, or `refuel` with `tanker_id`. Refuel must still be available at arrival; `BingoFuel` locks out new orders. An order is not observed fuel transfer. |
| Native attack trigger | `attack` | Absolute legs only. Choose one form below. The game's attack trigger can differ from ordinary waypoint arrival. |

**Point forms:** `{ "latitude_deg": 14.8, "longitude_deg": 142.3 }` (optional `kind: "coordinates"`); `{ "kind": "area_center", "area_id": "area-3" }`; `{ "kind": "contact_estimate", "track_id": "track-7006" }`. These resolve to fixed points at submission; a `track_id` inside `attack` instead binds a native target.

**Relative form:** `{ "reference_actor_id": "actor-4", "bearing_deg": 90, "distance_nmi": 3, "rotate_with_reference": true, "hold_station": false }`. Bearing is 0 to less than 360 degrees; distance is greater than 0 and at most 100 nmi. `hold_station: true` is final-leg only. Set sensors, posture, or other arrival actions on an earlier leg before an indefinite hold.

### Single units and formations

An eligible independent unit or follower can take its own waypoint plan with `movement_scope: "unit"` (the default). A follower can maneuver independently without leaving the formation or changing commander. A formation plan is queued on the **leader**, not copied to every member.

| Waypoint order | What a leader-scoped plan does |
| --- | --- |
| Route and pace | Sets the leader’s route and pace. Following ships keep station through native behavior. |
| Altitude/depth | Sets the leader’s leg intent. Do not assume every follower uses the same altitude or depth. |
| Sensors and weapons posture | The waypoint uses stock setters. Search radar and active sonar can propagate to following members where fitted; weapons posture follows the native control mode. Towed sonar and EMCON follow their own stock rules. The companion does not copy the fields to followers. |
| Explicit attack or Auto Attack Area | Lets the game recruit eligible native participants. An explicit fitted-weapon formation attack requires a non-`local` mode and suitable matching ammunition. A single-unit attack does not request formation participation. |
| Visual ID, terminal RTB, station return | Addresses the selected actor, not all followers. Station return is follower-only. |

### Three `attack` forms

| Intent | Example `attack` object |
| --- | --- |
| Fitted weapon against a reported track | `{ "track_id": "track-7006", "weapon_id": "weapon-2", "rounds": 2 }` |
| Fitted weapon or compatible store against a point | `{ "point": { "latitude_deg": 14.8, "longitude_deg": 142.3 }, "weapon_id": "weapon-2", "rounds": 2 }` |
| Stock detected-only Auto Attack Area | `{ "area": { "kind": "area_center", "area_id": "area-3" }, "radius_nmi": 12 }` |

Fitted-weapon forms accept 1–32 `rounds` and optional `salvo`: `per_launcher` (default), `per_target`, or `total`. Native fit and salvo constraints still apply. The explicit formation attack needs a non-`local` formation mode. Auto Attack Area accepts a radius greater than 0 and at most 200 nmi. Detected-only means an entry in the side’s native plot table, not necessarily a fresh reported fix; Sea Power also uses native positions for the area check. The model does not receive those positions or the internal candidate list.

**Sonobuoy line.** When `native_waypoint_options.sonobuoy_line` is true on a unit-scope aircraft, provide a leg with `sonobuoy_line: { start, end, weapon_id, spacing_nmi }`. Start and end are point references; spacing takes a stock choice (1, 2, 4, 5, 8, or 10 nmi). The companion queues an approach to the start, then individual native point drops, using the stock interval and endpoint rule. The approach and each drop count as legs in the eight-leg limit; a line cannot be part of a navigation loop. `native_route` lists the expanded legs. Watch `sonobuoy_deployed` for actual drops. The aircraft's mode at release determines depth.

**Source:** [waypoint schema and operand resolution](../companion/host/native-route.ts), [`plan` declaration](../companion/host/theater.ts), [native audit](NATIVE_ACTIONS.md#native-waypoint-planning).

## `act` — issue one native order now

Pass the unit's `actor_id` and the current report's `link_id` at the top level. Put `op` and its operation-specific arguments inside `action`. An engagement request can take time to align and release. Ordinary actions leave the waypoint queue in place while the game can temporarily take over movement for alignment or reactions. Explicit formation changes can affect native routes.

```json
{
  "actor_id": "actor-3",
  "link_id": "current-link",
  "action": {
    "op": "set_doctrine",
    "value": "free_air"
  }
}
```

| `op` | Additional fields |
| --- | --- |
| `attack_track` | `track_id`; Sea Power chooses the weapon. |
| `engage_track` | `track_id`, fitted `weapon_id`, and `rounds` (1–32, or 1 for one native gun firing window). |
| `engage_point` | `destination`, fitted point-compatible `weapon_id`, and `rounds` (same bounds). |
| `deploy_store` | `weapon_id` for one supported untargeted expendable. |
| `set_unit_speed` | `speed_knots`; `movement_scope: "formation"` on a leader. |
| `set_vertical_preset` | `action`: `set_height` or `set_depth`; `preset_id`. |
| `set_doctrine` | `value` from `doctrine_choices`: `hold`, `tight`, `free_air` (Weapons Free vs Air), or `free_air_surface` (Weapons Free vs Air and Surface). Both Free choices set native posture to Free and write a unit-level surface auto-attack override. Land units bypass that filter and do not offer `free_air`. Check `observed_doctrine` and `resolved_auto_engagement.auto_attack_surface`. |
| `set_emcon`, `silent_running` | `state`: `on` or `off`. |
| `set_submarine_mast` | `action`: `raise` or `lower`. |
| `set_sensor_power` | `setting_id`; `state`: `on` or `off`. |
| `set_radar_role` | `role`: `radar-air-search` or `radar-surface-search`; `state`: `on` or `off`. |
| `set_sonar_mode` | `setting_id`; `mode`: `on`/`off` for the active-sonar group, or `active`/`passive` for a device. |
| `set_sonobuoy_mode` | `mode`: `above_layer`, `below_layer`, or `intermittent`, from the aircraft's `sonobuoy_mode_choices`. Confirm the aircraft-wide setting in `observed_sonobuoy_mode`; it remains in effect for later releases. |
| `set_towed_array` | `system_id`; `state`: `deploy` or `retract`. |
| `jam_point` | `destination`: a point reference. |
| `radio_identify` | `track_ids`: one to eight distinct current tracks. |
| `visual_identify` | `track_id`: a current positioned track. |
| `mark_contact` | `track_id`; `affiliation`: `friendly`, `neutral`, or `hostile`. |
| `cancel_action` | `action`: `visual_identify` or `jam`. |
| `release_engagement` | `task_id`: exact owned engagement in `active_tasks`. |
| `cease_fire` | Address one unit. Clears its attack work, including attack waypoints; stops offensive jamming and laser guidance; sets Weapons Tight. |
| `formation_cease_fire` | Address the current native leader. Applies the stock formation stop without recall or a posture change; independently maneuvering members may continue. |

All operations use the unit’s advertised fit and current IDs. A cease-fire order does not direct a withdrawal course or request recovery; check the resulting activity and route before retasking. `native_receipt.status` distinguishes states such as `accepted`, `acknowledged`, `observed`, `rejected`, and `unconfirmed`. Check the next observation for launch, landing, arrival, or a setting change. For hails, use `radio_results` for each track’s outcome; check the plot for identification.

**Source:** [`act` schema](../companion/host/theater.ts), [engagement variants](../companion/host/native-orders.ts).

## `formation` — inspect and edit native formations

Call `{ "actor_id": "actor-7", "action": { "op": "inspect" } }` to read a follower's assigned station, or pass its leader to read pattern, spacing, control mode and all member stations. `snapshot_sequence` and `simulation_s` identify the observation. `following_formation` and `on_station` describe current behavior; `station` is the assignment. Geometry is omitted from scheduled commander reports, and this read leaves the report cursor alone.

For edits, pass `actor_id` at the top level and put the current `link_id` inside `action` with `op` and its arguments. The host supplies the exact current roster; the bridge rechecks it before applying the edit.

| `op` | Additional fields and effect |
| --- | --- |
| `change_station` | Address a surface follower with `can_change_station`. Pass `station: { bearing_deg, distance_nmi, bearing_frame }` with `bearing_deg` in `[0, 360)` and `distance_nmi` greater than 0 and at most 100. Use the inspected `bearing_frame`: `heading` rotates with the leader; `chart` stays fixed in the map's axes. The edit changes the assigned station and replaces the follower's route, preserving its height offset and following flag. |
| `reform` | Address the flight leader. Supply `pattern`, `spacing`, or both from `reform_choices`; an omitted field keeps its current value. Spacing-only edits require a supported current pattern. Stock reform can replace every occupied follower's route and does not teleport them. |
| `set_control_mode` | Address the leader; `mode`: `local`, `follow_leader`, or `synchronized`. |
| `detach`, `disband` | Address the member for detach or the leader for disband. Read back the membership or successor before routing. |
| `join`, `merge` | Address an independent unit or the source leader, respectively, and pass destination `leader_id`. Both formations must have the same commander. |

`native_receipt.formation_route_effects` reports observed waypoint removals and any exact owned route displaced by the edit. Use `inspect` after a fresh observation to verify the layout and later station arrival. Use `plan` for temporary maneuvers and return to an existing station; use `act` for formation cease-fire.

## `flight_deck` — order aircraft launches

Theater commands every deck, including those on assigned ships. `flight_deck.commander` shows that authority separately from the platform's `commander`. Pass the deck's `actor_id` and current `link_id` at the top level. Put `op` and its arguments inside `action`.

Use `read_report` with `section: "deck"` and the deck's `actor_id` in `actor_ids` to compare standby loadouts and pending groups. `stores` lists the game's preset ammunition as `reference_id` and `rounds_per_aircraft`. An empty list means no listed ammunition; `null` means the fit was unavailable to inspect. Use `lookup_reference` for nominal weapon range and check the airborne aircraft's actual fit after takeoff.

| `op` | Additional fields |
| --- | --- |
| `launch` | `aircraft_id`, `loadout_id`, and `count` (1–16 and subject to deck availability). Use `flight_deck.standby_aircraft`. |
| `authorize_launch` | `launch_id` of a ready, held group in `flight_deck.pending_groups`. |
| `cancel_launch` | Use `launch_id` from `flight_deck.owned_pending` to cancel aircraft still pending spawn. Use `aircraft_actor_id` from `flight_deck.force_recoverable_aircraft` to Force Recover one eligible grounded aircraft already in the launch workflow. |

`pending_groups[].count` is the number still waiting to spawn; `launch_task_count` counts aircraft already in the launch workflow. After a Force Recover request, check the deck and other aircraft for clearance or renewed movement. Takeoff is a separate observation. For recovery of airborne aircraft, the aircraft commander uses `plan` with `op: "return_to_base"`; `landing_in_progress` reports an active landing sequence. A confirmed landing goes to both Theater and the aircraft commander. Check current standby availability before relaunching.

## Assignment tools

| Tool | Arguments | Effect |
| --- | --- | --- |
| `assign_task_group` | `name`, optional `actors`, optional `order` | Theater only. Supply both for a new assignment. Existing groups can get a roster-only or objective-only update. A roster replaces the full list; it cannot split a native formation. |
| `release_units` | `actors`, `handoff` | Task commander returns units and their ongoing work to Theater. A native formation must be released whole. |

`send_message` carries directives, requests, and changed commitments between Theater and a task commander. Theater-to-task defaults to `steer` (pending steers arrive together after the current tool round); task-to-Theater defaults to `queue` (after the current answer). Both start an idle recipient. The sender sees its pending outbound messages on subsequent model requests. Supply `replaces_submission` to supersede one still-queued message to the same recipient. A placed message needs a new correction. Use the assignment tools to transfer authority; a message alone leaves the roster intact.
