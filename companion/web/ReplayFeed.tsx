import {createEffect,createMemo,createSignal,For,Show,onCleanup} from 'solid-js';
import {nearest,promptPlacementAt,type Mark,type Row} from '../shared/replay.ts';
import type {ChatLine} from '../shared/chat.ts';
import type {MissionBriefing} from '../shared/mission-briefing.ts';
import {activity,taskFeedColors} from './chat-display.ts';
import {FeedStatus,ReviewDetails,SentMessage} from './LiveChat.tsx';
import {ArrowLeft,LocateFixed,Paperclip} from 'lucide-solid';
import {IconButton} from './IconButton.tsx';
import {BriefingButton} from './BriefingButton.tsx';

export function ReplayFeed(props:{title:string;briefing?:MissionBriefing;marks:Mark[];time:number;scene:number;multiScene:boolean;thread:string;onThread:(name:string)=>void;timeLabel:(time:number,scene:number)=>string;
  selected?:Mark;detail?:Row;orderRecords:Row[];onExpand:(mark?:Mark)=>void;onBack:()=>void;notice:string;
  logs:{label:string;time:number|null}[];onAttach:()=>void;canAttach:boolean}){
  let viewport!:HTMLDivElement,frame=0,entrySeek:number|undefined;
  const elements=new Map<number,HTMLElement>();
  const sceneMarks=createMemo(()=>props.marks.filter(m=>!props.multiScene||m.scene===props.scene||m.scene===0));
  const threads=createMemo(()=>[...new Set(props.marks.map(m=>m.thread))]);
  const colors=createMemo(()=>taskFeedColors(threads()));
  const visible=createMemo(()=>props.thread?sceneMarks().filter(m=>m.thread===props.thread):sceneMarks());
  const messages=createMemo(()=>visible().filter(m=>m.kind==='agent_prompt'||m.kind==='agent_reply'||m.kind==='agent_failure'));
  const near=createMemo(()=>props.selected?.time===props.time?props.selected:nearest(messages().length?messages():visible(),props.time));
  const [showLogs,setShowLogs]=createSignal(false);
  function locate(){
    const m=near(),el=m&&elements.get(m.offset);if(!el||!el.isConnected)return;
    const bounds=viewport.getBoundingClientRect(),line=el.getBoundingClientRect();
    if(line.top<bounds.top+4||line.bottom>bounds.bottom-4)viewport.scrollTop+=line.top-bounds.top-viewport.clientHeight*.25;
  }
  createEffect(()=>{
    const t=props.time;visible();cancelAnimationFrame(frame);
    if(entrySeek!==t)frame=requestAnimationFrame(locate);
    entrySeek=undefined;
  });
  // The clicked header stays put even when it moves the playhead or closes a row above it.
  function expand(button:HTMLButtonElement,mark?:Mark){
    cancelAnimationFrame(frame);
    const top=button.getBoundingClientRect().top;
    if(mark&&mark.time!==props.time)entrySeek=mark.time;
    props.onExpand(mark);
    viewport.scrollTop+=button.getBoundingClientRect().top-top;
  }
  onCleanup(()=>cancelAnimationFrame(frame));
  return <section class="replay-feed" aria-label="Replay transcript">
    <header class="session-bar"><div class="mission-title"><IconButton label="Back to library" onClick={props.onBack}><ArrowLeft/></IconButton>
      <h1>{props.title}</h1><BriefingButton title={props.title} content={props.briefing}/>
    </div></header>
    <div class="feed-bar">
      <select id="replay-feed" aria-label="Commander feed" value={props.thread} style={{color:colors().get(props.thread)}} onChange={e=>props.onThread(e.currentTarget.value)}>
        <option value="" selected={!props.thread}>All feeds</option><For each={threads()}>{t=><option value={t} style={{color:colors().get(t)}} selected={t===props.thread}>{t}</option>}</For>
      </select>
      <IconButton label="Find playhead" onClick={locate} disabled={!near()}><LocateFixed/></IconButton>
      <Show when={props.canAttach}><IconButton label="Attach Tacview…" onClick={props.onAttach}><Paperclip/></IconButton></Show>
    </div>
    <div class="feed-scroll replay-scroll" ref={viewport} tabIndex={0} role="region" aria-label={`${props.thread||'All feeds'} timeline`}>
      <div class="feed-content" classList={{'all-feeds':!props.thread}}>
        <Show when={props.notice}><p class="notice" role="status">{props.notice}</p></Show>
        <For each={visible()}>{m=>{
          const labelTime=(t:number)=>props.timeLabel(t,m.scene||props.scene);
          const open=()=>props.selected?.offset===m.offset;
          const rowLabel=m.kind==='agent_failure'?'Issue':m.label;
          const update=()=>m.updates?.findLast(u=>u.time<=props.time)?.label;
          onCleanup(()=>elements.delete(m.offset));
          return <article class="replay-row" style={{'--task-ink':colors().get(m.thread)}} aria-label={`${m.thread} feed`} classList={{'at-playhead':near()?.offset===m.offset}} aria-current={near()?.offset===m.offset?'time':undefined}>
            <button ref={el=>elements.set(m.offset,el)} class="replay-entry" aria-expanded={open()} onClick={e=>expand(e.currentTarget,open()?undefined:m)}>
               <span class="replay-entry-meta"><time>{labelTime(m.time)}</time><strong title={`${m.thread} feed`}>{rowLabel}</strong>
                <Show when={m.kind==='agent_prompt'}><FeedStatus value={promptPlacementAt(m,props.time)}/></Show></span>
               <Show when={!open()&&(m.preview||update())}><span class="replay-preview">{[m.preview,update()].filter(Boolean).join(' · ')}</span></Show>
            </button>
            <Show when={open()}><section class="details" aria-label="Recorded details">
              <Show when={props.detail} fallback={<p class="notice">Loading details…</p>}>{r=>{
                const automatic=()=>m.kind==='agent_prompt'?activity(r() as ChatLine):undefined;
                return <>
                  <Show when={m.kind==='agent_prompt'}><p>Prompt at playhead: <strong>{promptPlacementAt(m,props.time)}</strong></p></Show>
                   <Show when={automatic()} fallback={<>
                     <Show when={m.kind==='command'}>
                       <p class="chat-text">{m.preview||'Order sent to the game bridge.'}</p>
                       <Show when={m.updates?.length} fallback={<p class="empty">No bridge updates recorded.</p>}>
                         <ul class="event-list"><For each={m.updates}>{u=><li>
                            <strong>{u.label}</strong><time>{labelTime(u.time)}</time>
                         </li>}</For></ul>
                       </Show>
                     </Show>
                    <Show when={typeof r().text==='string'&&['agent_prompt','agent_reply','agent_failure'].includes(m.kind)}><p class="chat-text">{r().text}</p></Show>
                     <Show when={m.kind==='agent_tool'&&r().data}>
                       <Show when={r().text==='send_message'&&typeof r().data?.to==='string'} fallback={<pre>{JSON.stringify(r().data,null,2)}</pre>}>
                         <SentMessage text={m.peerText}/>
                       </Show>
                     </Show>
                    <Show when={r().mission_session?.model_update}><details><summary>Exact model packet</summary><pre>{JSON.stringify(r().mission_session.model_update,null,2)}</pre></details></Show>
                     <details open={!['command','receipt'].includes(m.kind)&&!m.kind.startsWith('agent_')&&!r().mission_session?.model_update}><summary>Original record</summary><pre>{JSON.stringify(r(),null,2)}</pre>
                       <Show when={props.orderRecords.length}><details><summary>Bridge records</summary><pre>{JSON.stringify(props.orderRecords,null,2)}</pre></details></Show>
                     </details>
                   </>}>{a=><ReviewDetails line={r() as ChatLine} events={a().events} timeLabel={labelTime}/>}</Show>
                </>;
              }}</Show>
            </section></Show>
          </article>;
        }}</For>
        <Show when={!props.notice&&!visible().length}><p class="empty">{props.marks.length?'No entries for this feed in this scene.':'No commander transcript in this recording.'}</p></Show>
        <Show when={props.logs.length}><details onToggle={e=>setShowLogs(e.currentTarget.open)}><summary>Game logs ({props.logs.length})</summary>
          <Show when={showLogs()}><For each={props.logs}>{entry=><p>{entry.label}</p>}</For></Show>
        </details></Show>
      </div>
    </div>
  </section>;
}
