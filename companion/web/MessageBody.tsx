import {createMemo,createSignal,Show} from 'solid-js';
import {structuredPrompt,type ChatLine} from '../shared/chat.ts';
import {messagePreview} from './chat-display.ts';

export function MessageText(props:{text:string}){
  const [expanded,setExpanded]=createSignal(false);
  const preview=createMemo(()=>messagePreview(props.text));
  return <>
    <p class="chat-text">{expanded()?props.text:preview().text}</p>
    <Show when={preview().truncated}><button type="button" class="expand-message" aria-expanded={expanded()} onClick={()=>setExpanded(v=>!v)}>
      {expanded()?'Show less':'Show more'}
    </button></Show>
  </>;
}

export function MessageBody(props:{line:ChatLine;actorNames?:ReadonlyMap<string,string>;hideOriginal?:boolean}){
  const packet=createMemo(()=>structuredPrompt(props.line));
  const assignment=()=>{const p=packet();return p?.kind==='assignment'?p:undefined;};
  const analysis=()=>{const p=packet();return p?.kind==='analysis'?p:undefined;};
  const [showRaw,setShowRaw]=createSignal(false);
  return <Show when={packet()} fallback={<><MessageText text={props.line.text}/>
    <Show when={props.line.event==='agent_status'&&props.line.data}>{data=><small>Attempt {data().attempt} · {Math.round(data().wall_elapsed_ms/1000)} s elapsed · simulation {Number(data().source_simulation_s).toFixed(1)} s at request</small>}</Show></> }>
    <div class="chat-packet">
      <strong>{assignment()?'Assignment update':'Analysis result'}</strong>
      <dl>
        <Show when={assignment()?.order}>{order=><><dt>Order</dt><dd><MessageText text={order()}/></dd></>}</Show>
        <Show when={assignment()?.actors}>{actors=><><dt>Units</dt><dd><MessageText text={actors().map(id=>props.actorNames?.get(id)??id).join(', ')||'None'}/></dd></>}</Show>
        <Show when={analysis()}>{a=><>
          <dt>Question</dt><dd><MessageText text={a().question}/></dd>
          <dt>Result</dt><dd><MessageText text={a().result}/></dd>
        </>}</Show>
      </dl>
      <Show when={!props.hideOriginal}><details onToggle={e=>setShowRaw(e.currentTarget.open)}><summary>Original packet</summary>
        <Show when={showRaw()}><pre>{props.line.text}</pre></Show>
      </details></Show>
    </div>
  </Show>;
}
