# Commander Replay

Historical Python viewer. For the current browser replay, see the [user guide](../../../README.md#start-the-companion).

Commander Replay is a local, read-only workspace for understanding what Terra saw, what it asked the game to do, and what the game recorded. It does not launch Sea Power, read model credentials or call a model. Keep private recordings and traces out of Git.

## Open a workspace

```sh
python3 tools/review_commander.py
```

Open the printed loopback address and choose **Open files**. The app expects the [ACMI Viewer checkout](https://github.com/acmi-viewer/acmi-viewer.github.io) next to this repository; use `--viewer /path/to/acmi-viewer.github.io` if it is elsewhere. It reuses that checkout's parser, decompressor, replay engine and playback clock (tested at `d72d503`); no upstream code is copied into this repository. The overview chart uses simplified [Natural Earth 1:50m land](https://www.naturalearthdata.com/about/terms-of-use/) (public domain, [source](https://github.com/nvkelso/natural-earth-vector/blob/v5.1.2/geojson/ne_50m_land.geojson)) without requesting online map tiles.

| File | What you can inspect |
| --- | --- |
| Tacview `.acmi`, ZIP, or gzip | Overhead playback, time scrub, track filters, trails, and selectable objects. The chart is recorder knowledge, **not** what Terra saw. |
| Terra `.jsonl` trace | Reviews, input sections and controlled-side snapshots, output assessments and program steps, and the original JSON. The execution tab separates commands, native feedback, host events, and snapshots. |
| Sea Power event or session `.html` | Searchable text and category filters. HTML is read as data, not rendered or run. |
| Prompt `.txt` or `.md` | A reference when the trace did not record per-request instructions. `--reference-prompt` instead shows the prompt in the current checkout, explicitly labeled as nonhistorical. |

Files are optional and can be added later. A marker selects a Terra review and seeks to its **request** time, not response time. **View execution window** shows records from that request to the next in trace order; not everything in that window was caused by the selected review. A command shown with `~` uses its cited snapshot time because dispatch time was not recorded. Host acceptance is not evidence that the game applied a command.

Terra JSONL traces are scanned incrementally without a total file-size cutoff. Snapshot search uses the indexed time, actor names and track IDs; expand a snapshot to load its unchanged original JSON on demand. The separate recording, log and prompt inputs retain their size bounds. New traces log host-monotonic timestamps on command dispatch and feedback receipt. Subtract them for round-trip wall latency; they are not chart times or exact game application timestamps.

Mission-session traces record the exact system prompt, the current report, and any historical checkpoint plus the snapshot sequence numbers of retained turns. In delta mode, **Exact model baseline/delta** shows the actual new message sent on that turn; the separate current battlefield view is what the host encoded, not an additional full report sent to the model. New traces show the request's context accounting and, on compacted turns, which limit triggered compaction. Output shows Terra’s rolling memory and provider-reported cache counters when present. A missing counter means the provider didn’t report it, not zero cache hits.

For new battlefield traces, **Input** separates activity, queued waypoints, sensor status, and weapon stores. Contacts distinguish a native affiliation report from Terra’s own mark. **Session history** shows the checkpoint and links to any retained reviews. The outcome shown above the chart comes from the native terminal objective report, not a planner assessment.

An owned `final_waypoint_reached` or `waypoint_arrived` includes the actor and destination, and the exact bridge task ID when known. A native finish outside tolerance is `waypoint_finished_unconfirmed`, not proof of arrival. A degraded event stream or omitted event count means missing events must not be taken as evidence that nothing happened. A local `terra_review_not_sent` receipt is an execution event, not an extra model review; older traces may combine these cases under `terra_review_failed`.

Use **Clock alignment** (or `--terra-offset` and `--game-offset`) to add seconds to explicit simulation clocks when matching the same run. A Terra trace with timed records from multiple scenes is inspectable but not linked to the chart; the tool does not guess which scene matches. Session-log wall times are displayed as recorded and never linked to the chart. The viewer does not automatically pair files or infer clock alignment from filenames. It reviews one recording at a time; it does not stitch runs or replay commands into the game.

## Session 31 example

For the November 18 Red Sea Breakout run, set `LOGS` to the Sea Power `Sea Power_Data/Logs` directory, then run:

```sh
python3 tools/review_commander.py --title 'Red Sea Breakout' \
  --recording "$LOGS/2026-11-18_tacview_31.acmi" \
  --trace artifacts/terra/redsea-platform-v10/captured/trace.jsonl \
  --session "$LOGS/2026-11-18_session_31.html" \
  --events "$LOGS/2026-11-18_sessionEventLog_26.html" \
  --reference-prompt
```

The event log uses its own numbering. This trace records 16 reviews but does not archive the system prompt or the full raw provider response. The viewer shows the logged structured decision and available response metadata. Only files explicitly passed to the launcher are served; files chosen with the browser picker are read directly by the page.

## Red Sea Breakout v17

For the run with both objectives completed at 20:40, set `LOGS` to the Sea Power `Sea Power_Data/Logs` directory:

```sh
python3 tools/review_commander.py --title 'Red Sea Breakout · Terra session' \
  --recording "$LOGS/2026-11-19_tacview_6.acmi" \
  --trace artifacts/terra/redsea-battlefield-v17/trace.jsonl \
  --session "$LOGS/2026-11-19_session_6.html" \
  --events "$LOGS/2026-11-19_sessionEventLog_3.html"
```
