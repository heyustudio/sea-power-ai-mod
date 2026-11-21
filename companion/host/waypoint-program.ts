import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {arr,bool,lit,num,obj,oneOf,opt,str,union,type Static} from '@earendil-works/pi-schema';
import type {LiveSession} from './live.ts';
import type {Row} from '../shared/replay.ts';
import {knownAffiliations,reportedAffiliation,reportedIdentification} from './contacts.ts';
import {point,pointRef,areaCenter,contactEstimate,validPoint,resolvePoint,type Point} from './point-ref.ts';
import {movementScopes,requireMovementScope,wireMovementScope} from './formation.ts';

const relative=obj({kind:lit('relative_actor'),reference_actor_id:str(),bearing_deg:num(),distance_nmi:num(),bearing_frame:oneOf(['true','heading']),hold_station:bool()});
const destination=union([point,relative,areaCenter,contactEstimate]);
const objectiveStates=['active','completed','failed','cancelled'] as const;
export const reportedObjectiveState=(code:number):typeof objectiveStates[number]|'unknown'=>objectiveStates[code-1]??'unknown';
const condition=union([
  obj({kind:lit('contact_affiliation'),track_id:str(),affiliation:oneOf(knownAffiliations)}),
  obj({kind:lit('contact_identified'),track_id:str()}),
  obj({kind:lit('objective_state'),objective_id:str(),state:oneOf(objectiveStates)}),
  obj({kind:lit('distance_within'),actor_id:str(),destination:pointRef,radius_nmi:num({minimum:.001,maximum:100})}),
]);
type Condition=Static<typeof condition>;
const step=union([
  obj({op:lit('navigate'),result:str(),destination}),
  obj({op:lit('wait'),until:condition}),
  obj({op:lit('wait_arrival'),ref:str(),radius_nmi:opt(num())}),
  obj({op:lit('release'),ref:str()}),
]);
const planFields={program_id:str(),actor_id:str(),link_id:str(),movement_scope:opt(oneOf(movementScopes)),steps:arr(step)};
const waypointParameters=obj(planFields);
export const waypointSubmission=obj({...planFields,replace_program_id:opt(str())});
export type WaypointPlan=Static<typeof waypointParameters>;
type Destination=Static<typeof destination>;
type Phase='ready'|'admitting'|'waiting'|'holding'|'releasing'|'complete'|'interrupted'|'unknown';
type Run={plan:WaypointPlan;owner:number;createdBy?:number;thread:string;scene:number;pc:number;phase:Phase;reason:string;
  resource?:{ref:string;command:string;point:Point|Static<typeof relative>;task?:string;arrived:boolean;retired:boolean};
  releaseHold?:boolean;revision?:{replacement?:WaypointPlan;createdBy:number};pending?:string;afterSequence:number;afterTime:number};
type Summary=ReturnType<typeof summary>;
function summary(r:Run){const step=r.plan.steps[r.pc];return {program_id:r.plan.program_id,actor_id:r.plan.actor_id,thread:r.thread,step:r.pc,phase:r.phase,reason:r.reason,
  ...(r.plan.movement_scope?{movement_scope:r.plan.movement_scope}:{}),
  ...(r.phase==='waiting'&&step?.op==='wait'?{until:step.until}:{})};}
const view=(r:Run)=>({...summary(r),remaining_steps:r.plan.steps.slice(r.pc),native_task_id:r.resource?.task??null,
  pending_command_id:r.pending??null,requested_change:r.revision?(r.revision.replacement??'stop'):null});
const terminal=(p:Phase)=>p==='complete'||p==='unknown'||p==='interrupted';
const isRelative=(d:Destination):d is Static<typeof relative>=>'kind' in d&&d.kind==='relative_actor';
type PlotReference=Static<typeof areaCenter>|Static<typeof contactEstimate>;
const isPlotReference=(d:Destination):d is PlotReference=>'kind' in d&&(d.kind==='area_center'||d.kind==='contact_estimate');
function within(p:Point,d:Point,r:number){if(!validPoint(p))return false;
  const rad=Math.PI/180,a=Math.sin((d.latitude_deg-p.latitude_deg)*rad/2)**2+Math.cos(p.latitude_deg*rad)*Math.cos(d.latitude_deg*rad)*Math.sin((d.longitude_deg-p.longitude_deg)*rad/2)**2;
  return 2*3440.065*Math.asin(Math.sqrt(Math.max(0,Math.min(1,a))))<=r;}
