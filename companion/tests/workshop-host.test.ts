import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {encodePrivate,readPrivate} from '../host/private-config.ts';
import {bridgeRevision} from '../host/live.ts';

test('Workshop: replay-only startup, native and browser controls, private origin, parent exit', {timeout:20_000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'Commander Workshop '));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const game=join(dir,'Game'),root=join(dir,'discovery'),offer=join(root,'1'.repeat(32));
  const ticket='a'.repeat(32);
  await mkdir(offer,{recursive:true});await writeFile(join(offer,'ready'),ticket+'\n'+bridgeRevision);
  await writeFile(join(offer,'preview'),'menu\n\n\n');
  const script=process.env.COMPANION_SMOKE_ENTRY??fileURLToPath(new URL('../host/server.ts',import.meta.url));
  const child=spawn(process.env.COMPANION_SMOKE_NODE??process.execPath,[script,'--workshop'],{
    env:{...process.env,COMPANION_PORT:'0',COMPANION_DATA_DIR:dir,COMPANION_CONFIG_DIR:join(dir,'config'),COMPANION_DISCOVERY_ROOT:root,SEA_POWER_GAME_DIR:game},
    stdio:['pipe','pipe','inherit'],
  });
  const exited=once(child,'exit');t.after(async()=>{if(child.exitCode===null&&child.signalCode===null)child.kill();await exited;});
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
  send({action:'opponent',enabled:true});assert.equal((await next()).opponent,true);
  assert.equal((await put('/api/cinematic',{enabled:true})).status,200);assert.equal((await next()).cinematic,true);
  send({action:'snapshots',enabled:true});assert.equal((await next()).snapshots,true);
  send({action:'profile',revision:state.revision,side:'player',id:'economy'});state=await next();assert.equal(state.assigned.player,'economy');
  send({action:'lite',revision:state.revision,side:'player',enabled:true});assert.equal((await next()).lite.player,true);
  send({action:'master',enabled:false});do{state=await next();}while(state.master);
  assert.equal((await put('/api/save-snapshots',{enabled:false})).status,409);
  child.stdin.end();assert.deepEqual(await exited,[0,null]);
});

test('Windows provider secrets round-trip through user-scoped DPAPI', {skip:process.platform!=='win32'},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'workshop-secret-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const payload={token:'fixture-value-only'};const text=await encodePrivate(payload);
  assert.ok(!text.includes(payload.token));const path=join(dir,'config.json');await writeFile(path,text);
  assert.deepEqual(await readPrivate(path),payload);
});
