import {createResource,createSignal,For,onCleanup,onMount,Show,type JSX} from 'solid-js';
import {HugeiconsIcon} from '@hugeicons/solid-js';
import {ArrowRight01Icon, LibraryIcon, PlugIcon, PlusSignIcon, Cancel01Icon} from '@hugeicons/core-free-icons';
import {activeRoles,assignedProfile,defaults,findProfile,presets,roleName,roles,sameSettings,sideName,sides,type CommanderSide,type Library,type MatchSettings,type NamedProfile,type Profile,type ProviderChoice,type Role} from '../shared/settings.ts';
import {liteTheaterPolicy} from '../shared/lite-policy.ts';
import {SideIcon} from './SideIcon.tsx';
import {LiveToggle} from './LiveToggle.tsx';
import {ProvidersPanel} from './ProvidersPanel.tsx';
import {ProviderBrand} from './ProviderBrand.tsx';
import {commanderRequest} from './commander-request.ts';

type Assignments={library:Library;current:Partial<Record<CommanderSide,MatchSettings>>;warning?:string};
const interval=(s:number)=>s%60===0?`${s/60} min`:`${s} sec`;

function RoleSummary(props:{settings:MatchSettings;providers:ProviderChoice[]}){
  return <dl class="role-summary"><For each={activeRoles(props.settings)}>{role=>{
    const profile=()=>props.settings[role];
    const provider=()=>props.providers.find(p=>p.id===profile().provider);
    const model=()=>provider()?.models.find(m=>m.id===profile().model);
    return <div><dt>{roleName[role]}</dt><dd><strong>{model()?.name??profile().model}</strong>
      <small class="provider-identity"><ProviderBrand id={profile().provider}/>{provider()?.name??profile().provider}</small>
      <Show when={!model()||!provider()?.configured}><small class="inline-error">{!model()?'Model unavailable':'Configure provider'}</small></Show>
    </dd><dd class="cadence">Updates every {interval(profile().reviewIntervalSeconds)}</dd></div>;
  }}</For></dl>;
}

function Dialog(props:{title:string;close:()=>void;children:JSX.Element}){
  let el!:HTMLDialogElement;const titleId=crypto.randomUUID();
  onMount(()=>{el.showModal();onCleanup(()=>el.close());});
  return <dialog class="commander-dialog" ref={el} aria-labelledby={titleId} onCancel={e=>{e.preventDefault();props.close();}}>
    <header><h2 id={titleId}>{props.title}</h2><button class="icon-button" aria-label="Close dialog" onClick={props.close}><HugeiconsIcon icon={Cancel01Icon} aria-hidden="true" size={18}/></button></header>
    {props.children}
  </dialog>;
}

function RoleFields(props:{role:Role;value:Profile;providers:ProviderChoice[];change:(p:Partial<Profile>)=>void;addProviders:()=>void}){
  const provider=()=>props.providers.find(p=>p.id===props.value.provider),model=()=>provider()?.models.find(m=>m.id===props.value.model);
  function select(providerId:string,modelId:string){
    const choice=props.providers.find(p=>p.id===providerId)?.models.find(m=>m.id===modelId);
    props.change({provider:providerId,model:modelId,effort:choice?.efforts.includes(props.value.effort)?props.value.effort:'default'});
  }
  return <section class="profile-role" aria-labelledby={`profile-role-${props.role}`}>
    <h3 id={`profile-role-${props.role}`}>{roleName[props.role]}</h3>
    <div class="role-columns"><div class="profile-fields">
    <label>Provider<span class="provider-control"><ProviderBrand id={props.value.provider}/><select onChange={e=>{
      const field=e.currentTarget,id=field.value;
      if(id===''){field.value=props.value.provider;field.focus();props.addProviders();return;}
      select(id,props.providers.find(p=>p.id===id)?.models[0]?.id??'');
    }}>
      <Show when={!provider()?.configured}><option value={props.value.provider} disabled hidden selected>{provider()?.name??props.value.provider} (not configured)</option></Show>
      <For each={props.providers.filter(p=>p.configured)}>{p=><option value={p.id} selected={p.id===props.value.provider}><ProviderBrand id={p.id}/>{p.name}</option>}</For>
      <option value="">Add providers…</option></select></span></label>
    <label>Model<select required onChange={e=>select(props.value.provider,e.currentTarget.value)}><Show when={!model()}><option value={props.value.model} selected>{props.value.model?`${props.value.model} (unavailable)`:'No models available'}</option></Show>
      <For each={provider()?.models}>{m=><option value={m.id} selected={props.value.model===m.id}>{m.name}</option>}</For></select></label>
    <label>Review interval (sec)<input type="number" min="1" step="1" required title="Real time between routine reviews" value={props.value.reviewIntervalSeconds||''} onInput={e=>props.change({reviewIntervalSeconds:e.currentTarget.valueAsNumber})}/></label>
    <label>Reasoning effort<select onChange={e=>props.change({effort:e.currentTarget.value})}>
      <Show when={!model()?.efforts.includes(props.value.effort)}><option value={props.value.effort} selected>{props.value.effort} (unavailable)</option></Show><For each={model()?.efforts}>{v=><option value={v} selected={props.value.effort===v}>{v==='default'?'Model default':v}</option>}</For></select></label>
    <label>Working context<select onChange={e=>props.change({context:e.currentTarget.value==='long'?'long':'standard'})}><option selected={props.value.context==='standard'} value="standard">Standard</option><option selected={props.value.context==='long'} value="long">Long</option></select></label>
    </div><textarea class="role-instructions" aria-label={`${roleName[props.role]} additional instructions`} placeholder="Additional instructions" rows={4} maxLength={4000} value={props.value.instructions} onInput={e=>props.change({instructions:e.currentTarget.value})}/></div>
  </section>;
}

