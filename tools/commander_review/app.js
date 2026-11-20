import { Replay } from '/acmi-viewer/src/replay.js';
import { Player, SPEEDS } from '/acmi-viewer/src/player.js';
import { Chart } from './chart.js';
import { formatTime, humanize, readGameLog, readTraceBlob, replayTime } from './data.js';

const $ = (id) => document.getElementById(id);
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  if (text !== undefined && text !== null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
};
const button = (text, click, cls = '') => {
  const el = node('button', text, cls);
  el.type = 'button';
  el.addEventListener('click', click);
  return el;
};
const select = (label, opts, value, change) => {
  const el = node('select');
  el.setAttribute('aria-label', label);
  for (const [v, text] of opts) {
    const option = node('option', text);
    option.value = v;
    el.append(option);
  }
  el.value = value;
  el.addEventListener('change', () => change(el.value));
  return el;
};
const current = (el, active) => active ? el.setAttribute('aria-current', 'true') : el.removeAttribute('aria-current');
const empty = (text) => node('p', text, 'empty');
const section = (title, ...children) => {
  const el = node('section', null, 'section');
  el.append(node('h3', title), ...children);
  return el;
};
const code = (value) => node('pre', JSON.stringify(value, null, 2));
const disclosure = (label, content, open = false) => {
  const details = node('details', null, 'record');
  const summary = typeof label === 'string' ? node('summary', label) : label;
  details.append(summary);
  const fill = () => { if (details.open && details.children.length === 1) details.append(...content()); };
  details.addEventListener('toggle', fill);
  details.open = open;
  fill();
  return details;
};
const roles = ['recording', 'trace', 'events', 'session', 'prompt'];
const roleNames = { recording: 'Recording', trace: 'Terra trace', events: 'Game events', session: 'Session log', prompt: 'System prompt' };
const state = {
  pane: 'reviews', view: 'output', index: 0, selected: null, start: 0, end: 0,
  gameSource: 'events', gameCategory: 'All', gameSearch: '', executionKind: 'Activity', executionSearch: '',
  scopeReview: false, objectSearch: '', present: true, terraOffset: 0, gameOffset: 0,
};
const inspector = $('inspector');
const number = new Intl.NumberFormat();
const chart = new Chart($('chart'), (i) => showTrack(i), (width, text) => {
  $('scale-line').style.width = `${width}px`;
  if ($('scale-text').textContent !== text) $('scale-text').textContent = text;
});

function parseRecording(file) {
  return new Promise((resolve, reject) => {
    const worker = new Worker('/acmi-worker.js', { type: 'module' });
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(new Replay(data.meta, data.strings, data.arrays));
    };
    worker.onerror = () => { worker.terminate(); reject(new Error('Could not start the ACMI parser.')); };
    worker.postMessage(file);
  });
}

async function loadAsset(role, source) {
  const limit = role === 'recording' ? 128 : role === 'prompt' ? 2 : 32;
  const bytes = role === 'trace' ? Infinity : limit * 1024 * 1024;
  let file = source.file;
  if (!file) {
    const res = await fetch(source.url);
    if (!res.ok) throw new Error('Could not read the file.');
    if (Number(res.headers.get('Content-Length')) > bytes) {
      await res.body?.cancel();
      throw new Error(`File exceeds ${limit} MiB.`);
    }
    file = await res.blob();
  }
  if (file.size > bytes) throw new Error(`File exceeds ${limit} MiB.`);
  if (role === 'recording') return parseRecording(file);
  if (role === 'trace') return readTraceBlob(file);
  const text = await file.text();
  if (role === 'prompt') return text;
  return readGameLog(text);
}

function setStatus(text) {
  $('status').textContent = text;
  $('status').hidden = !text;
}

async function load(config, allowPartial = false) {
  const supplied = roles.filter(role => config[role]);
  if (!supplied.length) throw new Error('Choose at least one file.');
  const assets = await Promise.allSettled(supplied.map(role => loadAsset(role, config[role])));
  const sources = {}, errors = [];
  const loaded = {};
  for (const [i, role] of supplied.entries()) {
    const result = assets[i];
    if (result.status === 'fulfilled') { loaded[role] = result.value; sources[role] = config[role]; }
    else errors.push(`${roleNames[role]}: ${result.reason.message}`);
  }
  if (errors.length && (!allowPartial || !Object.keys(sources).length)) throw new Error(errors.join('\n'));
  state.player?.pause();
  if (state.frame) cancelAnimationFrame(state.frame);
  Object.assign(state, {
    sources, replay: loaded.recording, trace: loaded.trace, prompt: loaded.prompt,
    events: loaded.events, session: loaded.session, player: null, frame: 0,
    pane: loaded.trace || loaded.prompt ? 'reviews' : loaded.events || loaded.session ? 'game' : 'objects',
    view: loaded.trace?.reviews.length ? 'output' : 'prompt', index: 0, selected: null,
    gameSource: loaded.events ? 'events' : 'session', gameCategory: 'All', gameSearch: '',
    executionKind: 'Activity', executionSearch: '', scopeReview: false, objectSearch: '', present: true,
    title: config.title?.trim(), terraOffset: config.terraOffset ?? 0, gameOffset: config.gameOffset ?? 0,
  });
  const replay = state.replay;
  state.start = replay?.meta.start ?? 0;
  state.end = replay?.duration ?? Math.max(0, (state.trace?.end ?? 0) + state.terraOffset,
    (state.events ?? []).reduce((end, e) => Math.max(end, e.time === null ? 0 : e.time + state.gameOffset), 0));
  if (state.trace?.skipped) errors.push(`Skipped ${number.format(state.trace.skipped)} invalid JSONL records.`);
  if (state.trace?.multipleScenes) errors.push('Terra trace spans multiple scenes. Review and execution timestamps are not linked to the chart.');
  setStatus(errors.join('\n'));
  showWorkspace();
}

