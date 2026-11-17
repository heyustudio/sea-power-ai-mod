# Initial single-commander waypoint task harness

Tracking: [#11](https://github.com/heyustudio/sea-power-ai-mod/issues/11), bounded provider behavior [#15](https://github.com/heyustudio/sea-power-ai-mod/issues/15). Native actuator prerequisites/limits remain in the [surface bridge](SURFACE_COMMAND_BACKEND.md) and [#10 evidence](https://github.com/heyustudio/sea-power-ai-mod/issues/10#issuecomment-6941644387).

**Current scope:** dependency-light task/commitment and provider APIs, real-time driver, authored offline tests, captured-data provider probe and [one narrow native model-task result](https://github.com/heyustudio/sea-power-ai-mod/issues/11#issuecomment-6942538533). A task-policy answer on a historical snapshot is not a game result; the separate live pilot is one explicit operator waypoint/goal-release task, not autonomous mission completion or tactical competence.

## Task, authority and decision boundary

`SingleCommander` operates on a strict authenticated `SurfaceSession`'s detached knowledge. The initial typed `WaypointIntent` combines explicit operator natural-language intent with a released/approved coordinate and goal-region radius. This is not an unreleased native objective/trigger reader. Live briefing/objective extraction remains #12. One independent surface actor is selected by the native profile; formation/speed/combat/air/submarine task families remain unavailable, not inferred from model willingness.

The versioned `waypoint-atomic-v1` panel has three opaque proposals (one cooperative native waypoint task, leave existing native work alone, defer) and two batched independent questions: a choice and a separate semantic-compatibility probability. The proposal describes its complete goal-region/owned-release/native-resume lifecycle; it is not merely an isolated insertion. Forced choice alone does not authorize an order. The model sees player-known contacts with detailed labels, freshness, signal/report knownness and ellipse/sector geometry preserved; any contact-count projection states its omitted count. Unmapped route/alert/terrain information and untested native emergency coverage stay explicit. Gameplay labels are data, never authority or instructions. No fixture labels/oracles, future scenario data, referee truth, credentials or benchmark case IDs are read/added.

Only code constructs command actor, point, schema, profile, source citation, expiry and policy. Model output selects a supplied plan; it cannot manufacture capabilities, select a hidden enemy object or activate native methods. A selected waypoint retains the **original model-view snapshot citation**, not a fresh citation laundered onto an old answer. Fresh native admission still independently checks everything.

## Commitments and lifecycle

- One logical decision remains outstanding until its result is returned/discarded; no inference per unit/cell/frame. Request/panel/contact/goal-distance/task-time budgets are explicit.
- Epoch, operator revision, current capability/controller/rate, new/contact affiliation/class/tracking events and bounded answer age invalidate late decisions. Ordinary continuous estimates/ages remain uncertain data rather than instant model-call triggers.
- The optional [UI-visible objective feature](PLAYER_OBJECTIVES.md) versions released goals and is preserved in the panel. Pending answers/citations invalidate on revision; unrelated accepted operator work is not reset. An explicitly linked goal task releases only its owned native lease if that particular visible goal changes or ceases to be active.
- Once an order is prepared/admitted, the commander commits and observes. It never resends the waypoint every snapshot or treats Running as actuator/completion/mission success.
- A task goal is a measured own-position **goal region**. The harness then requests exact cancellation of its known live native task once and waits for typed cancellation **and** an empty observed broker task registry. This is a declared harness task-lifecycle action, not a model/native victory or fabricated rationale. Native Completed/ObservedEffect protocol stages are not invented.
- Rejection/interruption halts the initial pilot instead of forcing the native controller or retrying blindly. Time-budget expiry requests release and is not success. Disconnect/invalidation clears pending authority; a successfully observed/released goal remains an historical fact, not current live knowledge.

## Provider and credentials

`DecisionClient` has no import/construction side effects and reads no credential file. Network work requires explicit `live=True`; the standalone tool requires `--live` before reading private configuration. The client uses fixed HTTPS Azure endpoint policy, one request in flight, total async deadline, bounded HTTP headers/body/chunks, no redirects and **no automatic retries**. Unknown/duplicate/nonfinite/invalid answer shapes fail closed. Only known-choice/numeric answers, numeric reported usage and allowlisted numeric/duration quota headers leave the client; raw HTTP error/response bodies and authentication headers are not artifacts/model inputs.

Budgets are conservative **client request/byte limits**, not assertions about Azure's quota or token usage. The user's configured 2,160,000 tokens/minute quota is not replaced by the historical probe's temporary 20k client pacing cap. No throughput/quota claim follows from a tiny integration call. Paid calls, if useful and authorized, remain explicitly bounded and absent from CI.

## Captured-data integration probe

```text
python3 tools/probe_commander.py
python3 tools/probe_commander.py --live --capture <private-native-surface-jsonl> --output <fresh-private-report> --intent <explicit-operator-task-text>
```

Dry run reads no capture/private configuration and makes no provider call. Live mode revalidates a captured native player view, derives one short operator waypoint, performs at most **one** provider request and reports only normalized policy output. Its request explicitly identifies historical data. There is **no game process, authenticated native command endpoint or command-send function in this probe**; a prepared command is not sent or claimed applied. Captured game data/reports stay ignored/local, separate from authored fixtures and frozen evaluation artifacts. Frozen v1/held-out results are not rerun or tuned.

The first v0 captured-data call completed in 927 ms (2,126 reported input tokens, 2 output tokens). It preferred the waypoint proposal but gave the independent gate 0.223, so **no command was prepared/sent**. That veto is retained; the threshold was not lowered. The proposal had omitted the harness's release/resume lifecycle required by the intent. v1 makes that implemented lifecycle explicit and asks about semantic consistency, without converting unknown terrain/combat safety into a guarantee. This development observation is not a held-out result or a claimed improvement; no identical follow-up call was made merely to get a different answer.

## Real-time driver

The optional [mission-tasking mode](MISSION_INTENT.md) now chooses among short generic navigation proposals using native side briefing/objectives, rather than receiving a fixed operator point. It reuses the same commitment/executor and explicitly distinguishes continuing native work from an unsuitable maneuver. This is an incremental mission-grounded choice interface, not autonomous whole-mission capability.

`tools/run_commander.py` integrates one asynchronous provider request with continuously validated native frames, consumes ready source messages before a concurrently finished answer, retains the original citation and records actual outbound commands separately from native feedback. Native waypoint proposals are attributed to model selection; exact goal-release commands are attributed to the declared harness lifecycle. Deferred/unsuitable, rejected, interrupted, expired and satisfied are distinct outcomes. Normal shutdown/disconnect cannot turn a semantic veto or timeout into success.

Both `--live` and `--live-model`, explicit native paths/matching install/guarded recipe, an operator intent, and a tiny request budget (default one; maximum two) are required. No game/config/network access occurs in its dry run. Existing source/normal-close/preservation safeguards are reused; native/Steam/AI/speed settings are not changed and builds still never deploy. Live objective/intel extraction and general tactical planning remain outside this pilot. A useful scoped provider/native run must be recorded before claiming a live model task; broader task capability/mission success still needs separate evidence.

### Native operator-task pilot

With `249f0c2`/waypoint-atomic-v1 and native bridge0.1.1, the unchanged surface mission at1× completed nine guarded UI steps, one provider request (912.7ms, 2,274 reported input tokens), one model-selected native Navigate and one declared harness-owned Cancel. The ship moved from0.5000nmi to an observed0.0741841nmi from the supplied point, inside the0.1-nmi operator goal region; native Running/target match, exact cancellation and empty broker registry were observed across94 validated snapshots. Normal exit0 and 24-file rollback preserved original settings/saves/19 prior recordings/native hashes. Typed native completion and mission success stayed false. Detailed evidence, including model probability/gate and exact feedback timestamps, belongs in #11; raw data stays local/ignored. The v0 veto and earlier native bootstrap failure remain separate unchanged outcomes.

This verifies the narrow model/commitment/native feedback/release path under a supplied temporary operator task. Native mission briefing/live objectives, broader task responsibility and actual mission performance remain subsequent work; do not describe the pilot as the model playing the whole scenario successfully.
