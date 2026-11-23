# Sea Power AI Mod

## Commander companion (v2)

With Node 22.19+ and npm installed, run `npm ci` once, then `npm start`. Open the printed local URL. In **Replays**, opening a bridge capture also loads its Tacview recording if the companion can identify a unique match in the local Sea Power logs. Otherwise, use **Attach Tacview** for that replay, or **Import recording** to save a `.jsonl` trace and a matching `.acmi`, `.zip` or `.gz` together in this browser’s library. Either source also works on its own.

**GNOME app list.** After `npm ci`, run `npm run build` and `npm run desktop:install` once. Open **Sea Power Commander** from GNOME to start the local companion in your default browser, or reopen it if the host is already running. The shortcut uses this checkout and the built web files; rerun `npm run build` after updating those files. Closing the browser does not stop the host. To remove the shortcut, remove `sea-power-commander.desktop` from your user `applications` directory (`~/.local/share/applications` by default).

The **⋯** menu beside the map button has **Restart** (restart the companion backend and reload this page) and **Stop** (stop the backend and close this tab if the browser allows it). Neither action closes Sea Power. The bridge handles its own command cleanup when the backend disconnects; a restart reconnects when the bridge is ready. Restart requires Node's POSIX process-replacement support.

**Snapshot** and **Tacview** share the playhead and transcript. Scrubbing brings the nearest message into view without clipping the feed to a time window. Clicking an entry expands it in place and seeks to its timestamp. The playback speed also sets the step size: at 5×, the arrows move five simulated seconds. In live or replay, choosing a task feed dims only player-side units outside its roster. Contacts stay at full brightness. In Tacview, only units that match the snapshot by a unique name and compatible type can be dimmed.