function showWorkspace() {
  const { replay, trace, start, end, sources } = state;
  $('welcome').hidden = true;
  $('workspace').hidden = false;
  $('title').textContent = state.title || replay?.meta.title || (sources.recording ?? sources.trace ?? sources[state.gameSource] ?? sources.prompt)?.name || 'Commander replay';
  document.title = `${$('title').textContent} · Commander Replay`;
  const names = [sources.recording?.name, trace && `${trace.reviews.length} Terra ${trace.reviews.length === 1 ? 'review' : 'reviews'}`,
    (sources.events || sources.session) && 'Sea Power logs'].filter(Boolean);
  $('sources').textContent = names.join('  ·  ') || 'System prompt';
  const outcome = trace?.outcome;
  $('outcome').hidden = !outcome;
  $('outcome').replaceChildren();
  if (outcome) {
    const finished = outcome.objectives.filter(goal => goal.state === 'completed').length;
    const tail = outcome.time + state.terraOffset - end;
    const outcomeTime = reviewTime(outcome.time) ?? (!trace.multipleScenes && tail > 0 && tail < .1 ? end : null);
    $('outcome').append(node('span', `Native outcome: ${finished}/${outcome.objectives.length} objectives completed`, 'outcome-badge'),
      timeLink(outcome.time, outcomeTime, 'Seek to native outcome at'));
  }
  const stamp = replay?.meta.recordingTime && new Date(replay.meta.recordingTime);
  $('recording-time').hidden = !stamp || !Number.isFinite(stamp.getTime());
  if (!$('recording-time').hidden) $('recording-time').textContent = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC',
  }).format(stamp) + ' UTC';
  $('chart-empty').hidden = Boolean(replay);
  for (const id of ['zoom', 'map-key', 'scale']) $(id).hidden = !replay;
  for (const id of ['fit', 'trails', 'track-filter']) $(id).disabled = !replay;
  for (const id of ['play', 'back', 'forward', 'speed', 'scrub']) $(id).disabled = start >= end;
  $('end').textContent = formatTime(end);
  $('scrub').min = start;
  $('scrub').max = end;
  $('speed').value = '1';
  const player = state.player = new Player(end - start);
  player.setSpeedIndex(SPEEDS.indexOf(1));
  const first = reviewTime(trace?.reviews[0]?.time ?? null) ?? start;
  player.seek(first - start);
  player.onChange(() => {
    syncTime();
    if (player.playing && !state.frame) state.frame = requestAnimationFrame(tick);
  });
  buildMarkers();
  replay?.seek(first);
  chart.setReplay(replay);
  syncTime();
  renderInspector();
}

const reviewTime = (time) => state.trace?.multipleScenes ? null : replayTime(time, state.terraOffset, state.start, state.end);
const gameTime = (time) => replayTime(time, state.gameOffset, state.start, state.end);
const elapsed = () => state.start + (state.player?.time ?? 0);

function syncTime() {
  const time = elapsed(), text = formatTime(time);
  const playing = state.player.playing;
  $('scrub').value = time;
  $('scrub').setAttribute('aria-valuetext', text);
  if ($('clock').value !== text) $('clock').value = text;
  const playText = playing ? 'Pause' : 'Play';
  if ($('play').textContent !== playText) $('play').textContent = playText;
  if (state.replay && state.replay.time !== time) { state.replay.seek(time); chart.draw(); }
  if (state.pane === 'objects') refreshObjects();
}

function tick(now) {
  state.frame = 0;
  state.player.tick(now);
  syncTime();
  if (state.player.playing) state.frame = requestAnimationFrame(tick);
}

function seek(time) {
  if (time === null || !state.player) return;
  state.player.pause();
  state.player.seek(time - state.start);
}

