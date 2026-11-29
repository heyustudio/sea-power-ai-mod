import {randomUUID} from 'node:crypto';
import {arr,num,obj,oneOf,opt} from '@earendil-works/pi-schema';
import {actorId,reportedId,withInputChecks,withoutFields} from './tool-inputs.ts';
import type {Row} from '../shared/replay.ts';

// Below Pi's 50 KiB tool result boundary, including the JSON envelope and UTF-8 escaping.
const byteLimit=48*1024;
export const reportSections=['summary','movement','formation','deck'] as const;
export const reportToolArgs=withInputChecks(obj({actor_ids:opt(arr(actorId,{minItems:1,maxItems:16,uniqueItems:true})),
  section:opt(oneOf(reportSections)),page_token:opt(reportedId('next_page from the preceding report_page. Pass it by itself.',64))}),
  {if:{required:['page_token']},then:withoutFields('actor_ids','section')});
// Integer schemas coerce fractional input by truncation. A cursor must match exactly.
export const reportChangesArgs=obj({since:opt(num({minimum:1,maximum:Number.MAX_SAFE_INTEGER,multipleOf:1,
  description:'Positive integer snapshot_sequence from the last complete battlefield report.'}))});
 const fields={summary:'class damage_state observed_activity fuel_remaining_pct fuel_unlimited electronic_warfare',movement:'position observed_heading_deg speed_knots command_speed_knots observed_activity observed_activity_reason can_cancel_rtb navigation_scope active_tasks native_route waypoint_queue',formation:'formation speed_scope navigation_scope',deck:'flight_deck'};
export function scopedReport(report:Row,ids?:string[],section?:typeof reportSections[number]){
  const units:Row[]=report.own_units.filter((u:Row)=>!ids||ids.includes(u.id));
  const keys=section?['id','name','commander',...fields[section].split(' ')]:undefined;
  return {snapshot_sequence:report.snapshot_sequence,simulation_s:report.simulation_s,own_units:keys?units.map(u=>Object.fromEntries(keys.map(k=>[k,u[k]??null]))):units,
    ...(ids?{unavailable_actor_ids:ids.filter(id=>!units.some(u=>u.id===id))}:{})};
}
type Page={text:string;at:number;token:string;sequence:number;time:number;scope:string;placed?:()=>void};
/** One pinned read per conversation. Tokens are sequential and never cross a side or projection scope. */
export class ReportReads<K>{
  private pages=new Map<K,Page>();
  forget(id:K){this.pages.delete(id);}
  clear(){this.pages.clear();}
  start(id:K,scope:string,s:Row,value:Row,placed?:()=>void){
    const text=JSON.stringify(value);this.forget(id);
    if(Buffer.byteLength(text)<=byteLimit){placed?.();return value;}
    const page={text,at:0,token:randomUUID(),sequence:s.snapshot_sequence,time:s.simulation_s,scope,placed};
    this.pages.set(id,page);return this.next(id,scope,page.token);
  }
  next(id:K,scope:string,token:string):Row{
    const p=this.pages.get(id);if(!p||p.token!==token||p.scope!==scope)return {status:'page_unavailable'};
    const start=p.at;
    // At most six UTF-8 bytes per UTF-16 code unit after JSON escaping. Never split a surrogate pair.
    let end=Math.min(start+7800,p.text.length);if(end<p.text.length&&/[\uD800-\uDBFF]/.test(p.text[end-1]))end--;
    p.at=end;p.token=randomUUID();const done=end===p.text.length;
    if(done){this.forget(id);p.placed?.();}
    return {status:'report_page',snapshot_sequence:p.sequence,simulation_s:p.time,json_fragment:p.text.slice(start,end),next_page:done?null:p.token};
  }
}