In **Settings**, pick a preset accent or choose **Custom…**. Ice blue is the default. Your choice applies immediately and is remembered in this browser. Theater and task commander settings save automatically and take effect from the next mission. Both roles default to **Long** working context; this is a local compaction setting, not a Copilot plan or tier. Existing selections are kept. **Catalog** lets you look up available actions and contact report fields. See [epic #98](https://github.com/heyustudio/sea-power-ai-mod/issues/98) for the live attachment and orchestration milestones.

For live provider checks, run `npm run copilot:login` in your own terminal and complete GitHub’s device authorization. `npm run copilot:login -- --status` checks configuration without sending an inference request. `npm run copilot:probe -- --live` exercises three Pi sessions with a harmless tool and synthetic data. Replay requires no account. The provider probe does not attach to Sea Power.

The original Python implementation, CLI, tests, and reproduction tools are in the [MVP archive](archive/mvp-python/README.md). They are not required to run or test the companion. The active adapter and canonical native action catalog remain at the repository root.

**Side-by-side play.** Toggle **Show map** off to give the commander feed the full window, or choose **Fullscreen map** to expand the chart while keeping replay controls visible. Press **Esc** to exit fullscreen. Clicking a marker opens its track details, including recorded weapons and flight-deck information when available. Contact speed prefers the game’s report; estimated speed and course over ground use the same player-side position history in live and replay. Narrow windows start without the map unless you've chosen a layout; the browser remembers your choice.

**Map labels.** Nearby tracks with the same name or numbered flight callsign can share a caption, such as `RGM-109B (8)` or `Gunfighter 1 (4)`. This count refers to visible symbols, not a native formation. Panning keeps captions on the same side of their symbols while they fit. Near an edge or map control, a caption can move or drop out. Zoom in to separate tracks, or select a symbol for its individual name and details.

**Commander feeds.** Live opens on All feeds. Use **Feed** to switch to Theater or a task commander without scrolling through other threads. The pinned **Message Theater** composer always addresses Theater, even while you read a task feed. Press **Enter** to send or **Shift+Enter** for a new line. Automatic reviews, game events and tool details are collapsed by default; expand them for the recorded facts and original payload. A row labeled `Replying…` shows public reply text as it arrives. The completed reply replaces that row and is saved once in the match recording.

**Feed clocks.** Click the time next to the Live badge or beside the replay scrubber to cycle elapsed time, Zulu (`Z`), and the game's local time (`L`). Live uses the game's current map-local offset; snapshot replay uses the offsets recorded for that scene. Older captures without clock data show elapsed time, or also Zulu if a paired Sea Power Tacview recording starts at mission zero. Original records keep their elapsed timestamps.

Both roles receive the same frozen opening briefing and initial orders, including task commanders created after a reconnect. Later published orders arrive in the live reports. A new task assignment supplies its full roster, order and shared baseline. With `assign_group`, omit `order` to change only the roster, or omit `actors` to change only the order. When supplied, `actors` replaces the full roster; an empty roster ends the assignment. The task commander receives only the fields that changed, and a no-op does not wake it. Ordinary replies stay in their thread; use `send_message` for a short directive, request or decision.

**Background analysis.** Either commander can call `delegate_analysis` with an in-game question and continue without waiting. Jobs use the match’s task commander model and can fetch player-side snapshots, reference data and waypoint program status themselves. Each gets its own report cursor and sandboxed JavaScript for calculations; workers cannot order units, change assignments, send peer messages, or delegate. There is no per-commander job count limit. Each job has a two-minute wall-clock deadline, and its result comes back in the requester’s feed as a follow-up, not a game order. Late results do not wake retired assignments.

**Shared picture, one commander per unit.** Theater and every task commander see the same detailed player-side units, assignments, native orders, companion programs and observations. Each conversation has its own change cursor. Theater’s `assign_group` transfers command immediately, even for a unit with orders in progress. `release_units` hands units back to Theater and ends the assignment if none remain. A transfer sends no game order, replays nothing and does not interrupt native queues or companion programs. Use messages for orders, requests and commitments, not plot summaries.

**Flight-deck command is separate.** Theater owns launch and pending-launch orders on all decks, including assigned ships and airfields. The shared report shows `flight_deck.commander` alongside the platform's own `commander`. Airborne aircraft and their recovery orders follow ordinary unit assignments.

**Air support.** Theater plans sorties early, including using radar-equipped ASW helicopters for surface scouting. It can retain scouts for shared coverage, assign them to the task they support, or form a dedicated air task after observed takeoff. Task commanders request the support they need; no sorties or handoffs are automatic.

**Capture faults and reconnects.** A failed native read or observation encoding clears the live picture. After confirmed cleanup, the bridge may retry a read failure automatically, at most once per 30 real seconds. If it instead offers a manual retry, **Reconnect** appears in Live. This also covers observation encoding failures on updated bridges. A click accepts one fresh connection; it does not restart Sea Power or replay commands. Authority, clock, and roster/plot-admission failures do not offer a retry. If the bridge is no longer offering a connection and Sea Power is still open, restart the game with the bridge enabled. A browser-to-companion interruption is separate and retries automatically. A resumed match starts from a fresh baseline; reconcile any unfinished work there. Capture diagnostics stay local in the BepInEx log; Live shows a short reason.

**Review intervals.** Theater’s first automatic review waits until 30 simulated seconds into the mission. An operator prompt can start a turn sooner. Recurring reviews use **real seconds**, independent of time compression: Theater defaults to five minutes and task commanders to two. Saved numeric interval choices apply in real seconds; profiles stay fixed for the match. Event wakes remain immediate when advancing and do not postpone routine reviews. Pause does not generate automatic turns or a backlog.

**Context recovery.** Both commanders start background compaction at 80% of their selected working window. If model summarization fails after Pi's retries, the next automatic compaction can use a short local recovery note instead. It keeps recent turns and the saved transcript, discards the older history from model context, and directs the commander to read a fresh player-side report. Assignments and native orders are not changed or replayed. Older conversation-only commitments may need reconfirmation. Local recovery still needs a model response to resume decisions.

**Time compression.** The companion bridge provisionally accepts every stock speed Sea Power offers, including sub-1× speeds. It does not change the game’s speed or maximum setting. Above 10× the game uses approximate physics. Use very high compression for quiet transit on existing routes, and slow down for time-sensitive decisions: freshness limits still apply, so the game can advance too far for a new order to apply. If a rate exceeds the connected bridge’s command limit (10× on older bridges), live observations and existing native orders continue while new AI orders and automatic reviews wait. Lowering the rate resumes reviews from the latest observation.

**Automatic updates.** Scheduled reviews push a player-side baseline or delta to both roles. Event-only Theater wakes carry just the event facts without moving the report cursor; task commanders also receive a player-side update. New mission reports and objectives can wake both roles. Track destruction wakes only commanders with an exact active target reference; other destructions are batched into the next automatic review. Unit events usually go to the current commander. Repeated snapshots don’t resend the same event, and a busy commander gets a batch rather than a turn per event.

**Contact wakes.** Theater gets `contact_new` for a first-seen hostile track or a first-seen track with unknown affiliation that is not yet identified, regardless of range or whether it has a position fix. The same event, or a known track newly marked/reported hostile, wakes a task commander if its current reported fix is within 100 nmi of any assigned unit. Simultaneous contacts are batched, and a track first seen hostile produces one new-contact notice per recipient. Friendly and neutral arrivals, repeated fixes, and movement into the bubble alone don't trigger this rule. Existing exact-target wakes still apply.

Use a supplied update directly. For an on-demand refresh pass the last report’s `snapshot_sequence` to `read_player_changes`. A full read also resets that conversation’s cursor: the next delta updates that full picture (`own_units` indexed by `id` becomes `units`). If the base was lost, omit `since` for a fresh baseline. A notice alone is never a base.

**Combat delegation.** Theater assigns all combat units to task commanders, each with one short objective. Task commanders execute without asking Theater to reconfirm delegated decisions, and escalate only concrete blockers they cannot resolve. Both roles are instructed to take viable in-game engagements against hostile contacts rather than wait for perfect information or support. The mission rules and native capabilities still apply. Passive or support assets such as surveillance AWACS, merchant ships and facilities may stay under Theater when appropriate to their mission role.

**Planning and immediate actions.** On the `waypoint-v1` bridge, `plan_waypoints` queues native legs and also handles immediate RTB, return to station, and exact route release. `take_action` handles immediate unit orders, exact engagement release, and formation mode, detach, and disband. Formation changes can alter routes; ordinary immediate actions do not edit the plan. Each unit’s `available_actions` names its operations. Older bridges retain the single-leg program and direct tools. See the [tool reference](docs/COMMANDER_TOOL_REVIEW.md).

**Native waypoint plans.** Submit up to eight legs for a unit or formation leader, with absolute points or supported relative legs. Leg speed and altitude/depth apply at start. Stock fitted sensor settings, weapons posture, visual identification and terminal RTB or station return can be attached to completion. An `attack` leg takes a fitted weapon and a current track or compatible point; `area` plus `radius_nmi` instead uses stock **detected-only Auto Attack Area**. The game chooses eligible formation participants and trigger timing. Detected-only means a native side plot entry, not necessarily a fresh reported track, and the game uses native positions for the area test. The model gets no hidden coordinates or candidate list. See [the native audit](docs/NATIVE_ACTIONS.md#native-waypoint-planning).

The current `native_route` shows the bridge’s pending legs and the route handle is in `active_tasks`. Pass `replace_route_id` to replace unstarted legs without resetting the active leg. An empty replacement removes only future legs; `op: "release_route"` can stop the exact route. Plain intermediate arrivals batch into the next automatic review. Attack triggers, waypoint completion actions (such as sensors, EMCON, weapons posture or recovery), unconfirmed finishes, and route outcomes wake the owner without pausing the route. A triggered order is not a confirmed effect.

**One commander per formation.** Assign or release an entire native formation, even if a member maneuvers independently. `take_action` can detach a member or leader, join an independent unit to an existing formation, merge two formations with the same commander, set control mode, or disband. A detached leader can leave a native successor; verify the reported leader and route it explicitly. A formation route does not silently recruit new members or migrate its attack to a replacement leader.

**Sea Power reference.** Both roles can call `lookup_reference` with a `reference_id` or an exact name from the game’s current encyclopedia; `kind` (`platform` or `weapon`) can narrow a name lookup. Omit `section` to get all supported sections, or request a section such as `sensors_ew`. Results come only from the game’s loaded encyclopedia and definition caches; an older bridge or an unready catalog returns `reference_unavailable`, with no stock-file fallback. Results are nominal: loadout options are catalog choices, not a contact’s fit. Lookup results are recorded and do not advance the report cursor or issue orders. UI-generated charts, calculated cost breakdowns, and the UI’s combined single-loadout presentation are not yet exported. Automatic cards in battlefield updates are separate work.

**Native engagements.** `native_engagements` lists observed work against admitted tracks by phase (`queued`, `mount`, `in_flight`). Those phases, `air_defense_busy`, and the resolved doctrine are advisory, not bridge admission guards. Commander policy defaults to native missile defense on Weapons Tight. Against nearby hostile aircraft, prefer temporary Weapons Free on the assigned ship or combat aircraft, including CAP, and restore Tight when the threat passes. Use direct aircraft engagements when native engagement is unavailable or not responding to a relevant threat. Explicit missile intercepts are reserved for high threats with inadequate native coverage.

**Own-unit hits.** The bridge observes the native first-hit path for weapon and projectile blasts on owned units. `own_unit_hit` identifies the victim; it does not estimate damage or disclose an unreleased attacker. The event appears in `recent_unit_events` and can wake the current unit commander.

**Own-unit damage.** Reports carry `damage_state` and `critical_effects`. The bridge uses the same native integrity calculation as scenario conditions: compartment integrity for ships/submarines and weighted component integrity otherwise. The reporting bands are undamaged (99.9% or higher, within rounding tolerance), light (90%+), moderate (70%+), severe (35%+), and critical (below 35%); a native destruction flag takes precedence. A missing or unusable reading is `unknown`. The raw percentage is not exposed. Critical effects are separate: `immobile`, `sinking`, or `severe_fire` from native compartment state; `null` means they could not be assessed, while `[]` means none were reported. The current commander gets a notice when a known band changes or a critical effect appears. Theater also gets a notice if a formation leader becomes immobile or starts sinking, including when the game removes it from the formation in that snapshot. No gameplay orders are sent automatically.

In **All feeds**, task commanders have cool-colored row titles and a faint matching tint; Theater stays neutral. In a single feed, all rows use the neutral style. A clock icon means a prompt is queued in Pi’s inbox; a checkmark means Pi placed it in the commander’s conversation. Replay labels each prompt with its recorded sender and recipient (for example, `Operator → Theater`). Placement follows the playhead, including when seeking backward: a future prompt has no badge, and the inspector gives the full status. Older recordings without placement evidence show `placement not recorded`.

Replay tool rows show the recorded name, such as `Tool · assign_group`. Select a row to inspect that call’s original record. A call without a recorded name is labeled `Tool name not recorded`.

**Mission updates.** `read_player_report` includes the bridge’s current `mission_reports` list: published messages, briefing popups and released intelligence, with their text, native time when supplied, and truncation flag. `null` means the list was unavailable; `[]` means it was reported empty. `read_player_changes` sends the list when it changes. Later orders arrive through these reports; the theater retains its opening briefing and initial orders.

**Named mission areas.** In either report tool, match an order’s area name to a `label` in `mission_areas.by_id`. Each published area has a `center` and, on updated bridges, its map `radius_nmi`; an unreported radius is `null`. The area ID stays the same as its geometry updates. The geometry is for planning, not an objective-entry or completion test. `moving` and `completed` come from the game’s area record. A missing area report is `null`; an unavailable one carries `known: false` and the bridge’s `reason_code`.

**Player-side contacts.** Theater and task commanders can read `contacts` by game track ID in `read_player_report`. `read_player_changes` uses those same keys to add, update and remove tracks, even when `reported_contacts` (the count) stays constant. A track can have a `position_estimate`, a bearing only, or unknown geometry. A bearing sector’s origin and display extent describe the fan on the chart; neither is an estimate of the contact’s position or range.

Baselines and deltas carry a compact plot: affiliation, identification, type or known class, track state, geometry, height and usable motion. `detected_signature_count` gives the number of available signature rows (up to eight); an increase is a cue to inspect the track. Apparent motion from the plot and motion from separate received positions estimate speed and course over ground. They are separate from native `reported_motion` and do not wake commanders by themselves.

**Inspect a contact.** Use `contact_info` with a current `track_id` for decoded signatures, observation ages and sources, signal readings, uncertainty, detailed motion and bounded `history`. The result identifies the snapshot it came from and leaves the report cursor unchanged. Signatures are accumulated player-plot evidence, not proof of current emissions, equipment or allegiance. History keeps the first observation, up to four material changes and four mark/hail receipts, and a past fix when there is no current fix. It resets on loss of continuity. The [tool reference](docs/COMMANDER_TOOL_REVIEW.md#contact_info--inspect-one-track) lists availability and bounds. Native `contact_destroyed` observations remain in `recent_contact_events` and can wake commanders, including without a shot ID.

On the live chart and in snapshot replay, a bearing sector appears as a dashed fan from its reported origin. If a track loses its position estimate, its marker disappears. The fan uses the reported display extent, or a 20 nmi drawing length when none is supplied.

**Radio identification.** `radio_identify` takes the assigned caller’s `actor_id`, current `link_id`, and `track_ids` (one to eight distinct IDs from `contacts`). The caller must report `can_radio_identify`; a bearing-only track can be hailed. A hail can disclose the caller. The tool returns the native receipt and its per-track `radio_results`; a `reply_received` outcome does not establish a contact’s identity or affiliation. Check the subsequent player-side plot for those facts.

**Mark a contact.** `mark_contact` takes an assigned unit’s `actor_id`, the current `link_id`, a `track_id` from `contacts`, and `affiliation` (`friendly`, `neutral`, or `hostile`). The unit must report `can_mark_contact`. The mark applies to the shared player-side plot. The tool returns the requested label and native receipt; check `contacts[track_id].affiliation` in a later report for the observed label.

Both roles are prompted to mark unknown in-game tracks hostile when they meet the gameplay criteria: a clearly fast (>500 kts) lone aircraft, aircraft moving in formation at any speed, a surface ship at 20 knots or more, or a ship moving in formation with a known hostile. Mission rules and contrary evidence take precedence. For subsurface tracks, use reported movement and available in-game sensor evidence to distinguish possible submarines from biologics. The host does not classify tracks automatically, and a mark is not an engagement order.

**Visual identification.** `visual_identify` takes the assigned unit’s `actor_id`, current `link_id`, and a `track_id` with a current `position_estimate`. The unit must still report `can_visual_identify` when the order is sent. The receipt acknowledges the order; `contacts[track_id].identification` in later player-side reports shows any observed change.

**Cancel a platform action.** Call `cancel_action` with the assigned unit’s `actor_id`, current `link_id`, and `action: "visual_identify"` or `"jam"`. `can_cancel_action` means the bridge reports a cancellable platform action. Visual cancellation checks the order object, type and target. Jam cancellation stops only fitted emitters still carrying the bridge-issued point. If nothing matches the requested action, the bridge returns `no_matching_owned_action`.

**Unit activity.** `read_player_report` and `read_player_changes` expose each unit’s `observed_activity` from the current snapshot (`null` when unreported). Ships and helicopters aligning against a player-side track can report `observed_activity_reason: "target_too_far"` or `"target_too_close"` alongside `activity_target_track_id`. This is the native controller's current reason, not a launch or a final task outcome. For example, a unit can report `Aligning` while its `queued_waypoints` still contains the same route.

**Movement scope and speed.** When a unit reports `speed_scope`, use it as `movement_scope` in `set_unit_speed(actor_id, link_id, speed_knots, movement_scope)`. Omit scope for ordinary unit orders. A native leader requires explicit `movement_scope: "formation"`; this changes the leader’s pace, not each follower’s commanded speed. A follower still keeping station does not advertise an independent speed order. `command_speed_knots` is the setpoint; observed `speed_knots` is the magnitude of the signed native velocity, and is omitted if unavailable.

**Settings are unit-only.** Weapons posture, EMCON, sensor power, radar roles, and sonar mode apply to the addressed unit. A fitted sensor group refers to devices on that unit, not multiple units. The companion does not offer formation pattern or control-mode changes.

**Point ECM.** `jam_point` takes an assigned unit’s `actor_id`, the current `link_id`, and a `destination`: coordinates (`latitude_deg`, `longitude_deg`), an `area_center`, or a `contact_estimate`. The host resolves the point from the current player-side snapshot and rechecks `can_jam` before dispatch. The tool returns the native order receipt; an effect requires separate observation.

**Altitude and depth.** `read_player_report` and `read_player_changes` expose each unit’s immediate `vertical_presets`. Use the `set_vertical_preset` operation with the unit, link, action (`set_height` or `set_depth`) and exact `preset_id`. For an absolute native waypoint, use the stock `vertical` state or one of `altitude_ft` and positive-down `depth_ft`. Relative legs do not copy a reference’s altitude. Actual altitude (`observed_altitude_ft`) or depth (`observed_depth_ft`) comes from observations and is unknown if the game supplies no measurement.

**Submarine silent running.** When a submarine reports `can_set_silent_running`, its commander can call `silent_running` with `actor_id`, the current `link_id`, and `state: "on"` or `"off"`. The tool returns the native receipt. Read `observed_silent_running` in a later snapshot for the game’s Cavitation Forbidden switch value (`true`, `false`, or `null` if unknown).

**Fitted snorkel.** `set_submarine_mast` supports `mast_id: "snorkel"`. Supply the assigned unit’s `actor_id`, current `link_id`, and a `state` (`raise` or `lower`) from its `snorkel_choices`. A receipt acknowledges the order. Full and delta reports use `observed_snorkel` for the native position (`raised`, `lowered`, or `null` when unreported).

**Unit doctrine.** When an assigned unit reports `can_set_doctrine`, call `set_doctrine` with its `actor_id`, the current `link_id`, and `value` set to `hold`, `tight`, or `free`. The tool returns the native receipt. Reports expose `observed_doctrine` and, for ships, `resolved_auto_engagement`: the effective Tight-hostile-aircraft toggle, the Auto Attack Surface toggle, and the automatic SAM and anti-ship missile allowances for surface targets. The latter are read-only and include native inheritance. Eligibility by doctrine does not establish that the game will select or fire on a track.

**Stock inventory and task orders.** On `waypoint-v1`, use the [current action schema](docs/COMMANDER_TOOL_REVIEW.md#take_action--one-immediate-order). The table below is for older bridges, where `engage_target`, `deploy_store`, and `release_owned_task` are direct tools. Select IDs from `weapons` and `active_tasks` in the current report.

| Tool | `order.op` | Other fields |
|---|---|---|
| `engage_target` | `attack` | `track_id` (stock game selection) |
| `engage_target` | `engage_contact` | `track_id`, `weapon_id`, `rounds` |
| `engage_target` | `engage_point` | `destination`, `weapon_id`, `rounds` |
| `engage_target` | `engage_estimate` | `track_id`, `weapon_id`, `rounds: 1`; legacy capability only |
| `deploy_store` | `launch_weapon` | `weapon_id` (one fitted untargeted expendable) |
| `deploy_store` | `drop_sonobuoy_at_waypoint` | `destination`, `weapon_id` (eligible aircraft) |
| `release_owned_task` | — | `task_id` as a direct argument; use the program’s own release/stop for its handle |

Point references resolve against the current snapshot. The receipt contains the game’s task handle when one was admitted. Later `active_tasks`, `own_weapons_in_flight`, `recent_store_events` and objective reports supply separate evidence about what happened.

**Unit emission control.** `set_emcon` takes `actor_id`, the current `link_id`, and a `state` (`on` or `off`) from that unit’s `emcon_choices`. A receipt acknowledges the order. The unit’s EMCON posture is reported as `observed_emcon` (`null` when unavailable); individual sensor states require their own observations.

**Sensor power.** `set_sensor_power` takes `actor_id`, `link_id`, a `setting_id` from that unit’s `sensor_power` report, and `state` (`on` or `off`) from that row’s `choices`. A group is addressed by its group ID; an independently controlled device has its own ID. An empty choice list is read-only. Check `observed_power` after the receipt: a group can still report `mixed`.

**Search radar roles.** `set_radar_role` takes `actor_id`, `link_id`, a `role` (`radar-air-search` or `radar-surface-search`) from that unit’s `radar_roles`, and a `state` from the role’s current `choices`. The native receipt acknowledges the order. Full and delta reports show `observed_power` (`on`, `off`, or `mixed`) for each fitted role.

**Sonar mode.** `set_sonar_mode` takes `actor_id`, `link_id`, a `setting_id` from the assigned unit’s `sonar_modes`, and a `mode` from that row’s current `choices`. Use `on`/`off` for the active-sonar group and `active`/`passive` for an independent device mode. After acknowledgement, read `observed_mode` in a later snapshot; the group can report `mixed`.

**Sonobuoy lines.** An eligible aircraft can queue an approach and individual native drops with the `sonobuoy_line` leg in [`plan_waypoints`](docs/COMMANDER_TOOL_REVIEW.md#plan_waypoints--queue-future-work). All expanded legs count against the eight-leg route bound. `set_sonobuoy_mode` uses the aircraft’s advertised choices; `observed_sonobuoy_mode` reports its setting. Intermittent leaves above/below-layer alternation to the game. A deployment event confirms a drop, not its depth.

**Towed arrays.** `set_towed_array` takes `actor_id`, `link_id`, a `system_id` from the assigned unit’s `towed_arrays`, and an advertised `state` (`deploy` or `retract`). Each array reports its physical `observed_deployment`, its `powered` flag, and any native deployment speed limits. After the receipt, check later snapshots for `deployed` or `stowed`; the array can still be in transit.

**Return to station.** When a unit’s report shows `formation.can_return_to_station`, its commander can call `return_to_station` with `actor_id` and the current `link_id`. Sea Power replaces that follower’s waypoint queue with the approach to its assigned station. The tool returns the native receipt; later snapshots show `formation.following_formation` and `formation.on_station` separately. A follower can be following but still off station.

**Aircraft recovery.** `return_to_base(actor_id, link_id)` requests stock recovery for an assigned aircraft whose current report shows `can_return_to_base`. Sea Power chooses its assigned owned deck or configured virtual recovery point. A `native_recovery_ordered_not_landed` receipt acknowledges the order. The companion bridge’s `recent_observed_landings` lists timestamped physical landing completions by actor ID, including an assigned aircraft that has since left the roster. A deck in use, an absent aircraft, and virtual recovery alone do not establish a physical landing.

**Standby aircraft.** `launch_aircraft` takes `actor_id`, `link_id`, `aircraft_id`, `loadout_id` and the requested `count`. Select an available loadout from that aircraft’s entry in `flight_deck.standby_aircraft` on a deck you command. The inventory row reports the total stock (`count`) and the largest group available from one squadron (`max_launch_count`). Sea Power rechecks the fit for the requested quantity. The launch receipt acknowledges the queue request. Read a later `flight_deck.owned_pending` observation for a cancellable `launch_id`, or `recent_observed_takeoffs` for evidence of flight.

**Prepared aircraft.** Use `launch_prepared_aircraft(actor_id, launch_id, link_id)` for an existing group on a deck you command. Copy its `launch_id` from that deck’s `flight_deck.pending_groups`: `phase` must be `ready` and `launch_allowed` must be `false`. The order authorizes that group once, with its existing aircraft and loadout. `recent_observed_takeoffs` reports a separate native transition to flight, with the observed aircraft ID, deck ID and simulation time. It does not map a takeoff to a pending group by name or timing.

**Cancel a pending launch.** `cancel_pending_launch(actor_id, launch_id, link_id)` uses the addressed deck’s `flight_deck.owned_pending` list. Select a bridge-owned request with `cancel_requested: false` while `can_cancel_pending` is true. The native receipt acknowledges the abort request; removal can appear in a later snapshot. A pre-existing group remains outside cancellation authority even after its launch was authorized.

**Waypoint programs.** The theater or the unit’s assigned group can call `submit_waypoint_program` with the current `link_id`, an `actor_id`, an immutable `program_id`, and ordered steps. For example:

```json
[
  {"op":"navigate","result":"survey_stop","destination":{"latitude_deg":50,"longitude_deg":5}},
  {"op":"wait_arrival","ref":"survey_stop","radius_nmi":0.1},
  {"op":"release","ref":"survey_stop"}
]
```

Use the unit’s `navigation_scope` for movement. Set program-level `movement_scope: "formation"` for a native formation leader; it applies to every `navigate` step, whether fixed, relative, or a point reference. Omitted scope means `unit`, never an implicit formation order. A unit order to a follower can take it off station without detaching it. A formation order writes only the leader’s waypoint; the game handles following. If replacing an active route, use the native role for scope and the exact `replace_program_id`.

The host runs the sequence while the agent is free to do other work. `radius_nmi` uses the unit’s observed distance to its waypoint; omit it to wait for confirmed native arrival. Release uses the task handle from the named navigation result and skips cancellation if native feedback confirms the task was already retired. A unit’s `waypoint_program` is companion-side intent, distinct from its native queue. Inspect it in the report or by `waypoint_program_status(actor_id, program_id)`. An unfinished program reopened on a new attachment is reported as unknown and is not resent.

The current commander can stop the program with `stop_waypoint_program(actor_id, program_id, link_id)` or submit a new `program_id` with `replace_program_id` pointing to the current one. A pure wait stops without sending a native command. If an order is in flight or the program still holds a native waypoint, the host waits for the receipt and releases only the exact retained handle before starting the replacement. Other native orders are left alone. If cleanup is unconfirmed, inspect the result and the current native queue rather than resending.

`wait.until` tests the current player-side snapshot. `waypoint_program_status` shows the pending condition. Select published IDs when submitting; if evidence disappears, the program keeps waiting. The first match advances that step once, without another model call.

| `until.kind` | Condition |
|---|---|
| `contact_identified` | The selected `track_id` reports **identified**, not merely detected or classified. |
| `contact_affiliation` | The selected `track_id` reports the requested `affiliation`: `friendly`, `neutral` or `hostile`. |
| `objective_state` | The published `objective_id` reports the requested `state`: `active`, `completed`, `failed` or `cancelled`. |
| `distance_within` | The program’s `actor_id` is within `radius_nmi` of `destination` (coordinates, current area center or contact estimate). This is a geometric condition, not mission completion. |

A `navigate` destination such as `{"kind":"area_center","area_id":"area-7"}` uses an ID from `mission_areas.by_id`. When that leg runs, the host sends the latest published center as a fixed waypoint. If the area is unavailable then, the program stops before sending the leg. Later center movements do not move that waypoint or satisfy `wait_arrival`.

For `{"kind":"contact_estimate","track_id":"track-9"}`, choose a player-side track with a reported `position_estimate`. The leg uses the latest estimate when it runs and keeps that waypoint fixed afterward. If the track has disappeared or has only a bearing, the program stops before sending the leg.

**Following another owned unit.** A `navigate` step can instead use a relative destination:

```json
{"op":"navigate","result":"station","destination":{"kind":"relative_actor","reference_actor_id":"actor-2","bearing_deg":90,"distance_nmi":2,"bearing_frame":"heading","hold_station":true}}
```

Choose a different unit from `relative_reference_ids`. It may belong to another group: only the follower receives an order. `true` fixes the bearing on the chart; `heading` rotates the offset with the reference. Sea Power updates the target of the same relative task as the reference moves. A relative `wait_arrival` requires a radius and compares against the follower’s current native `active_waypoint`; a missing target leaves the wait pending. End the program with a station hold to follow until `release_held_station(actor_id, program_id, link_id)` or loss of the reference. On reference loss the host waits for the broker’s exact-task cleanup receipt.

### Live chart on Linux / Proton

1. With the game stopped, build `adapter/SeaPowerAi.PlayerBridge/SeaPowerAi.PlayerBridge.csproj` in Release against the installed game (`GameDir`) and BepInEx core (`BepInExDir`). Point `COMPANION_BEPINEX` at the staged BepInEx distribution (the folder containing `winhttp.dll`); set `SEA_POWER_GAME_DIR` if the installation is not in the default Steam library. Run `npm run bridge -- install --live` once.
2. With `curl` installed, run `npm run -s bridge -- steam-options`. Copy its one line into Steam → **Sea Power → Properties → General → Launch Options**. Replace any previous companion loader option, including an unconditional `WINEDLLOVERRIDES=winhttp=n,b`; preserve unrelated options. If you set a custom `COMPANION_PORT` for the host, use the same value when printing this option. The companion does not edit Steam settings or change your Proton version.
3. Launch with Steam’s normal **Play** button or, from **Sea Power Commander**, use **Live → Launch Sea Power** (CLI: `npm run bridge -- launch --live`). Either way, Steam checks the local companion once at game startup. If the host is running and the bridge is installed, Sea Power connects; otherwise the game launches stock. Opening the companion after a stock launch does not load the bridge into the running game; restart Sea Power normally to connect. The option does not depend on files in this checkout; remove it from Steam to undo the setup.

Both launches use the normal Steam game profile, including the same Proton prefix, saves, and settings. The bridge does not add a save format: a native save made in a stock scenario should load in stock on the same game build. Saves that depend on other mods still need that content. Commander conversations and companion-side programs are not part of a native save. The old direct launcher also used the default Steam save directory but bypassed Steam’s launch environment, including its media cache setup.

Scenario selection publishes the title, description and available English briefing text. The game can load its units while the opening briefing is on screen; the live chart waits for simulation advancement. Snapshots are recorded under `.companion/matches/` with the browser open or closed and can be reopened in **Sessions**. **Play with AI** is on by default and remembers your last selection. Uncheck it before starting a mission to watch without automatic AI play. Launching Sea Power does not change the setting. To remove the installation, exit Sea Power normally and run `npm run bridge -- remove --live` from the same directory. It only removes exact manifest files. Imported replays do not require a plugin.

Private development of a model-assisted commander for **Sea Power: Naval Combat in the Missile Age**, for personal gameplay.

This is a private hobby project, not a production or broad-distribution effort. Prefer simple implementation, targeted checks and occasional compact CI over defensive scaffolding and exhaustive validation campaigns.

**Goal:** a capable, adaptable AI commander that serves as an adversary to a human player, using native game execution without depending on the human player's UI.

**Current proving ground:** evaluate one commander playing the **player's role in unchanged native scenarios**, tuning prompts and harness—not model weights. After demonstrated capability, author **new scenarios** with it as the adversary. The benchmark role is not the final product architecture; see [agent instructions](AGENTS.md).

Native-scenario conversion and enemy-script takeover are not goals. Two-sided play/self-play is deferred, not a prerequisite. The game, native opponents, objectives and scoring remain unchanged during benchmark runs.

**Active architecture:** The TypeScript host uses Pi Durable and GitHub Copilot for separate Theater and task commander conversations. The managed bridge executes supported native orders; the companion also runs bounded JSON waypoint programs without executing arbitrary model-authored code. See [architecture](docs/ARCHITECTURE.md#active-companion-v2).

## Status

- [Companion v2 live evidence](https://github.com/heyustudio/sea-power-ai-mod/pull/99): two stock Red Sea Breakout runs completed both native objectives with operator prompts. The later run exercised Theater delegation and native orders from a task commander. This is not unattended acceptance. [Epic #98](https://github.com/heyustudio/sea-power-ai-mod/issues/98) tracks the remaining multi-commander live check: independent work, coordination and handoff through a native outcome.
- [Native command action catalog](docs/NATIVE_ACTIONS.md): build-pinned inventory with native mechanisms, bridge evidence and unresolved behavior tracked separately.
- [Native contact information catalog](docs/NATIVE_CONTACT_INFO.md): build-pinned map of player plot, derived, nominal and referee-only fields. Referee data is cataloged but not sent to commanders.
- [Player-role automation audit](research/PLAYER_SIDE_AUTOMATION_AUDIT_2026-11-16.md): several native AI behaviors are gated off for player units; native autonomy must be verified per role/settings/task, not inferred from opponent behavior.

### Historical v1 evidence

These are preserved milestones for the archived Python MVP, not statements about which features v2 supports.

- [Red Sea Breakout v17](docs/PLATFORM_COMMANDS.md#battlefield-view-and-expanded-surface-actions) completed both native objectives with Terra directing Yorktown under the independent-surface platform profile. The run used one compacting mission session across 21 reviews. [Commander Replay](docs/COMMANDER_REPLAY.md#red-sea-breakout-v17) shows the structured battlefield, orders, and native result. This is one stock mission result, not general mission or adversary acceptance.

- Native AI and scenario corpus research completed for installed game 0.9.2 / build 261113.
- Azure Decision-1 connectivity, primitive shapes and batching probed.
- Mission-brief-grounded snapshot evaluation v1: **23/24 held-out presentations**, from 12 authored cases—not game victories or evidence of closed-loop competence.
- The [candidate-v1 contracts](docs/CONTRACTS_V1_DRAFT.md) remain unfrozen. The archived Python package CLI only provides metadata/help; the explicit development hosts are separate tools in the archive.
- Initial [read-only player observation capture](docs/PLAYER_OBSERVATION_CAPTURE.md) has game-free poison-source/worker tests and a separately built opt-in plugin. One 0.1.0 native read/serialization/UI comparison completed with normal exit/rollback; the subsequent 0.1.1 capture remains inconclusive for classification. All commands stay unavailable; this is not production transport or a commander loop.
- A later 0.1.2 diagnostic reproduced the display lookup failure; **0.1.3 confirmed the UI-level Whale label** without raw species IDs or inferred affiliation. A guarded ten-step GNOME UI replay started the scenario without MCP/user navigation, and collection stopped on evidence rather than the one-hour watchdog. This narrow result does not upgrade the earlier captures or establish general source/command/model competence.
- [Bounded local transport primitives](docs/LOCAL_TRANSPORT.md) now have an opt-in [read-only observer bridge](docs/READONLY_BRIDGE.md), strict Python knowledge validation and a managed-producer → Python-receiver offline probe. The new 0.2.0 bootstrap/contact mappings have **not** been run natively. The [UI-led knowledge inventory](docs/PLAYER_KNOWLEDGE_BOUNDARY.md) distinguishes implemented projections from remaining mappings.
- A separate, explicitly armed [one-surface-ship navigation/cancellation bridge](docs/SURFACE_COMMAND_BACKEND.md) has bounded worker admission, native task primitives, strict command-profile validation, optional plugin and deterministic host. [One current-build native 0.1.1 case](https://github.com/heyustudio/sea-power-ai-mod/issues/10#issuecomment-6941644387) confirms authenticated snapshots/commands/feedback, actual own movement, exact cancellation/preserved-route checks, nine-step independent UI replay, normal exit and rollback. Speed, exclusive handoff and typed effect/completion remain unavailable/unimplemented; this is not combat/mission/performance acceptance. Read-only operation remains read-only.
- The [single-commander task core](docs/SINGLE_COMMANDER.md) now has one [real-time model operator-task pilot](https://github.com/heyustudio/sea-power-ai-mod/issues/11#issuecomment-6942538533): one bounded provider call selected a native waypoint; the ship entered the explicit goal region, then the harness released only that owned task and confirmed cleanup. This is not live mission-intent extraction, general tactical competence or mission victory. All native/model operations remain explicit-live and bounded; no model/weights/held-out optimization runs occur in CI.
- Initial [UI-visible objective capture](docs/PLAYER_OBJECTIVES.md) is now opt-in/offline-tested, with hidden-text poison tests, separate real status/default semantics and versioned stale-plan/citation handling. Plugin0.2.0/new objective mappings have not been run natively; briefing/intel/map geometry and autonomous whole-mission intent remain incomplete.
- [Native mission briefing/tasking](docs/MISSION_INTENT.md) uses native side data without UI objects. A first objective-conditioned native call chose to continue existing work (no forced command). Later Terra runs supplied native initial orders, three objectives and an area center without opening a briefing/map pane; the native-v3 program used that reference. Broad tactical and whole-mission capability remain unproven.
- The [Terra JSON-program runtime](docs/JSON_COMMAND_PROGRAMS.md) has one native single-actor course/review case: actual movement/feedback, explicit same-execution continuation after60simseconds and exact-owned pilot-stop cleanup, with zero Decision-1 calls. Its objective wait/program did not complete. The [opt-in independent pair API](docs/SURFACE_COMMAND_BACKEND.md#small-independent-surface-group--57) now has native movement/natural JSON-sequence completion from a separate **authored, zero-model functional fixture**; its shutdown guard failed and eventual exit code is unknown, with rollback after confirmed stop. Terra's pair case chose monitor-only with zero commands. None is mission victory or general tactical competence. [#57](https://github.com/heyustudio/sea-power-ai-mod/issues/57)/[#58](https://github.com/heyustudio/sea-power-ai-mod/issues/58)/[#60](https://github.com/heyustudio/sea-power-ai-mod/issues/60) retain remaining scope; [Decision-1 orchestration #59](https://github.com/heyustudio/sea-power-ai-mod/issues/59) stays deferred. Earlier synthetic API and Decision-1 pilots remain separate evidence.
- Separate [finite surface point/guided-contact profiles](docs/FINITE_POINT_ENGAGEMENT.md) connect native scheduling to the broker/JSON path, with owned weapon IDs, explicit shooter selection and one-request/one-round limits, disabled by default. One corrected **authored, zero-model Gabriel2 case** now confirms native exact-request handoff, natural JSON scheduling completion, one observed round expended (6→5), and launch/hit in separate native event evidence. Native execution continued after scheduler retirement. The earlier prematurely stopped case remains inconclusive; point mode has no native firing acceptance. This validates one guided actuator path, not Terra contact judgment, a sink, general combat capability or mission victory.
- Terra receives best-effort [contact motion](docs/PLAYER_KNOWLEDGE_BOUNDARY.md#apparent-contact-motion-for-commander-reviews): plot displacement, displacement between received shared positions, and explicit local sensor velocity when available. Shared payload velocity and sender state are not used; the native payload cannot distinguish estimates from its true-velocity fallback. Offline coverage only; motion does not infer hostility or change firing permission.
- A separate disabled-by-default [radio-identification operation](docs/RADIO_IDENTIFICATION.md) now connects an explicit owned surface caller/current side contact to guarded UI-independent native communication primitives, the broker and JSON programs. It preserves LOS/horizon/compliance and possible caller disclosure, returns typed communication outcomes and waits for later side knowledge rather than exporting hidden identity. It has offline/metadata/authored-interop coverage only; actual native hailing and model contact judgment remain unexercised.
- One [offline contact-development replay](archive/mvp-python/evaluation/README.md#separate-offline-contact-development-replay) combines motion, a simulated radio reply and later side reports across four 60-second reviews. It verifies program continuation and revision with weapons disabled; the review responses are authored, not model decisions.
- In a separate [Terra-only pilot on the same reports](archive/mvp-python/evaluation/README.md#bounded-terra-contact-pilot--one-model-only-result), Terra generated a valid simulated hail but missed the final neutral identification. Reviews now highlight changed contact reports directly. That update is verified offline; improved model judgment is not yet demonstrated.

## Plans live in issues

Use the [issue tracker](https://github.com/heyustudio/sea-power-ai-mod/issues) for the roadmap, acceptance criteria, dependencies and work status. [Milestones](https://github.com/heyustudio/sea-power-ai-mod/milestones) group deliverables. Research documents preserve evidence; they do not override issue scope or authorize implementation.

- [Active companion epic — #98](https://github.com/heyustudio/sea-power-ai-mod/issues/98)
- [Original MVP roadmap — #1](https://github.com/heyustudio/sea-power-ai-mod/issues/1) (historical)

- [Development workflow](docs/DEVELOPMENT.md)
- [Architecture and platform boundaries](docs/ARCHITECTURE.md)
- [Performance budgets and measurement](docs/PERFORMANCE.md)
- [Repository and data safety](SECURITY.md)
- [Evaluation design](archive/mvp-python/evaluation/README.md)
- [Commander Replay — review Tacview, Terra traces and Sea Power logs locally](docs/COMMANDER_REPLAY.md)
- [Research index](research/README.md)

## Offline development checks

From the repository root after `npm ci`:

```sh
npm test
npm run build
```

These checks do not launch Sea Power or call a model. Python tests and interop tools remain available on demand in the [MVP archive](archive/mvp-python/README.md), but are not part of active CI.

For game-free managed checks, use a **.NET 10 SDK**:

```sh
dotnet build SeaPowerAi.slnx --configuration Release
dotnet run --project adapter/SeaPowerAi.Experiment.Tests --configuration Release --no-build
```

The adapter targets `net472` for Unity Mono and shared contracts target `netstandard2.0`. Public .NET Framework reference assemblies permit Linux builds. No proprietary game DLLs are needed for these checks. Building does **not** copy files into a game installation.

## Platforms and performance

Development and first game tests: **Linux + Proton**, loading the Windows game's managed plugin. Future release target: **native Windows x64**. Keep host paths, game discovery and packaging platform-specific; keep protocol, policy and task logic portable. Windows users must not require Proton, WSL or a Linux launcher.

The game is CPU-demanding. Runtime design must be idle-efficient and bounded: no network or disk I/O on Unity's main thread, no busy polling, no per-frame world scans/reflection, bounded queues and candidate sets, and a separate cold-path optimizer. Initial performance budgets are proposed in [docs/PERFORMANCE.md](docs/PERFORMANCE.md) and must be measured, not assumed.

## Credentials, game files and API calls

- `.env` is local and ignored. `.env.example` contains placeholders only.
- The companion requires **Play with AI** for live game orders. The provider probe requires `--live` and permission for billable work. CI has no provider credentials and makes no model calls.
- Never commit game binaries/assets, native mission copies, saves, raw private traces or generated release archives. Public research summaries and authored evaluation fixtures are separate from proprietary files.
- Set `SEA_POWER_GAME_DIR` in the process environment for local read-only game discovery; paths with spaces are supported. Do not embed a developer's home directory in runtime code.
- Optional local managed references are described in [adapter/README.md](adapter/README.md); they are not redistributed.

## Rights

Captain Hat by icon 54 from <a href="https://thenounproject.com/browse/icons/term/captain-hat/" target="_blank" title="Captain Hat Icons">Noun Project</a> (CC BY 3.0)

The artwork was reframed and recolored for the companion and GNOME launcher.

No public distribution license has been selected. Do not infer MIT/open-source licensing from dependencies or the multiplayer reference. Sea Power and its assets remain the property of their respective owners; this project is not affiliated with Triassic Games or MicroProse. Private entertainment is the intended scope.
