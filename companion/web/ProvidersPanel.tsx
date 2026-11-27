import {createEffect,createSignal,For,onCleanup,Show} from 'solid-js';
import type {LoginView} from '../host/provider-actions.ts';
import type {ProviderChoice} from '../shared/settings.ts';
import {commanderRequest} from './commander-request.ts';

export function ProvidersPanel(props:{providers:ProviderChoice[];reload:()=>Promise<unknown>}){
  const [query,search]=createSignal(''),[chosen,choose]=createSignal(''),[model,setModel]=createSignal('');
  const filtered=()=>props.providers.filter(p=>`${p.name} ${p.id}`.toLowerCase().includes(query().toLowerCase()));
  const provider=()=>filtered().find(p=>p.id===chosen())??filtered()[0];
  const selectedModel=()=>provider()?.models.find(m=>m.id===model())?.id??provider()?.models[0]?.id;
  const [login,setLogin]=createSignal<LoginView>(),[answer,setAnswer]=createSignal(''),[busy,setBusy]=createSignal(false),[message,setMessage]=createSignal('');
  const [tested,setTested]=createSignal('');
  let mounted=true;
  function clear(){setMessage('');setTested('');setAnswer('');}
  async function run(action:string,fields:object={}){
    const providerId=provider()?.id,modelId=selectedModel();setBusy(true);setMessage('');
    try{
      if(action==='test'){
        setTested('');await commanderRequest('providers',{action,provider:providerId,model:modelId});setTested(`${providerId} / ${modelId}`);
      }else if(action==='refresh'){
        await commanderRequest('providers',{action,provider:providerId});await props.reload();setMessage('Catalog refreshed.');
      }else{
        const state=await commanderRequest<LoginView>('providers',{action,provider:providerId,id:login()?.id,...fields});
        setAnswer('');if(!mounted&&state.state==='working'){void commanderRequest('providers',{action:'cancel',id:state.id}).catch(()=>{});return;}
        setLogin(action==='cancel'?undefined:state);
      }
    }catch(e){setMessage(e instanceof Error?e.message:'Provider setup failed.');}finally{setBusy(false);}
  }
  createEffect(()=>{
    const state=login();if(!state)return;
    if(state.state!=='working'){setLogin(undefined);setMessage(state.state==='done'?'Provider setup complete.':'Provider setup ended. Check the provider requirements and try again.');void props.reload();return;}
    let active=true;
    async function poll(){
      try{const next=await commanderRequest<LoginView>('providers',{action:'status',id:state!.id});if(!active)return;
        if(JSON.stringify(next)===JSON.stringify(state)){timer=setTimeout(poll,650);return;}setLogin(next);}
      catch{if(active){setLogin(undefined);setMessage('Lost the sign-in session. Reopen provider setup.');}}
    }
    let timer=setTimeout(poll,650);
    onCleanup(()=>{active=false;clearTimeout(timer);});
  });
  onCleanup(()=>{mounted=false;const id=login()?.id;if(id)void commanderRequest('providers',{action:'cancel',id}).catch(()=>{});});
  function leavePage(){const id=login()?.id;if(id)void fetch('/api/providers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'cancel',id}),keepalive:true}).catch(()=>{});}
  window.addEventListener('pagehide',leavePage);onCleanup(()=>window.removeEventListener('pagehide',leavePage));
  const locked=()=>busy()||!!login();
  const link=(url:string)=>/^https?:\/\//i.test(url)?url:undefined;
  return <section class="commander-panel" aria-label="Manage providers"><h2>Manage providers</h2>
    <div class="profile-fields"><label>Search providers<input type="search" disabled={locked()} value={query()} onInput={e=>{search(e.currentTarget.value);clear();}}/></label>
    <label>Provider<select disabled={locked()||!filtered().length} onChange={e=>{choose(e.currentTarget.value);clear();}}><For each={filtered()}>{p=><option value={p.id} selected={provider()?.id===p.id}>{p.name}{p.configured?' · Configured':''}</option>}</For></select></label></div>
    <Show when={provider()} fallback={<p>No matching providers.</p>}>{p=><>
      <p>{p().configured?'Configured':'Not configured'} · <a href="https://www.npmjs.com/package/@earendil-works/pi-ai/v/1.6.0#environment-variables" target="_blank" rel="noreferrer">Pi provider setup requirements</a></p>
      <p class="reference-note">Pi also reads the companion host’s environment and cloud credentials. Set any required endpoint, account, or deployment variables there.</p>
      <div class="commander-actions"><For each={p().methods}>{m=><button disabled={locked()} onClick={()=>{clear();void run('login',{method:m.type});}}>{m.label}</button>}</For>
      <Show when={p().dynamic}><button disabled={locked()||!p().configured} onClick={()=>void run('refresh')}>Refresh models</button></Show></div>
      <Show when={login()}>{s=><div class="login-steps"><p role="status">Sign-in in progress…</p>
        {(()=>{const event=s().event;if(!event)return;
          if(event.type==='device_code')return <p>Open <a href={link(event.verificationUri)} target="_blank" rel="noreferrer">{event.verificationUri}</a> and enter <strong>{event.userCode}</strong>.</p>;
          if(event.type==='auth_url')return <p><a href={link(event.url)} target="_blank" rel="noreferrer">Open provider sign-in</a> {event.instructions}</p>;
          return <p>{event.message} {event.type==='info'&&event.links?.map(l=><a href={link(l.url)} target="_blank" rel="noreferrer">{l.label??l.url} </a>)}</p>;
        })()}
        <Show when={s().prompt}>{step=><form onSubmit={e=>{e.preventDefault();void run('answer',{step:step().step,answer:answer()});}}>
          <label>{step().input.message} {(()=>{const input=step().input;return input.type==='select'?<select value={answer()} onChange={e=>setAnswer(e.currentTarget.value)}><option value="">Choose…</option><For each={input.options}>{o=><option value={o.id}>{o.label}</option>}</For></select>:<input type={input.type==='secret'||input.type==='manual_code'?'password':'text'} autocomplete="off" value={answer()} placeholder={input.placeholder} onInput={e=>setAnswer(e.currentTarget.value)}/>;})()}</label>
          <button disabled={busy()}>Continue</button></form>}</Show><button disabled={busy()} onClick={()=>void run('cancel')}>Cancel sign-in</button>
      </div>}</Show>
      <div class="profile-fields"><label>Test model<select disabled={locked()} onChange={e=>{setModel(e.currentTarget.value);clear();}}><For each={p().models}>{m=><option value={m.id} selected={selectedModel()===m.id}>{m.name}</option>}</For></select></label></div>
      <button disabled={locked()||!p().configured||!selectedModel()} onClick={()=>void run('test')}>Test model</button>
      <small> Runs a live counter-tool check with no mission data.</small>
    </>}</Show><p role="status">{message()||(tested()?`Tested: ${tested()} · fixture tool call passed.`:busy()?'Working…':'')}</p>
  </section>;
}
