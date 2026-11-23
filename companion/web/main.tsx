import { createEffect, createMemo, createSignal, For, Show, onCleanup, onMount } from 'solid-js';
import { render } from 'solid-js/web';
import { chart } from './chart.ts';
import { listMatches, saveMatch, type MatchFiles } from './library.ts';
import type { Mark, Plot, Row } from '../shared/replay.ts';
import { defaults, type Choice, type Settings, type Role } from '../shared/settings.ts';
import './style.css';
import './ntds.css';
import {ntdsGlyph} from '../shared/ntds.ts';
import {colors,snapshotPlot,promptPlacementAt} from '../shared/replay.ts';
import type {LiveState} from '../host/live.ts';
import {updateChat,type ChatLine} from '../shared/chat.ts';
import {LiveChat} from './LiveChat.tsx';
import {ActionCatalog} from './ActionCatalog.tsx';
import {simClock as clock} from './chat-display.ts';

const pages=[['live','Live'],['replays','Replays'],['profiles','Profiles'],['catalog','Catalog']] as const;
type Page=typeof pages[number][0];
const phaseLabel={waiting:'Waiting for game',menu:'Game menu',selected:'Scenario selected',briefing:'Briefing',live:'Live',paused:'Paused',disconnected:'Disconnected'};
function SymbolKey(){
  const examples=[['surface','friendly'],['aircraft','hostile'],['helicopter','friendly'],['submarine','unknown'],['land','neutral'],['unknown','unknown']] as const;
  return <details class="symbol-key"><summary>NTDS symbols</summary><For each={examples}>{e=><div><i aria-hidden="true" style={{color:colors[e[1]]}}>{ntdsGlyph(e[0],e[1])}</i>{e[1]} · {e[0]==='unknown'?'class unknown':e[0]}</div>}</For></details>;
}
function App(){
  let node!:HTMLDivElement,fileInput!:HTMLInputElement, map:ReturnType<typeof chart>|undefined,worker:Worker|undefined,id=0;
  const [library,setLibrary]=createSignal<MatchFiles[]>([]),[match,setMatch]=createSignal<MatchFiles>(),[notice,setNotice]=createSignal('');
  const narrow=window.matchMedia('(max-width: 720px)'),mapKey='sea-power.map-visible';
  let preference:string|null=null;try{preference=localStorage.getItem(mapKey);}catch{/* Browser storage is optional. */}
  let explicitLayout=preference!==null;
  const [mapShown,setMapShown]=createSignal(explicitLayout?preference==='true':!narrow.matches),[chartError,setChartError]=createSignal(false);
  function toggleMap(){explicitLayout=true;setMapShown(v=>!v);try{localStorage.setItem(mapKey,String(mapShown()));}catch{/* Still works for this page. */}}
  const [source,setSource]=createSignal<'snapshot'|'tacview'>('snapshot'),[scene,setScene]=createSignal(0),[scenes,setScenes]=createSignal<number[]>([]),[counts,setCounts]=createSignal([0,0]);
  const [page,setPage]=createSignal<Page>('live'),[time,setTime]=createSignal(0),[start,setStart]=createSignal(0),[end,setEnd]=createSignal(0),[offset,setOffset]=createSignal(0),[playing,setPlaying]=createSignal(false);
  const [marks,setMarks]=createSignal<Mark[]>([]),[thread,setThread]=createSignal('All'),[eventFilter,setEventFilter]=createSignal('decisions'),[selected,setSelected]=createSignal<Mark>(),[detail,setDetail]=createSignal<Row>(),[rows,setRows]=createSignal<Plot[]>([]),[object,setObject]=createSignal('');
  const [logs,setLogs]=createSignal<{label:string;time:number|null}[]>([]),[settings,setSettings]=createSignal<Settings>(structuredClone(defaults)),[choices,setChoices]=createSignal<Choice[]>([]);
  const [live,setLive]=createSignal<LiveState>({phase:'waiting',title:'',description:'',briefing:''}),[native,setNative]=createSignal<Row>(),[recordings,setRecordings]=createSignal<{id:string;created:number}[]>([]);
  const [chat,setChat]=createSignal<ChatLine[]>([]);
  const [playEnabled,setPlayEnabled]=createSignal(false),[savingPlay,setSavingPlay]=createSignal(false),[playError,setPlayError]=createSignal('');
  async function setPlay(enabled:boolean){setSavingPlay(true);setPlayError('');try{const r=await fetch('/api/play',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled})});if(!r.ok)throw Error();setPlayEnabled((await r.json()).enabled);}catch{setPlayError('Could not save play mode.');}finally{setSavingPlay(false);}}
  let events:EventSource|undefined;const updateRecordings=async()=>{const r=await fetch('/api/matches');if(r.ok)setRecordings((await r.json()).sort((a:{created:number},b:{created:number})=>b.created-a.created));};
  const mapRows=createMemo(()=>mapShown()?match()?rows():native()?snapshotPlot(native()!):[]:[]);
  function closeReplay(){if(!match())return;id++;worker?.terminate();worker=undefined;setPlaying(false);setSelected();setDetail();setCounts([0,0]);setScenes([]);setTime(0);setEnd(0);setSource('snapshot');setObject('');map?.reset();setMatch();}
  function navigate(next:Page){if(page()===next)return;setNotice('');if(next==='live')closeReplay();if(next==='replays')void updateRecordings();else setPlaying(false);setPage(next);}
  async function recorded(id:string){try{const r=await fetch('/api/matches/'+id);if(!r.ok)throw Error();load({id,title:'Captured match',created:Date.now(),trace:new File([await r.blob()],id+'.jsonl')});}catch{setNotice('Capture could not be opened.');}}
  const availableMarks=createMemo(()=>marks().filter(m=>(!scenes().length||m.scene===scene()||m.scene===0)&&(thread()==='All'||m.thread===thread())&&(eventFilter()==='all'||/request|review|agent_|input|output/.test(m.kind))));
  const near=createMemo(()=>{const a=availableMarks(),i=a.findIndex(m=>m.time>time());const n=i<0?a.length:i;return a.slice(Math.max(0,n-12),Math.min(a.length,n+8));});
  function seek(){const request={type:'seek',id:++id,source:source(),scene:scene(),time:time(),offset:offset()};worker?.postMessage(request);}
  createEffect(seek);
  createEffect(()=>{
    if(!mapShown())return;
    if(!map&&!chartError()){try{map=chart(node,setObject);}catch{setChartError(true);}}
    map?.draw(mapRows());
  });
  const playingTimer=window.setInterval(()=>{if(playing()){setTime(t=>Math.min(end(),t+.25));if(time()>=end())setPlaying(false);}},250);
  const adaptLayout=(e:MediaQueryListEvent)=>{if(!explicitLayout)setMapShown(!e.matches);};
  onMount(async()=>{
    narrow.addEventListener('change',adaptLayout);
    events=new EventSource('/api/events');events.addEventListener('state',e=>{const state:LiveState=JSON.parse(e.data);setLive(state);if(state.phase!=='paused'&&state.phase!=='live')setNative();if(page()==='replays'&&!match())void updateRecordings();});
    events.addEventListener('snapshot',e=>{const {state,snapshot}=JSON.parse(e.data);setLive(state);setNative(snapshot);});
    events.addEventListener('chat_history',e=>setChat(JSON.parse(e.data)));events.addEventListener('chat',e=>setChat(lines=>updateChat(lines,JSON.parse(e.data))));
    events.onerror=()=>{setLive({...live(),phase:'disconnected'});setNative();};
    try{setLibrary(await listMatches());const r=await fetch('/api/settings');if(!r.ok)throw Error();const v=await r.json();setChoices(v.choices);setSettings(v.profiles);setPlayEnabled(v.playEnabled===true);}catch{setNotice('Could not load local library or settings.');}
  });onCleanup(()=>{events?.close();clearInterval(playingTimer);worker?.terminate();map?.destroy();narrow.removeEventListener('change',adaptLayout);});
  function load(m:MatchFiles){worker?.terminate();worker=new Worker(new URL('./replay.worker.ts',import.meta.url),{type:'module'});setPlaying(false);setSelected();setDetail();setObject('');setMarks([]);setLogs([]);setRows([]);setCounts([0,0]);setScenes([]);setTime(0);setEnd(0);setOffset(0);setThread('All');setMatch(m);map?.reset();setNotice('Indexing recording…');
    worker.onerror=e=>setNotice('Replay worker: '+e.message);worker.onmessage=({data:d})=>{if(d.type==='opened'){
      setScenes(d.scenes);setScene(d.scenes[0]??0);setCounts([d.snapshotCount,d.acmiCount]);setSource(d.snapshotCount?'snapshot':'tacview');setMarks(d.marks);setLogs(d.logs);setStart(Number.isFinite(d.start)?d.start:0);setTime(start());setEnd(d.end);setNotice(`${d.snapshotCount} snapshots · ${d.acmiCount} recorded tracks${d.skipped?` · ${d.skipped} unreadable rows`:''}`);seek();
    }else if(d.type==='frame'&&id===d.id)setRows(d.rows);else if(d.type==='detail'&&selected()?.offset===d.offset)setDetail(d.row);else if(d.type==='error')setNotice(d.message);};
    worker.postMessage({type:'open',trace:m.trace,acmi:m.acmi,logs:m.logs});
  }
  async function importFiles(input:FileList|null){if(!input?.length)return;const fs=[...input],trace=fs.find(f=>/\.jsonl$/i.test(f.name)),acmi=fs.find(f=>/\.(acmi|zip|gz)$/i.test(f.name)),log=fs.filter(f=>/\.html?$/i.test(f.name));if(!trace&&!acmi){setNotice('Select a trace (.jsonl) or Tacview recording (.acmi, .zip, .gz).');return;}
    const m:MatchFiles={id:crypto.randomUUID(),title:(acmi??trace)!.name,trace,acmi,logs:log,created:Date.now()};load(m);try{await saveMatch(m);setLibrary(await listMatches());}catch{setNotice('Session is open; browser storage could not retain the imported files.');}fileInput.value='';}
  function inspect(m:Mark){setSelected(m);setDetail();if(m.kind!=='agent_prompt'||time()<m.time)setTime(m.time);setPlaying(false);worker?.postMessage({type:'detail',mark:m});}
  function profile(role:Role,change:Partial<Settings[Role]>){const next={...settings()[role],...change};const m=choices().find(x=>x.id===next.model);if(m&&!m.efforts.includes(next.effort))next.effort=m.efforts.includes('medium')?'medium':m.efforts[0];setSettings({...settings(),[role]:next});}
  async function save(){try{const r=await fetch('/api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(settings())});if(!r.ok)throw Error();setNotice('Role profiles saved for the next mission.');}catch{setNotice('Could not save profiles.');}}
  return <main><header class="topbar"><strong>SEA POWER <small>/ COMMANDER</small></strong>
    <nav aria-label="Workspace"><For each={pages}>{([key,label])=><button aria-current={page()===key?'page':undefined} classList={{active:page()===key}} onClick={()=>navigate(key)}>{label}</button>}</For></nav>
    <button class="map-toggle" aria-controls="mission-map" onClick={toggleMap}>{mapShown()?'Hide map':'Show map'}</button>
  </header>
  <section class="desk" classList={{'chat-only':!mapShown()}}><div class="ocean" id="mission-map" hidden={!mapShown()}>
    <div ref={node} class="chart"/>
    <Show when={!chartError()} fallback={<p class="map-error">The map requires WebGL. Messages and replays are still available.</p>}><Show when={mapShown()}>
      <div class="mapbar"><Show when={match()&&counts()[0]>0&&counts()[1]>0}>
        <button aria-pressed={source()==='snapshot'} classList={{active:source()==='snapshot'}} onClick={()=>{setObject('');setSource('snapshot');}}>Snapshot</button>
        <button aria-pressed={source()==='tacview'} classList={{active:source()==='tacview'}} onClick={()=>{setObject('');setSource('tacview');}}>Tacview</button>
      </Show><Show when={mapRows().length}><button onClick={()=>map?.fit()}>Fit tracks</button></Show></div>
      <SymbolKey/><div class="legend">{source()==='snapshot'?'Player picture':'Tacview picture'} · {mapRows().length} tracks <small>Natural Earth</small></div>
      <Show when={mapRows().find(p=>p.id===object())}>{p=><div class="object"><b>{p().label}</b> · {p().kind} · {p().position?.map(v=>v.toFixed(3)).join(', ')??'Bearing only'}</div>}</Show>
    </Show></Show>
  </div>
  <aside class="workspace-pane">
  <Show when={page()==='live'}>
    <section class="session-bar" aria-label="Game session">
      <div class="session-title"><h1>{live().title||'Live commander'}</h1>
        <label class="play-switch" title="Allow the commander to issue native orders"><input type="checkbox" checked={playEnabled()} disabled={savingPlay()} onChange={e=>{const enabled=e.currentTarget.checked;e.currentTarget.checked=playEnabled();void setPlay(enabled);}}/> Play with AI</label>
      </div>
      <div class="session-meta"><span class="phase" classList={{'phase-live':live().phase==='live'}}>{phaseLabel[live().phase]}</span><Show when={native()}>{n=><span><time title="Simulation time">{clock(n().simulation_s)}</time> · {n().simulation_rate}×</span>}</Show>
        <Show when={live().description||live().briefing}><details class="briefing" open={!native()}><summary>Mission briefing</summary><div class="briefing-body"><Show when={live().description}><p>{live().description}</p></Show><Show when={live().briefing}><pre>{live().briefing}</pre></Show></div></details></Show>
      </div>
      <Show when={live().error||playError()}><p class="inline-error" role="alert">{playError()||live().error}</p></Show>
    </section>
    <Show when={native()&&live().session} keyed fallback={<div class="scroll"><p class="empty">{live().phase==='disconnected'?'Waiting to reconnect to the companion.':'Commander feeds and messaging are available when a mission is attached.'}</p></div>}>
      {session=><LiveChat session={session} lines={chat()}/>}
    </Show>
  </Show>
  <Show when={page()!=='live'}><div class="scroll">
  <Show when={page()==='catalog'}><ActionCatalog/></Show>
  <Show when={page()==='replays'&&!match()}><h2>Replay library</h2><p>Import a snapshot trace, a Tacview recording, or both. Files stay on this device.</p><button class="primary" onClick={()=>fileInput.click()}>Import recording…</button><For each={recordings()}>{m=><button class="entry" onClick={()=>void recorded(m.id)}>Bridge capture<small>{new Date(m.created).toLocaleString()}</small></button>}</For><For each={library()}>{m=><button class="entry" onClick={()=>load(m)}>{m.title}<small>{new Date(m.created).toLocaleString()}</small></button>}</For></Show>
   <Show when={page()==='profiles'}><h2>Commander profiles</h2>
     <form onSubmit={e=>{e.preventDefault();void save();}}>
       <For each={['theater','subagents'] as Role[]}>{role=><fieldset>
         <legend>{role==='theater'?'Theater commander':'Task commanders'}</legend>
         <label>Copilot model<select value={settings()[role].model} onChange={e=>profile(role,{model:e.currentTarget.value})}><For each={choices()}>{m=><option value={m.id} selected={settings()[role].model===m.id}>{m.name}</option>}</For></select></label>
         <label>Reasoning<select onChange={e=>profile(role,{effort:e.currentTarget.value})}><For each={choices().find(m=>m.id===settings()[role].model)?.efforts}>{v=><option selected={settings()[role].effort===v}>{v}</option>}</For></select></label>
         <label>Working context preference<select onChange={e=>profile(role,{context:e.currentTarget.value as 'standard'|'long'})}><For each={['standard','long']}>{v=><option selected={settings()[role].context===v}>{v}</option>}</For></select></label>
         <small>Provider window: model-managed · {choices().find(m=>m.id===settings()[role].model)?.contextWindow.toLocaleString()} tokens (catalog).</small>
          <label>Review interval (real seconds)<input type="number" min="1" step="1" required value={settings()[role].reviewIntervalSeconds||''} onInput={e=>profile(role,{reviewIntervalSeconds:e.currentTarget.valueAsNumber})}/></label>
       </fieldset>}</For>
        <p><small>Routine reviews use wall time, independent of time compression. Event reviews can still happen sooner. Saved profiles take effect on the next mission.</small></p>
       <button class="primary" type="submit">Save profiles</button>
     </form>
   </Show>
    <Show when={page()==='replays'&&match()}><div class="replay-title"><h2>Match transcript</h2><button onClick={()=>{closeReplay();setNotice('');void updateRecordings();}}>Back to library</button></div>
      <div class="filters"><select aria-label="Commander feed" value={thread()} onChange={e=>{setThread(e.currentTarget.value);setSelected();setDetail();}}><option value="All">All feeds</option><For each={[...new Set(marks().map(m=>m.thread))]}>{t=><option value={t} selected={t===thread()}>{t}</option>}</For></select><select aria-label="Timeline filter" value={eventFilter()} onChange={e=>{setEventFilter(e.currentTarget.value);setSelected();setDetail();}}><option value="decisions">Agent turns</option><option value="all">All events</option></select></div>
      <For each={near()}>{m=><div><button class="entry" classList={{active:selected()?.offset===m.offset}} aria-expanded={selected()?.offset===m.offset} onClick={()=>{if(selected()?.offset===m.offset){setSelected();setDetail();}else inspect(m);}}><time>{clock(m.time)}</time> {m.label}<small>{m.kind==='agent_prompt'?promptPlacementAt(m,time()):m.thread}</small></button>
        <Show when={selected()?.offset===m.offset&&detail()}>{r=><section class="details" aria-label="Recorded details">
          <Show when={selected()?.kind==='agent_prompt'}><p>Prompt at playhead: <strong>{promptPlacementAt(selected()!,time())}</strong></p></Show>
          <Show when={typeof r().text==='string'&&['agent_prompt','agent_reply','agent_failure'].includes(m.kind)}><p class="chat-text">{m.kind==='agent_prompt'&&['Mission clock','Game events'].includes(r().data?.sender)?r().text.split('\n',1)[0]:r().text}</p></Show>
          <Show when={r().mission_session?.model_update}><details open><summary>Exact model packet</summary><pre>{JSON.stringify(r().mission_session.model_update,null,2)}</pre></details></Show><details open={!m.kind.startsWith('agent_')&&!r().mission_session?.model_update}><summary>Original record</summary><pre>{JSON.stringify(r(),null,2)}</pre></details>
        </section>}</Show></div>}</For>
      <Show when={!near().length}><p class="empty">No entries match this view. Try All events or All feeds.</p></Show>
      <Show when={logs().length}><details><summary>Game logs ({logs().length})</summary><For each={logs().filter(x=>x.time!==null&&Math.abs(x.time!-time())<30).slice(0,30)}>{v=><p>{v.label}</p>}</For><details><summary>Untimed wall-clock entries</summary><For each={logs().filter(x=>x.time===null)}>{v=><p>{v.label}</p>}</For></details></details></Show>
    </Show>
    <Show when={notice()}><p class="notice" role="status">{notice()}</p></Show>
   </div></Show></aside></section>
   <Show when={page()==='replays'&&match()}><footer class="replay-footer"><div class="transport">
     <button disabled={end()<=start()} onClick={()=>{if(!playing()&&time()>=end())setTime(start());setPlaying(!playing());}}>{playing()?'Pause':'Play'}</button>
     <button aria-label="Back one second" disabled={time()<=start()} onClick={()=>{setPlaying(false);setTime(Math.max(start(),time()-1));}}>−1</button>
     <time>{clock(time())}</time><input type="range" aria-label="Playhead" disabled={end()<=start()} min={start()} max={end()} step="any" value={time()} onInput={e=>{setPlaying(false);setTime(+e.currentTarget.value);}}/>
     <time>{clock(end())}</time><button aria-label="Forward one second" disabled={time()>=end()} onClick={()=>{setPlaying(false);setTime(Math.min(end(),time()+1));}}>+1</button>
   </div><Show when={counts()[1]&&counts()[0]||scenes().length>1}><div class="replay-options"><Show when={counts()[1]&&counts()[0]}><label>Tacview offset (s) <input aria-label="Tacview offset" type="number" value={offset()} onChange={e=>setOffset(+e.currentTarget.value)}/></label></Show><Show when={scenes().length>1}><label>Scene <select value={scene()} onChange={e=>setScene(+e.currentTarget.value)}><For each={scenes()}>{s=><option>{s}</option>}</For></select></label></Show></div></Show></footer></Show>
  <input hidden ref={fileInput} type="file" multiple accept=".jsonl,.acmi,.gz,.zip,.html,.htm" onChange={e=>void importFiles(e.currentTarget.files)}/></main>;
}
render(App,document.getElementById('root')!);
