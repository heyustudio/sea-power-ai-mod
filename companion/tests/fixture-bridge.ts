import assert from 'node:assert/strict';
import {createConnection} from 'node:net';
import {createHmac,randomBytes} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';import {once,type EventEmitter} from 'node:events';
import {LiveSession,stockHash} from '../host/live.ts';import type {Row} from '../shared/replay.ts';

function wireFrame(kind:number,row:Row){const payload=Buffer.from(JSON.stringify(row)),header=Buffer.alloc(5);header.writeUInt32BE(payload.length+1);header[4]=kind;return Buffer.concat([header,payload]);}
export const fixtureRendezvous=(game:string)=>join(game,'BepInEx/config/SeaPowerCompanion','a'.repeat(32));

/** Use the real serialized command boundary; only the native game's queue and observations are authored. */
export async function fixtureBridge(live:LiveSession,game:string,profile:Row={}){
  const dir=fixtureRendezvous(game),ticket='b'.repeat(32);
  await mkdir(dir,{recursive:true});await writeFile(join(dir,'preview'),'briefing\nFixture\n\n');await writeFile(join(dir,'ready'),ticket);await live.scan();
  return connectFixtureOffer(live,dir,ticket,profile);
}

export async function connectFixtureOffer(live:EventEmitter,dir:string,ticket:string,profile:Row={}){
  const requestPath=join(dir,'request-'+ticket),[port,secret]=(await readFile(requestPath,'utf8')).split('\n');
  const socket=createConnection(Number(port),'127.0.0.1');const iter=socket[Symbol.asyncIterator]();let bytes:Buffer=Buffer.alloc(0);
  async function take(count:number){while(bytes.length<count){const part=await iter.next();assert.equal(part.done,false);bytes=Buffer.concat([bytes,part.value]);}const out=bytes.subarray(0,count);bytes=bytes.subarray(count);return out;}
  const hello=await take(38),peer=randomBytes(32);assert.deepEqual(hello.subarray(0,6),Buffer.from('SPAI\0\x01','binary'));
  const mac=(role:string)=>createHmac('sha256',Buffer.from(secret,'base64')).update(hello.subarray(0,6)).update(role).update(hello.subarray(6)).update(peer).digest();
  socket.write(Buffer.concat([peer,mac('adapter')]));assert.deepEqual(await take(32),mac('service'));
  socket.write(wireFrame(1,{game_assembly_sha256:stockHash,controlled_side_id:'player',role:1,profile_id:'fixture-profile',...profile}));
  async function request(kind:number){const size=(await take(4)).readUInt32BE(),body=await take(size);assert.equal(body[0],kind);return JSON.parse(body.toString('utf8',1));}
  const publish=(row:Row)=>socket.write(wireFrame(2,row));
  return {socket,publish,command:()=>request(3),playerMode:()=>request(8),referenceRequest:()=>request(6),referenceAnswer:(row:Row)=>socket.write(wireFrame(7,row)),
    async assertNoMoreCommandsAfterClose(){assert.equal(bytes.length,0);assert.equal((await iter.next()).done,true);},
    async observation(row:Row){const done=once(live,'snapshot');publish(row);await done;},
    async receipt(row:Row){const done=once(live,'receipt');socket.write(wireFrame(4,row));await done;},
    async invalidate(row:Row){const done=once(live,'state');socket.write(wireFrame(5,row));await done;}};
}
