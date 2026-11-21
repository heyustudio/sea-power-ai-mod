import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {arr,lit,num,obj,opt,str,union,type Static} from '@earendil-works/pi-schema';
import type {LiveSession} from './live.ts';
import type {Row} from '../shared/replay.ts';

const point=obj({latitude_deg:num(),longitude_deg:num()});
const step=union([
  obj({op:lit('navigate'),result:str(),destination:point}),
  obj({op:lit('wait_arrival'),ref:str(),radius_nmi:opt(num())}),
  obj({op:lit('release'),ref:str()}),
]);
export const waypointParameters=obj({program_id:str(),actor_id:str(),link_id:str(),steps:arr(step)});
export type WaypointPlan=Static<typeof waypointParameters>;
type Point=Static<typeof point>;
type Phase='ready'|'admitting'|'waiting'|'releasing'|'complete'|'interrupted'|'unknown';
type Run={plan:WaypointPlan;owner:number;thread:string;scene:number;pc:number;phase:Phase;reason:string;
  resource?:{ref:string;command:string;point:Point;task?:string;arrived:boolean;retired:boolean};
  pending?:string;afterSequence:number;afterTime:number};
type Summary=ReturnType<typeof summary>;
function summary(r:Run){return {program_id:r.plan.program_id,actor_id:r.plan.actor_id,thread:r.thread,step:r.pc,phase:r.phase,reason:r.reason};}
const terminal=(p:Phase)=>p==='complete'||p==='unknown'||p==='interrupted';
function validPoint(p:Point){return Number.isFinite(p?.latitude_deg)&&Math.abs(p.latitude_deg)<=90&&Number.isFinite(p?.longitude_deg)&&Math.abs(p.longitude_deg)<=180;}
function within(p:Point,d:Point,r:number){if(!validPoint(p))return false;
  const rad=Math.PI/180,a=Math.sin((d.latitude_deg-p.latitude_deg)*rad/2)**2+Math.cos(p.latitude_deg*rad)*Math.cos(d.latitude_deg*rad)*Math.sin((d.longitude_deg-p.longitude_deg)*rad/2)**2;
  return 2*3440.065*Math.asin(Math.sqrt(Math.max(0,Math.min(1,a))))<=r;}
