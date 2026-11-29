import {HugeiconsIcon} from '@hugeicons/solid-js';
import {ClapperboardIcon,FloppyDiskIcon} from '@hugeicons/core-free-icons';
import {SideIcon} from './SideIcon.tsx';

const controls={player:'Player commanders',opponent:'Opponent commanders',cinematic:'Cinematic',snapshots:'Save snapshots'};

export function LiveToggle(props:{control:keyof typeof controls;label?:string;pressed?:boolean;disabled?:boolean;onToggle:(pressed:boolean)=>void;title?:string}){
  const icon=()=>props.control==='cinematic'?<HugeiconsIcon icon={ClapperboardIcon} aria-hidden="true"/>
    :props.control==='snapshots'?<HugeiconsIcon icon={FloppyDiskIcon} aria-hidden="true"/>:<SideIcon side={props.control}/>;
  return <button type="button" class="live-toggle" aria-pressed={props.pressed} disabled={props.disabled||props.pressed===undefined} title={props.title} onClick={()=>props.onToggle(!props.pressed)}>
    {icon()}{props.label??controls[props.control]}{props.pressed===undefined?' · awaiting status':''}
  </button>;
}
