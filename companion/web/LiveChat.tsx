import {createEffect,createMemo,createSignal,For,Show,onCleanup,onMount} from 'solid-js';
import type {ChatLine} from '../shared/chat.ts';
import {chatActorLabel,peerMessageKey,promptKey,receivedPeerText,replyTitle,sentMessageTitle} from '../shared/chat.ts';
import {activity,eventFact,reviewText,taskFeedColors} from './chat-display.ts';
import type {TimeLabel} from '../shared/mission-clock.ts';
import {ArrowUp,Check,Clock} from 'lucide-solid';
import {FeedTabs} from './FeedTabs.tsx';
import {MessageBody,MessageText} from './MessageBody.tsx';

export function FeedStatus(props:{value?:string}){
  return <Show when={props.value&&props.value!=='not yet submitted'}><small class="feed-status">
    <Show when={props.value==='queued'||props.value==='placed'} fallback={props.value}>
      <span role="img" aria-label={props.value==='queued'?'Queued':'Placed'} title={props.value==='queued'?'Queued for delivery':'Placed in conversation'}>
        <Show when={props.value==='queued'} fallback={<Check size={15} aria-hidden="true"/>}><Clock size={15} aria-hidden="true"/></Show>
      </span>
    </Show>
  </small></Show>;
}

export function ReviewDetails(props:{line:ChatLine;events:NonNullable<ReturnType<typeof activity>>['events'];timeLabel:TimeLabel}){
  const message=createMemo(()=>reviewText(props.line.text));
  const events=createMemo(()=>props.events?.map(eventFact)??[]);
  return <>
    <MessageText text={message().heading}/>
    <Show when={events().length}><ul class="event-list"><For each={events()}>{event=><li>
      <strong>{event.title}</strong>{event.subject?` · ${event.subject}`:''}{event.change?` · ${event.change}`:''}
       <Show when={event.at!==undefined}><time title="Event time">{props.timeLabel(event.at!)}</time></Show>
      <Show when={event.body}><p class="chat-text">{event.body}</p></Show>
    </li>}</For></ul></Show>
    <Show when={message().packet}>{packet=><details><summary>Formatted input</summary><pre>{JSON.stringify(packet(),null,2)}</pre></details>}</Show>
    <details><summary>Original record</summary><pre>{JSON.stringify(props.line,null,2)}</pre></details>
  </>;
}

export function SentMessage(props:{text?:string}){
  return <div class="sent-message">
    <Show when={props.text!==undefined} fallback={<p class="empty">Message text was not recorded.</p>}><MessageText text={props.text!}/></Show>
  </div>;
}

function ChatRow(props:{line:ChatLine;color?:string;peerText?:string;promptSender?:string;actorNames:ReadonlyMap<string,string>;timeLabel:TimeLabel}){
  const actorName=()=>props.line.data?.actor_name??props.actorNames.get(props.line.data?.requested?.actor_id??props.line.data?.actor_id);
  const [open,setOpen]=createSignal(false),entry=createMemo(()=>activity(props.line,actorName()));
  const label=()=>props.line.event==='agent_prompt'&&!entry()?`${chatActorLabel(props.line.data?.sender??'Unknown sender')} → ${props.line.thread}`:
    props.line.event==='agent_reply'||props.line.event==='agent_partial'?replyTitle(props.line.thread,props.promptSender):props.line.thread;
  const status=()=>props.line.event==='agent_prompt'?props.line.data?.placement:
    props.line.event==='agent_partial'?'Replying…':props.line.event==='agent_failure'?'Issue':undefined;
  return <article class="chat-line" style={{'--task-ink':props.color}} classList={{'chat-activity':!!entry(),'chat-issue':props.line.event==='agent_failure','chat-input':props.line.event==='agent_prompt'&&!entry()}}>
    <div class="chat-meta"><strong>{label()}</strong><FeedStatus value={status()}/><time>{props.timeLabel(props.line.simulation_s)}</time></div>
    <Show when={entry()} fallback={<MessageBody line={props.line} actorNames={props.actorNames}/>}>{item=><details onToggle={e=>setOpen(e.currentTarget.open)}>
      <summary>{sentMessageTitle(props.line)??item().title}<Show when={item().context}>{context=><small>{context()}</small>}</Show></summary>
      <Show when={open()}>
        <Show when={props.line.event==='agent_tool'} fallback={<ReviewDetails line={props.line} events={item().events} timeLabel={props.timeLabel}/>}>
          <Show when={props.line.text==='send_message'&&typeof props.line.data?.to==='string'} fallback={
            <Show when={props.line.data} fallback={<p class="empty">No details recorded.</p>}><pre>{JSON.stringify(props.line.data,null,2)}</pre></Show>}>
            <SentMessage text={props.peerText}/>
          </Show>
        </Show>
      </Show>
    </details>}</Show>
  </article>;
}