function validate(plan:WaypointPlan){
  if(!plan.program_id.trim()||!plan.steps.length)throw Error('Provide an immutable program ID and steps');
  const names=new Set<string>();let resource:string|undefined;
  for(const s of plan.steps){
    if(s.op==='navigate'){if(resource||!s.result.trim()||names.has(s.result)||!validPoint(s.destination))throw Error('Invalid waypoint, duplicate result, or previous waypoint not released');resource=s.result;names.add(resource);}
    else {if(!resource||resource!==s.ref)throw Error('Use an earlier, unreleased navigate result from this program');
      if(s.op==='release')resource=undefined;else if(s.radius_nmi!==undefined&&(!Number.isFinite(s.radius_nmi)||s.radius_nmi<.001||s.radius_nmi>100))throw Error('Arrival radius must be 0.001–100 nautical miles');}
  }
  if(resource)throw Error('End the route with release of its named result');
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
  status(owner:number,id:string):Summary|undefined{
    const row=this.db.prepare('SELECT state FROM routes WHERE owner=? AND id=?').get(owner,id);return row?summary(JSON.parse(String(row.state))):undefined;
  }
  submit(owner:number,thread:string,plan:WaypointPlan){
    validate(plan);const snap=this.live.snapshot;
    if(this.closed||!this.live.playEnabled||this.live.state.session!==this.session||!snap||plan.link_id!==snap.session_id||!snap.own_units.some((u:Row)=>u.actor_id===plan.actor_id))throw Error('A current owned actor, link and Play with AI are required');
    const row=this.db.prepare('SELECT state FROM routes WHERE owner=? AND id=?').get(owner,plan.program_id);
    if(row){const prior=JSON.parse(String(row.state)) as Run;if(JSON.stringify(prior.plan)!==JSON.stringify(plan))throw Error('Program ID already belongs to a different plan');return summary(prior);}
    if(this.busy(plan.actor_id))throw Error('Unit already has an active navigation program');
    const r:Run={owner,thread,plan:structuredClone(plan),scene:snap.scene_generation,pc:0,phase:'ready',reason:'submitted',afterSequence:-1,afterTime:-1};
    this.active.set(plan.actor_id,r);this.save(r,'ready','submitted');this.advance(r);return summary(r);
  }
  private save(r:Run,phase:Phase,reason:string){r.phase=phase;r.reason=reason;
    this.db.prepare('INSERT OR REPLACE INTO routes VALUES(?,?,?,?)').run(r.owner,r.plan.program_id,JSON.stringify(r),terminal(phase)?0:1);
    if(terminal(phase))this.active.delete(r.plan.actor_id);
    this.live.reportChat({event:'agent_tool',thread:r.thread,session:this.session,simulation_s:this.live.snapshot?.simulation_s??0,text:'waypoint_program',data:summary(r)});
  }
  private observe=()=>{for(const r of this.active.values())this.advance(r);};
  private feedback=(f:Row)=>{const r=this.active.get(f.actor_id);if(r)this.receive(r,f);};
  private receive(r:Run,f:Row){
    if(this.closed||this.active.get(r.plan.actor_id)!==r||f.session_id!==r.plan.link_id||f.scene_generation!==r.scene||f.actor_id!==r.plan.actor_id||!r.resource)return;
    const h=r.resource;if(f.stage<=2)return;
    if(f.command_id===h.command){
      if(f.stage===3&&r.phase==='admitting'&&typeof f.task_id==='string'&&f.task_id){h.task=f.task_id;r.pc++;delete r.pending;r.afterTime=f.simulation_s;this.save(r,'ready','waypoint_admitted');}
      else if(f.stage===3&&r.phase==='admitting'){this.save(r,'unknown','admission_without_task_handle');}
      else if(f.task_id===h.task&&h.task&&f.stage===8&&f.reason_code==='native_waypoint_arrival_confirmed'){
        h.arrived=h.retired=true;this.save(r,r.phase,'native_waypoint_arrival_confirmed');}
      else if(f.stage>=7){this.save(r,f.stage===10||f.stage===11||f.stage===7?'interrupted':'unknown',f.reason_code??'unconfirmed_waypoint');}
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
  private advance(r:Run){
    if(this.closed||this.active.get(r.plan.actor_id)!==r||r.pending)return;
    const s=this.live.snapshot;if(!s||this.live.state.session!==this.session||s.session_id!==r.plan.link_id||s.scene_generation!==r.scene){this.save(r,'unknown','link_changed');return;}
    if(!this.live.playEnabled||s.simulation_rate<=0||s.simulation_s<r.afterTime||s.snapshot_sequence<=r.afterSequence)return;
    const u=s.own_units.find((unit:Row)=>unit.actor_id===r.plan.actor_id);if(!u){this.save(r,'interrupted','unit_no_longer_owned');return;}
    while(r.pc<r.plan.steps.length){const step=r.plan.steps[r.pc];
      if(step.op==='navigate'){
        if(!this.live.movementCredit())return;
        const id=randomUUID();r.resource={ref:step.result,command:id,point:step.destination,arrived:false,retired:false};r.pending=id;r.afterSequence=s.snapshot_sequence;
        this.save(r,'admitting','navigate_dispatched');this.issue(r,{kind:1,navigation_policy:1,waypoints:[step.destination]});return;
      }
      const h=r.resource;if(!h?.task||h.ref!==step.ref){this.save(r,'unknown','missing_exact_handle');return;}
      const present=u.owned_tasks_known===true&&u.owned_tasks?.some((t:Row)=>t.task_id===h.task&&t.kind===1);
      if(step.op==='wait_arrival'){
        const event=s.battlefield_events?.some((e:Row)=>e.task_id===h.task&&e.actor_id===r.plan.actor_id&&e.simulation_s>=r.afterTime&&['waypoint_arrived','final_waypoint_reached'].includes(e.kind));
        if(!h.arrived&&!event&&!(present&&step.radius_nmi!==undefined&&within(u.position,h.point,step.radius_nmi))){if(r.phase!=='waiting')this.save(r,'waiting','awaiting_arrival');return;}
        r.pc++;this.save(r,'ready',h.arrived||event?'native_arrival':'within_arrival_radius');continue;
      }
      if(h.retired){delete r.resource;r.pc++;this.save(r,'ready','waypoint_already_retired');continue;}
      if(!present||u.cancel_own_task?.availability!==2||!this.live.movementCredit())return;
      r.pending=randomUUID();r.afterSequence=s.snapshot_sequence;this.save(r,'releasing','release_dispatched');this.issue(r,{kind:3,target_task_id:h.task});return;
    }
    this.save(r,'complete','sequence_complete');
  }
}
