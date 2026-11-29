import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { mkdir, open, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep, join } from 'node:path';
import {companionModels,providerCatalog,checkTeam,CommanderConfigError} from './providers.ts';
import {providerActions,ProviderError} from './provider-actions.ts';
import {endpointProviders,EndpointError} from './endpoint-providers.ts';
import {profileLibrary,ProfileError} from './profile-library.ts';
import {nextMatchSettings,activeRoles,type CommanderSide} from '../shared/settings.ts';
import {LiveSession,gamePath} from './live.ts';
import {browserEvents} from './browser-events.ts';
import {Cinematic,validCinema} from './cinematic.ts';
import {ScenarioCatalog} from './scenarios.ts';
import {ScenarioLauncher} from './scenario-launch.ts';
import {catalog} from './catalog.ts';
import {freezeProfiles} from './match-files.ts';
import {openTheater,type ChatLine} from './theater.ts';
import {ReplacementError} from './message-inbox.ts';
import {chatRange,compactRecording,deleteRecording,linkRecordingSides,listRecordings,recordedTacview,recordedChat} from './replay-files.ts';
import {estimatedContactMotions} from '../shared/contact-motion.ts';
import {SnapshotLossHistory} from '../shared/snapshot-losses.ts';
import {companionAppId,companionHealth,companionHealthPath,defaultCompanionPort,dispatchDesktop,hasBridge} from './desktop-launch.ts';

