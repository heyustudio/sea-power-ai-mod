import type {Row} from './replay.ts';

export type PromptPlacement='queued'|'placed'|'not placed';
export type ChatLine={event:'agent_prompt'|'agent_prompt_status'|'agent_tool'|'agent_partial'|'agent_reply'|'agent_failure';thread:string;session:string;simulation_s:number;text:string;data?:Row};

/** A partial is the latest public text for a submission, not another transcript entry. */
export function updateChat(lines:ChatLine[],line:ChatLine):ChatLine[]{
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
  return [...lines.slice(-99),line];
}
