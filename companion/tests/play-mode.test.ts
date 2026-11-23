import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

test('Play with AI defaults on and a saved off choice survives a host restart', {timeout:10000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'companion-play-mode-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  async function withHost(check:(origin:string)=>Promise<void>){
    const script=fileURLToPath(new URL('../host/server.ts',import.meta.url));
    const child=spawn(process.execPath,['--experimental-strip-types',script],{
      env:{...process.env,COMPANION_DATA_DIR:dir,SEA_POWER_GAME_DIR:join(dir,'no-game'),XDG_CONFIG_HOME:dir,COMPANION_PORT:'0'},
      stdio:['ignore','pipe','inherit'],
    });
    const exit=once(child,'exit'),log=createInterface({input:child.stdout});
    try{
      const [line]=await Promise.race([once(log,'line'),exit.then(()=>{throw Error('Host did not start');})]);
      const match=/^Sea Power Commander: (http:\/\/127\.0\.0\.1:\d+)\/$/.exec(line);assert.ok(match);
      await check(match[1]);
    }finally{log.close();child.kill();await exit;}
  }
  const get=async(origin:string)=>(await (await fetch(origin+'/api/settings')).json()).playEnabled;
  await withHost(async origin=>{
    assert.equal(await get(origin),true);
    const r=await fetch(origin+'/api/play',{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json'},body:'{"enabled":false}'});
    assert.equal(r.status,200);assert.equal((await r.json()).enabled,false);
  });
  await withHost(async origin=>assert.equal(await get(origin),false));
});