function buildMarkers() {
  $('markers').replaceChildren();
  const duration = state.end - state.start;
  for (const [index, review] of (state.trace?.reviews ?? []).entries()) {
    const time = reviewTime(review.time);
    if (time === null || !duration) continue;
    const label = `Review ${review.number} at ${formatTime(time)}`;
    const marker = button('', () => { chooseReview(index); revealInspector(); });
    marker.title = label;
    marker.setAttribute('aria-label', label);
    marker.dataset.review = index;
    marker.style.left = `${100 * (time - state.start) / duration}%`;
    $('markers').append(marker);
  }
  $('review-lane').hidden = !$('markers').children.length;
}

function switchPane(pane) {
  if (state.pane !== pane) state.pane = pane;
  renderInspector();
}

function chooseReview(index) {
  state.index = index;
  seek(reviewTime(state.trace.reviews[index].time));
  switchPane('reviews');
}

function revealInspector() {
  if (matchMedia('(max-width: 760px)').matches) inspector.parentElement.scrollIntoView({ block: 'start' });
}

function renderInspector() {
  for (const tab of document.querySelectorAll('[data-pane]')) current(tab, state.pane === tab.dataset.pane);
  for (const marker of $('markers').children) current(marker, Number(marker.dataset.review) === state.index);
  inspector.replaceChildren();
  const render = { reviews: renderReviews, execution: renderExecution, game: renderGame, objects: renderObjects };
  render[state.pane]();
  inspector.scrollTop = 0;
}

function timeLink(original, aligned, label = 'Seek to') {
  const text = formatTime(original);
  if (aligned === null) return node('span', text);
  const el = button(text, () => seek(aligned), 'time-link');
  el.title = `${label} ${formatTime(aligned)}`;
  el.setAttribute('aria-label', el.title);
  return el;
}

function renderReviews() {
  const reviews = state.trace?.reviews ?? [];
  const review = reviews[state.index];
  const title = node('div', null, 'pane-head');
  title.append(node('h2', review ? `Review ${review.number}` : 'Terra reviews'));
  if (review) {
    const nav = node('div', null, 'review-nav');
    const prev = button('‹', () => chooseReview(state.index - 1));
    prev.setAttribute('aria-label', 'Previous review');
    prev.disabled = state.index === 0;
    const next = button('›', () => chooseReview(state.index + 1));
    next.setAttribute('aria-label', 'Next review');
    next.disabled = state.index >= reviews.length - 1;
    nav.append(prev, select('Choose review', reviews.map((r, i) => [i,
      r === review ? `${r.number} of ${reviews.length}` : `#${r.number} · ${formatTime(r.time)}`,
    ]), state.index, (value) => chooseReview(Number(value))), next);
    title.append(nav);
  }
  inspector.append(title);
  if (!review && !state.prompt) {
    inspector.append(empty(state.trace ? 'This trace has no model reviews.' : 'Open a Terra trace to inspect reviews.'));
    return;
  }
  if (review) {
    const response = review.response;
    const meta = node('div', null, 'review-meta');
    meta.append(timeLink(review.time, reviewTime(review.time), 'Seek to request at'));
    const latency = response?.latency_ms ?? response?.elapsed_ms ?? response?.provider_elapsed_ms;
    if (Number.isFinite(latency)) meta.append(node('span', `${(latency / 1000).toFixed(1)} s response`));
    const usage = response?.usage;
    if (Number.isFinite(usage?.input_tokens) && Number.isFinite(usage?.output_tokens)) {
      meta.append(node('span', `${number.format(usage.input_tokens)} in / ${number.format(usage.output_tokens)} out tokens`));
    }
    if (Number.isFinite(usage?.cached_tokens)) meta.append(node('span', `${number.format(usage.cached_tokens)} cached`, 'cache-read'));
    inspector.append(meta);
    const nav = node('div', null, 'segmented');
    nav.setAttribute('aria-label', 'Review content');
    for (const [key, label] of [['output', 'Output'], ['input', 'Input'], ['prompt', 'System prompt']]) {
      const el = button(label, () => { state.view = key; renderInspector(); inspector.querySelector('.segmented [aria-current]')?.focus(); });
      current(el, state.view === key);
      nav.append(el);
    }
    inspector.append(nav);
  }
  if (state.view === 'prompt' || !review) renderPrompt(review);
  else if (state.view === 'input') renderInput(review);
  else renderOutput(review);
}

function renderPrompt(review) {
  if (review?.prompt) {
    inspector.append(node('p', 'Captured with this request.', 'muted'), section('System prompt', node('p', review.prompt, 'prose')));
  } else if (state.prompt) {
    const message = state.sources.prompt.reference
      ? 'Reference from this checkout. The original prompt was not recorded in the trace.'
      : 'Separate prompt file. The trace does not verify that this was sent.';
    inspector.append(node('p', message, 'muted'), section(state.sources.prompt.name, node('p', state.prompt, 'prose')));
  } else {
    inspector.append(empty('This trace does not record the system prompt. You can attach a prompt file for reference.'));
  }
}

