import {createUniqueId,Show} from 'solid-js';
import {ScrollText} from 'lucide-solid';
import type {MissionBriefing} from '../shared/mission-briefing.ts';
import {IconButton} from './IconButton.tsx';

export function BriefingButton(props:{title:string;content?:MissionBriefing}){
  const id=createUniqueId(),label=`${id}-label`;
  let dialog!:HTMLDialogElement;
  const description=()=>props.content?.description?.trim();
  const briefing=()=>props.content?.briefing?.trim();
  const orders=()=>props.content?.orders?.trim();
  return <Show when={description()||briefing()||orders()}>
    <IconButton label="Mission briefing" controls={id} popup="dialog" onClick={()=>dialog.showModal()}><ScrollText/></IconButton>
    <dialog ref={dialog} id={id} class="briefing-dialog" aria-labelledby={label}>
      <header><div><span class="setup-eyebrow" id={label}>Mission briefing</span><h2>{props.title}</h2></div><form method="dialog"><button type="submit" autofocus>Close</button></form></header>
      <div class="briefing-text">
        <Show when={description()}><p>{description()}</p></Show>
        <Show when={briefing()&&briefing()!==description()}><p>{briefing()}</p></Show>
        <Show when={orders()&&orders()!==description()&&orders()!==briefing()}><h3>Initial orders</h3><p>{orders()}</p></Show>
      </div>
    </dialog>
  </Show>;
}
