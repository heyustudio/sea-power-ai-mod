// node --experimental-default-type=module --test tests/commander_review_data.mjs
import { commandLabel, formatTime, readGameLog, readTrace, readTraceBlob, replayTime } from '../tools/commander_review/data.js';

const check = (condition, message) => { if (!condition) throw new Error(message); };
const jsonl = (...rows) => rows.map(row => JSON.stringify(row)).join('\n');

const rows = [
  { terra_trace_format: 1 },
  { scene_generation: 1, snapshot_sequence: 4, simulation_s: 10.25 },
  { event: 'terra_request', simulation_s: 10.25, context: { current_snapshot: { scene_generation: 1 } }, instructions: 'Recorded instructions' },
  { event: 'terra_review', review: { review_summary: 'Continue.' }, reconciliation: { accepted: true } },
  { event: 'command_sent', command: { scene_generation: 1, source_snapshot_sequence: 4, command_id: 'c1', kind: 2 } },
  { command_id: 'c1', scene_generation: 1, simulation_s: 15, stage: 5 },
  { scene_generation: 2, reason_code: 'scene_invalidation_without_clock' },
];
const trace = readTrace('\n' + jsonl(...rows) + '\n{');
check(!trace.multipleScenes && trace.skipped === 1, 'An untimed invalidation must not break scene alignment');
check(trace.reviews[0].line === 4 && trace.reviews[0].time === 10.25 && trace.reviews[0].prompt === 'Recorded instructions', 'Keep request time, prompt and line');
check(trace.reviews[0].response.reconciliation.accepted, 'Pair the review with its request');
check(trace.execution[1].citedTime && trace.execution[1].time === 10.25, 'Use the cited snapshot without presenting it as dispatch');
check(trace.execution[2].label === 'Actuation applied · Set speed', 'Decode feedback and associate it with the command');
check(readTrace(jsonl(...rows, { scene_generation: 2, snapshot_sequence: 1, simulation_s: 0 })).multipleScenes, 'Do not align multiple timed scenes');

const largeSnapshot = { ...rows[1], own_units: [{ identity: { display_name: 'Kōtō' }, settings: ['original, not summary'] }] };
const encoded = new TextEncoder().encode(jsonl(rows[0], largeSnapshot, ...rows.slice(2)).replaceAll('\n', '\r\n') + '\r\n{');
const source = new Blob([encoded]);
source.stream = () => new ReadableStream({ start(controller) {
  for (let i = 0; i < encoded.length; i += 7) controller.enqueue(encoded.subarray(i, i + 7));
  controller.close();
} });
const streamed = await readTraceBlob(source);
check(streamed.skipped === 1 && streamed.reviews.length === 1 && streamed.execution[1].citedTime,
  'Chunked lines keep alignment, request pairing and invalid-record behavior');
check(streamed.execution[0].row.unit_names[0] === 'Kōtō' && !streamed.execution[0].row.own_units,
  'Large snapshot rows retain only their searchable summary');
check(JSON.stringify(await streamed.readSnapshot(streamed.execution[0])) === JSON.stringify(largeSnapshot),
  'Lazy byte ranges retrieve original snapshots across UTF-8 and CRLF boundaries');

const goals = [{ objective_id: 'a', text_chunks: ['Transit'], state: 2 }, { objective_id: 'b', text_chunks: ['Survive'], state: 2 }];
const platform = readTrace(jsonl({ terra_trace_format: 1 },
  { event: 'terra_request', context: { battlefield: { simulation_s: 15 } }, mission_session: { compactions: 1 } },
  { scene_generation: 1, snapshot_sequence: 8, simulation_s: 16, player_objectives: { known: true, entries: goals } },
  { event: 'pilot_objective_terminal', simulation_s: 16, objective: goals[0] }));
check(platform.reviews[0].time === 15 && platform.reviews[0].request.mission_session.compactions === 1, 'Keep battlefield clock and conversation metadata');
check(platform.outcome.objectives.length === 2 && platform.outcome.objectives.every(goal => goal.state === 'completed'), 'Show both native objectives from the matching terminal snapshot');
check(commandLabel({ kind: 5, track_id: 'track-7' }) === 'Attack · native weapon selection' &&
  commandLabel({ kind: 5, weapon_id: 'weapon-1', waypoints: [{}] }) === 'Engage coordinates' &&
  commandLabel({ kind: 7, setting_id: 'jam-point' }) === 'Jam coordinates', 'Separate operations sharing wire kinds');

const log = readGameLog(`<script>throw 'not executed'</script>
<div class='fd All'><font>[18-11-2026 23:03:28.029]</font><font> [Launch] [1] 01:02:03 <b>One &amp; two</b> &#x41;</font></div>
<div class='fd Unity'><font>[18-11-2026 23:03:28.123]</font><font> Wall-only log</font></div>`);
check(log[0].time === 3723 && log[0].message === 'One & two A' && log[0].category === 'Launch', 'Parse native event text and scenario time');
check(log[1].time === null, 'Do not synthesize scenario time for a session log');
check(formatTime(log[0].time) === '01:02:03' && replayTime(10, -5, 6, 12) === null && replayTime(8, 2, 6, 12) === 10, 'Align only within the recorded range');
