import {createUniqueId} from 'solid-js';
import {HugeiconsIcon} from '@hugeicons/solid-js';
import {MoreHorizontalIcon, InformationCircleIcon, LocateFixedIcon, Attachment01Icon} from '@hugeicons/core-free-icons';
import {IconButton} from './IconButton.tsx';

export function ReplayMenu(props:{hasBriefing:boolean;onViewBriefing:()=>void;canLocate:boolean;onLocate:()=>void;canAttach:boolean;onAttach:()=>void}){
  const menuId=createUniqueId();
  let menu!:HTMLDivElement;
  const act=(action:()=>void)=>{menu.hidePopover();action();};
  return <>
    <IconButton label="Replay actions" popoverTarget={menuId}><HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true"/></IconButton>
    <div id={menuId} class="replay-menu" popover="auto" ref={menu}>
      <button type="button" disabled={!props.hasBriefing} aria-haspopup="dialog"
        onClick={()=>act(props.onViewBriefing)}><HugeiconsIcon icon={InformationCircleIcon} aria-hidden="true"/>View briefing</button>
      <button type="button" disabled={!props.canLocate} onClick={()=>act(props.onLocate)}><HugeiconsIcon icon={LocateFixedIcon} aria-hidden="true"/>Go to playhead</button>
      <button type="button" disabled={!props.canAttach} onClick={()=>act(props.onAttach)}><HugeiconsIcon icon={Attachment01Icon} aria-hidden="true"/>Attach Tacview…</button>
    </div>
  </>;
}
