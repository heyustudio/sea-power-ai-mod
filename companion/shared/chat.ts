import type {Row} from './replay.ts';

export type PromptPlacement='queued'|'placed'|'not placed';
export type ChatLine={event:'agent_prompt'|'agent_prompt_status'|'agent_tool'|'agent_partial'|'agent_reply'|'agent_failure'|'agent_status';thread:string;session:string;simulation_s:number;text:string;data?:Row;feed_id?:string};
export const chatActorLabel=(name:string)=>name==='Operator'?'Player':name;

export function sentMessageTitle(row:Row){
  if(row.event==='agent_tool'&&row.text==='send_message'&&typeof row.thread==='string'&&typeof row.data?.to==='string')
    return `${row.thread} → ${row.data.to}`;
}

export function promptKey(row:Row){
  const id=row.data?.submission;
  if(typeof row.session==='string'&&typeof row.thread==='string'&&(typeof id==='string'||Number.isSafeInteger(id)))return JSON.stringify([row.session,row.thread,id]);
}

export function replyTitle(thread:string,sender?:string){
  // Review clocks and game events are inputs, not conversation participants.
  if(sender&&!['Mission clock','Review clock','Game events','Recovery'].includes(sender))return `${thread} → ${chatActorLabel(sender)}`;
  return `${thread} · Reply`;
}

/** Older sender receipts only carry a submission ID. Match the exact recipient prompt. */
export function peerMessageKey(row:Row){
  const submission=row.data?.submission;
  if(typeof row.session!=='string'||(typeof submission!=='string'&&!Number.isSafeInteger(submission)))return;
  const outgoing=row.event==='agent_tool'&&row.text==='send_message';
  if(!outgoing&&row.event!=='agent_prompt')return;
  const from=outgoing?row.thread:row.data?.sender,to=outgoing?row.data?.to:row.thread;
  if(typeof from==='string'&&typeof to==='string'&&(outgoing||typeof row.text==='string'&&row.text.startsWith(`From ${from}: `)))
    return JSON.stringify([row.session,from,to,submission]);
}

export function receivedPeerText(row:Row){return row.text.slice(`From ${row.data?.sender}: `.length) as string;}

type StructuredPrompt={kind:'assignment';order?:string;actors?:string[]}|{kind:'analysis';question:string;result:string};

/** Recognize host-authored packets, not arbitrary JSON written by a player or commander. */
export function structuredPrompt(row:Row):StructuredPrompt|undefined{
  const sender=row.data?.sender;
  if(row.event!=='agent_prompt'||(sender!=='Theater'&&sender!=='Analysis worker')||typeof row.text!=='string'||!row.text.trimStart().startsWith('{'))return;
  let packet:Row;try{packet=JSON.parse(row.text);}catch{return;}
  if(sender==='Theater'&&packet.from==='Theater'){
    const assignment=packet.assignment;
    if(typeof assignment?.name!=='string')return;
    const order=typeof assignment.order==='string'?assignment.order:undefined;
    const actors=Array.isArray(assignment.actors)&&assignment.actors.every((actor:unknown)=>typeof actor==='string')?assignment.actors:undefined;
    if(order!==undefined||actors!==undefined)return {kind:'assignment',order,actors};
  }
  if(sender==='Analysis worker'&&typeof packet.job_id==='string'&&typeof packet.question==='string'&&typeof packet.result==='string')
    return {kind:'analysis',question:packet.question,result:packet.result};
}

/** A partial is the latest public text for a submission, not another transcript entry. */
export function updateChat(lines:ChatLine[],line:ChatLine,limit=100):ChatLine[]{
  if(line.event==='agent_prompt_status'){
    const submission=line.data?.submission,index=lines.findIndex(x=>x.event==='agent_prompt'&&x.session===line.session&&x.thread===line.thread&&submission!=null&&x.data?.submission===submission);
    if(index<0)return lines; // The prompt may already be outside the live history window.
    const next=lines.slice(),prompt=lines[index];next[index]={...prompt,data:{...prompt.data,placement:line.data?.placement}};return next;
  }
  if(line.data?.submission!=null&&(line.event==='agent_partial'||line.event==='agent_reply'||line.event==='agent_failure')){
    const index=lines.findIndex(x=>x.event==='agent_partial'&&x.session===line.session&&x.thread===line.thread&&x.data?.submission===line.data!.submission);
    if(index>=0){const next=lines.slice();if(line.event==='agent_partial'&&!line.text)next.splice(index,1);else next[index]=line;return next;}
    if(line.event==='agent_partial'&&!line.text)return lines;
  }
  return [...(lines.length<limit?lines:lines.slice(lines.length-limit+1)),line];
}

/** The file may overlap SSE catch-up. Keep recorded rows once, and the current draft
 * and placement from live delivery. Historical tool rows need not claim a submission. */
export function mergeChatHistory(history:ChatLine[],live:ChatLine[]){
  const key=(line:ChatLine)=>line.feed_id??JSON.stringify([line.session,line.thread,line.event,line.simulation_s,line.data?.submission,line.text]);
  const indices=new Map(history.map((line,i)=>[key(line),i]));const result=history.slice();
  for(const line of live){
    const i=indices.get(key(line));
    if(i===undefined)result.push(line);
    else if(line.event==='agent_prompt'&&line.data?.placement!=='queued')result[i]=line;
  }
  const submission=(l:ChatLine)=>JSON.stringify([l.session,l.thread,l.data?.submission]);
  const replies=new Set(result.filter(l=>l.data?.submission!=null&&(l.event==='agent_reply'||l.event==='agent_failure')).map(submission));
  return result.filter(l=>l.event!=='agent_partial'||!replies.has(submission(l)));
}
