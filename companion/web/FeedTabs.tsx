import {For,Show} from 'solid-js';
import {taskFeedColor} from '../shared/commander-colors.ts';
import {isSpecialtyRole,roleName,type TaskRole} from '../shared/settings.ts';
import {CommanderIcon} from './CommanderIcon.tsx';

export function FeedTabs(props:{threads:readonly string[];roleFor:(name:string)=>TaskRole|undefined;active:string;opposing?:boolean;onChoose:(name:string)=>void}){
  return <div class="feed-tabs section-tabs" role="group" aria-label="Commander feed">
    <button type="button" aria-pressed={!props.active} onClick={()=>props.onChoose('')}>All</button>
    <For each={props.threads}>{name=>{
      const specialty=()=>{const role=props.roleFor(name);return role&&isSpecialtyRole(role)?role:undefined;};
      const title=()=>{const role=specialty();return role?`${roleName[role]} Commander`:undefined;};
      return <button type="button" style={{'--task-ink':taskFeedColor(name,props.opposing)}}
        title={title()}
        aria-pressed={props.active===name} onClick={()=>props.onChoose(name)}>
        <Show when={specialty()}>{role=><CommanderIcon role={role()}/>}</Show>{name}
      </button>;
    }}</For>
  </div>;
}
