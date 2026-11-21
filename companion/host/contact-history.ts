import type {Row} from '../shared/replay.ts';
import {contactFacts,contactGeometry,reportedContactPoint} from './contacts.ts';
import {radioResult} from './radio.ts';

const sampleInterval=10, window=60, maxAge=10, maxGap=20;
const radians=Math.PI/180;
type Sample={at:number;age:number;lat:number;lon:number;error?:number};
type SharedSample=Sample & {stdDev?:number[]};
type Track={first:Row;facts:Row;lastFix?:Row;changes:Row[];receipts:Row[];pending:Row[];plot:Sample[];shared:SharedSample[]};

function sample(c:Row,at:number):Sample|undefined{
  const p=reportedContactPoint(c),age=c.age_sim_s;
  if(!p||c.bearing_sector||c.details?.track_state!==1||!Number.isFinite(age)||age<0||age>maxAge)return;
  const error=c.uncertainty_ellipse?.semi_major_nmi??c.uncertainty_radius_nmi;
  return {at,age,lat:p.latitude_deg*radians,lon:p.longitude_deg*radians,
    ...(Number.isFinite(error)&&error>=0?{error}:{})};
}

function sharedSample(c:Row,at:number):SharedSample|undefined{
  const r=c.shared_position_report;
  if(!r||!reportedContactPoint(c)||c.bearing_sector||c.details?.track_state!==1||!Number.isFinite(r.age_sim_s)||r.age_sim_s<0||r.age_sim_s>maxAge)return;
  const p=r.position_estimate;
  return {at:at-r.age_sim_s,age:r.age_sim_s,lat:p.latitude_deg*radians,lon:p.longitude_deg*radians,stdDev:r.position_std_dev_native?.slice()};
}

function estimate(a:Sample,b:Sample){
  const dLon=b.lon-a.lon,dLat=b.lat-a.lat;
  const h=Math.sin(dLat/2)**2+Math.cos(a.lat)*Math.cos(b.lat)*Math.sin(dLon/2)**2;
  const distance=2*3440.065*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
  // Neither repeated positions nor movement within the displayed plot error establish speed.
  if(distance<=Math.max(1e-6,(a.error??0)+(b.error??0)))return;
  const speed=Math.round(distance/(b.at-a.at)*36000)/10;
  if(speed===0)return;
  const deg=Math.atan2(Math.sin(dLon)*Math.cos(b.lat),Math.cos(a.lat)*Math.sin(b.lat)-Math.sin(a.lat)*Math.cos(b.lat)*Math.cos(dLon))/radians;
  return {source:'player_plot_displacement',speed_knots:speed,
    course_over_ground_deg:(Math.round(deg)+360)%360,sample_start_sim_s:a.at,sample_end_sim_s:b.at,
    start_plot_age_sim_s:a.age,end_plot_age_sim_s:b.age,start_plot_error_nmi:a.error??null,end_plot_error_nmi:b.error??null};
}
function keep<T extends Sample>(samples:T[],current:T|undefined){
  if(!current){samples.length=0;return;}
  // The repeated cached shared report is not another fix. Allow subsecond wire-clock rounding.
  if(samples.length&&current.at<samples.at(-1)!.at-.25)samples.length=0;
  while(samples.length&&current.at-samples[0]!.at>window)samples.shift();
  if(!samples.length||current.at-samples.at(-1)!.at>=sampleInterval)samples.push(current);
}
function motion<T extends Sample>(samples:T[],current:T|undefined){
  const first=current&&samples.find(p=>current.at-p.at>=sampleInterval&&current.at-p.at<=window);
  const value=first&&current&&estimate(first,current);
  return value&&{first,value};
}
const retainRecent=(rows:Row[],row:Row)=>{rows.push(row);if(rows.length>4)rows.shift();};
const stamp=(s:Row)=>({snapshot_sequence:s.snapshot_sequence,simulation_s:s.simulation_s});

/** Host-only history. Observe even between turns so an unusable plot always breaks continuity. */
export class ContactHistory {
  private last?:Row;
  private readonly tracks=new Map<string,Track>();
  clear(){this.last=undefined;this.tracks.clear();}

  observe(s:Row){
    const old=this.last;
    if(old&&(s.session_id!==old.session_id||s.scene_generation!==old.scene_generation||s.execution_profile_id!==old.execution_profile_id||
        s.simulation_s<old.simulation_s||s.simulation_s-old.simulation_s>maxGap||s.snapshot_sequence<old.snapshot_sequence))this.clear();
    this.last=s;
    const retained=new Set<string>();
    for(const c of s.contacts){
      retained.add(c.track_id);
      const {location_kind,position_estimate}=contactGeometry(c),facts={location_kind,...contactFacts(c)};
      let t=this.tracks.get(c.track_id);
      if(!t){t={first:stamp(s),facts,changes:[],receipts:[],pending:[],plot:[],shared:[]};this.tracks.set(c.track_id,t);}
      else{
        const changes=Object.fromEntries(Object.entries(facts).filter(([k,v])=>JSON.stringify(t!.facts[k])!==JSON.stringify(v))
          .map(([k,v])=>[k,{previous:t!.facts[k]??null,current:v??null}]));
        if(Object.keys(changes).length)retainRecent(t.changes,{...stamp(s),changes});
        t.facts=facts;
        for(const row of t.pending)retainRecent(t.receipts,row);
        t.pending=[];
      }
      if(position_estimate)t.lastFix={...stamp(s),position_estimate,age_sim_s:c.age_sim_s??null};
      keep(t.plot,sample(c,s.simulation_s));
      keep(t.shared,sharedSample(c,s.simulation_s));
    }
    for(const id of this.tracks.keys())if(!retained.has(id))this.tracks.delete(id);
  }

  recordReceipt(order:Row,receipt:Row){
    if(!this.last||receipt.session_id!==this.last.session_id||receipt.scene_generation!==this.last.scene_generation)return;
    const add=(track:string,result:Row)=>{
      const t=this.tracks.get(track);
      if(t&&t.first.snapshot_sequence<=order.source_snapshot_sequence)retainRecent(t.pending,{...result,simulation_s:receipt.simulation_s,
        actor_id:order.actor_id,source_snapshot_sequence:order.source_snapshot_sequence});
    };
    if(order.setting_id==='mark-contact'&&receipt.reason_code==='native_setting_order_returned_check_observation')
      add(order.track_id,{kind:'designation_receipt',requested_affiliation:order.setting_value});
    if(order.kind===6)for(const item of radioResult(receipt).radio_results??[])
      if(order.track_ids.includes(item.track_id))add(item.track_id,{kind:'hail_receipt',outcome:item.outcome});
  }

  read(s:Row,c:Row){
    const t=s===this.last?this.tracks.get(c.track_id):undefined;if(!t)return;
    const plot=motion(t.plot,sample(c,s.simulation_s));
    const shared=sharedSample(c,s.simulation_s),derived=motion(t.shared,shared);
    return {apparent_motion:plot?.value,shared_report_motion:derived&&shared&&{
      source:'received_position_displacement',speed_knots:derived.value.speed_knots,course_over_ground_deg:derived.value.course_over_ground_deg,
      start_report_sim_s:derived.first.at,end_report_sim_s:shared.at,
      start_position_std_dev_native:derived.first.stdDev??null,end_position_std_dev_native:shared.stdDev??null},
      history:{first_observed:t.first,recent_changes:t.changes.slice(),recent_contact_receipts:t.receipts.slice(),
        last_positioned_observation:t.facts.location_kind!=='position_estimate'?t.lastFix:undefined}};
  }
}
