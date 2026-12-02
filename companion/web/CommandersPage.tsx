import {createResource,createSignal,For,onCleanup,onMount,Show,type JSX} from 'solid-js';
import {HugeiconsIcon} from '@hugeicons/solid-js';
import {LibraryIcon, PlugIcon, PlusSignIcon, Copy01Icon, Cancel01Icon} from '@hugeicons/core-free-icons';
import {activeRoles,assignedProfile,defaults,minTurnOutputTokens,readiness,roleName,roles,sameSettings,sideName,sides,validSettings,type CommanderSide,type Library,type MatchSettings,type NamedProfile,type Profile,type ProviderChoice,type Role,type ToolSchemaMode} from '../shared/settings.ts';
import {defaultProfileSettings} from '../shared/default-profile.ts';
import {SideIcon} from './SideIcon.tsx';
import {LiveToggle} from './LiveToggle.tsx';
import {ProvidersPanel} from './ProvidersPanel.tsx';
import {ProviderBrand} from './ProviderBrand.tsx';
import {commanderRequest} from './commander-request.ts';

type Assignments={library:Library;current:Partial<Record<CommanderSide,MatchSettings>>;warning?:string};
const interval=(s:number)=>s%60===0?`${s/60} min`:`${s} sec`;
const schemaLabel:Record<ToolSchemaMode,string>={original:'Original',typed:'Typed enums and constants'};

