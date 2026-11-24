import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {resolve,sep,extname,basename} from 'node:path';
import {loadReel} from './recording.ts';

const [file,seconds='240']=process.argv.slice(2),port=Number(process.env.SHOT_PLAYGROUND_PORT??4178);
if(!(Number(seconds)>0&&Number.isFinite(+seconds)))throw Error('Expected a positive clip length in spectator seconds.');
let initial:string|undefined;
if(file){const stream=createReadStream(file);try{const rows=createInterface({input:stream,crlfDelay:Infinity});
  initial=JSON.stringify({name:basename(file),reel:await loadReel(rows,+seconds)});}finally{stream.destroy();}}
const root=resolve('dist/shot-playground');await stat(resolve(root,'index.html'));
const mime:Record<string,string>={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.obj':'text/plain','.txt':'text/plain'};
createServer(async(req,res)=>{try{
  if(req.headers.host!==`127.0.0.1:${port}`&&req.headers.host!==`localhost:${port}`){res.writeHead(403).end();return;}
  if(req.method!=='GET'){res.writeHead(405).end();return;}
  const path=decodeURIComponent(new URL(req.url??'/',`http://localhost:${port}`).pathname);
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
  if(path==='/clip.json'){res.setHeader('Content-Type','application/json');res.end(initial??'null');return;}
  const p=resolve(root,'.'+(path==='/'?'/index.html':path));if(!p.startsWith(root+sep))throw Error();
  const bytes=await readFile(p);res.writeHead(200,{'Content-Type':mime[extname(p)]??'application/octet-stream'}).end(bytes);
}catch{res.writeHead(404).end();}}).listen(port,'127.0.0.1',()=>console.log(`Shot playground: http://127.0.0.1:${port}/`));
