import type {ChatLine} from '../shared/chat.ts';
import type {Row} from '../shared/replay.ts';
import {receiptLabel,toolTitle} from '../shared/feed-display.ts';

const taskPalette=['#96bcff','#b9a0ed','#98dbea','#a6a7ff','#bacddd','#78b5de'];
export function taskFeedColors(threads:Iterable<string>){
  const colors=new Map<string,string>();
  for(const name of threads)if(name&&name!=='Theater'&&name!=='Unknown recipient'&&!colors.has(name))
    colors.set(name,taskPalette[colors.size%taskPalette.length]);
  return colors;
}

export function simClock(t:number){
  const s=Math.floor(Math.abs(t)),h=Math.floor(s/3600),m=Math.floor(s/60)%60;
  return `${t<0?'−':''}${h?`${h}:${String(m).padStart(2,'0')}`:m}:${String(s%60).padStart(2,'0')}`;
}

function fact(...values:unknown[]){return values.find(v=>typeof v==='string'&&v.trim()) as string|undefined;}
function words(key:string){return key.replaceAll('_',' ');}

export function activity(line:ChatLine,actorName?:string){
  if(line.event==='agent_tool'){
    return {title:toolTitle(line,actorName),context:line.data?.native_receipt&&receiptLabel(line.data.native_receipt)};
  }
  if(line.event!=='agent_prompt')return;
  const events=Array.isArray(line.data?.triggering_events)?line.data.triggering_events as Row[]:[];
  const scheduled=line.data?.review_interval_wall_s!=null||line.data?.review_interval_sim_s!=null||['Mission clock','Review clock'].includes(line.data?.sender);
  if(!events.length&&!scheduled&&line.data?.sender!=='Game events')return;
  return {title:scheduled?'Scheduled review':'Game events',context:events.length?`${events.length} ${events.length===1?'event':'events'}`:undefined,events};
}

export function reviewText(text:string){
  // Review messages are a heading plus a JSON packet. Only parse known automatic inputs,
  // and keep the exact text available even if a future packet uses a different format.
  const split=text.indexOf('\n');
  if(split>=0){try{const packet=JSON.parse(text.slice(split+1));if(packet&&typeof packet==='object'&&!Array.isArray(packet))return {heading:text.slice(0,split),packet:packet as Row};}catch{/* Display original as text. */}}
  return {heading:text};
}

export function eventFact(event:Row){
  const title=words(fact(event.kind)??'event');
  const damage=event.kind==='own_unit_damage_changed';
  return {
    title:title[0].toUpperCase()+title.slice(1),
    subject:fact(event.name,event.label,event.track_id,event.actor_id,event.objective_id,event.report_kind),
    change:damage?fact(event.damage_state):fact(event.state,event.affiliation),
    at:typeof event.simulation_s==='number'?simClock(event.simulation_s):undefined,
    body:damage&&event.new_critical_effects?.length?event.new_critical_effects.map(words).join(', '):fact(event.text,event.headline),
  };
}
