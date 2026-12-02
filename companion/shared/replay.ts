// Recorded data is never a source of live agent knowledge. Keep archive formats at this boundary.
import {ownedDomain,reportedDomain,sideAffiliation,sideColors,snapshotAffiliation,weaponDomain,type Domain,type Affiliation} from './ntds.ts';
import type {CommanderSide} from './settings.ts';
import {addressTitle,chatMessage,peerMessageKey,promptAddress,promptKey,replyAddress,sentMessageAddress,structuredPrompt,type ChatAddress,type ChatMessage,type PromptPlacement} from './chat.ts';
import {activityCounts,orderAction,orderSummary,orderTitle,receiptLabel,toolTitle,type ActivityCount} from './feed-display.ts';
import {ownershipUpdate,type Ownership} from './ownership.ts';
import {ContactMotionHistory,displayContactMotion,estimatedContactMotions,type DisplayMotion} from './contact-motion.ts';
import {readMissionClock,sameMissionClock,type ClockChange} from './mission-clock.ts';
import {snapshotBriefing,type MissionBriefing} from './mission-briefing.ts';
import {SnapshotLossHistory,type SnapshotLoss} from './snapshot-losses.ts';
import {electronicWarfare,type ElectronicWarfare} from './electronic-warfare.ts';
export type Row = Record<string, any>;
export type Coord = [number, number];
type TrackDetails=DisplayMotion & {classLabel?:string;heightFt?:number;activity?:string;damage?:string;effects?:string[];ageS?:number};
export type Plot = { id: string; label: string; position?: Coord; color: string; kind: string; domain:Domain; affiliation:Affiliation; heading?: number; marker?:'dot'; commandShip?:boolean;
  actorId?:string;identity?:string;dimmed?:boolean;destroyedAt?:number;details?:TrackDetails;electronicWarfare?:ElectronicWarfare;route?: Coord[]; bearing?: { origin: Coord; degrees: number; halfWidthDeg?:number; displayRangeNmi?:number }; ellipse?: { major: number; minor: number; angle: number } };
type PlacementChange={time:number;placement:PromptPlacement;superseded_by?:number};
export type OrderUpdate={time:number;label:string;offset:number;length:number};
export type Mark = { time: number; scene: number; label: string; kind: string; offset: number; length: number; thread: string; preview?:string; peerText?:string; address?:ChatAddress;
  placements?:PlacementChange[];delivery?:{mode:string;submission:number;replaces_submission?:number};updates?:OrderUpdate[];message?:ChatMessage;activity?:ActivityCount[];peerKey?:string };
export type Snapshot = Pick<Mark, 'time'|'scene'|'offset'|'length'> & {motions?:Record<string,DisplayMotion>};
type RecordedMission=MissionBriefing & {title?:string};
export type Trace = { snapshots: Snapshot[]; marks: Mark[]; ownership:{time:number;scene:number;owners:Ownership}[]; clocks:Record<number,ClockChange[]>; missions:Record<number,RecordedMission>; losses:Record<number,SnapshotLoss[]>; skipped: number; end: number; scenes: number[]; side?:CommanderSide };
export type SavedRecording={id:string;created:number;ended?:number;title:string;player?:string;opponent?:string};

export function replayOpening(trace?:Trace,tacviewStart?:number,resumeAt?:number,tacviewEnd?:number){
  // Start on the first frame of the default map source, not the earliest timestamp across both sources.
  const snapshot=trace?.snapshots[0],mark=trace?.marks[0];
  const source=snapshot||tacviewStart===undefined?'snapshot':'tacview';
  const first=snapshot?.time??tacviewStart??mark?.time??0;
  const start=Math.min(snapshot?.time??Infinity,mark?.time??Infinity,tacviewStart??Infinity);
  const resume=resumeAt!==undefined&&Number.isFinite(resumeAt);
  const end=snapshot?trace!.end:Math.max(trace?.end??0,tacviewEnd??0);
  const time=resume&&Number.isFinite(start)?Math.max(snapshot?.time??start,Math.min(resumeAt,end)):first;
  const frame=resume&&trace?at(trace.snapshots,time):snapshot;
  const transcriptScene=resume&&trace?at(trace.marks,time)?.scene:mark?.scene;
  return {source,scene:frame?.scene??(transcriptScene||trace?.scenes[0]||0),time,start} as const;
}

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