function RoleSummary(props:{settings:MatchSettings;providers:ProviderChoice[];reserveTaskRow?:boolean}){
  return <dl class="role-summary"><For each={props.reserveTaskRow?roles:activeRoles(props.settings)}>{role=>{
    const profile=()=>props.settings[role];
    const provider=()=>props.providers.find(p=>p.id===profile().provider);
    const model=()=>provider()?.models.find(m=>m.id===profile().model);
    return <div classList={{'team-reserved':role==='subagents'&&props.settings.lite}}><dt>{roleName[role]}</dt><dd><strong>{model()?.name??profile().model}</strong>
      <small class="provider-identity"><ProviderBrand id={profile().provider}/>{provider()?.name??profile().provider}</small>
      <Show when={!model()}><small class="inline-error">Model unavailable</small></Show>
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
    if(providerId===props.value.provider&&modelId===props.value.model)return;
    const choice=props.providers.find(p=>p.id===providerId)?.models.find(m=>m.id===modelId);
    props.change({provider:providerId,model:modelId,effort:choice?.efforts.includes(props.value.effort)?props.value.effort:'default',maxOutputTokens:undefined,toolSchema:undefined});
  }
  return <section class="profile-role" aria-labelledby={`profile-role-${props.role}`}>
    <h3 id={`profile-role-${props.role}`}>{roleName[props.role]}</h3>
    <p>{props.role==='theater'?'Sets priorities for the whole side and assigns units and objectives to Task.':'Directs its assigned units to carry out the objective set by Theater.'}</p>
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
    <label>Reasoning effort<select onChange={e=>props.change({effort:e.currentTarget.value})}>
      <Show when={!model()?.efforts.includes(props.value.effort)}><option value={props.value.effort} selected>{props.value.effort} (unavailable)</option></Show><For each={model()?.efforts}>{v=><option value={v} selected={props.value.effort===v}>{v==='default'?'Model default':v}</option>}</For></select></label>
    <label>Review interval (sec)<input type="number" min="1" step="1" required title="Real time between routine reviews" value={props.value.reviewIntervalSeconds||''} onInput={e=>props.change({reviewIntervalSeconds:e.currentTarget.valueAsNumber})}/></label>
    <Show when={model()?.maxOutputTokens||model()?.toolSchema}>
      <details class="profile-advanced"><summary>Advanced</summary><div class="profile-fields">
        <Show when={model()?.maxOutputTokens}>{max=><label>Max output tokens<input type="number" min={minTurnOutputTokens} max={max()} step="1"
          title="Cap each model response during a turn. Leave blank to use the model limit."
          placeholder={`Auto (${max().toLocaleString()})`} value={props.value.maxOutputTokens??''}
          onInput={e=>props.change({maxOutputTokens:e.currentTarget.value===''?undefined:e.currentTarget.valueAsNumber})}/></label>}</Show>
        <Show when={model()?.toolSchema}>{mode=><label>Tool schema<select title="Changes how tool parameters are declared. Both formats use the same argument validation." onChange={e=>{
          const value=e.currentTarget.value;props.change({toolSchema:value==='typed'||value==='original'?value:undefined});
        }}>
          <option value="" selected={!props.value.toolSchema}>{`Auto (${schemaLabel[mode()].toLowerCase()})`}</option>
          <option value="original" selected={props.value.toolSchema==='original'}>{schemaLabel.original}</option>
          <option value="typed" selected={props.value.toolSchema==='typed'}>{schemaLabel.typed}</option>
        </select></label>}</Show>
      </div></details>
    </Show>
    </div><textarea class="role-instructions" aria-label={`${roleName[props.role]} additional instructions`} placeholder="Additional instructions" rows={4} maxLength={4000} value={props.value.instructions} onInput={e=>props.change({instructions:e.currentTarget.value})}/></div>
  </section>;
}

type BeforeLeave=(handler?:(()=>Promise<boolean>))=>void;
function ProfilePicker(props:{library:Library;providers:ProviderChoice[];reloadProviders:()=>Promise<unknown>;side?:CommanderSide;update:(library:Library)=>void;beforeLeave?:BeforeLeave;onDismiss:()=>void}){
  const initial=(props.side&&assignedProfile(props.library,props.side))||props.library.profiles[0];
  const [base,setBase]=createSignal<NamedProfile|undefined>(initial),[draft,setDraft]=createSignal(structuredClone(initial));
  const [revision,setRevision]=createSignal(props.library.revision);
  const [busy,setBusy]=createSignal(false),[message,setMessage]=createSignal('');
  const targets=()=>sides.filter(s=>props.library.assigned[s]===draft().id);
  const liteOnly=()=>(targets().length?targets():sides).every(s=>props.library.lite?.[s]);
  const [addingProviders,setAddingProviders]=createSignal(false);
  let nameInput!:HTMLInputElement;
  const dirty=()=>{const p=base();return !p||p.name!==draft().name||!sameSettings(p.settings,draft().settings);};
  let timer:ReturnType<typeof setTimeout>|undefined,writing:Promise<boolean>|undefined;
  function schedule(){clearTimeout(timer);setMessage('Editing…');timer=setTimeout(()=>void flush(),500);}
  onCleanup(()=>clearTimeout(timer));
  async function flush():Promise<boolean>{
    clearTimeout(timer);
    while(writing)if(!await writing)return false;
    if(!dirty()){if(message()==='Editing…')setMessage('');return true;}
    const snapshot=draft(),p={...snapshot,name:snapshot.name.trim()};
    if(!p.name||!validSettings(p.settings)){setMessage(`Enter a profile name, a model, a positive review interval and, if set, a whole output limit of at least ${minTurnOutputTokens}.`);return false;}
    for(const role of roles){
      const {provider,model,maxOutputTokens}=p.settings[role];
      const previous=base()?.settings[role];
      if(maxOutputTokens===undefined||(previous?.provider===provider&&previous.model===model&&previous.maxOutputTokens===maxOutputTokens))continue;
      const limit=props.providers.find(p=>p.id===provider)?.models.find(m=>m.id===model)?.maxOutputTokens;
      if(limit!==undefined&&maxOutputTokens>limit){setMessage(`${roleName[role]} max output tokens must be ${limit.toLocaleString()} or lower.`);return false;}
    }
    writing=(async()=>{
      try{
        const lib=await commanderRequest<Library>('commanders',{revision:revision(),profile:p});
        props.update(lib);setRevision(lib.revision);setBase(p);
        if(draft()===snapshot){setDraft(p);setMessage('Saved');}
        return true;
      }catch(e){setMessage((e as Error).message);return false;}
      finally{writing=undefined;}
    })();const saved=await writing;return saved&&(!dirty()||await flush());
  }
  const canLeave=async()=>!busy()&&(await flush()||window.confirm('Discard unsaved profile edits?'));
  onMount(()=>{props.beforeLeave?.(canLeave);onCleanup(()=>props.beforeLeave?.());});
  function load(p:NamedProfile,saved:boolean){
    setBase(saved?p:undefined);setDraft(structuredClone(p));setRevision(props.library.revision);setMessage('');
  }
  async function select(p:NamedProfile){if(p.id!==draft().id&&await canLeave())load(p,true);}
  function availableName(stem:string,suffix:string){
    const used=new Set(props.library.profiles.map(p=>p.name.toLowerCase()));
    let n=1,tail=suffix;
    while(used.has((stem.slice(0,80-tail.length)+tail).toLowerCase()))tail=`${suffix} ${++n}`;
    return stem.slice(0,80-tail.length)+tail;
  }
  async function create(kind:'new'|'duplicate'){
    if(busy()||!await flush())return;
    const copy=kind==='duplicate';
    const settings=copy?draft().settings:(defaultProfileSettings(props.providers)??defaults);
    const name=copy?availableName(draft().name,' copy'):availableName('New profile','');
    load({id:crypto.randomUUID(),name,settings},false);schedule();nameInput.focus();nameInput.select();
  }
  function change(role:Role,update:Partial<Profile>){setDraft(p=>({...p,settings:{...p.settings,[role]:{...p.settings[role],...update}}}));schedule();}
  async function assign(side:CommanderSide){
    if(busy()||!await flush())return;
    const p=draft();
    setBusy(true);setMessage('');
    try{
      const library=await commanderRequest<Library>('commanders',{revision:revision(),id:p.id,side});
      props.update(library);setRevision(library.revision);
      setMessage(`${p.name} assigned to ${sideName[side]} for the next mission.`);
    }
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  async function remove(){
    if(busy()||!await flush())return;
    const saved=base();if(!saved)return;
    const affected=sides.filter(s=>props.library.assigned[s]===saved.id).map(s=>sideName[s]);
    const detail=affected.length?` ${affected.join(' and ')} will use ${props.library.profiles.find(p=>p.id!==saved.id)?.name} next mission.`:'';
    if(!window.confirm(`Delete “${saved.name}”?${detail}`))return;
    setBusy(true);setMessage('');
    try{const library=await commanderRequest<Library>('commanders',{revision:revision(),deleteId:saved.id});props.update(library);load(library.profiles[0],true);setMessage(`Deleted ${saved.name}.`);}
    catch(e){setMessage((e as Error).message);}finally{setBusy(false);}
  }
  function item(p:NamedProfile){return <button type="button" aria-pressed={draft().id===p.id} disabled={busy()} onClick={()=>select(p)}>{p.name}</button>;}
  return <Dialog title="Commander Profiles" close={async()=>{if(await canLeave())props.onDismiss();}}>
    <div class="profile-picker"><nav aria-label="Profiles" class="profile-index">
      <For each={props.library.profiles}>{item}</For>
      <Show when={!base()}><button type="button" aria-pressed="true" onClick={()=>nameInput.focus()}>{draft().name||'Untitled'}</button></Show>
      <button type="button" class="label-button" disabled={busy()} onClick={()=>void create('new')}><HugeiconsIcon icon={PlusSignIcon} aria-hidden="true" size={15}/>New</button>
      </nav><form onSubmit={e=>{e.preventDefault();void flush();}}><fieldset disabled={busy()}>
       <header class="profile-editor-heading"><input class="profile-name" aria-label="Profile name" ref={nameInput} required maxLength={80} value={draft().name} onInput={e=>{setDraft({...draft(),name:e.currentTarget.value});schedule();}}/>
           <div class="commander-actions"><button type="button" class="label-button" onClick={()=>void create('duplicate')}><HugeiconsIcon icon={Copy01Icon} aria-hidden="true" size={15}/>Duplicate</button>
            <Show when={props.library.profiles.length>1}><button type="button" onClick={()=>void remove()}>Delete</button></Show></div>
      </header>
       <Show when={sides.every(s=>props.library.assigned[s]===draft().id)}><small>Both sides use this profile. Duplicate it to change just one.</small></Show>
      <For each={roles}>{r=><Show when={r==='theater'||!liteOnly()} fallback={<p>Task commander disabled in Lite mode. Its profile settings are kept.</p>}><RoleFields role={r} value={draft().settings[r]} providers={props.providers} change={update=>change(r,update)} addProviders={()=>setAddingProviders(true)}/></Show>}</For>
    </fieldset></form></div>
    <footer class="profile-footer"><Show when={message()}><span role="status">{message()}</span></Show>
      <div class="live-toggles" role="group" aria-label="Assign profile for next mission"><For each={sides}>{s=><LiveToggle control={s} label={`Use for ${s}`} pressed={targets().includes(s)} disabled={busy()||targets().includes(s)} onToggle={()=>void assign(s)}/>}</For></div>
      <button class="primary apply-profile" type="button" disabled={busy()} onClick={async()=>{if(await canLeave())props.onDismiss();}}>Done</button>
    </footer>
    <Show when={addingProviders()}><Dialog title="Add providers" close={()=>setAddingProviders(false)}><ProvidersPanel providers={props.providers} reload={props.reloadProviders}/></Dialog></Show>
  </Dialog>;
}

export function CommandersPage(props:{sessions:string;beforeLeave?:BeforeLeave}){
  const [teams,{mutate,refetch}]=createResource(()=>props.sessions,()=>commanderRequest<Assignments>('commanders'));
  const [providers,{refetch:reloadProviders}]=createResource(()=>commanderRequest<ProviderChoice[]>('providers'));
  const [panel,setPanel]=createSignal<CommanderSide|'library'|'providers'|'endpoint'|undefined>(location.hash==='#providers'?'providers':location.hash==='#profiles'?'library':undefined),[message,setMessage]=createSignal(''),[saving,setSaving]=createSignal(false);
  const state=()=>teams.error?undefined:teams(),catalog=()=>providers.error?[]:providers()??[];
  const connected=()=>catalog().filter(p=>p.configured),profilesReady=()=>!!state()?.library.profiles.length;
  const [pickedProvider,setPickedProvider]=createSignal(''),[pickedModel,setPickedModel]=createSignal('');
  const provider=()=>connected().find(p=>p.id===pickedProvider())??connected()[0];
  const reload=()=>Promise.all([reloadProviders(),refetch()]);
  async function initialize(){
    if(!provider()||!pickedModel())return;setSaving(true);
    try{const library=await commanderRequest<Library>('commanders',{action:'initialize',provider:provider().id,model:pickedModel()});mutate(v=>v&&({...v,library}));}
    catch(e){setMessage((e as Error).message);}finally{setSaving(false);}
  }
  const lite=(s:CommanderSide)=>state()?.library.lite?.[s]===true;
  async function setAssignment(side:CommanderSide,change:{lite:boolean}|{id:string}){
    const saved=state();if(!saved||saving())return;setSaving(true);setMessage('');
    try{const library=await commanderRequest<Library>('commanders',{revision:saved.library.revision,side,...change});
      mutate(v=>v&&({...v,library}));
    }catch(e){setMessage((e as Error).message);await refetch();}finally{setSaving(false);}
  }
  function open(panel:CommanderSide|'library'|'providers'|'endpoint'){setMessage('');setPanel(panel);}
  return <section class="reference-page commander-page" aria-labelledby="commanders-heading"><header class="reference-heading"><h1 id="commanders-heading">Commanders</h1>
    <div class="commander-actions"><Show when={profilesReady()}><button class="label-button" onClick={()=>open('library')}><HugeiconsIcon icon={LibraryIcon} aria-hidden="true"/>Profiles</button></Show><Show when={connected().length||profilesReady()}><button class="label-button" onClick={()=>open('providers')}><HugeiconsIcon icon={PlugIcon} aria-hidden="true"/>Model providers</button></Show></div></header>
    <Show when={teams.error||providers.error}><p role="alert">Could not load commanders. <button onClick={()=>void Promise.all([refetch(),reloadProviders()])}>Retry</button></p></Show>
    <Show when={state()?.warning}>{w=><p role="alert">{w()}</p>}</Show>
    <Show when={state()&&!providers.error&&providers()} fallback={<Show when={!teams.error&&!providers.error}><p role="status">Loading commanders…</p></Show>}>
      <Show when={profilesReady()} fallback={<article class="team-card"><Show when={connected().length} fallback={<><h2>Connect a model provider</h2><p>Connect an account or a local endpoint to enable AI play. Camera and replays work without one.</p><button class="primary" onClick={()=>open('providers')}>Connect a provider</button></>}>
        <Show when={state()?.warning} fallback={<><h2>No available chat model</h2><p>Load a chat model on your endpoint and reload its model list, or connect another provider.</p><button class="primary" onClick={()=>open('providers')}>Manage providers</button></>}>
        <h2>Choose your starting model</h2><p>One editable profile for Player and Opponent, both in Standard mode.</p>
        <label>Provider <select value={provider()?.id} onChange={e=>{setPickedProvider(e.currentTarget.value);setPickedModel('');}}><For each={connected()}>{p=><option value={p.id}>{p.name}</option>}</For></select></label>
        <label> Model <select value={pickedModel()} onChange={e=>setPickedModel(e.currentTarget.value)}><option value="">Choose a model…</option><For each={provider()?.models}>{m=><option value={m.id}>{m.name}</option>}</For></select></label>
        <button disabled={!pickedModel()||saving()} onClick={initialize}>Create default profile</button></Show></Show></article>}>
      <div class="team-grid"><For each={sides}>{s=>{const p=()=>assignedProfile(state()!.library,s)!,frozen=()=>state()!.current[s],ready=()=>readiness({...p().settings,lite:lite(s)},catalog());return <article class={`team-card side-${s}`}><h2><SideIcon side={s}/>{sideName[s]} AI</h2>
        <Show when={readiness(p().settings,catalog())!=='ready'}><button class="team-repair" classList={{'team-reserved':ready()==='ready'}} onClick={()=>open(ready()==='provider'?'providers':s)}>{ready()==='provider'?'Reconnect provider':'Choose another model'}</button></Show>
        <RoleSummary settings={{...p().settings,lite:lite(s)}} providers={catalog()} reserveTaskRow/>
        <Show when={frozen()}>{team=><details classList={{'team-reserved':!!team().lite===lite(s)&&sameSettings(team(),p().settings)}}>
          <summary>Current mission settings · {team().lite?'Lite':'Standard'}</summary><RoleSummary settings={team()} providers={catalog()}/>
          <For each={activeRoles(team())}>{role=>{
            const profile=()=>team()[role];
            return <small>{roleName[role]}: {profile().effort} effort
              <Show when={profile().maxOutputTokens}>{limit=>` · ${limit().toLocaleString()} max output tokens`}</Show>
              <Show when={profile().toolSchema}>{mode=>` · Tool schema: ${schemaLabel[mode()]}`}</Show>
              {` · ${profile().instructions||'No additional instructions'}`}</small>;
          }}</For>
        </details>}</Show>
        <div class="team-selectors"><label class="team-profile">Profile <select aria-label={`${sideName[s]} profile for next mission`} disabled={saving()} onChange={e=>{
          const field=e.currentTarget,id=field.value;
          field.value=p().id;
          if(id==='')open(s);else void setAssignment(s,{id});
        }}>
          <For each={state()!.library.profiles}>{profile=><option value={profile.id} selected={profile.id===p().id}>{profile.name}</option>}</For>
          <option value="">Customize…</option>
        </select></label>
          <select aria-label={`${sideName[s]} mode for next mission`} disabled={saving()} onChange={e=>{
            const field=e.currentTarget,requested=field.value==='lite';
            field.value=lite(s)?'lite':'standard';
            void setAssignment(s,{lite:requested});
          }}><option value="standard" selected={!lite(s)}>Standard</option><option value="lite" selected={lite(s)}>Lite</option></select>
        </div></article>;}}</For></div>
      <Show when={sides.some(lite)}><aside class="lite-banner"><div><strong>Lite mode is optimized for local LLMs.</strong><p>One Theater commander per enabled side, with fewer tools and batched updates. Hosted models work too.</p></div><button class="label-button" onClick={()=>open('endpoint')}><HugeiconsIcon icon={PlusSignIcon} aria-hidden="true"/>Add endpoint URL</button></aside></Show>
      </Show>
      <Show when={panel()==='providers'||panel()==='endpoint'}><Dialog title="Model Providers" close={()=>setPanel(undefined)}><ProvidersPanel startEndpoint={panel()==='endpoint'} providers={catalog()} reload={reload} completed={async id=>{setPickedProvider(id);await reload();setPanel(undefined);}}/></Dialog></Show>
      <Show when={profilesReady()&&(panel()==='library'||panel()==='player'||panel()==='opponent')}><ProfilePicker library={state()!.library} providers={catalog()} reloadProviders={reload} side={panel()==='player'||panel()==='opponent'?panel() as CommanderSide:undefined}
        update={library=>mutate(v=>v&&({...v,library,warning:undefined}))} beforeLeave={props.beforeLeave} onDismiss={()=>setPanel(undefined)}/></Show>
    </Show><Show when={message()}><p role="status">{message()}</p></Show>
  </section>;
}
