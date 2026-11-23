import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { mkdir, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { copilotModels,provider } from './copilot.ts';
import { defaults, validSettings, withReviewDefaults, type Settings } from '../shared/settings.ts';
import {LiveSession,gamePath} from './live.ts';
import {catalog} from './catalog.ts';
import {freezeProfiles} from './match-files.ts';
import {openTheater,type ChatLine} from './theater.ts';
import {matchingTacview,recordedChat} from './replay-files.ts';
import {estimatedContactMotions} from '../shared/contact-motion.ts';

const root=fileURLToPath(new URL('../../dist/companion/',import.meta.url));
const data=resolve(process.env.COMPANION_DATA_DIR || '.companion');
const game=gamePath(),live=new LiveSession(game,data);
const models=copilotModels();
const choices=models.getModels('github-copilot').map(m=>({id:m.id,name:m.name,contextWindow:m.contextWindow,
  efforts:m.thinkingLevelMap ? Object.entries(m.thinkingLevelMap).filter(([,v])=>v!==null).map(([k])=>k) : ['default']}));
const profilePath=resolve(data,'profiles.json');let profiles:Settings=structuredClone(defaults);
const playPath=resolve(data,'play-mode.json');
try{live.playEnabled=JSON.parse(await readFile(playPath,'utf8')).enabled===true;}catch{/* First launch is observe-only. */}
try {const saved=withReviewDefaults(JSON.parse(await readFile(profilePath,'utf8')));if(validSettings(saved,choices))profiles=saved;}
catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')console.warn('Could not read saved profiles; using defaults.');}
const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.geojson':'application/geo+json','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const settingsWrites=()=>({profiles,choices,provider:'github-copilot',providerContextMode:'model-managed',playEnabled:live.playEnabled});
let matchProfiles:Settings=profiles,matchId:string|undefined,agent:ReturnType<typeof openTheater>|undefined;
let previousClose=Promise.resolve();
live.on('state',()=>{if(matchId===live.state.session)return;matchId=live.state.session;matchProfiles=matchId?freezeProfiles(resolve(data,'matches'),matchId,profiles):structuredClone(profiles);const old=agent;agent=undefined;
  if(old)previousClose=previousClose.then(()=>old).then(x=>x.close()).catch(()=>{});});
let retryOpenAfter=0;
// First advancing observation starts the opted-in session, even with no web client.
live.on('snapshot',()=>{if(!live.playEnabled||!matchId||agent||!live.snapshot?.simulation_rate||Date.now()<retryOpenAfter)return;
  const session=matchId,selected=matchProfiles,link=live.snapshot.session_id,closing=previousClose;
  const current=()=>live.state.session===session&&live.snapshot?.session_id===link&&live.playEnabled;
  const opening=(async()=>{
    await closing; // A quick reattach can reopen the same match database.
    if(!current())throw Error('Match changed');
    if(!await models.checkAuth(provider))throw Error('Copilot sign-in required');
    if(!current())throw Error('Match changed');
    return openTheater(live,data,models,provider,selected,session);
  })();agent=opening;
  void opening.catch(()=>{if(agent===opening){agent=undefined;retryOpenAfter=Date.now()+15000;live.reportChat({event:'agent_failure',text:'Commander could not start; check sign-in and selected model.',session,thread:'Theater',simulation_s:live.snapshot?.simulation_s??0});}});
});
const listener=createServer(async(req,res)=>{
  try{
    const addr=listener.address();const host=`127.0.0.1:${typeof addr==='object'&&addr?addr.port:34731}`;
    if(req.headers.host!==host){res.writeHead(403).end();return;}
    const url=new URL(req.url??'/',`http://${host}`);res.setHeader('X-Content-Type-Options','nosniff');
    const json=(v:unknown)=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(v));};
    if(req.method==='GET'&&url.pathname==='/api/catalog'){json(catalog);return;}
    if(req.method==='GET' && url.pathname==='/api/status'){json({...live.state,liveBridge:!!live.profile,copilotConfigured:!!await models.checkAuth(provider),snapshotSequence:live.snapshot?.snapshot_sequence});return;}
    if(req.method==='GET' && url.pathname==='/api/events'){
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive'});
      const send=(kind:string,value:unknown)=>{if(res.writableEnded)return;if(res.writableLength>1024*1024){res.end();return;}res.write(`event: ${kind}\ndata: ${JSON.stringify(value)}\n\n`);};
      const state=()=>send('state',live.state);const frame=()=>{const snapshot=live.snapshot;
        if(snapshot)send('snapshot',{state:live.state,snapshot,motions:estimatedContactMotions(live.contactHistory.motion,snapshot)});};
      const chat=(line:ChatLine)=>send('chat',line),ownership=()=>send('ownership',live.owners);
      live.on('chat',chat);live.on('state',state);live.on('snapshot',frame);live.on('ownership',ownership);
      res.on('close',()=>{live.off('chat',chat);live.off('state',state);live.off('snapshot',frame);live.off('ownership',ownership);});
      state();if(live.snapshot){frame();ownership();send('chat_history',live.chat);}return;
    }
    if(url.pathname==='/api/theater/prompt'&&req.method==='POST'){
      if((req.headers.origin&&req.headers.origin!==`http://${host}`)||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403).end();return;}
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>32768){res.writeHead(413).end();return;}}
      let prompt;try{prompt=JSON.parse(raw);}catch{res.writeHead(400).end();return;}
      if(typeof prompt?.text!=='string'||!prompt.text.trim()){res.writeHead(400).end('Empty prompt');return;}
      if(!matchId||prompt.session!==matchId||!live.snapshot){res.writeHead(409).end('Match changed or not live');return;}
      const session=matchId;if(!await models.checkAuth(provider)){res.writeHead(401).end('Sign in with npm run copilot:login');return;}
      if(session!==matchId){res.writeHead(409).end('Match changed');return;}
      const opening=agent??=openTheater(live,data,models,provider,matchProfiles,session);
      try{const id=await (await opening).send(prompt.text,crypto.randomUUID());res.statusCode=202;json({submission:id});}catch{if(opening===agent)agent=undefined;res.writeHead(503).end('Theater unavailable');}return;
    }
    if(url.pathname==='/api/play'&&req.method==='PUT'){
      if((req.headers.origin&&req.headers.origin!==`http://${host}`)||!req.headers['content-type']?.startsWith('application/json')){res.writeHead(403).end();return;}
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>128){res.writeHead(413).end();return;}}
      let value;try{value=JSON.parse(raw);}catch{res.writeHead(400).end();return;}if(typeof value?.enabled!=='boolean'){res.writeHead(400).end();return;}
      await mkdir(data,{recursive:true,mode:0o700});const tmp=playPath+'.'+crypto.randomUUID();await writeFile(tmp,JSON.stringify({enabled:value.enabled}),{mode:0o600});await rename(tmp,playPath);live.playEnabled=value.enabled;json({enabled:live.playEnabled});return;
    }
    if(req.method==='GET'&&url.pathname==='/api/matches'){let files:string[]=[];try{files=await readdir(resolve(data,'matches'));}catch{}json(await Promise.all(files.filter(x=>/^[\da-f-]{36}\.jsonl$/.test(x)).map(async file=>({id:file.slice(0,-6),created:(await stat(resolve(data,'matches',file))).birthtimeMs}))));return;}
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
        let next;try{next=JSON.parse(body);}catch{res.writeHead(400).end();return;}if(!validSettings(next,choices)){res.writeHead(400).end('Unsupported role profile');return;}
        await mkdir(data,{recursive:true,mode:0o700});const tmp=profilePath+'.'+crypto.randomUUID();await writeFile(tmp,JSON.stringify(next),{mode:0o600});await rename(tmp,profilePath);profiles=next;json(settingsWrites());return;
      }res.writeHead(405).end();return;
    }
    if(req.method!=='GET'&&req.method!=='HEAD'){res.writeHead(405).end();return;}
    const path=resolve(root,'.'+decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
    if(!path.startsWith(resolve(root)+sep)){res.writeHead(404).end();return;}
    let file;try{file=await stat(path);}catch{res.writeHead(404).end();return;}if(!file.isFile()){res.writeHead(404).end();return;}
    res.writeHead(200,{'Content-Type':types[extname(path)]??'application/octet-stream','Content-Length':file.size});
    if(req.method==='HEAD'){res.end();return;}const stream=createReadStream(path);stream.on('error',()=>res.destroy());res.on('close',()=>stream.destroy());stream.pipe(res);
  }catch{if(!res.headersSent)res.writeHead(500);res.end('Companion request failed');}
});
listener.on('error',e=>{console.error('Companion could not listen:',e.message);process.exitCode=1;});
listener.listen(Number(process.env.COMPANION_PORT??34731),'127.0.0.1',()=>{live.start();const addr=listener.address();console.log(`Sea Power Commander: http://127.0.0.1:${typeof addr==='object'&&addr?.port}/`);});
process.once('SIGTERM',()=>{live.close();listener.close();listener.closeAllConnections();});