export function LiveChat(props:{session:string;opposing?:boolean;enabled:boolean;lines:ChatLine[];thread:string;onThread:(name:string)=>void;actorNames:ReadonlyMap<string,string>;timeLabel:TimeLabel}){
  const [draft,setDraft]=createSignal(''),[sending,setSending]=createSignal(false),[error,setError]=createSignal('');
  const thread=()=>props.thread,[following,setFollowing]=createSignal(true);
  const prompts=createMemo(()=>{
    const peers=new Map<string,string>(),senders=new Map<string,string>();
    for(const line of props.lines)if(line.event==='agent_prompt'){
      const peer=peerMessageKey(line),key=promptKey(line),sender=line.data?.sender;
      if(peer)peers.set(peer,receivedPeerText(line));
      if(key&&typeof sender==='string'&&sender.trim())senders.set(key,sender);
    }
    return {peers,senders};
  });
  function sentText(line:ChatLine){
    if(line.event!=='agent_tool'||line.text!=='send_message')return;
    if(typeof line.data?.message==='string')return line.data.message;
    const key=peerMessageKey(line);return key===undefined?undefined:prompts().peers.get(key);
  }
  function promptSender(line:ChatLine){
    if(line.event!=='agent_reply'&&line.event!=='agent_partial')return;
    const key=promptKey(line);return key===undefined?undefined:prompts().senders.get(key);
  }
  let viewport!:HTMLDivElement,content!:HTMLDivElement,composer!:HTMLTextAreaElement,frame=0,pinnedTop=0;
  const threads=createMemo(()=>{
    const groups=new Map<string,ChatLine[]>([['Theater',[]]]);
    for(const line of props.lines){if(line.session!==props.session)continue;
      const group=groups.get(line.thread);if(group)group.push(line);else groups.set(line.thread,[line]);}
    return groups;
  });
  const names=createMemo(()=>[...threads().keys()]);
  const colors=createMemo(()=>taskFeedColors(names(),props.opposing));
  const lines=createMemo(()=>!thread()?props.lines.filter(line=>line.session===props.session):threads().get(thread())??[]);
  const replying=()=>lines().some(line=>line.event==='agent_partial');
  const rows=createMemo(()=>new Map(lines().map(line=>{
    const id=line.data?.submission;
    const role=line.event==='agent_prompt'?'prompt':['agent_partial','agent_reply','agent_failure'].includes(line.event)?'reply':undefined;
    return [id!=null&&role?JSON.stringify([line.thread,role,id]):line.feed_id??line,line] as const;
  })));
  function pin(){if(!following())return;viewport.scrollTop=viewport.scrollHeight;pinnedTop=viewport.scrollTop;}
  function toLatest(){setFollowing(true);pin();}
  function trackScroll(){
    const {scrollHeight,clientHeight,scrollTop}=viewport;
    if(scrollHeight-clientHeight-scrollTop<=1)toLatest();
    // Growth alone leaves scrollTop at the last pinned position; only moving up detaches.
    else if(following()&&scrollTop<pinnedTop-1)setFollowing(false);
  }
  createEffect(()=>{
    thread(); // A different feed can replace the rows without changing their total height.
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(pin);
  });
  function fitComposer(){
    composer.style.overflowY='hidden';
    composer.style.height='auto';
    const height=composer.scrollHeight;
    composer.style.height=`${height}px`;
    if(height>composer.clientHeight)composer.style.overflowY='auto';
  }
  createEffect(()=>{draft();fitComposer();});
  onMount(()=>{
    const observer=new ResizeObserver(pin);
    observer.observe(viewport);observer.observe(content);
    let width=0;
    const composerWidth=new ResizeObserver(([entry])=>{
      if(width!==entry.contentRect.width){width=entry.contentRect.width;fitComposer();}
    });
    composerWidth.observe(composer);
    window.addEventListener('resize',fitComposer);
    onCleanup(()=>{observer.disconnect();composerWidth.disconnect();window.removeEventListener('resize',fitComposer);});
  });
  onCleanup(()=>cancelAnimationFrame(frame));

  async function send(e:SubmitEvent){
    e.preventDefault();const original=draft(),text=original.trim();if(!props.enabled||!text||sending())return;setSending(true);setError('');
    try {const response=await fetch('/api/theater/prompt'+(props.opposing?'?side=opponent':''),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session:props.session,text})});
      if(!response.ok)throw Error(await response.text()||'Could not deliver message');if(draft()===original)setDraft('');}
    catch(reason){setError(reason instanceof Error?reason.message:'Could not deliver message');}finally{setSending(false);}
  }
  function showFeed(name:string){setFollowing(true);props.onThread(name);}
  return <section class="live-chat" aria-label="Commander messages">
    <div class="feed-bar">
      <FeedTabs threads={names()} active={thread()} colors={colors()} onChoose={showFeed}/>
      <Show when={replying()}><small class="reply-state" role="status">Replying…</small></Show>
    </div>
    <div class="feed-body">
      <div class="feed-scroll" ref={viewport} classList={{following:following()}} onScroll={trackScroll} tabIndex={0} role="region" aria-label={`${thread()||'All'} feed`}>
        <div class="feed-content" ref={content} classList={{'all-feeds':!thread()}}><Show when={lines().length} fallback={<p class="empty">No messages in this feed yet.</p>}>
           <For each={[...rows().keys()]}>{key=>{const line=()=>rows().get(key)!;return <ChatRow line={line()} timeLabel={props.timeLabel} color={colors().get(line().thread)} peerText={sentText(line())} promptSender={promptSender(line())}
              actorNames={props.actorNames}/>;}}</For>
        </Show></div>
      </div>
      <Show when={!following()}><button class="latest" type="button" onClick={()=>{viewport.focus({preventScroll:true});toLatest();}}>↓ Latest</button></Show>
    </div>
    <form class="composer" onSubmit={send}>
      <div class="composer-input">
        <textarea id="theater-message" ref={composer} rows="1" aria-label="Message Theater" value={draft()} disabled={!props.enabled} onInput={e=>setDraft(e.currentTarget.value)} placeholder="Order theater commander..." onKeyDown={e=>{
          if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&e.keyCode!==229){e.preventDefault();if(!e.repeat)e.currentTarget.form?.requestSubmit();}
        }}/>
        <Show when={draft().trim()}><button class="send-button" type="submit" aria-label={sending()?'Sending…':'Send'} title="Send" disabled={!props.enabled||sending()}><ArrowUp aria-hidden="true"/></button></Show>
      </div>
      <Show when={error()}><p class="inline-error" role="alert">{error()}</p></Show>
    </form>
  </section>;
}
