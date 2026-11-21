import {createEffect,createMemo,createSignal,For,Show,onCleanup,onMount} from 'solid-js';
import type {ChatLine} from '../shared/chat.ts';
import {activity,eventFact,reviewText,simClock} from './chat-display.ts';

function ReviewDetails(props:{line:ChatLine;events:NonNullable<ReturnType<typeof activity>>['events']}){
  const message=createMemo(()=>reviewText(props.line.text));
  const events=createMemo(()=>props.events?.map(eventFact)??[]);
  return <>
    <p class="chat-text">{message().heading}</p>
    <Show when={events().length}><ul class="event-list"><For each={events()}>{event=><li>
      <strong>{event.title}</strong>{event.subject?` · ${event.subject}`:''}{event.change?` · ${event.change}`:''}
      <Show when={event.at}>{at=><time title="Event simulation time">{at()}</time>}</Show>
      <Show when={event.body}><p class="chat-text">{event.body}</p></Show>
    </li>}</For></ul></Show>
    <Show when={message().packet}>{packet=><details><summary>Formatted input</summary><pre>{JSON.stringify(packet(),null,2)}</pre></details>}</Show>
    <details><summary>Original record</summary><pre>{JSON.stringify(props.line,null,2)}</pre></details>
  </>;
}

function ChatRow(props:{line:ChatLine;onExpand:()=>void}){
  const [open,setOpen]=createSignal(false),entry=createMemo(()=>activity(props.line));
  const label=()=>props.line.event==='agent_prompt'&&!entry()?`${props.line.data?.sender??'Unknown sender'} → ${props.line.thread}`:props.line.thread;
  const status=()=>props.line.event==='agent_prompt'?props.line.data?.placement:
    props.line.event==='agent_partial'?'Replying…':props.line.event==='agent_failure'?'Issue':undefined;
  return <article class="chat-line" classList={{'chat-activity':!!entry(),'chat-issue':props.line.event==='agent_failure','chat-input':props.line.event==='agent_prompt'&&!entry()}}>
    <div class="chat-meta"><strong>{label()}</strong><Show when={status()}>{value=><span class="chat-badge">{value()}</span>}</Show><time title="Simulation time">{simClock(props.line.simulation_s)}</time></div>
    <Show when={entry()} fallback={<p class="chat-text">{props.line.text}</p>}>{item=><details onToggle={e=>{setOpen(e.currentTarget.open);if(e.currentTarget.open)props.onExpand();}}>
      <summary>{item().title}<Show when={item().context}>{context=><small>{context()}</small>}</Show></summary>
      <Show when={open()}>
        <Show when={props.line.event==='agent_tool'} fallback={<ReviewDetails line={props.line} events={item().events}/>}>
          <Show when={props.line.data} fallback={<p class="empty">No details recorded.</p>}><pre>{JSON.stringify(props.line.data,null,2)}</pre></Show>
        </Show>
      </Show>
    </details>}</Show>
  </article>;
}

export function LiveChat(props:{session:string;lines:ChatLine[]}){
  const [draft,setDraft]=createSignal(''),[sending,setSending]=createSignal(false),[error,setError]=createSignal('');
  const [thread,setThread]=createSignal('Theater'),[following,setFollowing]=createSignal(true);
  let viewport!:HTMLDivElement, frame=0, width=0, height=0;
  const threads=createMemo(()=>{
    const groups=new Map<string,ChatLine[]>([['Theater',[]]]);
    for(const line of props.lines){if(line.session!==props.session)continue;
      const group=groups.get(line.thread);if(group)group.push(line);else groups.set(line.thread,[line]);}
    return groups;
  });
  const tasks=createMemo(()=>[...threads().keys()].filter(name=>name!=='Theater'));
  // Keep the selected task available even if it ages out of the bounded live buffer.
  const taskOptions=()=>thread()!=='Theater'&&!threads().has(thread())?[...tasks(),thread()]:tasks();
  const lines=createMemo(()=>threads().get(thread())??[]);
  const replying=()=>lines().some(line=>line.event==='agent_partial');
  const rows=createMemo(()=>new Map(lines().map(line=>{
    const id=line.data?.submission;
    const role=line.event==='agent_prompt'?'prompt':['agent_partial','agent_reply','agent_failure'].includes(line.event)?'reply':undefined;
    return [id!=null&&role?JSON.stringify([line.thread,role,id]):line,line] as const;
  })));
  function toLatest(){setFollowing(true);viewport.scrollTop=viewport.scrollHeight;}
  function trackScroll(){
    // A resize can emit a scroll event before the ResizeObserver restores the tail.
    if(width!==viewport.clientWidth||height!==viewport.clientHeight)return;
    setFollowing(viewport.scrollHeight-height-viewport.scrollTop<40);
  }
  createEffect(()=>{
    rows(); // The layout must include the newly appended or updated row before scrolling.
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{if(following())toLatest();});
  });
  onMount(()=>{
    const observer=new ResizeObserver(()=>{
      width=viewport.clientWidth;height=viewport.clientHeight;
      if(following())toLatest();
    });
    observer.observe(viewport);
    onCleanup(()=>observer.disconnect());
  });
  onCleanup(()=>cancelAnimationFrame(frame));

  async function send(e:SubmitEvent){
    e.preventDefault();const original=draft(),text=original.trim();if(!text||sending())return;setSending(true);setError('');
    try {const response=await fetch('/api/theater/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:props.session,text})});
      if(!response.ok)throw Error(await response.text()||'Could not deliver message');if(draft()===original)setDraft('');}
    catch(reason){setError(reason instanceof Error?reason.message:'Could not deliver message');}finally{setSending(false);}
  }
  return <section class="live-chat" aria-label="Commander messages">
    <div class="feed-bar"><label for="commander-feed">Feed</label>
      <select id="commander-feed" value={thread()} onChange={e=>{setFollowing(true);setThread(e.currentTarget.value);}}>
        <option value="Theater" selected={thread()==='Theater'}>Theater</option>
        <Show when={taskOptions().length}><optgroup label="Task commanders"><For each={taskOptions()}>{name=><option value={name} selected={thread()===name}>{name}</option>}</For></optgroup></Show>
      </select>
      <Show when={replying()}><small class="reply-state" role="status">Replying…</small></Show>
    </div>
    <div class="feed-body">
      <div class="feed-scroll" ref={viewport} onScroll={trackScroll} tabIndex={0} role="region" aria-label={`${thread()} feed`}>
        <div class="feed-content"><Show when={lines().length} fallback={<p class="empty">No recent messages in this feed.</p>}>
          <For each={[...rows().keys()]}>{key=><ChatRow line={rows().get(key)!} onExpand={trackScroll}/>}</For>
        </Show></div>
      </div>
      <Show when={!following()}><button class="latest" type="button" onClick={()=>{viewport.focus({preventScroll:true});toLatest();}}>↓ Latest</button></Show>
    </div>
    <form class="composer" onSubmit={send}>
      <label for="theater-message">Message Theater</label>
      <div class="composer-input">
        <textarea id="theater-message" rows="2" value={draft()} onInput={e=>setDraft(e.currentTarget.value)} aria-describedby="send-help" placeholder="Ask about the mission…" onKeyDown={e=>{
          if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();if(!e.repeat)e.currentTarget.form?.requestSubmit();}
        }}/>
        <button class="primary" type="submit" disabled={sending()||!draft().trim()}>{sending()?'Sending…':'Send'}</button>
      </div>
      <small id="send-help">Enter to send · Shift+Enter for a new line</small>
      <Show when={error()}><p class="inline-error" role="alert">{error()}</p></Show>
    </form>
  </section>;
}
