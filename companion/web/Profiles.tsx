import {For,Show} from 'solid-js';
import {Check, CircleAlert, Flag, Users} from 'lucide-solid';
import type {Choice,Profile,Role,Settings} from '../shared/settings.ts';
import type {SaveStatus} from './profile-save.ts';

const roles=[{id:'theater',name:'Theater commander',description:'Sets mission priorities and assigns units.',icon:Flag},
  {id:'subagents',name:'Task commanders',description:'Carry out assignments and direct their units.',icon:Users}] as const;
const effortNames:Record<string,string>={xhigh:'Extra high',default:'Model default'};
const effortName=(effort:string)=>effortNames[effort]??effort.charAt(0).toUpperCase()+effort.slice(1);

export function Profiles(props:{settings?:Settings;choices:Choice[];loadError:boolean;status:SaveStatus;
  onChange:(role:Role,change:Partial<Profile>)=>void;onReload:()=>void;onRetry:()=>void}){
  return <section class="reference-page" aria-labelledby="profiles-title">
    <header class="reference-heading"><div><h1 id="profiles-title">Commander profiles</h1><p>Changes save automatically and apply when the next mission starts.</p></div>
      <Show when={props.settings}><div class="save-status" classList={{'save-error':props.status==='error'}}>
        <span role="status"><Show when={props.status==='saved'}><Check aria-hidden="true" size={15}/></Show><Show when={props.status==='error'}><CircleAlert aria-hidden="true" size={15}/></Show>
          {props.status==='saving'?'Saving…':props.status==='error'?'Changes not saved':'Saved'}</span>
        <Show when={props.status==='error'}><button type="button" onClick={props.onRetry}>Retry</button></Show>
      </div></Show>
    </header>
    <Show when={props.loadError}><p class="reference-empty" role="alert">Could not load profiles. <button type="button" onClick={props.onReload}>Try again</button></p></Show>
    <Show when={props.settings} fallback={<Show when={!props.loadError}><p class="reference-empty" role="status">Loading profiles…</p></Show>}>
      {settings=><><div class="profile-grid"><For each={roles}>{role=>{
        const current=()=>settings()[role.id],model=()=>props.choices.find(m=>m.id===current().model),Icon=role.icon;
        const change=(update:Partial<Profile>)=>props.onChange(role.id,update);
        return <section class="reference-card profile-card" aria-labelledby={`${role.id}-profile`}>
          <header><Icon aria-hidden="true" size={20}/><div><h2 id={`${role.id}-profile`}>{role.name}</h2><p>{role.description}</p></div></header>
          <div class="profile-fields">
            <label class="profile-model">Copilot model<select value={current().model} onChange={e=>change({model:e.currentTarget.value})}>
              <Show when={!model()}><option value={current().model}>{current().model} (unavailable)</option></Show>
              <For each={props.choices}>{m=><option value={m.id} selected={current().model===m.id}>{m.name}</option>}</For>
            </select></label>
            <label>Reasoning effort<select value={current().effort} disabled={!model()?.efforts.length} onChange={e=>change({effort:e.currentTarget.value})}>
              <For each={model()?.efforts}>{v=><option value={v} selected={current().effort===v}>{effortName(v)}</option>}</For>
            </select></label>
            <label>Review interval (sec)<input type="number" min="1" step="1" required value={current().reviewIntervalSeconds}
              onInput={e=>e.currentTarget.setCustomValidity('')} onChange={e=>{
                const input=e.currentTarget,seconds=input.valueAsNumber;
                if(!Number.isSafeInteger(seconds)||seconds<=0){input.setCustomValidity('Enter a whole number of seconds, at least 1.');input.reportValidity();return;}
                change({reviewIntervalSeconds:seconds});
              }}/></label>
          </div>
          <details class="profile-advanced"><summary>Advanced settings</summary>
            <label>Working context<select value={current().context} onChange={e=>change({context:e.currentTarget.value==='long'?'long':'standard'})}>
              <option value="standard">Standard</option><option value="long">Long</option>
            </select></label>
            <small>Copilot manages the context window{model()?.contextWindow?` (${model()!.contextWindow.toLocaleString()} tokens for this model)`:''}.</small>
          </details>
        </section>;
      }}</For></div><p class="reference-note">Review intervals use real time, not simulation time. Game events can trigger an earlier review.</p></>}
    </Show>
  </section>;
}
