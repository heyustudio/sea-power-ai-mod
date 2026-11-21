import {createMemo,createSignal,For,Show} from 'solid-js';
import type {ChatLine} from '../shared/chat.ts';

function ChatRows(props:{lines:ChatLine[]}){
  return <For each={props.lines}>{line=><article class="chat-line"><small>{line.event==='agent_prompt'?`${line.data?.sender??'Unknown sender'} → ${line.thread}`:line.event==='agent_tool'?`${line.thread} · tool`:line.thread}{line.event==='agent_partial'?' · replying…':''} · {Math.floor(line.simulation_s)} s</small>
    <Show when={line.event==='agent_tool'} fallback={<p>{line.text}</p>}><details><summary>{line.text}</summary><pre>{JSON.stringify(line.data,null,2)}</pre></details></Show></article>}</For>;
}

function TaskThread(props:{name:string;lines:ChatLine[]}){
  const [open,setOpen]=createSignal(false);
  return <details class="task-thread" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{props.name} <small>{props.lines.length} {props.lines.length===1?'entry':'entries'}{props.lines.some(l=>l.event==='agent_partial')?' · replying…':''}</small></summary>
    <Show when={open()}><ChatRows lines={props.lines}/></Show>
  </details>;
}

export function LiveChat(props:{session:string;lines:ChatLine[]}){
  const [draft,setDraft]=createSignal(''),[sending,setSending]=createSignal(false),[error,setError]=createSignal('');
  const threads=createMemo(()=>{
    const groups=new Map<string,ChatLine[]>();
    for(const line of props.lines){if(line.session!==props.session)continue;
      const group=groups.get(line.thread);if(group)group.push(line);else groups.set(line.thread,[line]);}
    return groups;
  });
  const tasks=createMemo(()=>[...threads().keys()].filter(name=>name!=='Theater'));
  async function send(e:SubmitEvent){e.preventDefault();const text=draft().trim();if(!text||sending())return;setSending(true);setError('');
    try {const response=await fetch('/api/theater/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:props.session,text})});
      if(!response.ok)throw Error(await response.text()||'Could not deliver prompt');if(draft().trim()===text)setDraft('');}
    catch(reason){setError(reason instanceof Error?reason.message:'Could not deliver prompt');}finally{setSending(false);}}
  return <section aria-label="Live theater conversation"><h2>Commander messages</h2>
    <section aria-label="Theater thread"><h3>Theater</h3>
      <Show when={threads().has('Theater')} fallback={<small>No Theater messages yet.</small>}><ChatRows lines={threads().get('Theater')??[]}/></Show>
    </section>
    <form onSubmit={send}><label for="theater-message">Message the theater commander</label><textarea id="theater-message" rows="3" value={draft()} onInput={e=>setDraft(e.currentTarget.value)} placeholder="Ask about the current mission…"/>
      <button class="primary" disabled={sending()||!draft().trim()}>{sending()?'Sending…':'Send prompt'}</button><Show when={error()}><p role="alert">{error()}</p></Show></form>
    <Show when={tasks().length}><section aria-label="Task threads"><h3>Task commanders</h3>
      <For each={tasks()}>{name=><TaskThread name={name} lines={threads().get(name)??[]}/>}</For>
    </section></Show></section>;
}
