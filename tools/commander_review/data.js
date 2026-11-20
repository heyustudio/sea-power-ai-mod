const REQUESTS = new Set(['terra_request', 'review_input']);
const RESPONSES = new Set(['terra_review', 'review_output', 'terra_review_failed']);
// Match the recorded wire enums in adapter/SeaPowerAi.Contracts/Envelopes.cs.
const COMMANDS = ['Unknown command', 'Navigate', 'Set speed', 'Cancel own task', 'Engage estimate', 'Engage contact', 'Radio identify', 'Set platform setting'];
const STAGES = ['Unknown stage', 'Received', 'Queued', 'Task admitted', 'Native task running', 'Actuation applied',
  'Observed effect', 'Interrupted', 'Completed', 'Cancelled', 'Rejected', 'Expired'];

export const seconds = (...values) => values.find(Number.isFinite) ?? null;
export const humanize = (value) => String(value ?? '').replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());

export function commandLabel(command) {
  if (command.kind === 5) {
    if (command.track_id && !command.weapon_id) return 'Attack · native weapon selection';
    if (command.waypoints?.length) return 'Engage coordinates';
    if (command.weapon_id && !command.track_id) return 'Launch countermeasure';
  }
  if (command.kind === 7) {
    if (command.setting_id === 'visual-identify') return 'Visual identify';
    if (command.setting_id === 'jam-point') return 'Jam coordinates';
    if (command.setting_id === 'emcon') return 'Set EMCON';
    if (command.setting_id === 'weapons') return 'Set weapons posture';
    if (command.setting_id?.startsWith('sensor-')) return `Set ${command.setting_id}`;
  }
  return COMMANDS[command.kind] ?? humanize(command.kind ?? 'Command');
}

function promptText(row) {
  const request = row.request ?? row;
  if (typeof request.instructions === 'string') return request.instructions;
  const messages = request.messages ?? request.input;
  if (!Array.isArray(messages)) return '';
  return messages.filter(m => ['system', 'developer'].includes(m?.role)).map(m => (
    typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.map(p => p?.text ?? '').join('\n') : '')
  )).filter(Boolean).join('\n\n');
}

function traceReader() {
  const reviews = [], execution = [], scenes = new Set(), snapshots = new Map(), commands = new Map();
  let pending = null, header = null, skipped = 0, end = 0, latestSnapshot = null, outcome = null;
  function accept(raw, line, byteRange) {
    if (!raw.trim()) return;
    let row;
    try { row = JSON.parse(raw); } catch { skipped++; return; }
    if (!row || typeof row !== 'object' || Array.isArray(row)) { skipped++; return; }
    const event = row.event;
    let time = seconds(row.simulation_s, row.feedback?.simulation_s, row.start_sim_s);
    const snapshot = row.snapshot_sequence !== undefined;
    const scene = row.scene_generation ?? row.context?.current_snapshot?.scene_generation ?? row.feedback?.scene_generation;
    if (snapshot) {
      snapshots.set(`${scene}:${row.snapshot_sequence}`, time);
      latestSnapshot = row;
    }
    if (event === 'pilot_objective_terminal' && row.objective && time !== null) {
      const observed = latestSnapshot?.simulation_s === time && latestSnapshot?.player_objectives?.known;
      const objectives = observed ? latestSnapshot.player_objectives.entries : [row.objective];
      outcome = { time, objectives: objectives.map(goal => ({
        objective_id: goal.objective_id, text: goal.text_chunks.join(''), state: ['unknown', 'active', 'completed', 'failed', 'cancelled'][goal.state] ?? 'unknown',
      })) };
    }
    if (REQUESTS.has(event)) {
      time ??= seconds(row.context?.battlefield?.simulation_s, row.context?.current_snapshot?.simulation_s);
      pending = { number: reviews.length + 1, line, time, input: row.context ?? row.request?.input ?? row.input,
        prompt: promptText(row), request: row, response: null, admission: null };
      reviews.push(pending);
    } else if (RESPONSES.has(event)) {
      if (pending) {
        pending.response = row;
        pending = null;
      } else {
        reviews.push({ number: reviews.length + 1, line, time, input: null, prompt: '', request: null, response: row, admission: null });
      }
    } else if (event === 'review_admission') {
      const review = reviews.at(-1);
      if (review?.response && review.time === time && !review.admission) review.admission = row;
    } else if (row.terra_trace_format || event === 'pilot_start') {
      header = row;
    } else {
      const command = row.command, feedback = row.feedback ?? row;
      let kind = 'Host', label = humanize(event ?? row.reason_code ?? 'Run metadata');
      let citedTime = false;
      if (snapshot) {
        kind = 'Snapshot';
        label = `Snapshot ${row.snapshot_sequence}`;
      } else if (command) {
        kind = 'Command';
        label = commandLabel(command);
        if (command.command_id !== undefined) commands.set(`${command.scene_generation}:${command.command_id}`, label);
        if (time === null) {
          time = snapshots.get(`${command.scene_generation}:${command.source_snapshot_sequence}`) ?? null;
          citedTime = time !== null;
        }
      } else if (feedback.command_id !== undefined) {
        kind = 'Feedback';
        const stage = STAGES[feedback.stage] ?? humanize(feedback.stage ?? 'Native feedback');
        const commandLabel = commands.get(`${scene}:${feedback.command_id}`);
        label = commandLabel ? `${stage} · ${commandLabel}` : stage;
      }
      if (snapshot && byteRange) {
        // The large per-second records stay in the file; the list keeps only searchable summary data.
        execution.push({ line, kind, label, time, citedTime, snapshotRange: byteRange, row: {
          snapshot_sequence: row.snapshot_sequence, scene_generation: scene, simulation_s: time,
          unit_names: Array.isArray(row.own_units) ? row.own_units.map(unit => unit?.identity?.display_name ?? unit?.actor_id) : [],
          track_ids: Array.isArray(row.contacts) ? row.contacts.map(contact => contact?.track_id) : [],
        } });
      } else execution.push({ line, kind, label, time, citedTime, row });
    }
    // An untimed scene invalidation at shutdown is not a second timed run.
    if (time !== null && scene !== undefined) scenes.add(scene);
    end = Math.max(end, time ?? 0);
  }
  function finish() {
    if (!header && !reviews.length && !execution.some(e => e.kind === 'Snapshot' || e.kind === 'Command')) {
      throw new Error('No Terra reviews or execution records found in this JSONL file.');
    }
    return { reviews, execution, header, skipped, end, outcome, multipleScenes: scenes.size > 1 };
  }
  return { accept, finish };
}

