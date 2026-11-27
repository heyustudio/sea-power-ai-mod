import {createUniqueId,Show} from 'solid-js';
import {HugeiconsIcon} from '@hugeicons/solid-js';
import {MoreHorizontalIcon, InformationCircleIcon, LocateFixedIcon, Attachment01Icon} from '@hugeicons/core-free-icons';
import type {MissionBriefing} from '../shared/mission-briefing.ts';

export function ReplayMenu(props:{title:string;briefing?:MissionBriefing;canLocate:boolean;onLocate:()=>void;canAttach:boolean;onAttach:()=>void}){
  const menuId=createUniqueId(),briefingId=createUniqueId(),label=`${briefingId}-label`;
  let menu!:HTMLDivElement,dialog!:HTMLDialogElement;
  const description=()=>props.briefing?.description?.trim();
  const briefing=()=>props.briefing?.briefing?.trim();
  const orders=()=>props.briefing?.orders?.trim();
  const act=(action:()=>void)=>{menu.hidePopover();action();};
  return <>
    <button class="icon-button" type="button" title="Replay actions" aria-label="Replay actions" popovertarget={menuId}><HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true"/></button>
    <div id={menuId} class="replay-menu" popover="auto" ref={menu}>
      <button type="button" disabled={!description()&&!briefing()&&!orders()} aria-haspopup="dialog" aria-controls={briefingId}
        onClick={()=>act(()=>dialog.showModal())}><HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true"/>View briefing</button>
      <button type="button" disabled={!props.canLocate} onClick={()=>act(props.onLocate)}><HugeiconsIcon icon={LocateFixedIcon} aria-hidden="true"/>Go to playhead</button>
      <button type="button" disabled={!props.canAttach} onClick={()=>act(props.onAttach)}><HugeiconsIcon icon={Attachment01Icon} aria-hidden="true"/>Attach Tacview…</button>
    </div>
    <dialog ref={dialog} id={briefingId} class="briefing-dialog" aria-labelledby={label}>
      <header><h2 id={label}>{props.title}</h2><form method="dialog"><button type="submit" autofocus>Close</button></form></header>
      <div class="briefing-text">
        <Show when={description()}><p>{description()}</p></Show>
        <Show when={briefing()&&briefing()!==description()}><p>{briefing()}</p></Show>
        <Show when={orders()&&orders()!==description()&&orders()!==briefing()}><h3>Initial orders</h3><p>{orders()}</p></Show>
      </div>
    </dialog>
  </>;
}
