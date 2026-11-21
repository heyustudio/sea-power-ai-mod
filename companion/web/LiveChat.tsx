import {createSignal,For,Show} from 'solid-js';
import type {ChatLine} from '../host/theater.ts';

export function LiveChat(props:{session:string;lines:ChatLine[]}){
  const [draft,setDraft]=createSignal(''),[sending,setSending]=createSignal(false),[error,setError]=createSignal('');
  async function send(e:SubmitEvent){e.preventDefault();const text=draft().trim();if(!text||sending())return;setSending(true);setError('');
    try {const response=await fetch('/api/theater/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:props.session,text})});
      if(!response.ok)throw Error(await response.text()||'Could not deliver prompt');if(draft().trim()===text)setDraft('');}
    catch(reason){setError(reason instanceof Error?reason.message:'Could not deliver prompt');}finally{setSending(false);}}
  return <section aria-label="Live theater conversation"><h2>Theater commander</h2>
    <For each={props.lines.filter(x=>x.session===props.session)}>{line=><article class="chat-line"><small>{line.event==='agent_prompt'?'Operator':line.event==='agent_tool'?'Tool':line.thread} · {Math.floor(line.simulation_s)} s</small>
      <Show when={line.event==='agent_tool'} fallback={<p>{line.text}</p>}><details><summary>{line.text}</summary><pre>{JSON.stringify(line.data,null,2)}</pre></details></Show></article>}</For>
    <form onSubmit={send}><label for="theater-message">Message the theater commander</label><textarea id="theater-message" rows="3" value={draft()} onInput={e=>setDraft(e.currentTarget.value)} placeholder="Ask about the current mission…"/>
      <button class="primary" disabled={sending()||!draft().trim()}>{sending()?'Sending…':'Send prompt'}</button><Show when={error()}><p role="alert">{error()}</p></Show></form></section>;
}
