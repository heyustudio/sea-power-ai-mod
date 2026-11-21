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

function clock(t:number){const s=Math.floor(Math.abs(t));return `${t<0?'−':''}${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;}
function SymbolKey(){
  const examples=[['surface','friendly'],['aircraft','hostile'],['helicopter','friendly'],['submarine','unknown'],['land','neutral'],['unknown','unknown']] as const;
  return <details class="symbol-key"><summary>NTDS symbols</summary><For each={examples}>{e=><div><i aria-hidden="true" style={{color:colors[e[1]]}}>{ntdsGlyph(e[0],e[1])}</i>{e[1]} · {e[0]==='unknown'?'class unknown':e[0]}</div>}</For></details>;
}
function App(){
  let node!:HTMLDivElement,fileInput!:HTMLInputElement, map:ReturnType<typeof chart>|undefined,worker:Worker|undefined,id=0;
  const [library,setLibrary]=createSignal<MatchFiles[]>([]),[match,setMatch]=createSignal<MatchFiles>(),[notice,setNotice]=createSignal('Open a recording to begin.'),[panel,setPanel]=createSignal(true);
  const [source,setSource]=createSignal<'snapshot'|'tacview'>('snapshot'),[scene,setScene]=createSignal(0),[scenes,setScenes]=createSignal<number[]>([]),[counts,setCounts]=createSignal([0,0]);
  const [tab,setTab]=createSignal<'commander'|'sessions'|'profiles'|'catalog'>('sessions'),[time,setTime]=createSignal(0),[start,setStart]=createSignal(0),[end,setEnd]=createSignal(0),[offset,setOffset]=createSignal(0),[playing,setPlaying]=createSignal(false);
  const [marks,setMarks]=createSignal<Mark[]>([]),[thread,setThread]=createSignal('All'),[eventFilter,setEventFilter]=createSignal('decisions'),[selected,setSelected]=createSignal<Mark>(),[detail,setDetail]=createSignal<Row>(),[rows,setRows]=createSignal<Plot[]>([]),[object,setObject]=createSignal('');
  const [logs,setLogs]=createSignal<{label:string;time:number|null}[]>([]),[settings,setSettings]=createSignal<Settings>(structuredClone(defaults)),[choices,setChoices]=createSignal<Choice[]>([]);
  const [live,setLive]=createSignal<LiveState>({phase:'waiting',title:'',description:'',briefing:''}),[native,setNative]=createSignal<Row>(),[recordings,setRecordings]=createSignal<{id:string;created:number}[]>([]);
  const [chat,setChat]=createSignal<ChatLine[]>([]);
  const [playEnabled,setPlayEnabled]=createSignal(false),[savingPlay,setSavingPlay]=createSignal(false);
  async function setPlay(enabled:boolean){setSavingPlay(true);try{const r=await fetch('/api/play',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled})});if(!r.ok)throw Error();setPlayEnabled((await r.json()).enabled);}catch{setNotice('Could not save play mode.');}finally{setSavingPlay(false);}}
  let events:EventSource|undefined;const updateRecordings=async()=>{const r=await fetch('/api/matches');if(r.ok)setRecordings((await r.json()).sort((a:{created:number},b:{created:number})=>b.created-a.created));};
  const currentClock=()=>match()?time():native()?.simulation_s??0;
  function showLive(){id++;worker?.terminate();worker=undefined;setMatch();setObject('');setPlaying(false);setSelected();setDetail();setCounts([0,0]);setScenes([]);setTime(0);setEnd(0);setSource('snapshot');map?.reset();setRows(native()?snapshotPlot(native()!):[]);setTab('commander');setPanel(true);}
  async function recorded(id:string){try{const r=await fetch('/api/matches/'+id);if(!r.ok)throw Error();load({id,title:'Captured match',created:Date.now(),trace:new File([await r.blob()],id+'.jsonl')});}catch{setNotice('Capture could not be opened.');}}
  const availableMarks=createMemo(()=>marks().filter(m=>(!scenes().length||m.scene===scene()||m.scene===0)&&(thread()==='All'||m.thread===thread())&&(eventFilter()==='all'||/request|review|agent_|input|output/.test(m.kind))));
  const near=createMemo(()=>{const a=availableMarks(),i=a.findIndex(m=>m.time>time());const n=i<0?a.length:i;return a.slice(Math.max(0,n-12),Math.min(a.length,n+8));});
  function seek(){const request={type:'seek',id:++id,source:source(),scene:scene(),time:time(),offset:offset()};worker?.postMessage(request);}
  createEffect(seek);createEffect(()=>{const frame=rows();map?.draw(frame);});
  const playingTimer=window.setInterval(()=>{if(playing()){setTime(t=>Math.min(end(),t+.25));if(time()>=end())setPlaying(false);}},250);
  onMount(async()=>{
    events=new EventSource('/api/events');events.addEventListener('state',e=>{const state:LiveState=JSON.parse(e.data);setLive(state);if(state.phase!=='paused'&&state.phase!=='live'){setNative();if(!match())setRows([]);}void updateRecordings();});
    events.addEventListener('snapshot',e=>{const {state,snapshot}=JSON.parse(e.data);setLive(state);setNative(snapshot);if(!match())setRows(snapshotPlot(snapshot));});
    events.addEventListener('chat_history',e=>setChat(JSON.parse(e.data)));events.addEventListener('chat',e=>setChat(lines=>updateChat(lines,JSON.parse(e.data))));
    events.onerror=()=>{setLive({...live(),phase:'disconnected'});setNative();if(!match())setRows([]);};
    try {map=chart(node,setObject);map.draw(rows());}catch{setNotice('Chart requires WebGL. Replay times and records remain available.');}
    try{setLibrary(await listMatches());const r=await fetch('/api/settings');if(!r.ok)throw Error();const v=await r.json();setChoices(v.choices);setSettings(v.profiles);setPlayEnabled(v.playEnabled===true);}catch{setNotice('Could not load local library or settings.');}
  });onCleanup(()=>{events?.close();clearInterval(playingTimer);worker?.terminate();map?.destroy();});
  function load(m:MatchFiles){worker?.terminate();worker=new Worker(new URL('./replay.worker.ts',import.meta.url),{type:'module'});setPlaying(false);setSelected();setDetail();setObject('');setMarks([]);setLogs([]);setRows([]);setCounts([0,0]);setScenes([]);setTime(0);setEnd(0);setOffset(0);setThread('All');setMatch(m);map?.reset();setNotice('Indexing recording…');
    worker.onerror=e=>setNotice('Replay worker: '+e.message);worker.onmessage=({data:d})=>{if(d.type==='opened'){
      setScenes(d.scenes);setScene(d.scenes[0]??0);setCounts([d.snapshotCount,d.acmiCount]);setSource(d.snapshotCount?'snapshot':'tacview');setMarks(d.marks);setLogs(d.logs);setStart(Number.isFinite(d.start)?d.start:0);setTime(start());setEnd(d.end);setTab('commander');setNotice(`${d.snapshotCount} snapshots · ${d.acmiCount} recorded tracks${d.skipped?` · ${d.skipped} unreadable rows`:''}`);seek();
    }else if(d.type==='frame'&&id===d.id)setRows(d.rows);else if(d.type==='detail'&&selected()?.offset===d.offset)setDetail(d.row);else if(d.type==='error')setNotice(d.message);};
    worker.postMessage({type:'open',trace:m.trace,acmi:m.acmi,logs:m.logs});
  }
  async function importFiles(input:FileList|null){if(!input?.length)return;const fs=[...input],trace=fs.find(f=>/\.jsonl$/i.test(f.name)),acmi=fs.find(f=>/\.(acmi|zip|gz)$/i.test(f.name)),log=fs.filter(f=>/\.html?$/i.test(f.name));if(!trace&&!acmi){setNotice('Select a trace (.jsonl) or Tacview recording (.acmi, .zip, .gz).');return;}
    const m:MatchFiles={id:crypto.randomUUID(),title:(acmi??trace)!.name,trace,acmi,logs:log,created:Date.now()};load(m);try{await saveMatch(m);setLibrary(await listMatches());}catch{setNotice('Session is open; browser storage could not retain the imported files.');}fileInput.value='';}
  function inspect(m:Mark){setSelected(m);setDetail();if(m.kind!=='agent_prompt'||time()<m.time)setTime(m.time);setPlaying(false);worker?.postMessage({type:'detail',mark:m});}
  function profile(role:Role,change:Partial<Settings[Role]>){const next={...settings()[role],...change};const m=choices().find(x=>x.id===next.model);if(m&&!m.efforts.includes(next.effort))next.effort=m.efforts.includes('medium')?'medium':m.efforts[0];setSettings({...settings(),[role]:next});}
  async function save(){try{const r=await fetch('/api/settings',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(settings())});if(!r.ok)throw Error();setNotice('Role profiles saved for the next mission.');}catch{setNotice('Could not save profiles.');}}
  return <main><header><strong>SEA POWER <small>/ COMMANDER</small></strong><span class="state">{match()?'REPLAY':live().phase.toUpperCase()}</span><button onClick={showLive}>Live</button><button onClick={()=>{setTab('sessions');setPanel(true);void updateRecordings();}}>Sessions</button><button onClick={()=>{setTab('profiles');setPanel(true);}}>Profiles</button><button aria-pressed={panel()} onClick={()=>setPanel(!panel())}>Commander {panel()?'▸':'◂'}</button></header>
  <section class="desk"><div class="ocean"><div ref={node} class="chart"/><div class="mapbar"><button disabled={!counts()[0]} classList={{active:source()==='snapshot'}} onClick={()=>{setObject('');setSource('snapshot');}}>Snapshot</button><button disabled={!counts()[1]} classList={{active:source()==='tacview'}} onClick={()=>{setObject('');setSource('tacview');}}>Tacview</button><button onClick={()=>map?.fit()}>Fit</button></div><SymbolKey/><div class="legend">{source()==='snapshot'?'PLAYER PICTURE':'RECORDER PICTURE'} · {rows().length} tracks</div><Show when={rows().find(p=>p.id===object())}>{p=><div class="object"><b>{p().label}</b> · {p().kind} · {p().position?.map(v=>v.toFixed(3)).join(', ')??'Bearing only'}</div>}</Show></div>
  <Show when={panel()}><aside><nav><button onClick={()=>setTab('commander')} classList={{active:tab()==='commander'}}>Commander</button><button onClick={()=>setTab('sessions')} classList={{active:tab()==='sessions'}}>Sessions</button><button onClick={()=>setTab('profiles')} classList={{active:tab()==='profiles'}}>Profiles</button><button onClick={()=>setTab('catalog')} classList={{active:tab()==='catalog'}}>Catalog</button></nav><div class="scroll">
  <Show when={tab()==='catalog'}><ActionCatalog/></Show>
  <Show when={!match()&&tab()!=='profiles'}><section aria-label="Game session"><h2>{live().title||'Live game'}</h2><p>{live().phase==='waiting'?'Waiting for a bridge-enabled Sea Power session.':live().phase}</p><Show when={live().description}><p>{live().description}</p></Show><Show when={live().briefing}><details open={!native()}><summary>Published briefing</summary><pre>{live().briefing}</pre></details></Show><Show when={native()}>{n=><p>Player side {live().side} · snapshot {n().snapshot_sequence} · {clock(n().simulation_s)} · {n().simulation_rate}×</p>}</Show><Show when={live().error}><small>{live().error}</small></Show></section></Show>
  <Show when={!match()&&tab()==='commander'&&native()&&live().session} keyed>{session=><LiveChat session={session} lines={chat()}/>}</Show>
  <Show when={!match()&&(tab()==='profiles'||tab()==='commander')}><label><input type="checkbox" checked={playEnabled()} disabled={savingPlay()} onChange={e=>void setPlay(e.currentTarget.checked)}/> Play with AI · allow native orders</label></Show>
  <Show when={tab()==='sessions'}><h2>Session library</h2><p>Select the matching snapshot trace and Tacview recording together. Files stay on this device.</p><button class="primary" onClick={()=>fileInput.click()}>Import recording…</button><For each={recordings()}>{m=><button class="entry" onClick={()=>void recorded(m.id)}>Bridge capture<small>{new Date(m.created).toLocaleString()}</small></button>}</For><For each={library()}>{m=><button class="entry" onClick={()=>load(m)}>{m.title}<small>{new Date(m.created).toLocaleString()}</small></button>}</For></Show>
   <Show when={tab()==='profiles'}><h2>Before the mission</h2>
     <form onSubmit={e=>{e.preventDefault();void save();}}>
       <For each={['theater','subagents'] as Role[]}>{role=><fieldset>
         <legend>{role==='theater'?'Theater commander':'Task commanders'}</legend>
         <label>Copilot model<select value={settings()[role].model} onChange={e=>profile(role,{model:e.currentTarget.value})}><For each={choices()}>{m=><option value={m.id} selected={settings()[role].model===m.id}>{m.name}</option>}</For></select></label>
         <label>Reasoning<select onChange={e=>profile(role,{effort:e.currentTarget.value})}><For each={choices().find(m=>m.id===settings()[role].model)?.efforts}>{v=><option selected={settings()[role].effort===v}>{v}</option>}</For></select></label>
         <label>Working context preference<select onChange={e=>profile(role,{context:e.currentTarget.value as 'standard'|'long'})}><For each={['standard','long']}>{v=><option selected={settings()[role].context===v}>{v}</option>}</For></select></label>
         <small>Provider window: model-managed · {choices().find(m=>m.id===settings()[role].model)?.contextWindow.toLocaleString()} tokens (catalog).</small>
         <label>Review interval (simulated seconds)<input type="number" min="1" step="1" required value={settings()[role].reviewIntervalSeconds||''} onInput={e=>profile(role,{reviewIntervalSeconds:e.currentTarget.valueAsNumber})}/></label>
       </fieldset>}</For>
       <p><small>Review intervals use the game clock. Saved profiles take effect on the next mission.</small></p>
       <button class="primary" type="submit">Save profiles</button>
     </form>
   </Show>
   <Show when={tab()==='commander'}><h2>{match()?'Match transcript':'Commander'}</h2><Show when={!match()}><p>Open a recording in Sessions to inspect a turn.</p></Show><Show when={match()}><div class="filters"><select aria-label="Thread" onChange={e=>setThread(e.currentTarget.value)}><For each={['All',...new Set(marks().map(m=>m.thread))]}>{t=><option>{t}</option>}</For></select><select aria-label="Timeline filter" onChange={e=>setEventFilter(e.currentTarget.value)}><option value="decisions">Agent turns</option><option value="all">All events</option></select></div>
    <For each={near()}>{m=><button class="entry" classList={{active:selected()?.offset===m.offset}} onClick={()=>inspect(m)}><time>{clock(m.time)}</time> {m.label}<small>{m.kind==='agent_prompt'?promptPlacementAt(m,time()):m.thread}</small></button>}</For>
    <Show when={detail()}>{r=><section class="details"><h3>Recorded details</h3>
      <Show when={selected()?.kind==='agent_prompt'}><p>Prompt at playhead: <strong>{promptPlacementAt(selected()!,time())}</strong></p></Show>
      <Show when={r().mission_session?.model_update}><details open><summary>Exact model packet</summary><pre>{JSON.stringify(r().mission_session.model_update,null,2)}</pre></details></Show><details open={!r().mission_session?.model_update}><summary>Original record</summary><pre>{JSON.stringify(r(),null,2)}</pre></details></section>}</Show><Show when={logs().length}><details><summary>Game logs ({logs().length})</summary><For each={logs().filter(x=>x.time!==null&&Math.abs(x.time!-time())<30).slice(0,30)}>{v=><p>{v.label}</p>}</For><details><summary>Untimed wall-clock entries</summary><For each={logs().filter(x=>x.time===null)}>{v=><p>{v.label}</p>}</For></details></details></Show></Show></Show>
  </div></aside></Show></section><footer><div class="transport"><button disabled={!end()} onClick={()=>setPlaying(!playing())}>{playing()?'Pause':'Play'}</button><button aria-label="Back one second" onClick={()=>setTime(Math.max(start(),time()-1))}>−1</button><time>{clock(time())}</time><input type="range" aria-label="Playhead" min={start()} max={end()} step="any" value={time()} onInput={e=>{setPlaying(false);setTime(+e.currentTarget.value);}}/><time>{clock(end())}</time><button aria-label="Forward one second" onClick={()=>setTime(Math.min(end(),time()+1))}>+1</button></div><div class="status" role="status">{notice()} <Show when={counts()[1]&&counts()[0]}><label>Tacview offset (s) <input aria-label="Tacview offset" type="number" value={offset()} onInput={e=>setOffset(+e.currentTarget.value)}/></label></Show><Show when={scenes().length>1}><label>Scene <select value={scene()} onChange={e=>setScene(+e.currentTarget.value)}><For each={scenes()}>{s=><option>{s}</option>}</For></select></label></Show><span>Natural Earth · offline chart</span></div></footer>
  <input hidden ref={fileInput} type="file" multiple accept=".jsonl,.acmi,.gz,.zip,.html,.htm" onChange={e=>void importFiles(e.currentTarget.files)}/></main>;
}
render(App,document.getElementById('root')!);
