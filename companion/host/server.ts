import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, extname, sep } from 'node:path';
import { copilotModels,provider } from './copilot.ts';
import { defaults, validSettings, type Settings } from '../shared/settings.ts';

const root=fileURLToPath(new URL('../../dist/companion/',import.meta.url));
const data=resolve(process.env.COMPANION_DATA_DIR || '.companion');
const models=copilotModels();
const choices=models.getModels('github-copilot').map(m=>({id:m.id,name:m.name,contextWindow:m.contextWindow,
  efforts:m.thinkingLevelMap ? Object.entries(m.thinkingLevelMap).filter(([,v])=>v!==null).map(([k])=>k) : ['default']}));
const profilePath=resolve(data,'profiles.json');let profiles:Settings=structuredClone(defaults);
try {const saved=JSON.parse(await readFile(profilePath,'utf8'));if(validSettings(saved,choices))profiles=saved;}
catch(e){if((e as NodeJS.ErrnoException).code!=='ENOENT')console.warn('Could not read saved profiles; using defaults.');}
const types:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.geojson':'application/geo+json','.json':'application/json','.svg':'image/svg+xml','.woff2':'font/woff2'};
const settingsWrites=()=>({profiles,choices,provider:'github-copilot',providerContextMode:'model-managed'});
const listener=createServer(async(req,res)=>{
  try{
    const addr=listener.address();const host=`127.0.0.1:${typeof addr==='object'&&addr?addr.port:34731}`;
    if(req.headers.host!==host){res.writeHead(403).end();return;}
    const url=new URL(req.url??'/',`http://${host}`);res.setHeader('X-Content-Type-Options','nosniff');
    const json=(v:unknown)=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(v));};
    if(req.method==='GET' && url.pathname==='/api/status'){json({phase:'offline',mode:'replay',liveBridge:false,copilotConfigured:!!await models.checkAuth(provider)});return;}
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
listener.listen(Number(process.env.COMPANION_PORT??34731),'127.0.0.1',()=>{const addr=listener.address();console.log(`Sea Power Commander: http://127.0.0.1:${typeof addr==='object'&&addr?.port}/`);});
