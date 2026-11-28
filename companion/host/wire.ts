import {createServer,type Socket} from 'node:net';
import {randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
import type {Row} from '../shared/replay.ts';

const magic=Buffer.from('SPAI\0\x01','binary'),limits:Record<number,number>={1:65536,2:1048576,4:16384,5:1024,7:131072};
// Partner of SeaPowerAi.Transport.LoopbackClient. The ticket is used once and never logged.
export async function receiveBridge(onFrame:(kind:number,row:Row)=>void,onClose:(reason:string)=>void,onAuthenticated?:()=>void){
  const key=randomBytes(32);let socket:Socket|undefined,closed=false,authenticated=false;
  const server=createServer(s=>{
    if(socket){s.destroy();return;}socket=s;const nonce=randomBytes(32);let pending:Buffer=Buffer.alloc(0),admitted=false,reason='disconnected';
    const mac=(role:string,peer:Buffer)=>createHmac('sha256',key).update(magic).update(role).update(nonce).update(peer).digest();
    s.setNoDelay(true);s.setTimeout(3000,()=>s.destroy());s.on('error',()=>{});
    s.on('close',()=>{if(!closed){close();onClose(reason);}});
    s.on('data',chunk=>{try{
      pending=pending.length?Buffer.concat([pending,chunk]):chunk;
      if(!admitted){if(pending.length<64)return;const peer=pending.subarray(0,32);if(!timingSafeEqual(mac('adapter',peer),pending.subarray(32,64)))throw Error('authentication failed');
         s.write(mac('service',peer));admitted=true;authenticated=true;s.setTimeout(0);key.fill(0);pending=pending.subarray(64);onAuthenticated?.();}
      while(pending.length>=5){const length=pending.readUInt32BE(),kind=pending[4];if(!(kind in limits)||length<2||length-1>limits[kind])throw Error('invalid bridge frame');if(pending.length<length+4)break;
        const row=JSON.parse(pending.toString('utf8',5,4+length));pending=pending.subarray(4+length);onFrame(kind,row);}
    }catch{reason='invalid bridge message';s.destroy();}});s.write(Buffer.concat([magic,nonce]));
  });
  function close(){if(closed)return;closed=true;socket?.destroy();server.close();key.fill(0);}
  await new Promise<void>((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',()=>{server.off('error',no);yes();});});
  const addr=server.address();if(!addr||typeof addr==='string')throw Error('bridge listener unavailable');
  function send(kind:3|6|8|9,row:Row|number,limit:number){
    if(closed||!authenticated||!socket?.writable)throw Error('Bridge is not connected');
    const body=Buffer.from(JSON.stringify(row));if(body.length>limit)throw Error('Bridge request exceeds wire format');
    const frame=Buffer.allocUnsafe(5+body.length);frame.writeUInt32BE(1+body.length);frame[4]=kind;body.copy(frame,5);socket.write(frame);
  }
  return {port:addr.port,key,close,get authenticated(){return authenticated&&!closed;},sendCommand:(row:Row)=>send(3,row,16384),sendReference:(row:Row)=>send(6,row,1024),
    sendPlayerMode:(commander:boolean,autoExit:boolean)=>send(8,(commander?1:0)|(autoExit?2:0),1),sendCoastalShips:(watch:Row)=>send(9,watch,16384)};
}
