import {For} from 'solid-js';
import {taskFeedColor} from '../shared/commander-colors.ts';

export function FeedTabs(props:{threads:readonly string[];active:string;opposing?:boolean;onChoose:(name:string)=>void}){
  return <div class="feed-tabs section-tabs" role="group" aria-label="Commander feed">
    <button type="button" aria-pressed={!props.active} onClick={()=>props.onChoose('')}>All</button>
    <For each={props.threads}>{name=><button type="button" style={{'--task-ink':taskFeedColor(name,props.opposing)}}
      aria-pressed={props.active===name} onClick={()=>props.onChoose(name)}>{name}</button>}</For>
  </div>;
}