function objective(s:Row,id:string){return s.player_objectives?.known===true?s.player_objectives.entries.find((g:Row)=>g.objective_id===id):undefined;}
function matches(c:Condition,s:Row,unit:Row){
  if(c.kind==='objective_state')return reportedObjectiveState(objective(s,c.objective_id)?.state)===c.state;
  if(c.kind==='distance_within'){const dest=resolvePoint(s,c.destination);return !!dest&&within(unit.position,dest,c.radius_nmi);}
  const track=s.contacts.find((t:Row)=>t.track_id===c.track_id);
  return !!track&&(c.kind==='contact_identified'?reportedIdentification(track)==='identified':reportedAffiliation(track)===c.affiliation);
}
function validate(plan:WaypointPlan){
  if(!plan.program_id.trim()||!plan.steps.length)throw Error('Provide an immutable program ID and steps');
  const names=new Set<string>();let resource:string|undefined,hold=false,relativeTarget=false;
  for(const s of plan.steps){
    if(s.op==='wait')continue; // Observation waits neither acquire nor release a waypoint handle.
    if(s.op==='navigate'){
      if(resource||!s.result.trim()||names.has(s.result))throw Error('Duplicate result or previous waypoint not released');
      const d=s.destination;relativeTarget=isRelative(d);hold=isRelative(d)&&d.hold_station;
      if(isRelative(d)){
        if(d.reference_actor_id===plan.actor_id||!d.reference_actor_id.trim()||!Number.isFinite(d.bearing_deg)||d.bearing_deg<0||d.bearing_deg>=360||
          !Number.isFinite(d.distance_nmi)||d.distance_nmi<=0||d.distance_nmi>100||!['true','heading'].includes(d.bearing_frame)||typeof d.hold_station!=='boolean')throw Error('Invalid relative waypoint');
      }else if(isPlotReference(d)){if(!(d.kind==='area_center'?d.area_id:d.track_id).trim())throw Error('Provide a published reference ID');}
      else if(!validPoint(d))throw Error('Invalid absolute waypoint');
      resource=s.result;names.add(resource);
    }
    else {if(!resource||resource!==s.ref)throw Error('Use an earlier, unreleased navigate result from this program');
      if(s.op==='release')resource=undefined;else if(relativeTarget&&s.radius_nmi===undefined)throw Error('Relative arrival requires a radius against the native moving target');
      else if(s.radius_nmi!==undefined&&(!Number.isFinite(s.radius_nmi)||s.radius_nmi<.001||s.radius_nmi>100))throw Error('Arrival radius must be 0.001–100 nautical miles');}
  }
  if(resource&&!hold)throw Error('End the route with release of its named result, or hold a relative station');
}

/** Host executor. The Pi tool returns after submission. Only transitions touch disk;
 * waiting on a distant waypoint does not run inference, write checkpoints or send commands. */
