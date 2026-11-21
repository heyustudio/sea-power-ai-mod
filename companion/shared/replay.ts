// Recorded data is never a source of live agent knowledge. Keep archive formats at this boundary.
import {reportedDomain,type Domain,type Affiliation} from './ntds.ts';
import type {PromptPlacement} from './chat.ts';
export type Row = Record<string, any>;
export type Coord = [number, number];
export type Plot = { id: string; label: string; position?: Coord; color: string; kind: string; domain:Domain; affiliation:Affiliation; heading?: number;
  route?: Coord[]; bearing?: { origin: Coord; degrees: number; halfWidthDeg?:number; displayRangeNmi?:number }; ellipse?: { major: number; minor: number; angle: number } };
type PlacementChange={time:number;placement:PromptPlacement};
export type Mark = { time: number; scene: number; label: string; kind: string; offset: number; length: number; thread: string; placements?:PlacementChange[] };
export type Snapshot = Pick<Mark, 'time'|'scene'|'offset'|'length'>;
export type Trace = { snapshots: Snapshot[]; marks: Mark[]; skipped: number; end: number; scenes: number[] };

export async function* lines(blob: Blob): AsyncGenerator<[string, number, number]> {
  const decoder = new TextDecoder();
  let parts: Uint8Array[] = [], size = 0, offset = 0;
  function finish(part: Uint8Array): [string, number, number] {
    let bytes = part;
    if (size) {
      bytes = new Uint8Array(size + part.length); let p = 0;
      for (const piece of parts) { bytes.set(piece, p); p += piece.length; } bytes.set(part, p);
    }
    const result: [string, number, number] = [decoder.decode(bytes), offset, bytes.length];
    offset += bytes.length + 1; parts = []; size = 0; return result;
  }
  const reader = blob.stream().getReader();
  try { for (;;) {
    const {value, done} = await reader.read(); if (done) break;
    let p = 0, nl: number;
    while ((nl = value.indexOf(10, p)) >= 0) { yield finish(value.subarray(p, nl)); p = nl + 1; }
    if (p < value.length) { parts.push(value.subarray(p)); size += value.length - p; }
  } } finally { reader.releaseLock(); }
  if (size) yield finish(new Uint8Array());
}

