import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { companionHealth, steamLaunchOptions } from '../host/desktop-launch.ts';

const quote=(value:string)=>"'"+value.replaceAll("'","'\\''")+"'";
const exec=promisify(execFile);
test('Steam enables the bridge only when the running companion reports it installed', {skip:process.platform!=='linux'},async t=>{
  let health=companionHealth(true);
  const server=createServer((req,res)=>{
    if(req.url!=='/api/health')res.writeHead(404).end();
    else res.end(JSON.stringify(health));
  });
  t.after(()=>server.close());
  await once(server.listen(0,'127.0.0.1'),'listening');
  const addr=server.address();assert.ok(addr&&typeof addr!=='string');
  const args=['path with spaces','',"don't expand $HOME"];
  const command=[process.execPath,'-p','JSON.stringify([process.env.WINEDLLOVERRIDES,...process.argv.slice(1)])','--',...args];
  const expanded=steamLaunchOptions(addr.port).replace('%command%',command.map(quote).join(' '));
  const run=async()=>JSON.parse((await exec('/bin/sh',['-c',expanded],{env:{...process.env,WINEDLLOVERRIDES:'dxgi=n;winhttp=n'}})).stdout);
  assert.deepEqual(await run(),['dxgi=n;winhttp=n;winhttp=n,b',...args]);
  health=companionHealth(false);
  assert.deepEqual(await run(),['dxgi=n;winhttp=n;winhttp=b',...args]);
  health={app:'other',bridgeInstalled:true};
  assert.deepEqual(await run(),['dxgi=n;winhttp=n;winhttp=b',...args]);
  await once(server.close(),'close');
  assert.deepEqual(await run(),['dxgi=n;winhttp=n;winhttp=b',...args]);
});