export class WaypointPrograms {
  private readonly db:DatabaseSync;private readonly live:LiveSession;private readonly session:string;
  private readonly active=new Map<string,Run>();private closed=false;
  constructor(live:LiveSession,session:string,file:string){
    this.live=live;this.session=session;this.db=new DatabaseSync(file);
    this.db.exec('CREATE TABLE IF NOT EXISTS routes(owner INTEGER, id TEXT, state TEXT NOT NULL, active INTEGER NOT NULL, PRIMARY KEY(owner,id))');
    // Native task handles belong to the previous attachment. Preserve evidence and never replay a send.
    for(const row of this.db.prepare('SELECT state FROM routes WHERE active=1').all()){
      const r=JSON.parse(String(row.state)) as Run;this.save(r,'unknown','Executor reopened; reconcile the previous native task, do not resend');}
    live.on('snapshot',this.observe);live.on('receipt',this.feedback);
  }
  close(){if(this.closed)return;this.closed=true;this.live.off('snapshot',this.observe);this.live.off('receipt',this.feedback);this.db.close();}
  busy(actor:string){return this.active.has(actor);}
  ownsTask(actor:string,task:string){return this.active.get(actor)?.resource?.task===task;}
  activeReport(actor:string){const r=this.active.get(actor);return r?view(r):null;}
  inspect(actor:string,id:string){const r=this.active.get(actor);if(r?.plan.program_id===id)return view(r);
    const saved=this.saved(actor,id);return saved?view(saved):undefined;}
  private saved(actor:string,id:string){
    const row=this.db.prepare("SELECT state FROM routes WHERE id=? AND json_extract(state,'$.plan.actor_id')=?").get(id,actor);
    return row?JSON.parse(String(row.state)) as Run:undefined;
  }
  handoff(actor:string,owner:number,thread:string){
    const r=this.active.get(actor);if(!r||r.owner===owner)return;
    r.createdBy??=r.owner;r.owner=owner;r.thread=thread;this.persist(r);
    // No advance, release, or resend on a change of commander.
    this.live.reportChat({event:'agent_tool',thread,session:this.session,simulation_s:this.live.snapshot?.simulation_s??0,text:'waypoint_program_handoff',data:view(r)});
  }
  releaseStation(owner:number,actor:string,id:string,linkId:string){
    const r=this.active.get(actor);
    if(!r||r.owner!==owner||r.plan.program_id!==id||r.phase!=='holding'||linkId!==r.plan.link_id||linkId!==this.live.snapshot?.session_id||!this.live.playEnabled)throw Error('No current held station for this program');
    r.releaseHold=true;this.save(r,'ready','station_release_requested');this.advance(r);return summary(r);
  }
  stop(owner:number,actor:string,id:string,linkId:string){
    const r=this.active.get(actor);
    if(!r||r.owner!==owner||r.plan.program_id!==id||r.plan.link_id!==linkId||linkId!==this.live.snapshot?.session_id)throw Error('No matching current program for this unit');
    return this.revise(r,{createdBy:owner});
  }
  submit(owner:number,thread:string,plan:WaypointPlan,replace?:string){
    validate(plan);const snap=this.live.snapshot;
    const unit=snap?.own_units.find((u:Row)=>u.actor_id===plan.actor_id);
    if(this.closed||!this.live.playEnabled||this.live.state.session!==this.session||!snap||plan.link_id!==snap.session_id||!unit)throw Error('A current owned actor, link and Play with AI are required');
    const prior=this.saved(plan.actor_id,plan.program_id);
    if(prior){if(JSON.stringify(prior.plan)!==JSON.stringify(plan))throw Error('Program ID already belongs to a different plan');return summary(prior);}
    if(this.db.prepare('SELECT 1 FROM routes WHERE owner=? AND id=?').get(owner,plan.program_id)||
      [...this.active.values()].some(r=>r.plan.actor_id!==plan.actor_id&&r.revision?.createdBy===owner&&r.revision.replacement?.program_id===plan.program_id))throw Error('Use a new program ID');
    for(const s of plan.steps)if(s.op==='wait'){
      const c=s.until;
      if(c.kind==='objective_state'){if(!objective(snap,c.objective_id))throw Error(`Objective not currently published: ${c.objective_id}`);}
      else if(c.kind==='distance_within'){if(c.actor_id!==plan.actor_id||!resolvePoint(snap,c.destination))throw Error('Distance wait requires this program’s actor and a current point');}
      else if(!snap.contacts.some((t:Row)=>t.track_id===c.track_id))throw Error(`Contact not on the current player-side plot: ${c.track_id}`);
    }else if(s.op==='navigate'){
      requireMovementScope(unit,plan.movement_scope);
      const d=s.destination;
      if(isRelative(d)&&!snap.own_units.some((u:Row)=>u.actor_id===d.reference_actor_id))throw Error('Relative reference must be another currently owned unit');
      if(isPlotReference(d)&&!resolvePoint(snap,d))throw Error(d.kind==='area_center'?`Area center unavailable: ${d.area_id}`:`Contact position estimate unavailable: ${d.track_id}`);
    }
    const running=this.active.get(plan.actor_id);
    if(replace!==undefined){
      if(!running||running.owner!==owner||running.plan.program_id!==replace)throw Error('Replace the current program by its exact ID');
      return this.revise(running,{replacement:structuredClone(plan),createdBy:owner});
    }
    if(running)throw Error('Unit already has an active navigation program; stop it or supply replace_program_id');
    return this.start(owner,thread,plan,snap.scene_generation);
  }
  private start(owner:number,thread:string,plan:WaypointPlan,scene:number,createdBy=owner,afterSequence=-1,afterTime=-1):Summary{
    const r:Run={owner,createdBy,thread,plan:structuredClone(plan),scene,pc:0,phase:'ready',reason:'submitted',afterSequence,afterTime};
    this.active.set(plan.actor_id,r);this.save(r,'ready','submitted');this.advance(r);return summary(r);
  }
  private revise(r:Run,revision:NonNullable<Run['revision']>){
    r.revision=revision;this.save(r,r.phase,revision.replacement?'replacement_requested':'stop_requested');
    return this.advance(r)??view(r);
  }
  private finishRevision(r:Run){
    const {replacement,createdBy}=r.revision!;
    delete r.revision;this.save(r,'interrupted',replacement?'program_replaced':'program_stopped');
    if(replacement)return this.start(r.owner,r.thread,replacement,r.scene,createdBy,r.afterSequence,r.afterTime);
    return view(r);
  }
  private persist(r:Run){
    this.db.prepare('INSERT OR REPLACE INTO routes VALUES(?,?,?,?)').run(r.createdBy??r.owner,r.plan.program_id,JSON.stringify(r),terminal(r.phase)?0:1);
  }
  private save(r:Run,phase:Phase,reason:string){r.phase=phase;r.reason=reason;
    this.persist(r);
    if(terminal(phase))this.active.delete(r.plan.actor_id);
    this.live.reportChat({event:'agent_tool',thread:r.thread,session:this.session,simulation_s:this.live.snapshot?.simulation_s??0,text:'waypoint_program',data:summary(r)});
  }
  private observe=()=>{for(const r of this.active.values())this.advance(r);};
  private feedback=(f:Row)=>{const r=this.active.get(f.actor_id);if(r)this.receive(r,f);};
  private receive(r:Run,f:Row){
    if(this.closed||this.active.get(r.plan.actor_id)!==r||f.session_id!==r.plan.link_id||f.scene_generation!==r.scene||f.actor_id!==r.plan.actor_id||!r.resource)return;
    const h=r.resource;if(f.stage<=2)return;
    // The station command has its own command ID. The broker names our displaced task
    // even when it removed the waypoint but could not confirm the rest of the return.
    if(h.task && f.task_id===h.task && ((f.stage===8 && f.reason_code==='native_station_ordered_waypoint_released') ||
      (f.stage===10 && f.reason_code==='native_station_order_unconfirmed_waypoint_released'))){
      h.retired=true;this.save(r,'interrupted',f.reason_code);return;
    }
    if(f.command_id===h.command){
      if(f.stage===3&&r.phase==='admitting'&&typeof f.task_id==='string'&&f.task_id){h.task=f.task_id;r.pc++;delete r.pending;r.afterTime=f.simulation_s;this.save(r,'ready','waypoint_admitted');}
      else if(f.stage===3&&r.phase==='admitting'){this.save(r,'unknown','admission_without_task_handle');}
      else if(f.task_id===h.task&&h.task&&f.stage===8&&f.reason_code==='native_waypoint_arrival_confirmed'){
        h.arrived=h.retired=true;this.save(r,r.phase,'native_waypoint_arrival_confirmed');}
      else if(f.stage>=7){
        if(h.task&&f.task_id!==h.task)return;
        const reason=f.reason_code??'unconfirmed_waypoint';this.save(r,reason==='native_interruption_cleanup_unconfirmed'?'unknown':f.stage===10||f.stage===11||f.stage===7?'interrupted':'unknown',
          f.interruption_check==='relative_anchor_unavailable'?`relative_anchor_unavailable: ${reason}`:reason);}
    }else if(r.phase==='releasing'&&f.command_id===r.pending){
      if(f.stage===9&&f.task_id===h.task){delete r.pending;delete r.resource;r.pc++;r.afterTime=f.simulation_s;this.save(r,'ready','exact_release_confirmed');}
      else this.save(r,'unknown',f.reason_code??'exact_release_unconfirmed');
    }
    if(!terminal(r.phase))this.advance(r);
  }
  private issue(r:Run,body:Parameters<LiveSession['issueMovement']>[5]){
    const id=r.pending!;
    void this.live.issueMovement(this.session,r.plan.actor_id,r.thread,r.plan.link_id,id,body).then(f=>{
      if(this.closed||this.active.get(r.plan.actor_id)!==r||id!==r.pending)return;
      if(f.outcome||!f.stage){this.save(r,'unknown',String(f.outcome??'missing_native_receipt'));return;}this.receive(r,f);
    }).catch(e=>{if(!this.closed&&this.active.get(r.plan.actor_id)===r&&r.pending===id)this.save(r,'interrupted',String(e.message));});
  }
  private advance(r:Run):Summary|ReturnType<typeof view>|undefined{
    if(this.closed||this.active.get(r.plan.actor_id)!==r||r.pending)return;
    const s=this.live.snapshot;if(!s||this.live.state.session!==this.session||s.session_id!==r.plan.link_id||s.scene_generation!==r.scene){this.save(r,'unknown','link_changed');return;}
    if(r.revision&&(!r.resource||r.resource.retired))return this.finishRevision(r);
    if(!this.live.playEnabled||s.simulation_rate<=0||s.simulation_s<r.afterTime||s.snapshot_sequence<=r.afterSequence)return;
    const u=s.own_units.find((unit:Row)=>unit.actor_id===r.plan.actor_id);if(!u){this.save(r,'interrupted','unit_no_longer_owned');return;}
    if(r.revision){const h=r.resource!;
      if(!h.task||u.owned_tasks_known!==true||!u.owned_tasks?.some((t:Row)=>t.task_id===h.task&&t.kind===1)||u.cancel_own_task?.availability!==2||!this.live.movementCredit())return;
      r.pending=randomUUID();r.afterSequence=s.snapshot_sequence;this.save(r,'releasing','revision_release_dispatched');this.issue(r,{kind:3,target_task_id:h.task});return;
    }
    while(true){
      // The broker monitors its retained reference and retires only its exact task on loss.
      // A temporarily missing reference or target is not an arrival or a request to cancel a route.
      const anchor=r.resource&&isRelative(r.resource.point)?r.resource.point.reference_actor_id:undefined;
      if(anchor&&!s.own_units.some((unit:Row)=>unit.actor_id===anchor)){
        if(r.reason!=='awaiting_native_anchor_outcome')this.save(r,'waiting','awaiting_native_anchor_outcome');return;
      }
      let step=r.plan.steps[r.pc];
      if(!step){
        if(!r.resource){this.save(r,'complete','sequence_complete');return;}
        if(!r.releaseHold){if(r.phase!=='holding')this.save(r,'holding','holding_relative_station');return;}
        step={op:'release',ref:r.resource.ref};
      }
      if(step.op==='wait'){
        if(!matches(step.until,s,u)){
          const reason=`awaiting_${step.until.kind}`;if(r.phase!=='waiting'||r.reason!==reason)this.save(r,'waiting',reason);return;
        }
        r.pc++;this.save(r,'ready',`${step.until.kind}_matched`);continue;
      }
      if(step.op==='navigate'){
        if(!this.live.movementCredit())return;
        // Keep the ID in the plan, but retain the exact dispatched point for arrival checks.
        const dest=step.destination;
        let d:Point|Static<typeof relative>;
        if(isPlotReference(dest)){
          const fixed=resolvePoint(s,dest);if(!fixed){this.save(r,'interrupted',`${dest.kind}_unavailable_before_dispatch`);return;}
          d=fixed;
        }else d=dest;
        if(isRelative(d)&&!s.own_units.some((unit:Row)=>unit.actor_id===d.reference_actor_id)){this.save(r,'interrupted','relative_anchor_unavailable_before_dispatch');return;}
        const id=randomUUID();r.resource={ref:step.result,command:id,point:d,arrived:false,retired:false};r.pending=id;r.afterSequence=s.snapshot_sequence;
        const scope=wireMovementScope(r.plan.movement_scope);
        this.save(r,'admitting','navigate_dispatched');this.issue(r,isRelative(d)?{kind:1,navigation_policy:1,...scope,relative_waypoint:{reference_actor_id:d.reference_actor_id,
          bearing_deg:d.bearing_deg,distance_nmi:d.distance_nmi,rotate_with_reference:d.bearing_frame==='heading',hold_station:d.hold_station}}:{kind:1,navigation_policy:1,...scope,waypoints:[d]});return;
      }
      const h=r.resource;if(!h?.task||h.ref!==step.ref){this.save(r,'unknown','missing_exact_handle');return;}
      const present=u.owned_tasks_known===true&&u.owned_tasks?.some((t:Row)=>t.task_id===h.task&&t.kind===1);
      if(step.op==='wait_arrival'){
        const event=!isRelative(h.point)&&s.battlefield_events?.some((e:Row)=>e.task_id===h.task&&e.actor_id===r.plan.actor_id&&e.simulation_s>=r.afterTime&&['waypoint_arrived','final_waypoint_reached'].includes(e.kind));
        const target=isRelative(h.point)?u.platform_controls?.active_waypoint:h.point;
        if(!h.arrived&&!event&&!(present&&validPoint(target)&&step.radius_nmi!==undefined&&within(u.position,target,step.radius_nmi))){if(r.phase!=='waiting')this.save(r,'waiting','awaiting_arrival');return;}
        r.pc++;this.save(r,'ready',h.arrived||event?'native_arrival':'within_arrival_radius');continue;
      }
      if(h.retired){delete r.resource;r.pc++;this.save(r,'ready','waypoint_already_retired');continue;}
      if(!present||u.cancel_own_task?.availability!==2||!this.live.movementCredit())return;
      r.pending=randomUUID();r.afterSequence=s.snapshot_sequence;this.save(r,'releasing','release_dispatched');this.issue(r,{kind:3,target_task_id:h.task});return;
    }
  }
}
