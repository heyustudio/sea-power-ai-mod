import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter, once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { bridgeMarker } from '../host/desktop-launch.ts';
import type { Row } from '../shared/replay.ts';
import { connectFixtureOffer, fixtureReady, fixtureRendezvous } from './fixture-bridge.ts';

async function withHost(dir:string,check:(origin:string)=>Promise<void>){
    const script=fileURLToPath(new URL('../host/server.ts',import.meta.url));
    const child=spawn(process.execPath,['--experimental-strip-types',script],{
      env:{...process.env,COPILOT_GITHUB_TOKEN:undefined,COMPANION_DATA_DIR:dir,SEA_POWER_GAME_DIR:join(dir,'game'),XDG_CONFIG_HOME:dir,COMPANION_PORT:'0'},
      stdio:['ignore','pipe','inherit'],
    });
    const exit=once(child,'exit'),log=createInterface({input:child.stdout});
    try{
      const [line]=await Promise.race([once(log,'line'),exit.then(()=>{throw Error('Host did not start');})]);
      const match=/^Sea Power Commander: (http:\/\/127\.0\.0\.1:\d+)\/$/.exec(line);assert.ok(match);
      await check(match[1]);
    }finally{log.close();child.kill();await exit;}
}
const putMode=(origin:string,enabled:boolean)=>fetch(origin+'/api/play',{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({enabled})});

test('Play with AI defaults on and a saved off choice survives a host restart', {timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'companion-play-mode-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const get=async(origin:string)=>(await (await fetch(origin+'/api/settings')).json()).playEnabled;
  await withHost(dir,async origin=>{
    assert.equal(await get(origin),true);
    const r=await putMode(origin,false);
    assert.equal(r.status,200);assert.equal((await r.json()).enabled,false);
  });
  await withHost(dir,async origin=>assert.equal(await get(origin),false));
});

async function liveEvents(origin:string){
  const response=await fetch(origin+'/api/events');assert.equal(response.status,200);
  const body=response.body!.getReader(),decoder=new TextDecoder();let buffer='';
  return {close:()=>body.cancel(),async take(event:string){
    for(;;){
      const end=buffer.indexOf('\n\n');
      if(end<0){const {value,done}=await body.read();assert.ok(!done,`Stream closed waiting for ${event}`);buffer+=decoder.decode(value,{stream:true});continue;}
      const [name,data]=buffer.slice(0,end).split('\n');buffer=buffer.slice(end+2);
      if(name===`event: ${event}`)return JSON.parse(data.slice(6)) as Row;
    }
  }};
}

test('a saved-off host offers an indefinite bridge, records a running match, and publishes live toggles', {timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'companion-play-live-'));t.after(()=>rm(dir,{recursive:true,force:true}));
  const game=join(dir,'game'),rendezvous=fixtureRendezvous(game),ticket='b'.repeat(32),offer=join(rendezvous,'request-'+ticket);
  const match='00000000-0000-0000-0000-000000000001';
  await mkdir(rendezvous,{recursive:true});await writeFile(join(game,bridgeMarker),'');await writeFile(join(dir,'play-mode.json'),'{"enabled":false}');
  await writeFile(join(rendezvous,'preview'),'briefing\nFixture\n\n');await fixtureReady(rendezvous,ticket);
  await withHost(dir,async origin=>{
    assert.deepEqual(await (await fetch(origin+'/api/health')).json(),{app:'sea-power-companion',bridgeInstalled:true});
    async function readOffer(){for(let i=0;i<100;i++){
      const text=await readFile(offer,'utf8').catch(()=>undefined);if(text)return text;await delay(20);
    }throw Error('No bridge offer');}
    assert.equal((await readOffer()).split('\n')[2],'off'); // No native session watchdog, whatever the AI preference.
    const bridge=await connectFixtureOffer(new EventEmitter(),rendezvous,ticket,{native_settings:[{code:'companion_match_id',known:true,value:match}]});
    const events=await liveEvents(origin),otherTab=await liveEvents(origin);
    const prompt=()=>fetch(origin+'/api/theater/prompt',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({session:match,text:'Inspect the live picture.'})});
    async function frame(seq:number,simulation_s:number){
      bridge.publish({session_id:'fixture-link',scene_generation:1,execution_profile_id:'fixture-profile',snapshot_sequence:seq,simulation_s,simulation_rate:1,contacts:[],own_units:[]});
      const {state,snapshot}=await events.take('snapshot');assert.equal(state.session,match);assert.equal(snapshot.snapshot_sequence,seq);assert.equal(snapshot.session_id,'fixture-link');
    }
    try{
      assert.equal((await events.take('play_mode')).enabled,false);assert.equal((await otherTab.take('play_mode')).enabled,false);
      await frame(1,1);await frame(2,14400);
      const off=await prompt();assert.equal(off.status,409);assert.match(await off.text(),/is off/);
      const on=await putMode(origin,true);assert.equal(on.status,200);assert.equal((await on.json()).enabled,true);
      assert.equal((await events.take('play_mode')).enabled,true);assert.equal((await otherTab.take('play_mode')).enabled,true);
      await frame(3,14401);
      const failure=await events.take('chat');assert.equal(failure.event,'agent_failure');assert.equal(failure.simulation_s,14401); // Auth was not attempted while off.
      const disabled=await putMode(origin,false);assert.equal(disabled.status,200);await disabled.json();
      assert.equal((await events.take('play_mode')).enabled,false);assert.equal((await otherTab.take('play_mode')).enabled,false);
      await frame(4,14402);
    }finally{await Promise.all([events.close(),otherTab.close()]);bridge.socket.destroy();}
  });
  const rows=(await readFile(join(dir,'matches',match+'.jsonl'),'utf8')).trim().split('\n').map(l=>JSON.parse(l));
  assert.deepEqual(rows.flatMap(r=>r.snapshot_sequence??[]),[1,2,3,4]);
  assert.equal(rows.filter(r=>r.event==='companion_session'||r.event==='companion_reattach').length,1);
});