function renderInput(review) {
  const context = review.input;
  if (context == null) { inspector.append(empty('No model input was captured for this review.')); return; }
  if (context.battlefield) {
    renderBattlefield(context.battlefield);
    if (review.request?.mission_session) renderSessionHistory(review);
    if (context.battlefield_events_degraded || context.omitted_battlefield_events) {
      const omitted = context.omitted_battlefield_events || 0;
      inspector.append(node('p', `Battlefield event stream incomplete${omitted ? ` · ${omitted} omitted` : ''}.`, 'muted'));
    }
    if (context.battlefield_events?.length) inspector.append(disclosure(`Battlefield events (${context.battlefield_events.length})`, () => [itemList(context.battlefield_events, event => [
      node('span', `${formatTime(event.simulation_s)} · ${humanize(event.kind)}`),
      node('span', [event.actor_id ?? event.launcher_id, event.task_id ?? event.shot_id, event.weapon_name,
        event.waypoint && position(event.waypoint)].filter(Boolean).join(' · '), 'muted'),
    ], 'No new events.')]));
    for (const [key, value] of Object.entries(context)) if (key !== 'battlefield' && !(key === 'battlefield_events' && value?.length)) inspector.append(field(key, value));
    const update = review.request?.mission_session?.model_update;
    if (update) inspector.append(disclosure(update.battlefield_delta ? 'Exact model delta' : 'Exact model baseline', () => [code(update)]));
    inspector.append(disclosure(update ? 'Current battlefield before encoding' : 'Raw input', () => [code(context)]));
    return;
  }
  const snapshot = context.current_snapshot;
  const briefing = snapshot?.mission_briefing?.text_chunks;
  if (Array.isArray(briefing) && briefing.length) {
    inspector.append(disclosure('Mission briefing', () => [node('p', briefing.join(''), 'prose')]));
  }
  if (snapshot && typeof snapshot === 'object') {
    inspector.append(disclosure('Controlled-side snapshot', () => Object.entries(snapshot).map(([key, value]) => field(key, value))));
  }
  if (typeof context === 'object' && !Array.isArray(context)) {
    for (const [key, value] of Object.entries(context)) {
      if (key !== 'current_snapshot') inspector.append(field(key, value));
    }
  }
  inspector.append(disclosure('Raw input', () => [code(context)]));
}

function itemList(items, render, fallback) {
  if (!items?.length) return empty(fallback);
  const list = node('ul', null, 'brief-list');
  for (const item of items) {
    const entry = node('li');
    entry.append(...render(item));
    list.append(entry);
  }
  return list;
}

const position = (point) => point ? `${point.latitude_deg.toFixed(5)}°, ${point.longitude_deg.toFixed(5)}°` : 'Not reported';
const speed = (value) => Number.isFinite(value) ? `${value.toFixed(1)} kt` : 'Not reported';

