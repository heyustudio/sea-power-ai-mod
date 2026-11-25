import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep, join } from 'node:path';
import { copilotModels,provider } from './copilot.ts';
import { defaults, validSideSettings, withSideDefaults, type CommanderSide, type Settings, type SideSettings } from '../shared/settings.ts';
import {LiveSession,gamePath} from './live.ts';
import {Cinematic,validCinema} from './cinematic.ts';
import {ScenarioCatalog} from './scenarios.ts';
import {ScenarioLauncher} from './scenario-launch.ts';
import {catalog} from './catalog.ts';
import {freezeProfiles} from './match-files.ts';
import {openTheater,type ChatLine} from './theater.ts';
import {linkRecordingSides,listRecordings,matchingTacview,recordedChat} from './replay-files.ts';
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
const game=gamePath(),live=new LiveSession(game,data);
const opposing=new LiveSession(game,data,()=>live.presentationDirectory);
const scenarios=new ScenarioCatalog(game),launch=new ScenarioLauncher(game,live);
const cinema=new Cinematic(live,data);await cinema.start();
const models=copilotModels();
const choices=models.getModels('github-copilot').map(m=>({id:m.id,name:m.name,contextWindow:m.contextWindow,
  efforts:m.thinkingLevelMap ? Object.entries(m.thinkingLevelMap).filter(([,v])=>v!==null).map(([k])=>k) : ['default']}));
