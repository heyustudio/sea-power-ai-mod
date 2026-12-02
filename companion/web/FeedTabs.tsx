import {For} from 'solid-js';

export function FeedTabs(props:{threads:readonly string[];active:string;colors:ReadonlyMap<string,string>;onChoose:(name:string)=>void}){
  return <div class="feed-tabs section-tabs" role="group" aria-label="Commander feed">
    <button type="button" aria-pressed={!props.active} onClick={()=>props.onChoose('')}>All</button>
    <For each={props.threads}>{name=><button type="button" style={{'--task-ink':props.colors.get(name)}}
      aria-pressed={props.active===name} onClick={()=>props.onChoose(name)}>{name}</button>}</For>
  </div>;
}