function renderBattlefield({mission, under_command, contacts}) {
  const briefing = mission.updated_briefing ?? mission.briefing;
  if (briefing) inspector.append(field(mission.updated_briefing ? 'Updated briefing' : 'Mission briefing', briefing));
  if (mission.reports?.length) inspector.append(disclosure(`Released reports (${mission.reports.length})`, () => mission.reports.map(report =>
    section([humanize(report.kind),report.time].filter(Boolean).join(' · '),node('p',report.text,'prose')))));
  inspector.append(section('Objectives', itemList(mission.objectives, goal => [
    node('span', goal.text), node('span', humanize(goal.state), `state-tag ${goal.state}`),
  ], 'No objectives reported.')));
  if (mission.areas?.length) inspector.append(field('Mission areas', mission.areas));
  for (const group of under_command) {
    inspector.append(disclosure(`Under command · ${group.group_id}`, () => group.units.map(unit => {
      const route = unit.waypoints == null ? 'Waypoint queue not reported' : `${unit.waypoints.length} queued waypoints`;
      const summary = node('summary');
      summary.append(node('strong', unit.name ?? unit.actor_id), node('span', ` · ${unit.activity ?? 'Activity not reported'} · ${speed(unit.speed_knots)} · ${route}`, 'muted'));
      return disclosure(summary, () => [
        node('p', [unit.unit_class, unit.actor_id, position(unit.position)].filter(Boolean).join(' · '), 'muted'),
        ...(unit.reference_id ? [node('p', `Reference: ${unit.reference_id}`, 'muted')] : []),
        node('p', `Actual speed: ${speed(unit.speed_knots)} · Commanded: ${speed(unit.commanded_speed_knots)}`),
        ...(unit.aircraft?.length ? [disclosure(unit.flight_deck?.pending_groups ? 'Standby aircraft and loadouts' : 'Aircraft and loadouts',
          () => unit.aircraft.map(entry => section(`${entry.name} · ${entry.count} aboard${entry.max_launch_count == null ? '' : ` · max ${entry.max_launch_count} per launch`}`,
            itemList(entry.loadouts, fit => [node('span',fit.name),node('span',fit.loadout_id,'muted')],'No usable loadouts reported.'))))] : []),
        ...(unit.flight_deck?.pending_groups?.length ? [disclosure('Deck groups', () => [itemList(unit.flight_deck.pending_groups, pending => [
          node('span', `${pending.count} × ${pending.name} · ${pending.loadout_name}`),
          node('span', `${humanize(pending.phase)}${pending.launch_allowed ? ' · launch authorized' : ''}`, 'state-tag'),
          node('span', pending.launch_id, 'muted'),
        ], 'No pending groups.')])] : []),
        section('Waypoints', itemList(unit.waypoints, point => [node('span', position(point))],
          unit.waypoints == null ? 'Not reported.' : 'No queued waypoints.')),
        disclosure(`Sensors (${unit.sensors?.length ?? 'unreported'})`, () => [itemList(unit.sensors, sensor => [
          node('span', sensor.label), node('span', humanize(sensor.value), `state-tag ${sensor.value}`),
        ], 'No sensor entries reported.')]),
        disclosure(`Weapons (${unit.weapons?.length ?? 'unreported'})`, () => [itemList(unit.weapons, weapon => [
          node('span', weapon.label ?? weapon.weapon_id), node('span', weapon.available_rounds == null ? 'Count unknown' : `${weapon.available_rounds} rounds`, 'state-tag'),
          ...(weapon.reference_id ? [node('span', `Reference: ${weapon.reference_id}`, 'muted')] : []),
        ], 'No weapon entries reported.')]),
        field('Available actions', unit.available_actions), field('Raw unit report', unit),
      ], group.units.length === 1);
    }), true));
  }
  inspector.append(disclosure(`Contacts (${contacts.length})`, () => contacts.map(contact => {
    const label = [contact.track_id, contact.name ?? contact.unit_class ?? humanize(contact.reported_type), humanize(contact.affiliation),
      contact.radar_echo_size && `${contact.radar_echo_size} radar echo`].filter(Boolean).join(' · ');
    const summary = node('summary');summary.append(node('span', label));
    if (contact.commander_mark) summary.append(node('span', `Marked ${contact.commander_mark}`, 'state-tag mark-tag'));
    return disclosure(summary, () => [node('p', `Game report: ${contact.affiliation}, ${contact.identification} · ${position(contact.position_estimate)}`, 'muted'),
      ...(contact.reference_id ? [node('p', `Reference: ${contact.reference_id}`, 'muted')] : []), code(contact)]);
  })));
}

function renderSessionHistory(review) {
  const { checkpoint, retained_snapshot_sequences: retained, compactions, context_budget: budget, compaction } = review.request.mission_session;
  inspector.append(disclosure(`Session history · ${compactions} ${compactions === 1 ? 'compaction' : 'compactions'}`, () => {
    const content = [];
    if (checkpoint) content.push(section(`Historical checkpoint through ${formatTime(checkpoint.through_sim_s)}`,
      node('p', checkpoint.commander_notes, 'prose')));
    if (retained?.length) content.push(section('Retained review turns', itemList(retained, sequence => {
      const index = state.trace.reviews.findIndex(r => r.input?.battlefield?.snapshot_sequence === sequence);
      return [index < 0 ? node('span', `Snapshot ${sequence}`) : button(`Review ${index + 1} · ${formatTime(state.trace.reviews[index].time)}`, () => chooseReview(index))];
    }, 'No retained turns.')));
    if (!content.length) content.push(empty('Opening review. No earlier turns.'));
    if (budget) content.push(field('Context budget for this request', budget));
    if (compaction) content.push(field('Why this turn compacted', compaction));
    return content;
  }));
}

function field(key, value) {
  const label = humanize(key) + (Array.isArray(value) ? ` (${value.length})` : '');
  return disclosure(label, () => [typeof value === 'string' ? node('p', value, 'prose') : code(value)]);
}