const stages = ['Unknown','Received','Queued','Task admitted','Native task running','Actuation applied','Observed effect','Interrupted','Completed','Cancelled','Rejected','Expired'];
function promptKey(row:Row){
  const id=row.data?.submission;
  if(typeof row.session==='string'&&typeof row.thread==='string'&&(typeof id==='string'||Number.isSafeInteger(id)))return JSON.stringify([row.session,row.thread,id]);
}
export function promptPlacementAt(mark:Mark,time:number){
  if(time<mark.time)return 'not yet submitted';
  return mark.placements?.findLast(change=>change.time<=time)?.placement??'placement not recorded';
}
export async function indexTrace(blob: Blob): Promise<Trace> {
  const snapshots: Snapshot[] = [], marks: Mark[] = [], scenes = new Set<number>();
  const prompts=new Map<string,Mark>();
  let scene = 0, clock = 0, end = 0, skipped = 0;
  for await (const [line, offset, length] of lines(blob)) {
    if (!line.trim()) continue;
    let row: Row; try { row = JSON.parse(line); } catch { skipped++; continue; }
    if (!row || typeof row !== 'object') { skipped++; continue; }
    if (Number.isFinite(row.scene_generation) && Number.isFinite(row.simulation_s)) scene = row.scene_generation;
    const time = [row.simulation_s, row.feedback?.simulation_s, row.context?.battlefield?.simulation_s, clock].find(Number.isFinite);
    end = Math.max(end, time);
    if (Number.isFinite(row.snapshot_sequence) && Array.isArray(row.own_units)) {
      clock = time; scenes.add(scene); snapshots.push({time, scene, offset, length});
    } else {
      const feedback = row.feedback ?? row;
      const kind = row.command ? 'command' : feedback.stage != null ? 'receipt' : row.event ?? 'metadata';
      const thread=typeof row.thread==='string'&&row.thread.trim()?row.thread:kind==='agent_prompt'?'Unknown recipient':'Theater';
      const label = kind === 'receipt' ? `${stages[feedback.stage] ?? 'Feedback'} · ${feedback.command_id ?? ''}` :
        kind === 'command' ? `Order · ${row.command.command_id}` :
        kind === 'agent_tool' ? (typeof row.text==='string'&&row.text.trim()?`Tool · ${row.text}`:'Tool name not recorded') :
        kind === 'agent_prompt' ? `${typeof row.data?.sender==='string'&&row.data.sender.trim()?row.data.sender:'Unknown sender'} → ${thread}` : String(kind).replaceAll('_',' ');
      const mark:Mark={time,scene,offset,length,kind,label,thread};
      if(kind==='agent_prompt'||kind==='agent_prompt_status'){
        const key=promptKey(row),status=row.data?.placement;
        const prompt=kind==='agent_prompt'?mark:key===undefined?undefined:prompts.get(key);
        if(kind==='agent_prompt'&&key!==undefined)prompts.set(key,mark);
        if(prompt&&(status==='queued'||status==='placed'||status==='not placed')){
          (prompt.placements??=[]).push({time,placement:status});
          if(kind==='agent_prompt_status')continue; // An update belongs to its original row.
        }
      }
      marks.push(mark);
    }
  }
  if (!snapshots.length && !marks.some(m => /terra_request|review_input|agent_|command/.test(m.kind))) throw Error('No supported trace records.');
  return {snapshots, marks, scenes:[...scenes], skipped, end};
}
export async function original(blob: Blob, r: Pick<Snapshot, 'offset'|'length'>): Promise<Row> {
  return JSON.parse(await blob.slice(r.offset, r.offset+r.length).text());
}
export function at<T extends {time:number}>(rows: T[], t: number): T | undefined {
  let lo=0, hi=rows.length;
  while (lo<hi) { const mid=(lo+hi)>>>1; if (rows[mid].time<=t) lo=mid+1; else hi=mid; }
  return rows[lo-1];
}
function coord(v?: Row): Coord|undefined { return v && Number.isFinite(v.longitude_deg) && Number.isFinite(v.latitude_deg) ? [v.longitude_deg,v.latitude_deg] : undefined; }
export const colors = {owned:'#7cd9ed', unknown:'#e9cd71', hostile:'#ff928d', neutral:'#89dbac', friendly:'#87c7f5'};
export function snapshotPlot(row: Row): Plot[] {
  const units: Plot[] = (row.own_units ?? []).map((u:Row) => ({id:u.actor_id, label:u.identity?.display_name || u.actor_id,
    color:colors.owned, kind:'Owned', affiliation:'friendly',domain:(['unknown','surface','submarine','aircraft','helicopter','land'] as const)[u.kind]??'unknown',position:coord(u.position), heading:u.tactical_state?.heading_deg,
    route:(u.platform_controls?.waypoints ?? []).map(coord).filter(Boolean)}));
  const owned = new Map(units.map(u => [u.id,u.position]));
  for (const c of row.contacts ?? []) {
    const affiliation=(['unknown','friendly','neutral','hostile'] as const)[c.affiliation]??'unknown';
    const p: Plot = {id:c.track_id,label:c.details?.class_label || c.track_id,kind:'Contact',affiliation,domain:reportedDomain(c.details?.reported_type),color:colors[affiliation]};
    if (c.location_kind===1) {
      p.position=coord(c.position_estimate);
      const e=c.uncertainty_ellipse;
      if (e) p.ellipse={major:e.semi_major_nmi,minor:e.semi_minor_nmi,angle:e.major_axis_true_deg};
    } else {
      // The stock bridge publishes its map fan with Unknown location and its own reported vertex.
      const s=c.bearing_sector,vertex=coord(s?.origin_estimate);
      if(vertex&&Number.isFinite(s.bearing_true_deg)&&s.half_width_deg>0&&s.half_width_deg<=180){
        p.bearing={origin:vertex,degrees:s.bearing_true_deg,halfWidthDeg:s.half_width_deg,
          ...(Number.isFinite(s.display_range_nmi)&&s.display_range_nmi>0?{displayRangeNmi:s.display_range_nmi}:{})};
      }else if(c.location_kind===2){
        const origin=owned.get(c.bearing_from_actor_id); if (origin && Number.isFinite(c.bearing_deg)) p.bearing={origin,degrees:c.bearing_deg};
      }
    }
    units.push(p);
  }
  for (const shot of row.own_weapons_in_flight ?? []) {
    const position=coord(shot.position);if(!position||!shot.shot_id)continue;
    // The bridge supplies display types (e.g. SAM/ASuW), not the contact domain enum.
    const tags=String(shot.weapon_type??'').toLowerCase().split('/').map(t=>t.trim());
    const domain=tags.some(t=>['missile','sam','asm','aam','ssm','ashm'].includes(t))?'missile':tags.includes('torpedo')?'torpedo':'unknown';
    units.push({id:shot.shot_id,label:shot.name||shot.shot_id,kind:'Owned weapon',domain,affiliation:'friendly',color:colors.owned,position,heading:shot.heading_deg});
  }
  return units;
}

// HTML is parsed as text, not inserted into the page.
export function logEntries(text: string) {
  return [...text.matchAll(/<div\s+class=["']fd\s+([^"']+)["'][^>]*>([\s\S]*?)<\/div>/gi)].map(m=>{
    const label=m[2].replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
    const sim=label.match(/^\[[^\]]+\]\s*\[[^\]]+\]\s*\[\d+\]\s*(\d+:\d\d(?::\d\d)?)/);
    return {label,time:sim?sim[1].split(':').reduce((n,v)=>60*n+Number(v),0):null};
  });
}
