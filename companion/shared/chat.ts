import type {Row} from './replay.ts';

export type ChatLine={event:'agent_prompt'|'agent_tool'|'agent_partial'|'agent_reply'|'agent_failure';thread:string;session:string;simulation_s:number;text:string;data?:Row};

/** A partial is the latest public text for a submission, not another transcript entry. */
export function updateChat(lines:ChatLine[],line:ChatLine):ChatLine[]{
  if(line.data?.submission!=null&&(line.event==='agent_partial'||line.event==='agent_reply'||line.event==='agent_failure')){
    const index=lines.findIndex(x=>x.event==='agent_partial'&&x.session===line.session&&x.thread===line.thread&&x.data?.submission===line.data!.submission);
    if(index>=0){const next=lines.slice();if(line.event==='agent_partial'&&!line.text)next.splice(index,1);else next[index]=line;return next;}
    if(line.event==='agent_partial'&&!line.text)return lines;
  }
  return [...lines.slice(-99),line];
}
