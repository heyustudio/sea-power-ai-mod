import type {ChatLine} from '../shared/chat.ts';
import type {Row} from '../shared/replay.ts';
import {receiptLabel,toolTitle} from '../shared/feed-display.ts';

const taskPalette=['#96bcff','#b9a0ed','#98dbea','#a6a7ff','#bacddd','#78b5de'];
const opponentPalette=['#ffaaa2','#df8baf','#e9a289','#f38c9a','#f0bab1','#e6a1a1'];
export function taskFeedColors(threads:Iterable<string>,opposing=false){
  const palette=opposing?opponentPalette:taskPalette;
  const colors=new Map<string,string>();
  for(const name of threads)if(name&&name!=='Theater'&&name!=='Unknown recipient'&&!colors.has(name))
    colors.set(name,palette[colors.size%palette.length]);
  return colors;
}

function fact(...values:unknown[]){return values.find(v=>typeof v==='string'&&v.trim()) as string|undefined;}
function words(key:string){return key.replaceAll('_',' ');}

export function activity(line:ChatLine,actorName?:string){
  if(line.event==='agent_tool'){
    return {title:toolTitle(line,actorName),context:line.data?.native_receipt&&receiptLabel(line.data.native_receipt)};
  }
  if(line.event!=='agent_prompt')return;
  if(line.data?.sender==='Recovery')return {title:'Recovery review'};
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

export function messagePreview(text:string){
  const excerpt=text.slice(0,480).split('\n',7).slice(0,6).join('\n');
  if(excerpt.length===text.length)return {text,truncated:false};
  // Avoid cutting through ordinary words, but still cap long unbroken strings.
  const cut=excerpt.length===480&&/\S/.test(text[480])?excerpt.search(/\s+\S*$/):-1;
  return {text:(cut>=416?excerpt.slice(0,cut):excerpt).trimEnd()+'…',truncated:true};
}

export function eventFact(event:Row){
  const title=words(fact(event.kind)??'event');
  const damage=event.kind==='own_unit_damage_changed';
  return {
    title:title[0].toUpperCase()+title.slice(1),
    subject:fact(event.name,event.label,event.track_id,event.actor_id,event.objective_id,event.report_kind),
    change:damage?fact(event.damage_state):fact(event.state,event.affiliation),
    at:Number.isFinite(event.simulation_s)?event.simulation_s as number:undefined,
    body:damage&&event.new_critical_effects?.length?event.new_critical_effects.map(words).join(', '):fact(event.text,event.headline),
  };
}
