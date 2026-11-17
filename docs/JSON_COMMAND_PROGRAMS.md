# Terra-only command programs — initial implementation

Tracking: [#58](https://github.com/heyustudio/sea-power-ai-mod/issues/58) / [#60](https://github.com/heyustudio/sea-power-ai-mod/issues/60). This is an external-host implementation over the existing independent-surface command API, not a general script sandbox, new native API or Decision-1 selector.

## The executable format

`command_program.py` supplies the strict JSON Schema and compiles accepted JSON into immutable nodes. Each artifact has format version, program ID/version, group/actor scope, purpose, required operations and a body. The initial constructs are:

- `sequence`: ordered child nodes;
- `call navigate`: an actor and literal geographic point or grounded native area-center reference, producing a named result;
- `call release`: a reference to this execution's navigate result, never a caller-supplied native task ID;
- `wait`: a typed predicate with a simulation-time timeout;
- `branch`: typed condition and then/else nodes.

Predicates cover own distance to a point, reported task-result state, native objective state and current action availability. Unknown observations cannot satisfy a wait or silently take an else branch. No source strings, expression evaluation, imports/reflection, files/network/shell or arbitrary RPC exist in this language. Future constructs are added for actual supported behavior, not a language/compiler project.

Programs compose real multi-step behavior; they are not a closed enum of complete tactics or just assignment JSON. Acceptance checks shape, supported operations and grounded actor/area/objective/result references. It does not prove tactic quality or statically solve every control-flow mistake. Execution uses the validated nodes, yields on observations/native feedback, limits step advancement and commands, and reserves exact-owned cleanup capacity. Rejected cleanup is not blindly retried by the host. Native Running, observed local arrival, program completion and mission success remain distinct.

Ordinary execution deadlines stop new program work, then allow a separate15-second wall-clock grace for late admission and exact-owned release feedback. A confirmed release after budget exhaustion leaves the program failed, not completed; missing feedback leaves pending/owned state explicitly unconfirmed. Focused offline regressions cover this deadline boundary. This follow-up has not been live-exercised and does not change frozen native-v3 evidence.

### Motion, issued targets and remaining time

Current planner context estimates controlled members' recent course over ground from a bounded eight-frame own-position history (only samples within ten simulated seconds). It reports the sample times/displacement; absent or negligible motion stays unknown. This is not hull heading, a fitted turn rate, a route/clearance calculation or a native controller. Great-circle target bearings and angular differences make a large turn visible without choosing a tactic for Terra; straight-line ETA still excludes turning, terrain and interruptions.

For accepted navigation calls, context also reports geometry to the **actual issued operand**, including literal coordinates, result/command identity and reported native state. A later moving-area center does not pretend the already-issued native waypoint moved. Execution summaries expose remaining wall/simulation budgets; continuing an execution does not renew them. These additions have offline coverage, including recorded-own-motion calculation, not a fresh live/model run or evidence that Terra's deadline choices improved.

## Terra and persistent state

`terra_provider.py` uses Azure v1 Responses with medium reasoning by default, strict JSON output, no provider-side conversation chaining and one request in flight. A review explicitly replaces, continues or stops an exact program ID/version for a group. The shared `azure_http.py` is protocol-neutral transport; phase1 makes no Decision-1 call.

The context ceiling is272,000 tokens, with generation/reasoning allowance reserved. Initial accounting conservatively bounds the **entire encoded request** (instructions, state, memory, programs and schema) by UTF-8 bytes plus framing room. This is intentionally more restrictive than exact tokenization, not a claim of exact token counts or a server-side context mode. Oversized context defers before a request rather than dropping current facts or silently entering the higher-input tier. Provider-reported usage is retained separately.

`theater.py` owns current side knowledge, group executions, compact historical planner notes/outcomes and incremental native events. Routine reviews are due every60 **simulated** seconds, not wall seconds. Only one review is pending; overdue intervals coalesce against the latest state. Valid programs continue while Terra is thinking. Continue does not restart an execution, and a replacement waits for the old program's exact-owned cleanup. Short native action deadlines are generated at actual operation dispatch, not used as strategic program TTLs.

## Driver and evidence

`tools/run_terra_commander.py` is dry-run safe. Actual use needs `--live --live-model`, explicit native paths/matching installed bundle and the existing episode-start recipe. It reads the saved `planner_*` configuration privately; the initial pilot defaults to two bounded reviews so it can observe feedback and a subsequent60-second continuation/revision, then drains owned cleanup and stops. It does not install or merge anything. The default profile selects one actor. The explicit `--maximum-command-actors 2` path binds one logical group to two independently admitted surface actors, preserving each operation's actor/result/task ownership; it has authored/offline interop coverage, not native group acceptance yet. Formation/speed/air/weapon support is not invented.

Focused authored cases exercise the multi-step interpreter, native result/task references, waits/unknowns/timeout, late admission/cleanup, immutable continuation/replacement, strict provider request/accounting, and an event-loop program followed by a second simulation-time review. These tests make no game/provider calls. The separate native-v3 result below exercises Terra-issued navigation and same-execution continuation; the earlier assignment-JSON and Decision-1 pilots remain separate evidence.

The first native attempt stopped on a scaled main-menu image mismatch before any model call. After the startup fix, the second run completed the nine-step launch and supplied native initial orders, three objectives and an area reference across79 snapshots. Its one Terra response was incomplete, so no program/command executed; normal exit0 and24-file rollback preserved settings/saves/21 prior recordings. The old failure path discarded usage metadata: its displayed zeros are unknown usage, not a zero-cost claim. Incomplete reasons and numeric usage now survive failure reporting, and unknown usage stays unknown. The output allowance includes reasoning tokens; it was initially capped at8K and is now32,768, with a180-second request timeout and2MiB response-envelope bound. These failed runs are input/failure-path results, not program-execution or mission-success evidence.

A later historical-context generation check completed in6.93s (2,745 input/528 output tokens, including296 reasoning) and its grounded navigate/typed-objective-wait program was accepted without execution. An earlier generation check had hit the client's response-envelope cap. Terra envelopes now allow room for opaque reasoning data while retaining request/token/body bounds, recording only numeric diagnostics. These results establish one valid generated program, not reliability or a causal explanation for every earlier failure. No partial/truncated program is executed.

## First native program/review result

Native-v3 exercised medium/272K/60-second phase1 with no Decision-1 or operator-supplied waypoint. Terra issued `pegasus-transit` version1: navigate to a native area center, wait for the corresponding objective, then release its returned task. The first call took6.08s. Native feedback progressed queued/admitted/Running-with-target-match, and own position moved0.447nmi toward the target.

At79.245simseconds,60.066seconds after the initial review request, Terra returned an explicit continuation in2.65s. The same program version/execution ID remained, with one navigate command prepared at that review—no routine restart/reissue. Two calls reported5,987input/576output tokens (288reasoning), across114 snapshots/five feedback records. Pilot-stop cleanup then released the exact task, observed an empty owned registry and ended with normal exit0/24-file rollback. Settings/saves/22 prior recordings/native hashes were preserved.

The objective wait and JSON release node were **not reached**: the bounded pilot ended while the course remained active, so release was host-stop cleanup. All objectives were still active; no program-completion or mission-victory claim follows. Full sequence/branch/timeout/replacement behavior retains authored-test rather than native acceptance where not actually exercised.

The generated144-second wait was poorly matched to a target center about59.5nmi away. Current context now exposes factual great-circle distances, straight-line ETAs at observed speed, explicit execution budgets and active wait deadlines. These additions are offline-tested, not live-retested. Defaults cap ordinary execution at600,000 wall milliseconds/1,800 simulated seconds and an individual wait at3,600 simulated seconds; the earlier applicable budget wins, so this is not long-transit support. These are geometry/unit summaries, not tactical recommendations or safety/arrival guarantees. The planner still owns deadline/strategy choices; the host does not silently repair its tactics or treat a one-minute review as program expiry.

## Native pair binding with a monitor-only program

The subsequent two-actor Battle of Baltim case supplied native intent and an explicit pair profile. Terra chose an objective wait with both actors in scope, preserving native orders because contacts had unknown affiliations and no weapon operation was available. The next review explicitly continued that same execution after60.983simseconds. There were two calls (6.509s/2.083s),6,180input/437output tokens (210reasoning),329 snapshots and **zero native commands**. No alternative choice was forced or rerolled. The pilot stopped with the objective pending, normal exit0 and24-file rollback; settings/saves/23 prior recordings/native hashes were preserved.

This exercises the native pair binding and wait/continuation path, not two-member command execution or mission competence. Its startup was guarded/learned piecewise, followed by an Active-only verification—not an independently replayed complete recipe. The earlier native-v3 movement evidence remains single-actor. A separate authored functional fixture can resolve pair actuation without attributing scripted navigation to Terra or spending another model call for a different choice.

The subsequent [authored pair fixture](SURFACE_COMMAND_BACKEND.md#small-independent-surface-group--57) resolved that API/lifecycle question with **zero model calls**. Its initial60-second wait timed out during native U-turns and cleaned both exact tasks; after correcting only the measured-turn time budget, a fresh sequence naturally completed both distance waits and result-bound JSON releases in107.871simseconds. Both members moved/turned, reached their local goal regions and had empty owned registries. This is native interpreter/API evidence, not generated Terra tactics or a game victory. The follow-up's overall host result still failed its old normal-exit guard; eventual exit code is unknown, with rollback performed only after the process stopped. Original failed/timeout traces remain unchanged.