function programOutline(body) {
  const list = node('ol', null, 'program-outline');
  let remaining = 100;
  function add(parent, step, depth) {
    if (!step || typeof step !== 'object' || remaining <= 0) return;
    remaining--;
    if (depth === 9) { parent.append(node('li', 'More steps in raw output')); return; }
    if (step.type === 'sequence' && Array.isArray(step.steps)) {
      for (const child of step.steps) add(parent, child, depth + 1);
      return;
    }
    const subject = step.type === 'call' ? humanize(step.operation) : humanize(step.type);
    const detail = step.type === 'call' ? [step.actor_id, step.speed_knots == null ? null : `${step.speed_knots} kt`,
      step.setting_id == null ? null : `${humanize(step.setting_id)}: ${step.value}`, step.track_id, step.destination?.area_id]
      : step.type === 'wait' ? [step.until?.kind && humanize(step.until.kind), `${step.timeout_sim_s} s limit`]
      : step.type === 'branch' ? [humanize(step.condition?.kind)] : [];
    const item = node('li');
    item.append(node('strong', subject || 'Step'));
    const metadata = detail.filter(Boolean).join(' · ');
    if (metadata) item.append(node('span', ` · ${metadata}`, 'muted'));
    for (const [label, child] of [['If true', step.then], ['Otherwise', step.else], ['On timeout', step.on_timeout]]) {
      if (!child) continue;
      const nested = node('ol', null, 'program-outline');
      add(nested, child, depth + 1);
      item.append(node('div', label, 'muted'), nested);
    }
    parent.append(item);
  }
  add(list, body, 0);
  return list;
}

function renderOutput(review) {
  const response = review.response;
  if (!response) { inspector.append(empty('No response was captured for this request.')); return; }
  if (response.event === 'terra_review_failed') {
    inspector.append(section('Review failed', node('p', humanize(response.reason), 'error')));
    if (response.recoverable) inspector.append(node('p', response.retry_after_wall_s > 0
      ? `Not retried. Existing orders can continue; wait at least ${response.retry_after_wall_s}s before a fresh review.`
      : 'Not retried. Existing orders can continue until the next scheduled review.', 'muted'));
  }
  const decision = response.review;
  if (decision?.review_summary) inspector.append(section('Terra’s assessment', node('p', decision.review_summary, 'prose')));
  if (decision?.session_memory) inspector.append(field('Commander memory', decision.session_memory));
  const usage = response.usage ?? response.reported_usage;
  if (usage) inspector.append(field('Token and cache usage', usage));
  if (Array.isArray(decision?.group_updates)) {
    const updates = decision.group_updates.map(update => {
      const program = update.program;
      const label = [humanize(update.action), update.group_id, update.program_id && `${update.program_id}${update.version ? ` v${update.version}` : ''}`]
        .filter(Boolean).join(' · ');
      return disclosure(label, () => [
        ...(program?.purpose ? [node('p', program.purpose, 'program-purpose prose')] : []),
        ...(program?.body ? [programOutline(program.body)] : []),
        disclosure('Decision JSON', () => [code(update)]),
      ]);
    });
    inspector.append(section('Group decisions', ...(updates.length ? updates : [empty('No changes requested.')])));
  }
  const admission = response.reconciliation ?? review.admission;
  if (admission) {
    const label = admission.accepted === true ? 'Host reconciliation · Accepted'
      : admission.accepted === false ? 'Host reconciliation · Not accepted' : 'Host reconciliation';
    inspector.append(disclosure(label, () => [code(admission)]));
  }
  inspector.append(disclosure('Raw output', () => [code(response)]));
  if (state.trace?.execution.length) inspector.append(button('View execution window', () => {
    state.scopeReview = true;
    state.executionKind = 'Activity';
    state.executionSearch = '';
    switchPane('execution');
  }));
}

function controls(searchLabel, search, update) {
  const bar = node('div', null, 'list-controls');
  const input = node('input');
  input.type = 'search';
  input.placeholder = searchLabel;
  input.setAttribute('aria-label', searchLabel);
  input.value = search;
  input.addEventListener('input', () => update(input.value));
  bar.append(input);
  return bar;
}

function showList(target, rows, render, limit = 60) {
  const count = node('p', `${number.format(rows.length)} ${rows.length === 1 ? 'result' : 'results'}`, 'count');
  target.replaceChildren(count);
  let shown = 0;
  const more = button('Show more', () => append());
  function append() {
    more.remove();
    const next = Math.min(shown + limit, rows.length);
    target.append(...rows.slice(shown, next).map(render));
    shown = next;
    if (shown < rows.length) target.append(more);
  }
  if (!rows.length) target.append(empty('No matching records.'));
  else append();
}