const profilePath=resolve(data,'profiles.json');let profiles:SideSettings=withSideDefaults(defaults);
const playPath=resolve(data,'play-mode.json');
try{live.playEnabled=JSON.parse(await readFile(playPath,'utf8'))?.enabled===true;}
catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')live.playEnabled=true;else console.warn('Could not read saved play mode; live AI is disabled.');}
try {const saved=withSideDefaults(JSON.parse(await readFile(profilePath,'utf8')));if(validSideSettings(saved,choices))profiles=saved;}
catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')console.warn('Could not read saved profiles; using defaults.');}
const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.geojson':'application/geo+json','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const settingsWrites=()=>({profiles,choices,provider:'github-copilot',providerContextMode:'model-managed',playEnabled:live.playEnabled,canLaunchGame:process.platform==='linux'});
const playMode=(side=live)=>({enabled:side.playEnabled,epoch:side.playEpoch});
let playWrites=Promise.resolve();
class SignInRequired extends Error{}
function commanderFor(live:LiveSession,side:CommanderSide){
let matchProfiles:Settings=profiles[side],matchId:string|undefined,agent:ReturnType<typeof openTheater>|undefined;
let previousClose=Promise.resolve(),retryOpenAfter=0,startup:AbortController|undefined;
live.on('state',()=>{if(stopping||matchId===live.state.session)return;matchId=live.state.session;matchProfiles=matchId?freezeProfiles(resolve(data,'matches'),matchId,profiles[side]):structuredClone(profiles[side]);const old=agent;agent=undefined;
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
      const signedIn=await models.checkAuth(provider,{signal:auth.signal});
      if(!current())throw Error('Commander mode or match changed');
      if(!signedIn)throw new SignInRequired();
    }finally{if(startup===auth)startup=undefined;}
    return openTheater(live,data,models,provider,selected,session);
  })();agent=opening;
  void opening.catch(()=>{if(agent!==opening)return;agent=undefined;
    if(current()){retryOpenAfter=Date.now()+15000;live.reportChat({event:'agent_failure',text:'Commander could not start; check sign-in and selected model.',session,thread:'Theater',simulation_s:live.snapshot?.simulation_s??0});}});
  return opening;
}
// First eligible observation starts the commander even with no browser, including after a late enable.
live.on('snapshot',()=>{startAgent(true);});
return {startAgent,get matchId(){return matchId;},get agent(){return agent;},close(){startup?.abort();const old=agent;agent=undefined;return previousClose.then(()=>old).then(x=>x?.close()).catch(()=>{});}};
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
  void linkRecordingSides(join(data,'matches'),player,opponent).catch(()=>{if(linkedOpponent===opponent)linkedOpponent=undefined;});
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
    if(req.method==='GET' && url.pathname==='/api/status'){json({...side.state,liveBridge:!!side.profile,copilotConfigured:!!await models.checkAuth(provider),snapshotSequence:side.snapshot?.snapshot_sequence});return;}
    if(req.method==='GET' && url.pathname==='/api/events'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive'});
      const send=(kind:string,value:unknown)=>{if(res.writableEnded)return;if(res.writableLength>1024*1024){res.end();return;}res.write(`event: ${kind}\ndata: ${JSON.stringify(value)}\n\n`);};
      function streamSide(side:LiveSession,losses:SnapshotLossHistory,prefix=''){
        const state=()=>send(prefix+'state',side.state);const frame=()=>{const snapshot=side.snapshot;
          if(snapshot)send(prefix+'snapshot',{state:side.state,snapshot,motions:estimatedContactMotions(side.contactHistory.motion,snapshot),losses:losses.losses});};
        const chat=(line:ChatLine)=>send(prefix+'chat',line),ownership=()=>send(prefix+'ownership',side.owners);
        const play=()=>send(prefix+'play_mode',playMode(side));
        side.on('chat',chat);side.on('state',state);side.on('snapshot',frame);side.on('ownership',ownership);side.on('play_mode',play);
        res.on('close',()=>{side.off('play_mode',play);side.off('chat',chat);side.off('state',state);side.off('snapshot',frame);side.off('ownership',ownership);});
        play();state();if(side.snapshot){frame();ownership();send(prefix+'chat_history',side.chat);}
      }
      streamSide(live,playerLosses);streamSide(opposing,opponentLosses,'opponent_');
      const film=()=>send('cinematic',cinema.display());cinema.on('display',film);film();
      const scenario=()=>send('scenario_launch',launch.state??null);launch.on('state',scenario);scenario();
      res.on('close',()=>{launch.off('state',scenario);cinema.off('display',film);});return;
    }
    if(url.pathname==='/api/theater/prompt'&&req.method==='POST'){
      if((req.headers.origin&&req.headers.origin!==`http://${host}`)||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403).end();return;}
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>32768){res.writeHead(413).end();return;}}
      let prompt;try{prompt=JSON.parse(raw);}catch{res.writeHead(400).end();return;}
      if(typeof prompt?.text!=='string'||!prompt.text.trim()){res.writeHead(400).end('Empty prompt');return;}
      if(!side.playEnabled){res.writeHead(409).end('AI Commander is off');return;}
      if(!runtime.matchId||prompt.session!==runtime.matchId||!side.snapshot){res.writeHead(409).end('Match changed or not live');return;}
      const epoch=side.playEpoch,opening=runtime.startAgent(false);
      const current=()=>!stopping&&side.playEnabled&&side.playEpoch===epoch&&prompt.session===runtime.matchId&&opening===runtime.agent;
      try{
        const commander=await opening;
        if(!commander||!current()){res.writeHead(409).end('AI Commander mode or match changed');return;}
        const id=await commander.send(prompt.text,crypto.randomUUID());res.statusCode=202;json({submission:id});
      }catch(e){if(!side.playEnabled||side.playEpoch!==epoch||prompt.session!==runtime.matchId)res.writeHead(409).end('AI Commander mode or match changed');
        else if(e instanceof SignInRequired)res.writeHead(401).end('Sign in with npm run copilot:login');
        else res.writeHead(503).end('Theater unavailable');}return;
    }
    if(url.pathname==='/api/play'&&req.method==='PUT'){
      if((req.headers.origin&&req.headers.origin!==`http://${host}`)||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403).end();return;}
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>(side===opposing?24576:128)){res.writeHead(413).end();return;}}
      let value;try{value=JSON.parse(raw);}catch{res.writeHead(400).end();return;}if(typeof value?.enabled!=='boolean'){res.writeHead(400).end();return;}
      if(side===opposing){
        if(!opposing.configureOpponent(value.enabled,typeof value.brief==='string'?value.brief:'')){res.writeHead(400).end('Enter opposing orders (1–4,000 characters); an attached mission keeps its opening orders.');return;}
        json(playMode(opposing));return;
      }
      const save=playWrites.then(async()=>{
        await mkdir(data,{recursive:true,mode:0o700});const tmp=playPath+'.'+crypto.randomUUID();await writeFile(tmp,JSON.stringify({enabled:value.enabled}),{mode:0o600});await rename(tmp,playPath);
        live.playEnabled=value.enabled;return playMode();
      });playWrites=save.then(()=>{},()=>{});json(await save);return;
    }
    if(req.method==='GET'&&url.pathname==='/api/matches'){json(await listRecordings(resolve(data,'matches')));return;}
    const replay=/^\/api\/matches\/([\da-f-]{36})(?:\/(tacview|chat))?$/.exec(url.pathname);
    if(req.method==='GET'&&replay){
      const trace=resolve(data,'matches',replay[1]+'.jsonl');const info=await stat(trace).catch(()=>undefined);
      if(!info?.isFile()){res.writeHead(404).end();return;}
      if(replay[2]==='chat'){
        if(!info.size){res.writeHead(404).end();return;}
        const abort=new AbortController();res.on('close',()=>abort.abort());
        res.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-store'});
        await pipeline(recordedChat(trace,info.size,abort.signal),res).catch(()=>res.destroy());return;
      }
      const source=replay[2]==='tacview'?await matchingTacview(game,info.birthtimeMs):{file:trace,size:info.size};
      if(!source?.size){res.writeHead(404).end();return;}
      res.writeHead(200,{'Content-Type':replay[2]?'application/octet-stream':'application/x-ndjson','Content-Length':source.size,'Cache-Control':'no-store'});
      const stream=createReadStream(source.file,{end:source.size-1});res.on('close',()=>stream.destroy());stream.on('error',()=>res.destroy());stream.pipe(res);return;
    }
    if(url.pathname==='/api/settings'){
      if(req.method==='GET'){json(settingsWrites());return;}
      if(req.method==='PUT' && (!req.headers.origin||req.headers.origin===`http://${host}`) && req.headers['content-type']?.startsWith('application/json')){
        let body='';for await(const part of req){body+=part;if(body.length>16384){res.writeHead(413).end();return;}}
        let next;try{next=JSON.parse(body);}catch{res.writeHead(400).end();return;}if(!validSideSettings(next,choices)){res.writeHead(400).end('Unsupported commander profile');return;}
        await mkdir(data,{recursive:true,mode:0o700});const tmp=profilePath+'.'+crypto.randomUUID();await writeFile(tmp,JSON.stringify(next),{mode:0o600});await rename(tmp,profilePath);profiles=next;json(settingsWrites());return;
      }res.writeHead(405).end();return;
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
  await Promise.all([filmSaved,flushed,opponentFlushed,closed,playWrites,playerCommander.close(),opponentCommander.close()]);
  if(restartPort!==undefined){
    try{
      // Replace this host on the same port, without --open (the existing tab reloads itself).
      process.execve!(process.execPath,[process.execPath,...process.execArgv,fileURLToPath(import.meta.url)],{...process.env,COMPANION_PORT:String(restartPort)});
    }catch{console.error('Could not restart the companion.');process.exitCode=1;}
  }
}
process.once('SIGTERM',()=>{if(!stopping){stopping=true;void shutdown();}});
