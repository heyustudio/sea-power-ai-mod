import {createResource,createSignal,For,Show} from 'solid-js';
import {assignedProfile,defaults,findProfile,presets,roleName,roles,sameSettings,sideName,sides,type CommanderSide,type Library,type NamedProfile,type Profile,type ProviderChoice,type Role,type Settings} from '../shared/settings.ts';
import {SideIcon} from './SideIcon.tsx';
import {ProvidersPanel} from './ProvidersPanel.tsx';
import {commanderRequest} from './commander-request.ts';

const interval=(s:number)=>s%60===0?`${s/60} min`:`${s} sec`;
type Assignments={library:Library;current:Partial<Record<CommanderSide,Settings>>;warning?:string};
function RoleSummary(props:{settings:Settings;providers:ProviderChoice[]}){
  return <dl class="team-summary"><For each={roles}>{role=>{
    const p=()=>props.settings[role],provider=()=>props.providers.find(v=>v.id===p().provider);
    const status=()=>!provider()?.models.some(m=>m.id===p().model)?'Model unavailable':!provider()?.configured?'Configure provider':'';
    return <><dt>{roleName[role]}</dt><dd>{provider()?.name??p().provider} / {p().model} · {interval(p().reviewIntervalSeconds)}
      <Show when={status()}><small class="inline-error">{status()}</small></Show></dd></>;
  }}</For></dl>;
}
function RoleFields(props:{role:Role;value:Profile;providers:ProviderChoice[];change:(p:Partial<Profile>)=>void}){
  const provider=()=>props.providers.find(p=>p.id===props.value.provider),model=()=>provider()?.models.find(m=>m.id===props.value.model);
  function select(providerId:string,modelId:string){
    const choice=props.providers.find(p=>p.id===providerId)?.models.find(m=>m.id===modelId);
    props.change({provider:providerId,model:modelId,effort:choice?.efforts.includes(props.value.effort)?props.value.effort:'default'});
  }
  return <section class="profile-card"><h3>{roleName[props.role]} {props.role==='theater'?'commander':'commanders'}</h3><div class="profile-fields">
    <label>Provider<select onChange={e=>{const id=e.currentTarget.value;select(id,props.providers.find(p=>p.id===id)?.models[0]?.id??'');}}>
      <Show when={!provider()}><option selected>{props.value.provider}</option></Show><For each={props.providers}>{p=><option value={p.id} selected={p.id===props.value.provider}>{p.name}{p.configured?' · Configured':''}</option>}</For></select></label>
    <label>Model<select required onChange={e=>select(props.value.provider,e.currentTarget.value)}><Show when={!model()}><option value={props.value.model} selected>{props.value.model?`${props.value.model} (unavailable)`:'No models available'}</option></Show>
      <For each={provider()?.models}>{m=><option value={m.id} selected={props.value.model===m.id}>{m.name}</option>}</For></select></label>
    <label>Review interval (sec)<input type="number" min="1" step="1" required value={props.value.reviewIntervalSeconds||''} onInput={e=>props.change({reviewIntervalSeconds:e.currentTarget.valueAsNumber})}/></label>
    <label>Additional instructions<textarea rows={3} maxLength={4000} value={props.value.instructions} placeholder="Optional, for this role only" onInput={e=>props.change({instructions:e.currentTarget.value})}/></label>
    <details><summary>Advanced</summary><div class="profile-fields"><label>Reasoning effort<select onChange={e=>props.change({effort:e.currentTarget.value})}>
      <Show when={!model()?.efforts.includes(props.value.effort)}><option selected>{props.value.effort} (unavailable)</option></Show><For each={model()?.efforts}>{v=><option value={v} selected={props.value.effort===v}>{v==='default'?'Model default':v}</option>}</For></select></label>
      <label>Working context<select onChange={e=>props.change({context:e.currentTarget.value==='long'?'long':'standard'})}><option selected={props.value.context==='standard'} value="standard">Standard</option><option selected={props.value.context==='long'} value="long">Long</option></select></label>
      <Show when={model()?.contextWindow}>{n=><small>Model window: {n().toLocaleString()} tokens</small>}</Show></div></details>
  </div></section>;
}
export function CommandersPage(props:{sessions:string}){
  const [teams,{mutate,refetch}]=createResource(()=>props.sessions,()=>commanderRequest<Assignments>('commanders'));
  const [providers,{refetch:reloadProviders}]=createResource(()=>commanderRequest<ProviderChoice[]>('providers'));
  const [manage,setManage]=createSignal(false),[draft,setDraft]=createSignal<NamedProfile>(),[base,setBase]=createSignal<NamedProfile>();
  const [revision,setRevision]=createSignal(0),[busy,setBusy]=createSignal(false),[message,setMessage]=createSignal('');
  const data=()=>teams.error?undefined:teams(),catalog=()=>!providers.error&&providers()||[];
  const dirty=()=>JSON.stringify(draft())!==JSON.stringify(base());
  const preset=()=>presets.some(p=>p.id===draft()?.id);
  function edit(p?:NamedProfile){
    if(dirty()&&!window.confirm('Discard unsaved profile edits?'))return;
    const form=p??{id:crypto.randomUUID(),name:'',settings:structuredClone(defaults)};
    setDraft(structuredClone(form));setBase(p?structuredClone(p):undefined);setRevision(data()?.library.revision??0);setMessage('');
  }
  function change(role:Role,value:Partial<Profile>){setDraft(p=>p&&({...p,settings:{...p.settings,[role]:{...p.settings[role],...value}}}));}
  async function save(copy:boolean){
    const form=draft(),state=data();if(!form||!state)return;
    let profile={...form,name:form.name.trim()};
    if(copy){
      let name=profile.name,n=0;const names=[...presets,...state.library.profiles].map(p=>p.name.toLowerCase());
      while(names.includes(name.toLowerCase())){n++;name=`${profile.name} (copy${n===1?'':` ${n}`})`;}
      profile={...profile,id:crypto.randomUUID(),name};
    }
    setBusy(true);setMessage('');
    try{const library=await commanderRequest<Library>('commanders',{revision:revision(),profile});mutate(v=>({...v??state,library,warning:undefined}));
      const saved=findProfile(library,profile.id)!;setDraft(structuredClone(saved));setBase(saved);setRevision(library.revision);setMessage(`Saved ${saved.name}.`);
    }catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  async function assign(side:CommanderSide){
    const p=base(),state=data();if(!p||!state)return;setBusy(true);setMessage('');
    try{const library=await commanderRequest<Library>('commanders',{revision:revision(),id:p.id,side});mutate(v=>({...v??state,library,warning:undefined}));setRevision(library.revision);setMessage(`${p.name} assigned to ${sideName[side]} for the next mission.`);}
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  async function reload(){if(dirty()&&!window.confirm('Discard unsaved edits and reload the library?'))return;setDraft();setBase();setMessage('');await Promise.all([refetch(),reloadProviders()]);}
  return <section class="reference-page" aria-labelledby="commanders-heading"><header class="reference-heading"><h1 id="commanders-heading">Commanders</h1><div class="commander-actions">
    <button onClick={()=>void reload()} disabled={busy()}>Reload</button><button aria-expanded={manage()} onClick={()=>setManage(!manage())}>Manage providers…</button></div></header>
    <Show when={manage()&&!providers.error&&providers()}><ProvidersPanel providers={catalog()} reload={async()=>reloadProviders()}/></Show>
    <Show when={teams.error||providers.error}><p role="alert">Could not load commanders. Use Reload to try again.</p></Show>
    <Show when={data()?.warning}>{w=><p role="alert">{w()}</p>}</Show>
    <Show when={data()&&!providers.error&&providers()} fallback={<Show when={!teams.error&&!providers.error}><p>Loading commanders…</p></Show>}>
      <h2>Next mission</h2><div class="profile-grid"><For each={sides}>{side=>{
        const assigned=()=>assignedProfile(data()!.library,side),frozen=()=>data()!.current[side];
        return <section class={`profile-side side-${side}`}><h2><SideIcon side={side}/>{sideName[side]} commanders</h2><strong>{assigned().name}</strong>
          <RoleSummary settings={assigned().settings} providers={catalog()}/><button disabled={busy()} onClick={()=>edit(assigned())}>View profile</button>
          <Show when={frozen()&&!sameSettings(frozen()!,assigned().settings)}><details open><summary>Current mission · frozen settings</summary><RoleSummary settings={frozen()!} providers={catalog()}/>
            <For each={roles}>{r=><small class="frozen-policy">{roleName[r]}: {frozen()![r].effort} effort · {frozen()![r].context} context · {frozen()![r].instructions||'No additional instructions'}</small>}</For></details></Show>
        </section>;
      }}</For></div>
      <section class="commander-panel"><h2>Profile library</h2><div class="commander-actions"><label>Load profile <select disabled={busy()} value={base()?.id??''} onChange={e=>{const el=e.currentTarget;const p=findProfile(data()!.library,el.value);if(p)edit(p);el.value=base()?.id??'';}}>
        <option value="" selected={!base()}>Choose a profile…</option><optgroup label="Presets"><For each={presets}>{p=><option value={p.id} selected={base()?.id===p.id}>{p.name}</option>}</For></optgroup>
        <optgroup label="My profiles"><For each={data()!.library.profiles}>{p=><option value={p.id} selected={base()?.id===p.id}>{p.name}</option>}</For></optgroup></select></label>
        <button disabled={busy()} onClick={()=>edit()}>New profile…</button></div>
      <Show when={draft()}>{p=><form onSubmit={e=>{e.preventDefault();void save(preset()||(e.submitter as HTMLButtonElement)?.value==='copy');}}><fieldset disabled={busy()}>
        <div class="profile-fields"><label>Profile name<input required maxLength={80} value={p().name} onInput={e=>setDraft({...p(),name:e.currentTarget.value})}/></label></div>
        <Show when={preset()}><p class="reference-note">Built-in preset. Save a copy to keep your changes.</p></Show>
        <Show when={base()&&sides.every(s=>data()!.library.assigned[s]===base()!.id)&&!preset()}><p>Both sides use this profile. Saving updates both next-mission assignments.</p></Show>
        <div class="profile-grid"><For each={roles}>{r=><RoleFields role={r} value={p().settings[r]} providers={catalog()} change={v=>change(r,v)}/>}</For></div>
        <p class="reference-note">Review intervals use real time. Game events can trigger an earlier review.</p><div class="commander-actions">
          <Show when={!preset()}><button class="primary" type="submit" disabled={!dirty()}>Save profile</button></Show><Show when={base()}><button type="submit" value="copy">Save as copy</button></Show>
          <For each={sides}>{s=><button type="button" disabled={!base()||dirty()||data()!.library.assigned[s]===p().id} onClick={()=>void assign(s)}>Use for {sideName[s]}</button>}</For></div>
      </fieldset></form>}</Show><p role="status">{message()}</p></section>
    </Show></section>;
}
