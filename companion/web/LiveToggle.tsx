import {HugeiconsIcon} from '@hugeicons/solid-js';
import {ClapperboardIcon} from '@hugeicons/core-free-icons';
import {SideIcon} from './SideIcon.tsx';

const controls={player:'Player commanders',opponent:'Opponent commanders',cinematic:'Cinematic'};

export function LiveToggle(props:{control:keyof typeof controls;label?:string;pressed?:boolean;disabled?:boolean;onToggle:(pressed:boolean)=>void;title?:string}){
  return <button type="button" class="live-toggle" aria-pressed={props.pressed} disabled={props.disabled||props.pressed===undefined} title={props.title} onClick={()=>props.onToggle(!props.pressed)}>
    {props.control==='cinematic'?<HugeiconsIcon icon={ClapperboardIcon} aria-hidden="true"/>:<SideIcon side={props.control}/>}{props.label??controls[props.control]}{props.pressed===undefined?' · awaiting status':''}
  </button>;
}
