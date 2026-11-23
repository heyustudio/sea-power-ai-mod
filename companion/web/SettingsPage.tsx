import {For,Show} from 'solid-js';
import type {Choice,Profile,Role,Settings} from '../shared/settings.ts';
import type {SaveStatus} from './profile-save.ts';

const roles=[{id:'theater',name:'Theater commander'},{id:'subagents',name:'Task commanders'}] as const;
const effortNames:Record<string,string>={xhigh:'Extra high',default:'Model default'};
const effortName=(effort:string)=>effortNames[effort]??effort.charAt(0).toUpperCase()+effort.slice(1);
export const defaultAccent='#94c6e8';
const accents=[['Signal red','#eb8883'],['Amber','#edbf79'],['Phosphor','#9ed7a8'],['Ice blue (default)',defaultAccent],['Lavender','#c0aae4']] as const;

export function SettingsPage(props:{accent:string;onAccent:(color:string)=>void;settings?:Settings;choices:Choice[];loadError:boolean;status:SaveStatus;
  onChange:(role:Role,change:Partial<Profile>)=>void;onReload:()=>void;onRetry:()=>void}){
  return <section class="reference-page" aria-labelledby="settings-title">
    <header class="reference-heading"><h1 id="settings-title">Settings</h1></header>
    <div class="accent-field" role="group" aria-labelledby="accent-label"><span id="accent-label">Accent color</span>
      <div class="accent-options"><For each={accents}>{([name,color])=><label class="swatch" title={name} style={{'--swatch':color}}>
        <input type="radio" name="accent" aria-label={name} checked={props.accent===color} onChange={()=>props.onAccent(color)}/>
      </label>}</For>
      <label class="custom-accent" classList={{chosen:!accents.some(([,c])=>c===props.accent)}} title="Choose a custom accent color">Custom…<input type="color" aria-label="Custom accent color" value={props.accent} onInput={e=>props.onAccent(e.currentTarget.value)}/></label>
      </div></div>
    <div class="profile-note"><p>Commander changes apply next mission.</p>
      <Show when={props.settings}><div class="save-status" classList={{'save-error':props.status==='error'}}>
        <span role="status">{props.status==='saving'?'Saving…':props.status==='error'?'Changes not saved':'Saved'}</span>
        <Show when={props.status==='error'}><button type="button" onClick={props.onRetry}>Retry</button></Show>
      </div></Show>
    </div>
    <Show when={props.loadError}><p class="reference-empty" role="alert">Could not load profiles. <button type="button" onClick={props.onReload}>Try again</button></p></Show>
    <Show when={props.settings} fallback={<Show when={!props.loadError}><p class="reference-empty" role="status">Loading profiles…</p></Show>}>
      {settings=><><div class="profile-grid"><For each={roles}>{role=>{
        const current=()=>settings()[role.id],model=()=>props.choices.find(m=>m.id===current().model);
        const change=(update:Partial<Profile>)=>props.onChange(role.id,update);
        return <section class="profile-card" aria-labelledby={`${role.id}-profile`}>
          <h2 id={`${role.id}-profile`}>{role.name}</h2>
          <div class="profile-fields">
            <label>Copilot model<select value={current().model} onChange={e=>change({model:e.currentTarget.value})}>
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
            <label>Working context<select aria-describedby={`${role.id}-context-note`} value={current().context} onChange={e=>change({context:e.currentTarget.value==='long'?'long':'standard'})}>
              <option value="standard">Standard</option><option value="long">Long</option>
            </select></label>
          </div>
          <small id={`${role.id}-context-note`}>Copilot-managed context{model()?.contextWindow?` · ${model()!.contextWindow.toLocaleString()} tokens`:''}</small>
        </section>;
      }}</For></div><p class="reference-note">Review intervals use real time. Game events can trigger an earlier review.</p></>}
    </Show>
  </section>;
}
