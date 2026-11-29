import {createUniqueId,Show} from 'solid-js';
import {HugeiconsIcon} from '@hugeicons/solid-js';
import {Delete02Icon,MoreHorizontalIcon} from '@hugeicons/core-free-icons';
import {SideIcon} from './SideIcon.tsx';

export function ReplayEntry(props:{title:string;created:number;player?:string;opponent?:string;deleting:boolean;onOpen:()=>void;onDelete:()=>void}){
  const menuId=createUniqueId();
  let menu!:HTMLDivElement;
  return <div class="replay-entry">
    <button class="entry" type="button" disabled={props.deleting} onClick={props.onOpen}>
      <span class="recording-title">{props.title}
        <Show when={props.player||props.opponent}><span class="recording-perspectives">
          <Show when={props.player}><SideIcon side="player" label="Player recording"/></Show>
          <Show when={props.opponent}><SideIcon side="opponent" label="Opponent recording"/></Show>
        </span></Show>
      </span><small>{new Date(props.created).toLocaleString()}</small>
    </button>
    <button class="icon-button replay-entry-actions" type="button" title="Recording actions" aria-label={`Actions for ${props.title}`}
      disabled={props.deleting} popovertarget={menuId}><HugeiconsIcon icon={MoreHorizontalIcon} aria-hidden="true"/></button>
    <div id={menuId} class="replay-menu" popover="auto" ref={menu}>
      <button type="button" onClick={()=>{menu.hidePopover();props.onDelete();}}><HugeiconsIcon icon={Delete02Icon} aria-hidden="true"/>Delete recording…</button>
    </div>
  </div>;
}
