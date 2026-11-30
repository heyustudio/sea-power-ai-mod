import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {createServer} from 'node:http';
import {mkdtemp,readFile,readdir,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {createInterface} from 'node:readline';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {Worker} from 'node:worker_threads';
import {encodePrivate,readPrivate} from '../host/private-config.ts';
import {bridgeRevision} from '../host/live.ts';
import {defaults} from '../shared/settings.ts';

test('Workshop: replay-only startup, native and browser controls, private origin, parent exit', {timeout:20_000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'Commander Workshop '));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const game=join(dir,'Game'),root=join(dir,'discovery'),offer=join(root,'1'.repeat(32));
  const ticket='a'.repeat(32);
  await mkdir(offer,{recursive:true});await writeFile(join(offer,'ready'),ticket+'\n'+bridgeRevision);
  await writeFile(join(offer,'preview'),'menu\n\n\n');
  const script=process.env.COMPANION_SMOKE_ENTRY??fileURLToPath(new URL('../host/server.ts',import.meta.url));
  const start=()=>spawn(process.env.COMPANION_SMOKE_NODE??process.execPath,[script,'--workshop'],{
    env:{...process.env,COMPANION_PORT:'0',COMPANION_DATA_DIR:dir,COMPANION_CONFIG_DIR:join(dir,'config'),COMPANION_DISCOVERY_ROOT:root,SEA_POWER_GAME_DIR:game},
    cwd:dir,stdio:['pipe','pipe','inherit'],
  });
  const child=start(),exited=once(child,'exit');t.after(async()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();await exited;});
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const next=async()=>{for(;;){const {done,value}=await lines.next();if(done)throw Error('Host closed before acknowledging settings');if(value.startsWith('{'))return JSON.parse(value);}};
  const send=(request:object)=>child.stdin.write(JSON.stringify(request)+'\n');
  let state=await next();assert.equal(state.master,false);assert.equal(state.player,false);assert.equal(state.opponent,false);
  const origin=`http://127.0.0.1:${state.port}`;
  const put=(path:string,body:object)=>fetch(origin+path,{method:'PUT',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.deepEqual(await (await fetch(origin+'/api/matches')).json(),[]);
  assert.equal((await put('/api/play',{enabled:true})).status,409);
  await assert.rejects(readFile(join(offer,'request-'+ticket)),{code:'ENOENT'});
  send({action:'master',enabled:true});assert.equal((await next()).master,true);
  assert.equal((await (await fetch(origin+'/api/settings')).json()).canLaunchGame,false);
  assert.equal((await fetch(origin+'/api/game/launch',{method:'POST',headers:{origin}})).status,409);
  // Use only a local model-list fixture. No external credential or inference.
  const endpoint=createServer((req,res)=>{assert.equal(req.url,'/v1/models');res.end(JSON.stringify({data:[{id:'fixture'}]}));});
  endpoint.listen(0,'127.0.0.1');await once(endpoint,'listening');t.after(()=>{endpoint.closeAllConnections();endpoint.close();});
  const addr=endpoint.address();assert.ok(addr&&typeof addr!=='string');
  const post=async(path:string,body:object)=>{const res=await fetch(origin+path,{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(res.status,200);return res.json();};
  // This prompt is local and precedes any contact with GitHub. Reaching it
  // requires the packaged provider's lazy OAuth import to have succeeded.
  let login=await post('/api/providers',{action:'login',provider:'github-copilot',method:'oauth'});
  while(login.state==='working'&&!login.prompt){await delay(10);login=await post('/api/providers',{action:'status',id:login.id});}
  assert.match(login.prompt?.input.message??'',/GitHub Enterprise/);
  await post('/api/providers',{action:'cancel',id:login.id});
  const {provider}=await post('/api/providers',{action:'save_endpoint',url:`http://127.0.0.1:${addr.port}`,contextWindow:32000,reasoning:'server'});
  do{state=await next();}while(!state.profiles.length);
  assert.equal(state.profiles.length,1);assert.equal(state.profiles[0].name,'Default');assert.equal(state.assigned.player,state.assigned.opponent);
  assert.equal(state.readiness.player,'ready');assert.equal(state.player,false);assert.equal(state.opponent,false);
  const role={...defaults.theater,provider,model:'fixture',effort:'default'};
  const profile={id:crypto.randomUUID(),name:'Fixture',settings:{theater:role,subagents:role}};
  await post('/api/commanders',{revision:state.revision,profile,side:'opponent'});
  do{state=await next();}while(state.assigned.opponent!==profile.id);
  send({action:'opponent',enabled:true});assert.equal((await next()).opponent,true);
  assert.equal((await put('/api/cinematic',{enabled:true})).status,200);assert.equal((await next()).cinematic,true);
  send({action:'snapshots',enabled:true});assert.equal((await next()).snapshots,true);
  send({action:'profile',revision:state.revision,side:'player',id:profile.id});state=await next();assert.equal(state.assigned.player,profile.id);
  send({action:'lite',revision:state.revision,side:'player',enabled:true});assert.equal((await next()).lite.player,true);
  send({action:'master',enabled:false});do{state=await next();}while(state.master);
  assert.equal((await put('/api/save-snapshots',{enabled:false})).status,409);
  send({action:'master',enabled:true}); // Exit right after a change, before reading its receipt.
  child.stdin.end();assert.deepEqual(await exited,[0,null]);
  const again=start(),closed=once(again,'exit');
  try{
    for await(const line of createInterface({input:again.stdout})){
      if(!line.startsWith('{'))continue;
      const restored=JSON.parse(line);assert.equal(restored.master,true);assert.equal(restored.player,false);
      assert.equal(restored.opponent,true);assert.equal(restored.cinematic,true);assert.equal(restored.snapshots,true);
      assert.equal(restored.lite.player,true);assert.equal(restored.assigned.player,profile.id);assert.equal(restored.profiles.length,2);break;
    }
  }finally{again.stdin.end();assert.deepEqual(await closed,[0,null]);}
});

test('staged host ships a compact payload and a working QuickJS worker', {skip:!process.env.COMPANION_SMOKE_ENTRY,timeout:10000},async t=>{
  const entry=process.env.COMPANION_SMOKE_ENTRY!,app=resolve(dirname(entry),'../..');
  const files=(await readdir(app,{recursive:true,withFileTypes:true})).filter(f=>f.isFile());
  assert.ok(files.length<200,`Expected bundled host and web UI; found ${files.length} files in app/`);
  const typeboxNotice=await readFile(new URL('../THIRD_PARTY_NOTICES/typebox-LICENSE',import.meta.resolve('@earendil-works/pi-schema')),'utf8');
  assert.ok((await readFile(join(app,'HOST-LICENSES.txt'),'utf8')).includes(typeboxNotice.trimEnd()),'Missing bundled TypeBox license');
  const wasmPath=createRequire(entry).resolve('quickjs-wasi/quickjs.wasm');
  assert.equal(wasmPath,join(app,'node_modules/quickjs-wasi/quickjs.wasm'),'Worker must use the staged WASM');
  const wasm=await WebAssembly.compile(await readFile(wasmPath));
  const worker=new Worker(join(dirname(entry),'worker.js'),{workerData:{code:'return 6 * 7',tools:[],globals:[],store:{},interrupt:new SharedArrayBuffer(4),wasm}});
  t.after(()=>worker.terminate());
  const [result]=await once(worker,'message');
  assert.equal(result.type,'done',JSON.stringify(result));assert.equal(result.ok,true);assert.equal(JSON.parse(result.value),42);
});

test('Windows provider secrets round-trip through user-scoped DPAPI', {skip:process.platform!=='win32'},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'workshop-secret-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const payload={token:'fixture-value-only'};const text=await encodePrivate(payload);
  assert.ok(!text.includes(payload.token));const path=join(dir,'config.json');await writeFile(path,text);
  assert.deepEqual(await readPrivate(path),payload);
});