export function readTrace(text) {
  const reader = traceReader();
  for (const [index, raw] of text.replace(/^\ufeff/, '').split(/\r?\n/).entries()) reader.accept(raw, index + 1);
  return reader.finish();
}

export async function readTraceBlob(blob) {
  const reader = traceReader();
  const decode = new TextDecoder();
  let carry = new Uint8Array(), offset = 0, line = 0;
  for await (const chunk of blob.stream()) {
    let bytes = chunk;
    if (carry.length) {
      bytes = new Uint8Array(carry.length + chunk.length);
      bytes.set(carry); bytes.set(chunk, carry.length);
    }
    let start = 0, end;
    while ((end = bytes.indexOf(10, start)) !== -1) {
      reader.accept(decode.decode(bytes.subarray(start, end)), ++line, [offset + start, offset + end]);
      start = end + 1;
    }
    offset += start;
    carry = bytes.slice(start);
  }
  if (carry.length) reader.accept(decode.decode(carry), ++line, [offset, offset + carry.length]);
  return { ...reader.finish(), readSnapshot: async (entry) => JSON.parse(await blob.slice(...entry.snapshotRange).text()) };
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const plain = (value) => value.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(
  /&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, entity) => {
    if (!entity.startsWith('#')) return ENTITIES[entity.toLowerCase()];
    const code = /^#x/i.test(entity) ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  },
).trim();

export function readGameLog(text) {
  const entries = [];
  for (const match of text.matchAll(/<div\s+class=["']fd\s+([^"']+)["'][^>]*>([\s\S]*?)<\/div>/gi)) {
    const [, fallback, body] = match;
    const stamp = plain(body).match(/^\[([\d\s:.\/-]+)\]\s*([\s\S]*)$/);
    if (!stamp) continue;
    const [, wallTime, message] = stamp;
    const event = message.match(/^\[([^\]]+)\]\s+\[\d+\]\s+(\d+:\d\d(?::\d\d)?)\s+([\s\S]*)$/);
    const time = event ? event[2].split(':').reduce((a, n) => a * 60 + Number(n), 0) : null;
    entries.push({ wallTime, time, category: event?.[1] ?? fallback, message: event?.[3] ?? message });
  }
  if (!entries.length) throw new Error('No Sea Power log records found in this HTML file.');
  return entries;
}

export function replayTime(time, offset, start, end) {
  if (time === null) return null;
  const aligned = time + offset;
  return aligned >= start && aligned <= end ? aligned : null;
}

export function formatTime(time) {
  if (time === null) return '—';
  const value = Math.floor(Math.abs(time));
  const hours = Math.floor(value / 3600), mins = Math.floor(value / 60) % 60, secs = value % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return `${time < 0 ? '−' : ''}${hours ? `${pad(hours)}:` : ''}${pad(mins)}:${pad(secs)}`;
}