const root=fileURLToPath(new URL('../../dist/companion/',import.meta.url));
const port=Number(process.env.COMPANION_PORT??defaultCompanionPort),openDesktop=process.argv.includes('--open');
const instance=crypto.randomUUID();let stopping=false;
async function desktopError(message:string){
  console.error(message);
  if(openDesktop)await dispatchDesktop('notify-send',['Sea Power Commander',message]).catch(()=>{});
}
async function openBrowser(url:string){
  try{await dispatchDesktop('xdg-open',[url]);}
  catch{await desktopError(`Could not open the browser. Open ${url} manually.`);}
}
if(openDesktop&&!(await stat(resolve(root,'index.html')).catch(()=>undefined))?.isFile()){
  await desktopError('Companion web files not found. Run npm run build in the project directory.');
  throw Error('Companion web files not found');
}
const data=resolve(process.env.COMPANION_DATA_DIR || '.companion');
const matches=resolve(data,'matches');
const game=gamePath(),live=new LiveSession(game,data);
const opposing=new LiveSession(game,data,()=>live.presentationDirectory);
const scenarios=new ScenarioCatalog(game),launch=new ScenarioLauncher(game,live);
const cinema=new Cinematic(live,data);await cinema.start();
const models=companionModels(),endpoints=await endpointProviders(models),providers=providerActions(models),library=await profileLibrary(data);
const playPath=resolve(data,'play-mode.json');
let saveSnapshots=false;
try{const saved=JSON.parse(await readFile(playPath,'utf8'));live.playEnabled=saved?.enabled===true;live.autoExitOnCompletion=saved?.autoExitOnCompletion===true;saveSnapshots=saved?.saveSnapshots===true;}
catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')live.playEnabled=true;else{saveSnapshots=true;console.warn('Could not read saved play mode; live AI is disabled and snapshots will be kept.');}}
const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.geojson':'application/geo+json','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const playMode=(side=live)=>({enabled:side.playEnabled,epoch:side.playEpoch});
let playWrites=Promise.resolve();
let replayDeletes=Promise.resolve();
const recordingActive=(id:string)=>live.isRecording(id)||opposing.isRecording(id);
const archiveWrites=new Set<Promise<void>>();
function finishRecording(id:string,flushed:Promise<boolean>){
  const preference=playWrites.then(()=>saveSnapshots);
  const job=Promise.all([flushed,preference]).then(async([complete,keepSnapshots])=>{
    if(complete&&!keepSnapshots&&!recordingActive(id))await compactRecording(join(matches,id+'.jsonl'),()=>recordingActive(id));
  }).catch(()=>console.warn('Could not remove snapshots from a completed recording.'))
    .finally(()=>{archiveWrites.delete(job);live.emit('recordings');});
  archiveWrites.add(job);
}
live.on('recording_ended',finishRecording);opposing.on('recording_ended',finishRecording);
function commanderFor(live:LiveSession,side:CommanderSide){
const nextSettings=()=>nextMatchSettings(library.value,side);
let matchProfiles=nextSettings(),matchId:string|undefined,agent:ReturnType<typeof openTheater>|undefined;
let previousClose=Promise.resolve(),retryOpenAfter=0,startup:AbortController|undefined;
live.on('state',()=>{if(stopping||matchId===live.state.session)return;matchId=live.state.session;matchProfiles=matchId?freezeProfiles(matches,matchId,nextSettings()):nextSettings();const old=agent;agent=undefined;
  startup?.abort();retryOpenAfter=0;
  if(old)previousClose=previousClose.then(()=>old).then(x=>x.close()).catch(()=>{});});
live.on('play_mode',()=>{startup?.abort();retryOpenAfter=0;});
function startAgent(automatic:boolean){
  const session=matchId,snapshot=live.snapshot,epoch=live.playEpoch;
  if(stopping||!live.playEnabled||!session||!snapshot)return;
  if(automatic&&(agent||snapshot.simulation_rate<=0||live.compressionHeld||Date.now()<retryOpenAfter))return;
  if(agent)return agent;
  const selected=matchProfiles,closing=previousClose,link=snapshot.session_id;
  const auth=new AbortController();startup=auth;
  const current=()=>!stopping&&live.state.session===session&&live.snapshot?.session_id===link&&live.playEnabled&&live.playEpoch===epoch&&
    (!automatic||live.snapshot!.simulation_rate>0&&!live.compressionHeld);
  const opening=(async()=>{
    try{
      await closing; // A quick reattach can reopen the same match database.
      if(!current())throw Error('Commander mode or match changed');
      await checkTeam(models,selected,side,auth.signal);
      if(!current())throw Error('Commander mode or match changed');
    }finally{if(startup===auth)startup=undefined;}
    return openTheater(live,data,models,selected,session);
  })();agent=opening;
  void opening.catch(e=>{if(agent!==opening)return;agent=undefined;
    if(current()){retryOpenAfter=Date.now()+15000;live.reportChat({event:'agent_failure',text:e instanceof CommanderConfigError?e.message:'Commander could not start; check the provider and model in Commanders.',session,thread:'Theater',simulation_s:live.snapshot?.simulation_s??0});}});
  return opening;
}
// First eligible observation starts the commander even with no browser, including after a late enable.
live.on('snapshot',()=>{startAgent(true);});
return {startAgent,get current(){return matchId?matchProfiles:undefined;},get matchId(){return matchId;},get agent(){return agent;},close(){startup?.abort();const old=agent;agent=undefined;return previousClose.then(()=>old).then(x=>x?.close()).catch(()=>{});}};
}
const playerCommander=commanderFor(live,'player'),opponentCommander=commanderFor(opposing,'opponent');
let linkedOpponent:string|undefined;
function linkReplayPair(){
  const player=live.state.session,opponent=opposing.state.session,a=live.snapshot,b=opposing.snapshot;
  if(!player||!opponent||opponent===linkedOpponent||!a||!b||!live.presentationDirectory||
    join(live.presentationDirectory,'opponent')!==opposing.presentationDirectory||live.state.scenarioToken!==opposing.state.scenarioToken)return;
  const clock=a.mission_clock?.zulu_at_zero_s,spread=Math.max(3,2*Math.max(a.simulation_rate,b.simulation_rate));
  if(!Number.isFinite(clock)||clock!==b.mission_clock?.zulu_at_zero_s||Math.abs(a.simulation_s-b.simulation_s)>spread||
    Math.abs((live.state.capturedAt??0)-(opposing.state.capturedAt??0))>2000)return;
  linkedOpponent=opponent;
  void linkRecordingSides(matches,player,opponent).catch(()=>{if(linkedOpponent===opponent)linkedOpponent=undefined;});
}
live.on('snapshot',linkReplayPair);opposing.on('snapshot',linkReplayPair);
function displayLosses(side:LiveSession){
  const history=new SnapshotLossHistory();let session:string|undefined;
  // Keep the side's map evidence even when no browser is listening.
  side.on('snapshot',snapshot=>{
    if(side.state.session!==session){session=side.state.session;history.clear();}
    history.observe(snapshot);
  });
  return history;
}
const playerLosses=displayLosses(live),opponentLosses=displayLosses(opposing);
const listener=createServer(async(req,res)=>{
  try{
    const addr=listener.address(),activePort=typeof addr==='object'&&addr?addr.port:port,host=`127.0.0.1:${activePort}`;
    if(req.headers.host!==host){res.writeHead(403).end();return;}
    const url=new URL(req.url??'/',`http://${host}`);res.setHeader('X-Content-Type-Options','nosniff');
    const side=url.searchParams.get('side')==='opponent'?opposing:live,runtime=side===opposing?opponentCommander:playerCommander;
    const json=(v:unknown)=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(v));};
    if(stopping){res.writeHead(503).end('Companion is shutting down');return;}
    if(req.method==='GET'&&url.pathname===companionHealthPath){res.setHeader('X-Companion-Instance',instance);json(companionHealth(await hasBridge(game)));return;}
    if(req.method==='POST'&&(url.pathname==='/api/companion/restart'||url.pathname==='/api/companion/stop')){
      if(req.headers.origin!==`http://${host}`){res.writeHead(403).end();return;}
      const restart=url.pathname==='/api/companion/restart';
      if(restart&&!process.execve){res.writeHead(501).end('In-app restart is not available on this platform');return;}
      stopping=true;
      res.once('finish',()=>void shutdown(restart?activePort:undefined));
      res.statusCode=202;res.setHeader('Connection','close');json({instance});return;
    }
    if(req.method==='POST'&&url.pathname==='/api/game/launch'){
      if(req.headers.origin!==`http://${host}`){res.writeHead(403).end();return;}
      const error=await launch.menu();
      if(error){res.writeHead(409,{'Content-Type':'text/plain; charset=utf-8'}).end(error);return;}
      res.writeHead(202).end();return;
    }
    const withOpponent=url.searchParams.get('opponent')==='1';
    if(req.method==='GET'&&url.pathname==='/api/scenarios'){json(await scenarios.list(withOpponent));return;}
    const scenario=/^\/api\/scenarios\/([a-f0-9]{24})(\/launch)?$/.exec(url.pathname);
    if(scenario&&req.method==='GET'&&!scenario[2]){const card=await scenarios.brief(scenario[1],withOpponent);if(!card){res.writeHead(404).end();return;}json(card);return;}
    if(scenario&&req.method==='POST'&&scenario[2]){
      if(req.headers.origin!==`http://${host}`){res.writeHead(403).end();return;}
      const selected=await scenarios.get(scenario[1],withOpponent);
      if(!selected||withOpponent&&!selected.opposingOrders){res.writeHead(404).end(withOpponent?'This installed scenario has no matching opposing brief.':'Scenario not found');return;}
      if(stopping){res.writeHead(503).end('Companion is shutting down');return;}
      const error=await launch.start(selected,withOpponent?{channel:opposing,orders:selected.opposingOrders!}:undefined);
      if(error){res.writeHead(409,{'Content-Type':'text/plain; charset=utf-8'}).end(error);return;}
      res.writeHead(202).end();return;
    }
    if(req.method==='POST'&&url.pathname==='/api/game/reconnect'){
      if(req.headers.origin!==`http://${host}`){res.writeHead(403).end();return;}
      res.writeHead(await side.reconnect()?202:409).end();return;
    }
    if(req.method==='GET'&&url.pathname==='/api/catalog'){json(catalog);return;}
    if(req.method==='PUT'&&url.pathname==='/api/cinematic'){
      if(req.headers.origin!==`http://${host}`||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403).end();return;}
      let body='';for await(const chunk of req){body+=chunk;if(body.length>256){res.writeHead(413).end();return;}}
      let p;try{p=JSON.parse(body);}catch{}if(!validCinema(p)){res.writeHead(400).end('Invalid cinematic preferences');return;}
      await cinema.set(p);json(cinema.display());return;
    }
    if(req.method==='GET' && url.pathname==='/api/status'){
      const team=runtime.current??nextMatchSettings(library.value,side===live?'player':'opponent');
      const commanderModels=Object.fromEntries(await Promise.all(activeRoles(team).map(async role=>{
        const {provider,model}=team[role];return [role,{provider,model,configured:!!await models.checkAuth(provider)}];
      })));
      json({...side.state,liveBridge:!!side.profile,commanderModels,snapshotSequence:side.snapshot?.snapshot_sequence});return;
    }
    if(req.method==='GET' && url.pathname==='/api/events'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive'});
      const {send,finishBootstrap}=browserEvents(res);
      function streamSide(side:LiveSession,losses:SnapshotLossHistory,prefix=''){
        const state=()=>send(prefix+'state',side.state);const frame=()=>{const snapshot=side.snapshot;
          if(snapshot)send(prefix+'snapshot',{state:side.state,snapshot,motions:estimatedContactMotions(side.contactHistory.motion,snapshot),losses:losses.losses});};
        const chat=(line:ChatLine)=>send(prefix+'chat',line),ownership=()=>send(prefix+'ownership',side.owners);
        const play=()=>send(prefix+'play_mode',playMode(side));
        side.on('chat',chat);side.on('state',state);side.on('snapshot',frame);side.on('ownership',ownership);side.on('play_mode',play);
        res.on('close',()=>{side.off('play_mode',play);side.off('chat',chat);side.off('state',state);side.off('snapshot',frame);side.off('ownership',ownership);});
        play();state();
        return {
          picture(){if(side.snapshot){frame();ownership();}},
          history(){if(side.snapshot)send(prefix+'chat_history',side.chat);},
        };
      }
      const player=streamSide(live,playerLosses),opponent=streamSide(opposing,opponentLosses,'opponent_');
      const film=()=>send('cinematic',cinema.display());cinema.on('display',film);film();
      const autoExit=()=>send('auto_exit',{enabled:live.autoExitOnCompletion});live.on('auto_exit',autoExit);autoExit();
      const snapshots=()=>send('save_snapshots',{enabled:saveSnapshots});live.on('save_snapshots',snapshots);snapshots();
      const recordings=()=>send('recordings',null);live.on('recordings',recordings);
      const scenario=()=>send('scenario_launch',launch.state??null);launch.on('state',scenario);scenario();
      // Make both sides selectable and report their settings before sending bulk data.
      player.picture();opponent.picture();player.history();opponent.history();
      finishBootstrap();
      res.on('close',()=>{launch.off('state',scenario);cinema.off('display',film);live.off('auto_exit',autoExit);live.off('save_snapshots',snapshots);live.off('recordings',recordings);});return;
    }
    if(url.pathname==='/api/theater/prompt'&&req.method==='POST'){
      if((req.headers.origin&&req.headers.origin!==`http://${host}`)||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403).end();return;}
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>32768){res.writeHead(413).end();return;}}
      let prompt;try{prompt=JSON.parse(raw);}catch{res.writeHead(400).end();return;}
      if(typeof prompt?.text!=='string'||!prompt.text.trim()){res.writeHead(400).end('Empty prompt');return;}
      if(prompt.request_id!==undefined&&(typeof prompt.request_id!=='string'||!/^([\da-f]{8}-)([\da-f]{4}-){3}[\da-f]{12}$/i.test(prompt.request_id))){res.writeHead(400).end('Invalid request ID');return;}
      if((prompt.mode!==undefined&&prompt.mode!=='queue'&&prompt.mode!=='steer')||(prompt.replaces_submission!==undefined&&(!Number.isSafeInteger(prompt.replaces_submission)||prompt.replaces_submission<1))){
        res.writeHead(400).end('Invalid message mode or replacement ID');return;
      }
      if(!side.playEnabled){res.writeHead(409).end('AI Commander is off');return;}
      if(!runtime.matchId||prompt.session!==runtime.matchId||!side.snapshot){res.writeHead(409).end('Match changed or not live');return;}
      const epoch=side.playEpoch,opening=runtime.startAgent(false);
      const current=()=>!stopping&&side.playEnabled&&side.playEpoch===epoch&&prompt.session===runtime.matchId&&opening===runtime.agent;
      try{
        const commander=await opening;
        if(!commander||!current()){res.writeHead(409).end('AI Commander mode or match changed');return;}
        const receipt=await commander.send(prompt.text,prompt.request_id??crypto.randomUUID(),{mode:prompt.mode,replaces_submission:prompt.replaces_submission});res.statusCode=202;json(receipt);
      }catch(e){if(!side.playEnabled||side.playEpoch!==epoch||prompt.session!==runtime.matchId)res.writeHead(409).end('AI Commander mode or match changed');
        else if(e instanceof ReplacementError){res.statusCode=409;json({status:e.status,reason:e.message});}
        else if(e instanceof CommanderConfigError)res.writeHead(409).end(e.message);
        else res.writeHead(503).end('Theater unavailable');}return;
    }
    const changingAutoExit=url.pathname==='/api/auto-exit';
    const changingSnapshots=url.pathname==='/api/save-snapshots';
    if((url.pathname==='/api/play'||changingAutoExit||changingSnapshots)&&req.method==='PUT'){
      const sharedSetting=changingAutoExit||changingSnapshots,checkOrigin=sharedSetting||req.headers.origin!==undefined;
      if((checkOrigin&&req.headers.origin!==`http://${host}`)||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403).end();return;}
      if(sharedSetting&&side===opposing){res.writeHead(400).end('This setting applies to both sides');return;}
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>(side===opposing?24576:128)){res.writeHead(413).end();return;}}
      let value;try{value=JSON.parse(raw);}catch{res.writeHead(400).end();return;}if(typeof value?.enabled!=='boolean'){res.writeHead(400).end();return;}
      if(side===opposing){
        if(!opposing.configureOpponent(value.enabled,typeof value.brief==='string'?value.brief:'')){res.writeHead(400).end('Enter opposing orders (1–4,000 characters); an attached mission keeps its opening orders.');return;}
        json(playMode(opposing));return;
      }
      const save=playWrites.then(async()=>{
        const prefs={enabled:live.playEnabled,autoExitOnCompletion:live.autoExitOnCompletion,saveSnapshots};
        if(changingAutoExit)prefs.autoExitOnCompletion=value.enabled;
        else if(changingSnapshots)prefs.saveSnapshots=value.enabled;
        else prefs.enabled=value.enabled;
        await mkdir(data,{recursive:true,mode:0o700});const tmp=playPath+'.'+crypto.randomUUID();await writeFile(tmp,JSON.stringify(prefs),{mode:0o600});await rename(tmp,playPath);
        if(changingAutoExit){live.autoExitOnCompletion=prefs.autoExitOnCompletion;return {enabled:live.autoExitOnCompletion};}
        if(changingSnapshots){saveSnapshots=prefs.saveSnapshots;live.emit('save_snapshots');return {enabled:saveSnapshots};}
        live.playEnabled=prefs.enabled;return playMode();
      });playWrites=save.then(()=>{},()=>{});json(await save);return;
    }
    if(req.method==='GET'&&url.pathname==='/api/matches'){json(await listRecordings(matches,recordingActive));return;}
    const replay=/^\/api\/matches\/([\da-f-]{36})(?:\/(tacview|chat))?$/.exec(url.pathname);
    if(req.method==='DELETE'&&replay&&!replay[2]){
      if(req.headers.origin!==`http://${host}`){res.writeHead(403).end();return;}
      const selection={id:replay[1],player:url.searchParams.get('player')??undefined,opponent:url.searchParams.get('opponent')??undefined};
      const deleting=replayDeletes.then(()=>deleteRecording(matches,selection,recordingActive));
      replayDeletes=deleting.then(()=>{},()=>{});
      const result=await deleting;
      if(result==='active'){res.writeHead(409).end('This match is still recording. Finish the match before deleting it.');return;}
      if(result==='changed'){res.writeHead(409).end('The recorded sides changed. Check the replay entry and try again.');return;}
      res.writeHead(result==='missing'?404:204).end();return;
    }
    if(req.method==='GET'&&replay){
      const trace=await open(join(matches,replay[1]+'.jsonl'),'r').catch(()=>undefined);
      if(!trace){res.writeHead(404).end();return;}
      try{
        const info=await trace.stat();if(!info.isFile()){res.writeHead(404).end();return;}
        if(replay[2]==='chat'){
          const after=url.searchParams.get('after');
          if(after===null&&!info.size){res.writeHead(404).end();return;}
          if(after!==null&&(!/^\d+$/.test(after)||!Number.isSafeInteger(Number(after)))){res.writeHead(400).end();return;}
          const abort=new AbortController();res.once('close',()=>abort.abort());
          const {start,end}=after===null?{start:0,end:info.size}:await chatRange(trace,info.size,Number(after));
          if(res.destroyed)return;
          res.setHeader('X-Chat-Start',String(start));res.setHeader('X-Chat-End',String(end));
          res.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-store'});
          if(start===end){res.end();return;}
          await pipeline(recordedChat(trace,end,abort.signal,start),res).catch(()=>res.destroy());return;
        }
        const tacview=replay[2]==='tacview';
        const source=tacview?await recordedTacview(game,trace,info.birthtimeMs):undefined;
        const size=tacview?source?.size:info.size;
        if(!size||res.destroyed){res.writeHead(404).end();return;}
        res.writeHead(200,{'Content-Type':tacview?'application/octet-stream':'application/x-ndjson','Content-Length':size,'Cache-Control':'no-store'});
        const stream=source?createReadStream(source.file,{end:size-1}):trace.createReadStream({start:0,end:size-1,autoClose:false});
        await pipeline(stream,res).catch(()=>res.destroy());return;
      }finally{await trace.close();}
    }
    if(url.pathname==='/api/settings'&&req.method==='GET'){json({playEnabled:live.playEnabled,autoExitOnCompletion:live.autoExitOnCompletion,saveSnapshots,canLaunchGame:process.platform==='linux'});return;}
    if(url.pathname==='/api/commanders'||url.pathname==='/api/providers'){
      const catalog=url.pathname==='/api/providers';
      if(req.method==='GET'){json(catalog?(await providerCatalog(models)).map(p=>({...p,endpoint:endpoints.config(p.id)})):{library:library.value,warning:library.warning,current:{player:playerCommander.current,opponent:opponentCommander.current}});return;}
      if(req.method!=='POST'){res.writeHead(405).end();return;}
      if(req.headers.origin!==`http://${host}`||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403).end();return;}
      const chunks:Buffer[]=[];let bytes=0;for await(const chunk of req){bytes+=chunk.length;if(bytes>65536){res.writeHead(413).end();return;}chunks.push(chunk);}
      let input;try{input=JSON.parse(Buffer.concat(chunks).toString());}catch{}if(!input||typeof input!=='object'){res.writeHead(400).end('Expected a JSON object');return;}
      try{json(!catalog?await library.change(input):input.action==='save_endpoint'?await endpoints.save(input):await providers.run(input));}
      catch(e){if(!(e instanceof ProviderError||e instanceof ProfileError||e instanceof EndpointError))throw e;res.writeHead(409).end(e.message);}return;
    }
    if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405).end();return;}
    const path=resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
    if(!path.startsWith(resolve(root)+sep)){res.writeHead(404).end();return;}
    let file;try{file=await stat(path);}catch{res.writeHead(404).end();return;}if(!file.isFile()){res.writeHead(404).end();return;}
    res.writeHead(200,{'Content-Type':types[extname(path)]??'application/octet-stream','Content-Length':file.size,
      ...(extname(path)==='.html'?{'Cache-Control':'no-cache'}:{})});
    if(req.method==='HEAD'){res.end();return;}const stream=createReadStream(path);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  }catch{if(!res.headersSent)res.writeHead(500);res.end('Companion request failed');}
});
listener.on('error',async(e:NodeJS.ErrnoException)=>{
  if(openDesktop&&e.code==='EADDRINUSE'){
    const url=`http://127.0.0.1:${port}/`;
    const health=await fetch(new URL(companionHealthPath,url),{signal:AbortSignal.timeout(2000),redirect:'error'}).then(async r=>r.ok?await r.json():null).catch(()=>null);
    if(health?.app===companionAppId){await openBrowser(url);return;}
  }
  process.exitCode=1;await desktopError(e.code==='EADDRINUSE'?`Port ${port} is already in use.`:`Companion could not listen: ${e.message}`);
});
listener.listen(port,'127.0.0.1',()=>{
  live.start();opposing.start();const addr=listener.address(),url=`http://127.0.0.1:${typeof addr==='object'&&addr?.port}/`;
  console.log(`Sea Power Commander: ${url}`);if(openDesktop)void openBrowser(url);
});
async function shutdown(restartPort?:number){
  // Closing the wire lets the game's bridge clean up only its own work. Do not stop Sea Power.
  launch.close();const filmSaved=cinema.close(),flushed=live.close(),opponentFlushed=opposing.close();
  const closed=new Promise<void>(ok=>listener.close(()=>ok()));listener.closeAllConnections();
  providers.close();await Promise.all([filmSaved,flushed,opponentFlushed,closed,playWrites,replayDeletes,...archiveWrites,library.flushed(),playerCommander.close(),opponentCommander.close()]);
  if(restartPort!==undefined){
    try{
      // Replace this host on the same port, without --open (the existing tab reloads itself).
      process.execve!(process.execPath,[process.execPath,...process.execArgv,fileURLToPath(import.meta.url)],{...process.env,COMPANION_PORT:String(restartPort)});
    }catch{console.error('Could not restart the companion.');process.exitCode=1;}
  }
}
process.once('SIGTERM',()=>{if(!stopping){stopping=true;void shutdown();}});
