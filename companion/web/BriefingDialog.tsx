import {createEffect,createSignal,Show} from 'solid-js';
import type {MissionBriefing} from '../shared/mission-briefing.ts';
import {ModalDialog} from './ModalDialog.tsx';

export function hasBriefing(briefing?:MissionBriefing){
  return !!(briefing?.description?.trim()||briefing?.briefing?.trim()||briefing?.orders?.trim());
}

export function BriefingDialog(props:{title:string;briefing?:MissionBriefing;close:()=>void}){
  const description=()=>props.briefing?.description?.trim();
  const briefing=()=>props.briefing?.briefing?.trim();
  const orders=()=>props.briefing?.orders?.trim();
  return <ModalDialog title={props.title} class="briefing-dialog" close={props.close}>
    <div class="briefing-text crt-screen">
      <Show when={description()}><p>{description()}</p></Show>
      <Show when={briefing()&&briefing()!==description()}><p>{briefing()}</p></Show>
      <Show when={orders()&&orders()!==description()&&orders()!==briefing()}><h3>Initial orders</h3><p>{orders()}</p></Show>
    </div>
  </ModalDialog>;
}

export function MissionTitle(props:{title:string;briefing?:MissionBriefing;onOpen?:()=>void}){
  const [open,setOpen]=createSignal(false);
  const available=()=>hasBriefing(props.briefing);
  createEffect(()=>{if(!available())setOpen(false);});
  const handleClick=()=>props.onOpen?props.onOpen():setOpen(true);
  return <>
    <Show when={available()} fallback={<h1 title={props.title}>{props.title}</h1>}>
      <h1><button type="button" class="title-button" title="View briefing" aria-haspopup="dialog" onClick={handleClick}>{props.title}</button></h1>
    </Show>
    <Show when={!props.onOpen&&open()}><BriefingDialog title={props.title} briefing={props.briefing} close={()=>setOpen(false)}/></Show>
  </>;
}