function renderExecution() {
  inspector.append(node('h2', 'Execution log'));
  const trace = state.trace;
  if (!trace) { inspector.append(empty('Open a Terra trace to see commands, feedback, and snapshots.')); return; }
  const list = node('div', null, 'list-results');
  const review = trace.reviews[state.index];
  function update() {
    const query = state.executionSearch.toLowerCase().trim();
    const windowEnd = trace.reviews[state.index + 1]?.line ?? Infinity;
    const rows = trace.execution.filter(e => {
      if (state.scopeReview && review && (e.line < review.line || e.line >= windowEnd)) return false;
      if (state.executionKind === 'Activity' && e.kind === 'Snapshot') return false;
      if (!['Activity', 'All'].includes(state.executionKind) && e.kind !== state.executionKind) return false;
      if (!query) return true;
      e.search ??= `${e.kind} ${e.label} ${formatTime(e.time)} ${JSON.stringify(e.row)}`.toLowerCase();
      return e.search.includes(query);
    });
    showList(list, rows, (e) => {
      const summary = node('summary');
      summary.append(node('span', e.time === null ? null : `${e.citedTime ? '~' : ''}${formatTime(e.time)}`, 'entry-time'),
        node('span', e.label), node('span', e.kind, 'muted'));
      const aligned = reviewTime(e.time);
      return disclosure(summary, () => {
        let body = code(e.row);
        if (e.snapshotRange) {
          body = node('div', 'Loading original snapshot…', 'muted');
          trace.readSnapshot(e).then(row => body.replaceChildren(code(row)), () => { body.textContent = 'Could not read the original snapshot.'; });
        }
        return [
          ...(e.citedTime ? [node('p', 'Time of the cited snapshot, not dispatch time.', 'muted')] : []),
          ...(aligned === null ? [] : [button(`Seek to ${formatTime(aligned)}`, () => seek(aligned), 'time-link')]), body,
        ];
      });
    });
  }
  const bar = controls('Search execution log', state.executionSearch, (value) => { state.executionSearch = value; update(); });
  const note = node('p', 'From this request to the next in trace order, not a causal attribution.', 'muted');
  note.hidden = !state.scopeReview;
  bar.append(select('Record type', [['Activity', 'Activity'], ['All', 'All records'], ['Command', 'Commands'], ['Feedback', 'Feedback'],
    ['Snapshot', 'Snapshots'], ['Host', 'Host events']], state.executionKind, (value) => { state.executionKind = value; update(); }));
  if (review) bar.append(select('Execution window', [['run', 'Whole run'], ['review', `Review ${review.number} window`]],
    state.scopeReview ? 'review' : 'run', (value) => { state.scopeReview = value === 'review'; note.hidden = !state.scopeReview; update(); }));
  inspector.append(bar, note, list);
  update();
}

function renderGame() {
  inspector.append(node('h2', 'Sea Power logs'));
  const entries = state[state.gameSource];
  if (!entries) { inspector.append(empty('Open a Sea Power event or session HTML log.')); return; }
  const list = node('div', null, 'list-results');
  function update() {
    const query = state.gameSearch.toLowerCase().trim();
    const rows = entries.filter(e => (state.gameCategory === 'All' || e.category === state.gameCategory) &&
      (!query || `${e.category} ${e.message} ${e.wallTime} ${formatTime(e.time)}`.toLowerCase().includes(query)));
    showList(list, rows, (e) => {
      const title = e.message.length > 118 ? `${e.message.slice(0, 115)}…` : e.message;
      const summary = node('summary');
      summary.append(node('span', e.time === null ? e.wallTime.split(' ').at(-1) : formatTime(e.time), 'entry-time'), node('span', title));
      const aligned = gameTime(e.time);
      return disclosure(summary, () => [
        node('p', `${e.category} · ${e.wallTime} (game log wall time)`, 'muted'),
        node('p', e.message, 'entry-message'),
        ...(aligned === null ? [] : [button(`Seek to ${formatTime(aligned)}`, () => seek(aligned), 'time-link')]),
      ]);
    });
  }
  const bar = controls('Search game log', state.gameSearch, (value) => { state.gameSearch = value; update(); });
  const sources = ['events', 'session'].filter(role => state[role]);
  if (sources.length > 1) bar.append(select('Game log', sources.map(role => [role, roleNames[role]]), state.gameSource, (value) => {
    state.gameSource = value; state.gameCategory = 'All'; renderInspector();
  }));
  const categories = [...new Set(entries.map(e => e.category))].filter(value => value !== 'All').sort();
  bar.append(select('Game log category', [['All', 'All categories'], ...categories.map(e => [e, e])], state.gameCategory,
    (value) => { state.gameCategory = value; update(); }));
  inspector.append(bar, node('p', state.gameSource === 'events'
    ? 'Event times are relative to the scenario clock when recorded.' : 'Session log times are wall-clock times.', 'muted'), list);
  update();
}

function showTrack(i) {
  const fromChart = state.pane !== 'objects';
  state.selected = chart.selected = i;
  chart.draw();
  switchPane('objects');
  if (fromChart) revealInspector();
}

