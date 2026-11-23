import type {Row} from '../shared/replay.ts';
import {breaksContactContinuity,ContactMotionHistory} from '../shared/contact-motion.ts';
import {contactFacts,contactGeometry} from './contacts.ts';
import {radioResult} from './radio.ts';

type Track={first:Row;facts:Row;lastFix?:Row;changes:Row[];receipts:Row[];pending:Row[]};
const retainRecent=(rows:Row[],row:Row)=>{rows.push(row);if(rows.length>4)rows.shift();};
const stamp=(s:Row)=>({snapshot_sequence:s.snapshot_sequence,simulation_s:s.simulation_s});

/** Host-only history. Observe even between turns so an unusable plot always breaks continuity. */
export class ContactHistory {
  private last?:Row;
  private readonly tracks=new Map<string,Track>();
  readonly motion=new ContactMotionHistory();
  clear(){this.last=undefined;this.tracks.clear();this.motion.clear();}

  observe(s:Row){
    if(breaksContactContinuity(this.last,s))this.clear();
    this.last=s;
    this.motion.observe(s);
    const retained=new Set<string>();
    for(const c of s.contacts){
      retained.add(c.track_id);
      const geometry=contactGeometry(c),facts={location_kind:geometry.location_kind,...contactFacts(c)};
      let t=this.tracks.get(c.track_id);
      if(!t){t={first:stamp(s),facts,changes:[],receipts:[],pending:[]};this.tracks.set(c.track_id,t);}
      else{
        const changes=Object.fromEntries(Object.entries(facts).filter(([k,v])=>JSON.stringify(t!.facts[k])!==JSON.stringify(v))
          .map(([k,v])=>[k,{previous:t!.facts[k]??null,current:v??null}]));
        if(Object.keys(changes).length)retainRecent(t.changes,{...stamp(s),changes});
        t.facts=facts;
        for(const row of t.pending)retainRecent(t.receipts,row);
        t.pending=[];
      }
      if(geometry.location_kind==='position_estimate')t.lastFix={...stamp(s),position_estimate:geometry.position_estimate,age_sim_s:c.age_sim_s??null};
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
    return {...this.motion.read(s,c),
      history:{first_observed:t.first,recent_changes:t.changes.slice(),recent_contact_receipts:t.receipts.slice(),
        last_positioned_observation:t.facts.location_kind!=='position_estimate'?t.lastFix:undefined}};
  }
}
