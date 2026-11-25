import {createMemo,createResource,createSignal,For,Show,type JSX} from 'solid-js';
import type {Scenario,ScenarioBriefing,ScenarioLaunchState} from '../shared/scenarios.ts';

async function get<T>(path:string):Promise<T>{const r=await fetch(path);if(!r.ok)throw Error('Request failed');return r.json();}
const scenarioKey='sea-power.scenario';
export function LiveSetup(props:{options:JSX.Element;canLaunch:boolean;busy:boolean;inGame:boolean;launch?:ScenarioLaunchState;feedback?:{text:string;error?:boolean};onLive?:()=>void;onLaunch:(scenario?:string,opponent?:boolean)=>void}){
  const [opponent,setOpponent]=createSignal(false);
  const querySuffix=()=>opponent()?'?opponent=1':'';
  const [catalog,{refetch}]=createResource(()=>'/api/scenarios'+querySuffix(),path=>get<Scenario[]>(path));
  let remembered='';try{remembered=localStorage.getItem(scenarioKey)??'';}catch{/* Optional preference. */}
  const [choice,choose]=createSignal(remembered),[query,search]=createSignal('');
  const groups=createMemo(()=>{
    if(catalog.error)return [];
    const q=query().trim().toLowerCase(),out=new Map<string,Scenario[]>();
    for(const s of catalog()??[]){if(q&&!`${s.title} ${s.group}`.toLowerCase().includes(q))continue;const group=out.get(s.group)??[];group.push(s);out.set(s.group,group);}
    return [...out];
  });
  const selected=()=>catalog.loading?undefined:groups().flatMap(([,rows])=>rows).find(s=>s.id===choice());
  const [brief,{refetch:retryBrief}]=createResource(()=>{const id=selected()?.id;return id&&`/api/scenarios/${id}${querySuffix()}`;},path=>get<ScenarioBriefing>(path));
  const fullBriefing=()=>!brief.error&&brief()?.id===selected()?.id?(brief()?.briefing||selected()?.description||'').replace(/\r\n?/g,'\n').replace(/[\t ]*\n(?:[\t ]*\n)+/g,'\n').trim():'';
  let briefingDialog!:HTMLDialogElement;
  function select(id:string){choose(id);try{localStorage.setItem(scenarioKey,id);}catch{/* Apply for this page. */}}
  const pending=()=>props.launch?.phase==='starting'||props.launch?.phase==='loading';
  return <section class="live-setup scroll" aria-labelledby="setup-title">
    <header class="setup-heading"><span class="setup-eyebrow">Live · Mission setup</span><Show when={props.onLive}><button class="setup-return" type="button" onClick={()=>props.onLive?.()}>Return to live feed</button></Show><h1 id="setup-title">Choose a scenario</h1><p>Read the briefing and choose which sides the AI commands before launching Sea Power.</p></header>
    <div class="setup-grid">
      <section class="setup-card scenario-picker" aria-label="Installed scenarios">
        <label class="live-option"><span><strong>AI opposing side</strong><small>Show scenarios with prepared opposing orders.</small></span>
          <input type="checkbox" role="switch" checked={opponent()} disabled={props.busy||pending()} onChange={e=>setOpponent(e.currentTarget.checked)}/></label>
        <label for="scenario-search">Find a stock scenario</label><input id="scenario-search" type="search" value={query()} onInput={e=>search(e.currentTarget.value)} placeholder="Search by name or group" disabled={pending()}/>
        <Show when={catalog.loading}><p class="muted" role="status">Reading installed scenarios…</p></Show>
        <Show when={catalog.error}><p class="inline-error">Could not read the scenario list.</p><button type="button" onClick={()=>void refetch()}>Retry</button></Show>
        <Show when={!catalog.loading&&!catalog.error}><label for="scenario-select">Scenario</label><select id="scenario-select" value={selected()?.id??''} onChange={e=>select(e.currentTarget.value)} disabled={pending()||!groups().length}>
          <option value="" disabled selected={!selected()}>Choose a scenario…</option>
          <For each={groups()}>{([name,items])=><optgroup label={name}><For each={items}>{s=><option value={s.id} selected={selected()?.id===s.id}>{s.title}</option>}</For></optgroup>}</For>
        </select><Show when={!groups().length}><p class="muted">{query()?'No matching scenarios.':opponent()?'No installed scenarios match the prepared opposing orders.':'No stock scenarios found in the configured Sea Power installation.'}</p></Show></Show>
      </section>
      <section class="setup-card setup-brief" aria-labelledby="preview-title">
        <span class="setup-eyebrow">Mission briefing</span><h2 id="preview-title">{selected()?.title??'Select a scenario'}</h2>
        <Show when={selected()} fallback={<p class="muted">The selected scenario’s introduction and briefing will appear here.</p>}>
          <Show when={selected()?.description}><p class="mission-description">{selected()?.description}</p></Show>
          <Show when={opponent()}><p class="muted">The opposing commander gets its own orders. Disable the player commander below to command your side yourself.</p></Show>
          <Show when={brief.loading}><p role="status">Loading briefing…</p></Show>
          <Show when={brief.error}><p class="inline-error">Could not read the briefing.</p><button type="button" onClick={()=>void retryBrief()}>Retry</button></Show>
          <Show when={!brief.loading&&fullBriefing()}><button type="button" class="learn-more" onClick={()=>briefingDialog.showModal()}>Learn more</button></Show>
        </Show>
      </section>
    </div>
    <dialog ref={briefingDialog} class="briefing-dialog" aria-labelledby="briefing-title"><header><div><span class="setup-eyebrow">Mission briefing</span><h2 id="briefing-title">{selected()?.title}</h2></div><form method="dialog"><button type="submit" autofocus>Close</button></form></header>
      <div class="briefing-text">{fullBriefing()}</div>
    </dialog>
    <section class="setup-card setup-controls" aria-label="Launch options">{props.options}
      <div class="setup-actions"><button type="button" class="primary" disabled={!selected()||!props.canLaunch||props.busy||pending()} onClick={()=>props.onLaunch(selected()?.id,opponent())}>Launch selected scenario</button>
        <button type="button" disabled={!props.canLaunch||props.busy||pending()} onClick={()=>props.onLaunch()}>Open game menu</button></div>
      <Show when={props.inGame&&!pending()}><p>To switch missions without closing Sea Power, exit and start the next scenario in the game. The companion reconnects automatically.</p></Show>
      <Show when={pending()}><p role="status">{props.launch?.phase==='loading'?'Loading':'Starting Sea Power for'}: {props.launch?.title}</p></Show>
      <Show when={props.feedback?.text||props.launch?.error}><p classList={{'inline-error':props.feedback?.error||!!props.launch?.error}} role={props.feedback?.error||props.launch?.error?'alert':'status'}>{props.feedback?.text||props.launch?.error}</p></Show>
    </section>
  </section>;
}