export function promptPlacementAt(mark:Mark,time:number){
  if(time<mark.time)return 'not yet submitted';
  return mark.placements?.findLast(change=>change.time<=time)?.placement??'placement not recorded';
}
export async function indexTrace(blob: Blob): Promise<Trace> {
  const snapshots: Snapshot[] = [], marks: Mark[] = [], scenes = new Set<number>();
  const ownership:Trace['ownership']=[];let owners:Ownership={},authoritative=false;
  const clocks:Trace['clocks']={};
  const missions:Trace['missions']={},briefed=new Set<number>();let nextMission:RecordedMission|undefined;
  const prompts=new Map<string,Mark>();
  const senders=new Map<string,string>(),replies=new Map<Mark,string>();
  const peerPrompts=new Map<string,Mark>(),peerReceipts=new Map<Mark,string>();
  const orders=new Map<string,Mark>(),receipts=new Map<Mark,{key:string;label:string}>(),toolOrders=new Map<Mark,string>();
  let actors=new Map<string,string>(),contacts=new Map<string,string>();
  const motion=new ContactMotionHistory();
  const lossHistory=new SnapshotLossHistory(),losses:Trace['losses']={};
  let scene = 0, clock = 0, end = 0, skipped = 0;
  let side:CommanderSide|undefined,archived=false;
  for await (const [line, offset, length] of lines(blob)) {
    if (!line.trim()) continue;
    let row: Row; try { row = JSON.parse(line); } catch { skipped++; motion.clear(); continue; }
    if (!row || typeof row !== 'object') { skipped++; motion.clear(); continue; }
    if(row.event==='replay_archive'){archived=true;continue;}
    const snapshot=Number.isFinite(row.snapshot_sequence)&&Array.isArray(row.own_units);
    const context=row.event==='replay_context'&&Array.isArray(row.own_units);
    // Snapshot and explicit roster rows establish the scene; invalidation/feedback may
    // cite a different generation and must not move later transcript entries into it.
    if (Number.isFinite(row.scene_generation) && (Array.isArray(row.own_units)||row.event==='commander_ownership')&&scene!==row.scene_generation){
      scene=row.scene_generation;owners={};authoritative=false;actors.clear();contacts.clear();
    }
    const time = [row.simulation_s, row.feedback?.simulation_s, row.context?.battlefield?.simulation_s, clock].find(Number.isFinite);
    end = Math.max(end, time);
    if(row.event==='replay_clock'){clock=time;continue;}
    if (snapshot||context) {
      // Session headers precede the first observation that identifies their scene.
      if(nextMission){const mission=missions[scene]??={};
        for(const key of ['title','description','briefing'] as const)if(!mission[key]&&nextMission[key])mission[key]=nextMission[key];
        nextMission=undefined;
      }
      if(!briefed.has(scene)){
        const opening=snapshotBriefing(row);
        if(Object.keys(opening).length){missions[scene]={...opening,...missions[scene]};briefed.add(scene);}
      }
      const sample=readMissionClock(row.mission_clock);
      if(sample){const changes=clocks[scene]??=[];if(!sameMissionClock(changes.at(-1)?.clock,sample))changes.push({time,clock:sample});}
      for(const unit of row.own_units)if(unit.identity?.display_name)actors.set(unit.actor_id,unit.identity.display_name);
      contacts=new Map((row.contacts??[]).filter((c:Row)=>c.classification?.label||c.details?.class_label)
        .map((c:Row)=>[c.track_id,c.classification?.label??c.details.class_label]));
      clock = time; scenes.add(scene);
      if(context)continue;
      motion.observe(row);
      const confirmed=lossHistory.observe(row);
      if(confirmed.length)(losses[scene]??=[]).push(...confirmed);
      const motions=estimatedContactMotions(motion,row);
      snapshots.push({time, scene, offset, length,motions});
    } else {
      if(row.event==='companion_session'||row.event==='companion_reattach'){
        if(row.control_role==='player'||row.control_role==='opponent')side??=row.control_role;
        else if(row.title==='Opposing side')side??='opponent';
        nextMission={};for(const key of ['title','description','briefing'] as const)
          if(typeof row[key]==='string'&&row[key].trim())nextMission[key]=row[key].trim();
      }
      if(['companion_session','companion_reattach','recording_gap'].includes(row.event))motion.clear();
      const feedback = row.feedback ?? row;
      const kind = row.command ? 'command' : feedback.stage != null ? 'receipt' : row.event ?? 'metadata';
      const thread=typeof row.thread==='string'&&row.thread.trim()?row.thread:kind==='agent_prompt'?'Unknown recipient':'Theater';
      const address=kind==='agent_prompt'?promptAddress(thread,row.data?.sender):kind==='agent_tool'?sentMessageAddress(row):undefined;
      const label = address ? addressTitle(address) : kind === 'receipt' ? `${actors.get(feedback.actor_id)??'Game bridge'} · ${receiptLabel(feedback)}` :
        kind === 'command' ? orderTitle(row.command,row.actor_name??actors.get(row.command.actor_id)) :
        kind === 'agent_tool' ? toolTitle(row,row.actor_name??actors.get(row.data?.requested?.actor_id??row.data?.actor_id))! :
        kind === 'agent_reply' ? thread : String(kind).replaceAll('_',' ');
      if(row.event==='commander_ownership')authoritative=true;
      if(!authoritative||row.event==='commander_ownership'){
        const next=ownershipUpdate(owners,row);
        if(next){owners=next;ownership.push({time,scene,owners});}
      }
      if(row.event==='commander_ownership'||row.event==='cinematic_director')continue; // Spectator diagnostics do not belong in the commander feed.
      const text=typeof row.text==='string'&&['agent_prompt','agent_reply','agent_failure','agent_status'].includes(kind)?row.text:undefined;
      const packet=structuredPrompt(row);
      const preview=packet?.kind==='assignment'?'Assignment update':packet?.kind==='analysis'?'Analysis result':text?.split('\n',1)[0].slice(0,200);
      const mark:Mark={time,scene,offset,length,kind,label,thread,preview};
      mark.activity=kind==='command'?[{label:orderAction(row.command),count:1}]:kind==='receipt'?[{label:'Bridge receipts',count:1}]:activityCounts(row);
      if(text!==undefined&&!mark.activity)mark.message=chatMessage(row,actors,packet);
      if(address&&!mark.activity)mark.address=address;
      if(kind==='agent_status')mark.label=`${thread} · Model status`;
      if(kind==='command'){
        mark.preview=orderSummary(row.command,id=>contacts.get(id));
        if(typeof row.command.command_id==='string')orders.set(commandKey(row.command,scene),mark);
      }else if(kind==='receipt'&&typeof feedback.command_id==='string')receipts.set(mark,{key:commandKey(feedback,scene),label:receiptLabel(feedback)});
      if(kind==='agent_tool'&&typeof row.data?.native_receipt?.command_id==='string'){
        const receipt=row.data.native_receipt;
        toolOrders.set(mark,commandKey({...receipt,session_id:receipt.session_id??row.data.requested?.link_id},scene));
      }
      if(kind==='agent_reply'){
        const key=promptKey(row);if(key)replies.set(mark,key);
      }
      const peerId=peerMessageKey(row),peer=peerId&&JSON.stringify([scene,peerId]);
      if(peer)mark.peerKey=peer;
      if(peer&&kind==='agent_prompt')peerPrompts.set(peer,mark);
      if((kind==='agent_prompt'||kind==='agent_tool'&&row.text==='send_message')&&['queue','steer'].includes(row.data?.mode))
        mark.delivery={mode:row.data.mode,submission:row.data.submission,replaces_submission:row.data.replaces_submission};
      if(kind==='agent_tool'&&row.text==='send_message'){
        if(typeof row.data?.message==='string')mark.peerText=row.data.message;
        if(mark.delivery&&(row.data?.placement==='queued'||row.data?.placement==='placed'))mark.placements=[{time,placement:row.data.placement}];
        if(peer)peerReceipts.set(mark,peer);
      }
      if(kind==='agent_prompt'||kind==='agent_prompt_status'){
        const key=promptKey(row),status=row.data?.placement;
        const prompt=kind==='agent_prompt'?mark:key===undefined?undefined:prompts.get(key);
        if(kind==='agent_prompt'&&key!==undefined){
          prompts.set(key,mark);
          if(typeof row.data?.sender==='string'&&row.data.sender.trim())senders.set(key,row.data.sender);
        }
        if(prompt&&(status==='queued'||status==='placed'||status==='not placed'||status==='superseded')){
          (prompt.placements??=[]).push({time,placement:status,...(row.data?.superseded_by?{superseded_by:row.data.superseded_by}:{})});
          if(kind==='agent_prompt_status')continue; // An update belongs to its original row.
        }
      }
      marks.push(mark);
    }
  }
  if (!archived&&!snapshots.length && !marks.some(m => /terra_request|review_input|agent_|command/.test(m.kind))) throw Error('No supported trace records.');
  for(const [mark,key] of peerReceipts){
    const prompt=peerPrompts.get(key);mark.peerText??=prompt?.message?.text;
    if(mark.delivery&&prompt?.placements?.length){
      const initial=mark.placements?.[0];
      mark.placements=initial&&initial.time<prompt.placements[0].time?[initial,...prompt.placements]:prompt.placements;
    }
  }
  for(const [mark,key] of replies){
    const address=replyAddress(mark.thread,senders.get(key));
    if(address){mark.address=address;mark.label=addressTitle(address);}
  }
  // Keep the dispatch and tool result inspectable, but count their shared action once per summary.
  for(const [mark,key] of toolOrders){
    const order=orders.get(key),action=mark.activity?.[0];
    if(order?.scene!==mark.scene||order.thread!==mark.thread||!action)continue;
    mark.activity=order.activity=[{...action,orderKey:key}];
  }
  const grouped=new Set<Mark>();
  for(const [mark,{key,label}] of receipts){
    const order=orders.get(key);if(!order)continue;
    grouped.add(mark);(order.updates??=[]).push({time:mark.time,label,offset:mark.offset,length:mark.length});
  }
  for(const order of orders.values())order.updates?.sort((a,b)=>a.time-b.time||a.offset-b.offset);
  const timeline=marks.filter(mark=>!grouped.has(mark));
  timeline.sort((a,b)=>a.time-b.time||a.offset-b.offset);
  // Assignment receipts may share the exact same timestamp; keep append order for ties.
  ownership.sort((a,b)=>a.time-b.time);
  return {snapshots, marks:timeline, ownership, clocks, missions, losses, scenes:[...scenes], skipped, end, side};
}
function commandKey(c:Row,scene:number){return JSON.stringify([c.session_id??'',c.scene_generation??scene,c.command_id]);}
export async function original(blob: Blob, r: Pick<Snapshot, 'offset'|'length'>): Promise<Row> {
  return JSON.parse(await blob.slice(r.offset, r.offset+r.length).text());
}
export function at<T extends {time:number}>(rows: T[], t: number): T | undefined {
  let lo=0, hi=rows.length;
  while (lo<hi) { const mid=(lo+hi)>>>1; if (rows[mid].time<=t) lo=mid+1; else hi=mid; }
  return rows[lo-1];
}
export function nearest<T extends {time:number}>(rows:T[],time:number):T|undefined{
  let lo=0,hi=rows.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(rows[mid].time<time)lo=mid+1;else hi=mid;}
  const next=rows[lo],previous=rows[lo-1];
  if(!previous)return next;
  return next&&next.time-time<time-previous.time?next:previous;
}
function coord(v?: Row): Coord|undefined { return v && Number.isFinite(v.longitude_deg) && Number.isFinite(v.latitude_deg) ? [v.longitude_deg,v.latitude_deg] : undefined; }
const feet=(metres:unknown)=>typeof metres==='number'&&Number.isFinite(metres)?metres/0.3048:undefined;
export const colors = {unknown:'#e9cd71', hostile:sideColors.opponent, neutral:'#89dbac', friendly:sideColors.player};
export function snapshotPlot(row: Row,motions?:Record<string,DisplayMotion>,side:CommanderSide='player'): Plot[] {
  // Snapshots report affiliation relative to their observer. The chart keeps colors fixed by side.
  const own=sideAffiliation(side);
  const units: Plot[] = (row.own_units ?? []).map((u:Row) => ({id:u.actor_id,identity:u.identity?.display_name, label:u.identity?.display_name || u.actor_id,
    color:colors[own], kind:'Owned', affiliation:own,domain:ownedDomain(u.kind),position:coord(u.position), heading:u.tactical_state?.heading_deg,
    commandShip:u.kind===1&&u.formation_control===2,
    electronicWarfare:electronicWarfare(u,true),
    details:{classLabel:u.identity?.class_label,speedKnots:u.speed_knots,heightFt:feet(u.tactical_state?.height_m),
      activity:u.platform_controls?.activity??u.tactical_state?.activity,damage:u.tactical_state?.damage_state,effects:u.tactical_state?.critical_effects},
     route:(u.platform_controls?.route_from_queue===true ? (u.waypoint_queue??[]).map((w:Row)=>w.point) :
       u.platform_controls?.waypoints??[]).map(coord).filter(Boolean)}));
  const owned = new Map(units.map(u => [u.id,u.position]));
  for (const c of row.contacts ?? []) {
    const affiliation=snapshotAffiliation(c.affiliation,side);
    const p: Plot = {id:c.track_id,label:c.details?.class_label || c.classification?.label || c.track_id,kind:'Contact',affiliation,domain:reportedDomain(c.details?.reported_type),color:colors[affiliation],
       electronicWarfare:electronicWarfare(c,false),
       details:{classLabel:c.classification?.detail_label,...(motions&&Object.hasOwn(motions,c.track_id)?motions[c.track_id]:displayContactMotion(c)),heightFt:c.details?.reported_height_ft,ageS:c.age_sim_s}};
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
    const domain=weaponDomain(shot.weapon_domain,shot.weapon_type);
    units.push({id:shot.shot_id,actorId:shot.launcher_id,label:shot.name||shot.shot_id,kind:'Owned weapon',domain,affiliation:own,color:colors[own],position,heading:shot.heading_deg,
      details:{speedKnots:shot.speed_knots,heightFt:feet(shot.height_m)}});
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