function ProfilePicker(props:{library:Library;providers:ProviderChoice[];reloadProviders:()=>Promise<unknown>;side?:CommanderSide;update:(library:Library)=>void;assigned:(message:string)=>void;onDismiss:()=>void}){
  const initial=props.side?assignedProfile(props.library,props.side):presets[0];
  const [base,setBase]=createSignal<NamedProfile|undefined>(initial),[draft,setDraft]=createSignal(structuredClone(initial));
  const [revision,setRevision]=createSignal(props.library.revision);
  const [busy,setBusy]=createSignal(false),[message,setMessage]=createSignal('');
  const [targets,setTargets]=createSignal<CommanderSide[]>(props.side?[props.side]:[]);
  const liteOnly=()=>(targets().length?targets():sides).every(s=>props.library.lite?.[s]);
  const [addingProviders,setAddingProviders]=createSignal(false);
  let nameInput!:HTMLInputElement;
  const preset=()=>presets.some(p=>p.id===draft().id);
  const dirty=()=>{const p=base();return !p||p.name!==draft().name||!sameSettings(p.settings,draft().settings);};
  const canLeave=()=>!busy()&&(!dirty()||window.confirm('Discard unsaved profile edits?'));
  function load(p:NamedProfile,saved:boolean){
    setBase(saved?p:undefined);setDraft(structuredClone(p));setRevision(props.library.revision);setMessage('');
  }
  function select(p:NamedProfile){if(p.id!==draft().id&&canLeave())load(p,true);}
  function availableName(stem:string,suffix:string){
    const used=new Set([...presets,...props.library.profiles].map(p=>p.name.toLowerCase()));
    let n=1,tail=suffix;
    while(used.has((stem.slice(0,80-tail.length)+tail).toLowerCase()))tail=`${suffix} ${++n}`;
    return stem.slice(0,80-tail.length)+tail;
  }
  function create(){
    if(!canLeave())return;
    load({id:crypto.randomUUID(),name:availableName('Untitled',''),settings:defaults},false);nameInput.focus();nameInput.select();
  }
  function change(role:Role,update:Partial<Profile>){setDraft(p=>({...p,settings:{...p.settings,[role]:{...p.settings[role],...update}}}));setMessage('');}
  async function save(copy:boolean,apply=false){
    if(busy())return;
    const editing=dirty()||!apply;
    const selected=apply?targets():[];
    const changingSides=selected.filter(s=>props.library.assigned[s]!==draft().id);
    if(!editing&&!changingSides.length){props.onDismiss();return;}
    let p={...draft(),name:draft().name.trim()};
    if(!p.name){setMessage('Enter a profile name.');nameInput.focus();return;}
    const invalid=roles.find(r=>!p.settings[r].model||!Number.isSafeInteger(p.settings[r].reviewIntervalSeconds)||p.settings[r].reviewIntervalSeconds<=0);
    if(invalid){setMessage(`Check the ${roleName[invalid]} model and review interval.`);return;}
    if(copy&&editing){const taken=[...presets,...props.library.profiles].some(v=>v.name.toLowerCase()===p.name.toLowerCase());p={...p,id:crypto.randomUUID(),name:taken?availableName(p.name,' copy'):p.name};}
    setBusy(true);setMessage('');
    try{
      const library=await commanderRequest<Library>('commanders',{revision:revision(),...(editing?{profile:p}:{id:p.id}),sides:selected});
      props.update(library);
      if(apply){props.assigned(selected.length?`${p.name} assigned to ${selected.map(s=>sideName[s]).join(' and ')} for the next mission.`:`Saved ${p.name}.`);return;}
      load(findProfile(library,p.id)!,true);setMessage(`Saved ${p.name}.`);
    }
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  async function remove(){
    const saved=base();if(!saved||preset()||busy())return;
    const affected=sides.filter(s=>props.library.assigned[s]===saved.id).map(s=>sideName[s]);
    const detail=affected.length?` ${affected.join(' and ')} will use Balanced next mission.`:'';
    if(!window.confirm(`Delete “${saved.name}”?${detail}`))return;
    setBusy(true);setMessage('');
    try{const library=await commanderRequest<Library>('commanders',{revision:revision(),deleteId:saved.id});props.update(library);load(presets[0],true);setMessage(`Deleted ${saved.name}.`);}
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  function item(p:NamedProfile){return <button type="button" aria-pressed={draft().id===p.id} disabled={busy()} onClick={()=>select(p)}>{p.name}</button>;}
  return <Dialog title="Commander Profiles" close={()=>{if(canLeave())props.onDismiss();}}>
    <div class="profile-picker"><nav aria-label="Profiles" class="profile-index"><h3>Presets</h3><For each={presets}>{item}</For>
      <Show when={props.library.profiles.length||!base()}><h3>My profiles</h3></Show><For each={props.library.profiles}>{item}</For>
      <Show when={!base()}><button type="button" aria-pressed="true" onClick={()=>nameInput.focus()}>{draft().name||'Untitled'}</button></Show>
      <button type="button" class="new-profile label-button" disabled={busy()} onClick={create}><HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" size={15}/>New profile</button>
    </nav><form id="commander-profile-form" onSubmit={e=>{e.preventDefault();const action=(e.submitter as HTMLButtonElement)?.value;void save(preset()||action==='copy',action==='apply');}}><fieldset disabled={busy()}>
      <header class="profile-editor-heading"><input class="profile-name" aria-label="Profile name" ref={nameInput} required maxLength={80} value={draft().name} onInput={e=>{setDraft({...draft(),name:e.currentTarget.value});setMessage('');}}/>
        <div class="commander-actions"><Show when={base()&&!preset()}><button type="button" onClick={()=>void remove()}>Delete</button><button type="submit" value="copy">Save as copy</button></Show><button type="submit" disabled={!preset()&&!dirty()}>{preset()?'Save as copy':'Save profile'}</button></div>
      </header>
      <Show when={dirty()&&!preset()&&base()&&sides.every(s=>props.library.assigned[s]===draft().id)}><small>Both sides use this profile. Save a copy to change just one.</small></Show>
      <For each={roles}>{r=><Show when={r==='theater'||!liteOnly()} fallback={<p>Task commander disabled in Lite mode. Its profile settings are kept.</p>}><RoleFields role={r} value={draft().settings[r]} providers={props.providers} change={update=>change(r,update)} addProviders={()=>setAddingProviders(true)}/></Show>}</For>
    </fieldset></form></div>
    <footer class="profile-footer"><Show when={message()}><span role="status">{message()}</span></Show>
      <div class="live-toggles" role="group" aria-label="Apply profile to"><For each={sides}>{s=><LiveToggle control={s} label={`Use for ${s}`} pressed={targets().includes(s)} disabled={busy()}
        onToggle={pressed=>setTargets(current=>pressed?[...current,s]:current.filter(side=>side!==s))}/>}</For></div>
      <button class="primary apply-profile" form="commander-profile-form" type="submit" value="apply" disabled={busy()}>Apply</button>
    </footer>
    <Show when={addingProviders()}><Dialog title="Add providers" close={()=>setAddingProviders(false)}><ProvidersPanel providers={props.providers} reload={props.reloadProviders}/></Dialog></Show>
  </Dialog>;
}

export function CommandersPage(props:{sessions:string}){
  const [teams,{mutate,refetch}]=createResource(()=>props.sessions,()=>commanderRequest<Assignments>('commanders'));
  const [providers,{refetch:reloadProviders}]=createResource(()=>commanderRequest<ProviderChoice[]>('providers'));
  const [panel,setPanel]=createSignal<CommanderSide|'library'|'providers'|'endpoint'>(),[message,setMessage]=createSignal(''),[saving,setSaving]=createSignal(false);
  const state=()=>teams.error?undefined:teams(),catalog=()=>providers.error?[]:providers()??[];
  const lite=(s:CommanderSide)=>state()?.library.lite?.[s]===true;
  const allLite=()=>sides.every(lite),anyLite=()=>sides.some(lite);
  async function setLite(value:boolean,targets:readonly CommanderSide[]){
    const saved=state();if(!saved||saving())return;setSaving(true);setMessage('');
    try{const library=await commanderRequest<Library>('commanders',{revision:saved.library.revision,lite:value,sides:targets});
      mutate(v=>v&&({...v,library}));setMessage(`Using ${value?'Lite':'Full'} next mission for ${targets.map(s=>sideName[s]).join(' and ')}.`);
    }catch(e){setMessage((e as Error).message);await refetch();}finally{setSaving(false);}
  }
  function open(panel:CommanderSide|'library'|'providers'|'endpoint'){setMessage('');setPanel(panel);}
  return <section class="reference-page commander-page" aria-labelledby="commanders-heading"><header class="reference-heading"><h1 id="commanders-heading">Commanders</h1>
    <div class="commander-actions"><button class="live-toggle" aria-pressed={allLite()?true:anyLite()?'mixed':false} title="Set Lite mode for both sides next mission" disabled={!state()||saving()} onClick={()=>void setLite(!allLite(),sides)}>Lite mode</button><button class="label-button" onClick={()=>open('library')}><HugeiconsIcon icon={LibraryIcon} aria-hidden="true"/>Profiles</button><button class="label-button" onClick={()=>open('providers')}><HugeiconsIcon icon={PlugIcon} aria-hidden="true"/>Providers</button></div></header>
    <Show when={teams.error||providers.error}><p role="alert">Could not load commanders. <button onClick={()=>void Promise.all([refetch(),reloadProviders()])}>Retry</button></p></Show>
    <Show when={state()?.warning}>{w=><p role="alert">{w()}</p>}</Show>
    <Show when={state()&&!providers.error&&providers()} fallback={<Show when={!teams.error&&!providers.error}><p role="status">Loading commanders…</p></Show>}>
      <Show when={anyLite()}><aside class="lite-banner"><div><strong>Lite mode is optimized for local LLMs.</strong><p>One Theater commander per enabled side, with fewer tools and batched updates. Hosted models work too.</p></div><button class="label-button" onClick={()=>open('endpoint')}><HugeiconsIcon icon={PlusSignIcon} aria-hidden="true"/>Add endpoint URL</button></aside></Show>
      <div class="team-grid"><For each={sides}>{s=>{const p=()=>assignedProfile(state()!.library,s),frozen=()=>state()!.current[s];return <article class={`team-card side-${s}`}><div class="team-mode"><h2><SideIcon side={s}/>{sideName[s]} commanders</h2><button class="live-toggle" aria-label={`${sideName[s]} Lite mode`} aria-pressed={lite(s)} disabled={saving()} title="Applies next mission" onClick={()=>void setLite(!lite(s),[s])}>Lite</button></div><h3>{p().name}</h3>
        <RoleSummary settings={{...p().settings,lite:lite(s)}} providers={catalog()}/><Show when={lite(s)}><details class="lite-prompt"><summary>Review Lite Theater prompt</summary><p>{liteTheaterPolicy(s==='opponent')}{p().settings.theater.instructions&&`\n\nAdditional commander instructions:\n${p().settings.theater.instructions.trim()}`}</p></details></Show>
        <Show when={frozen()&&(!!frozen()!.lite!==lite(s)||!sameSettings(frozen()!,p().settings))}><details><summary>Current mission settings · {frozen()!.lite?'Lite':'Full'}</summary><RoleSummary settings={frozen()!} providers={catalog()}/><For each={activeRoles(frozen()!)}>{r=><small>{roleName[r]}: {frozen()![r].effort} effort · {frozen()![r].context} context · {frozen()![r].instructions||'No additional instructions'}</small>}</For></details></Show>
        <button class="change-profile" onClick={()=>open(s)}>Change profile<HugeiconsIcon icon={ArrowRight01Icon} aria-hidden="true" size={15}/></button></article>;}}</For></div>
      <Show when={panel()==='providers'||panel()==='endpoint'}><Dialog title="Providers" close={()=>setPanel(undefined)}><ProvidersPanel startEndpoint={panel()==='endpoint'} providers={catalog()} reload={async()=>reloadProviders()}/></Dialog></Show>
      <Show when={panel()==='library'||panel()==='player'||panel()==='opponent'}><ProfilePicker library={state()!.library} providers={catalog()} reloadProviders={async()=>reloadProviders()} side={panel()==='player'||panel()==='opponent'?panel() as CommanderSide:undefined}
        update={library=>mutate(v=>v&&({...v,library,warning:undefined}))} onDismiss={()=>setPanel(undefined)} assigned={msg=>{setPanel(undefined);setMessage(msg);}}/></Show>
    </Show><Show when={message()}><p role="status">{message()}</p></Show>
  </section>;
}
