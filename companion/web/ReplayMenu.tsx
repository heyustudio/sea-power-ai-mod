import {createSignal,createUniqueId,Show} from 'solid-js';
import {HugeiconsIcon} from '@hugeicons/solid-js';
import {MoreHorizontalIcon, InformationCircleIcon, LocateFixedIcon, Attachment01Icon} from '@hugeicons/core-free-icons';
import type {MissionBriefing} from '../shared/mission-briefing.ts';
import {IconButton} from './IconButton.tsx';
import {ModalDialog} from './ModalDialog.tsx';

export function ReplayMenu(props:{title:string;briefing?:MissionBriefing;canLocate:boolean;onLocate:()=>void;canAttach:boolean;onAttach:()=>void}){
  const menuId=createUniqueId();
  const [showBriefing,setShowBriefing]=createSignal(false);
  let menu!:HTMLDivElement;
  const description=()=>props.briefing?.description?.trim();
  const briefing=()=>props.briefing?.briefing?.trim();
  const orders=()=>props.briefing?.orders?.trim();
  const act=(action:()=>void)=>{menu.hidePopover();action();};
  return <>
    <IconButton label="Replay actions" popoverTarget={menuId}><HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true"/></IconButton>
    <div id={menuId} class="replay-menu" popover="auto" ref={menu}>
      <button type="button" disabled={!description()&&!briefing()&&!orders()} aria-haspopup="dialog"
        onClick={()=>act(()=>setShowBriefing(true))}><HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true"/>View briefing</button>
      <button type="button" disabled={!props.canLocate} onClick={()=>act(props.onLocate)}><HugeiconsIcon icon={LocateFixedIcon} aria-hidden="true"/>Go to playhead</button>
      <button type="button" disabled={!props.canAttach} onClick={()=>act(props.onAttach)}><HugeiconsIcon icon={Attachment01Icon} aria-hidden="true"/>Attach Tacview…</button>
    </div>
    <Show when={showBriefing()}><ModalDialog title={props.title} class="briefing-dialog" close={()=>setShowBriefing(false)}>
      <div class="briefing-text crt-screen">
        <Show when={description()}><p>{description()}</p></Show>
        <Show when={briefing()&&briefing()!==description()}><p>{briefing()}</p></Show>
        <Show when={orders()&&orders()!==description()&&orders()!==briefing()}><h3>Initial orders</h3><p>{orders()}</p></Show>
      </div>
    </ModalDialog></Show>
  </>;
}
