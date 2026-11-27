import {Clapperboard} from 'lucide-solid';
import {SideIcon} from './SideIcon.tsx';

const controls={player:'Player commanders',opponent:'Opponent commanders',cinematic:'Cinematic'};

export function LiveToggle(props:{control:keyof typeof controls;pressed:boolean;disabled?:boolean;onToggle:(pressed:boolean)=>void;title?:string}){
  return <button type="button" class="live-toggle" aria-pressed={props.pressed} disabled={props.disabled} title={props.title} onClick={()=>props.onToggle(!props.pressed)}>
    {props.control==='cinematic'?<Clapperboard aria-hidden="true"/>:<SideIcon side={props.control}/>}{controls[props.control]}
  </button>;
}
