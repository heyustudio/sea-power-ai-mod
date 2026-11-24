import type {Row} from './replay.ts';

export type MissionBriefing={description?:string;briefing?:string;orders?:string};

function joined(chunks:unknown){
  return Array.isArray(chunks)&&chunks.every(part=>typeof part==='string')?chunks.join('').trim()||undefined:undefined;
}

/** Use only the published opening briefing, not later mission reports or local asset paths. */
export function snapshotBriefing(snapshot?:Row):MissionBriefing{
  const data=snapshot?.mission_briefing;if(!data)return {};
  const text=data.known===false?undefined:joined(data.text_chunks);
  const description=joined(data.scenario_description_chunks)??(data.source==='published_scenario_description'?text:undefined);
  const orders=joined(data.initial_orders_chunks)??(data.source==='native_start_orders'?text:undefined);
  return {...(description?{description}:{}),...(text&&text!==description&&text!==orders?{briefing:text}:{}),...(orders?{orders}:{})};
}
