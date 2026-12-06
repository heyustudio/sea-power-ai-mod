import {Show} from 'solid-js';
import {SideIcon} from './SideIcon.tsx';

export function SideTabs(props:{opposing:boolean;onChoose?:(opposing:boolean)=>void}){
  return <Show when={props.onChoose} fallback={<span class={`side-badge side-${props.opposing?'opponent':'player'}`}>
    <SideIcon side={props.opposing?'opponent':'player'}/>{props.opposing?'Opponent commander':'Player commander'}</span>}>
    <div class="side-tabs" role="group" aria-label="Commander side">
      <button type="button" aria-pressed={!props.opposing} onClick={()=>props.onChoose?.(false)}><SideIcon side="player"/>Player commander</button>
      <button type="button" aria-pressed={props.opposing} onClick={()=>props.onChoose?.(true)}><SideIcon side="opponent"/>Opponent commander</button>
    </div>
  </Show>;
}