function renderObjects() {
  inspector.append(node('h2', 'Recorded objects'));
  const r = state.replay;
  if (!r) { inspector.append(empty('Open an ACMI recording to inspect objects.')); return; }
  const i = state.selected;
  if (i !== null) {
    const labels = [['Class', r.name(i)], ['Type', chart.kind(i)], ['Affiliation', r.coalition(i) || r.color(i)],
      ['ACMI ID', r.hexId(i).toUpperCase()], ['First seen', formatTime(r.a.t0[i])], ['Last sample', formatTime(r.a.t1[i])]];
    const meta = node('dl', null, 'track-metadata');
    for (const [label, value] of labels) if (value) meta.append(node('dt', label), node('dd', value));
    const actions = node('div', null, 'list-controls');
    const center = button('Center on map', () => {
      if (r.slotOf[i] < 0) seek(r.a.t0[i]);
      chart.center(i);
    });
    actions.append(center, button('Clear selection', () => showTrack(null)));
    inspector.append(section(chart.label(i), meta, actions));
  }
  const list = node('div', null, 'list-results');
  list.id = 'object-results';
  const bar = controls('Find a recorded object', state.objectSearch, (value) => { state.objectSearch = value; refreshObjects(true); });
  const label = node('label', null, 'toggle');
  const check = node('input');
  check.type = 'checkbox';
  check.checked = state.present;
  check.addEventListener('change', () => { state.present = check.checked; refreshObjects(true); });
  label.append(check, 'Present now'); bar.append(label);
  inspector.append(bar, list);
  refreshObjects(true);
}

function refreshObjects(force = false) {
  const r = state.replay, list = $('object-results');
  if (!r || !list) return;
  if (!force && (!state.present || state.lastObjectSecond === Math.floor(elapsed()))) return;
  state.lastObjectSecond = Math.floor(elapsed());
  const candidates = state.present ? Array.from(r.active.subarray(0, r.activeCount)) : Array.from(r.a.kind.keys());
  const query = state.objectSearch.toLowerCase().trim();
  const rows = candidates.filter(i => chart.visible(i) && (!query ||
    `${chart.label(i)} ${r.name(i)} ${chart.kind(i)} ${r.coalition(i)} ${r.hexId(i)}`.toLowerCase().includes(query)));
  rows.sort((a, b) => chart.label(a).localeCompare(chart.label(b)) || a - b);
  const key = rows.join(',');
  if (!force && list.dataset.key === key) return;
  list.dataset.key = key;
  showList(list, rows, (i) => {
    const el = button(chart.label(i), () => showTrack(i), 'track-row');
    const dot = node('i', null, 'dot');
    dot.style.backgroundColor = chart.colour(i);
    el.prepend(dot);
    el.append(node('span', chart.kind(i), 'muted'));
    current(el, i === state.selected);
    return el;
  });
}

for (const tab of document.querySelectorAll('[data-pane]')) tab.addEventListener('click', () => switchPane(tab.dataset.pane));
for (const id of ['open', 'open-welcome', 'add-recording']) $(id).onclick = () => {
  $('import-form').reset();
  $('import-error').hidden = true;
  $('replace-files').hidden = !state.sources;
  $('import-title').value = state.title ?? '';
  $('import-terra-offset').value = state.terraOffset;
  $('import-game-offset').value = state.gameOffset;
  $('import').showModal();
};
for (const id of ['close', 'cancel']) $(id).onclick = () => $('import').close();
$('play').onclick = () => state.player?.toggle();
$('back').onclick = () => seek(elapsed() - 10);
$('forward').onclick = () => seek(elapsed() + 10);
$('speed').onchange = () => state.player?.setSpeedIndex(SPEEDS.indexOf(Number($('speed').value)));
$('scrub').oninput = () => seek(Number($('scrub').value));
$('fit').onclick = () => chart.fit();
$('zoom-in').onclick = () => chart.zoom(1.45);
$('zoom-out').onclick = () => chart.zoom(1 / 1.45);
$('trails').onchange = () => { chart.trails = $('trails').checked; chart.draw(); };
$('track-filter').onchange = () => { chart.mode = $('track-filter').value; chart.draw(); refreshObjects(true); };

$('import-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const config = {
    ...($('replace').checked ? {} : state.sources),
    title: $('import-title').value,
    terraOffset: $('import-terra-offset').valueAsNumber,
    gameOffset: $('import-game-offset').valueAsNumber,
  };
  for (const role of roles) {
    const file = $(`import-${role}`).files[0];
    if (file) config[role] = { file, name: file.name };
  }
  const error = $('import-error');
  error.hidden = true;
  $('load').disabled = true;
  $('load').textContent = 'Loading…';
  try {
    await load(config);
    $('import').close();
  } catch (failure) {
    error.textContent = failure.message;
    error.hidden = false;
  } finally {
    $('load').disabled = false;
    $('load').textContent = 'Load workspace';
  }
});

async function start() {
  try {
    const config = await (await fetch('/config.json')).json();
    if (roles.some(role => config[role])) {
      setStatus('Loading workspace…');
      await load(config, true);
      return;
    }
  } catch (error) { setStatus(error.message); }
  $('welcome').hidden = false;
}

start();
