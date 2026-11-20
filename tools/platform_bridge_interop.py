"""Exercise platform setters and unknown-air engagement over the actual managed/Python wire. No game/model."""
import argparse
import asyncio
import base64
import json
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT),str(ROOT/'src')]
from sea_power_ai.surface_bridge import PLATFORM_MODE,SurfaceSession,engagement_mode
from sea_power_ai.transport import LoopbackService,Message,MessageKind,TransportClosed,new_run_key
from tools.player_observer import SUPPORTED_SHA256


async def probe(dotnet,assembly):
    key=new_run_key();service=LoopbackService(key);process=None;session=SurfaceSession(SUPPORTED_SHA256)
    try:
        port=await service.start()
        process=await asyncio.create_subprocess_exec(str(dotnet),str(assembly),'--platform-control-probe',stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL)
        process.stdin.write(json.dumps({'port':port,'key':base64.b64encode(key).decode('ascii')}).encode()+b'\n');await process.stdin.drain()
        endpoint=await asyncio.wait_for(service.wait_for_adapter(),8)
        completed_engagement=False
        async def until(predicate):
            nonlocal completed_engagement
            while True:
                message=await asyncio.wait_for(endpoint.inbox.get(),5);row=session.consume(message)
                if message.kind==MessageKind.FEEDBACK and row['command_id']=='engage' and row['stage']==8:completed_engagement=True
                if predicate(message.kind,row):return row
        await until(lambda kind,row:kind==MessageKind.OBSERVATION)
        assert engagement_mode(session.execution_profile())==PLATFORM_MODE
        first=session.knowledge();actor=first['own_units'][0]['actor_id']
        for identity,kind,body in (
            ('speed',2,{'speed_knots':27}),('setting',7,{'setting_id':'weapons','setting_value':'free'}),
            ('engage',5,{'track_id':first['contacts'][0]['track_id'],'weapon_id':first['own_units'][0]['surface_weapons']['entries'][0]['weapon_id'],'rounds':1})):
            current=session.knowledge()
            command={k:current[k] for k in ('schema_version','session_id','scene_generation','objective_generation','execution_profile_id')}
            command.update(command_id=identity,actor_id=actor,source_snapshot_sequence=current['snapshot_sequence'],kind=kind,max_snapshot_wall_age_ms=10000,valid_until_sim_s=current['simulation_s']+10,**body)
            await endpoint.send(Message(MessageKind.COMMAND,json.dumps(command).encode()))
            process.stdin.write(identity.encode()+b'\n');await process.stdin.drain()
            response=await until(lambda k,r:k==MessageKind.FEEDBACK and r['command_id']==identity and r['stage'] not in (1,2))
            assert response['stage']==(3 if kind==5 else 8)
            if kind!=5:assert 'task_id' not in response
            # Prove a native response can cross the wire without a new observation.
            assert session.knowledge()['snapshot_sequence']==current['snapshot_sequence']
            process.stdin.write(b'capture\n');await process.stdin.drain()
            updated=await until(lambda k,r:k==MessageKind.OBSERVATION and r['snapshot_sequence']>current['snapshot_sequence'])
            if kind==2:assert updated['own_units'][0]['platform_controls']['command_speed_knots']==27
            if kind==7:assert next(s for s in updated['own_units'][0]['platform_controls']['settings'] if s['setting_id']=='weapons')['value']=='free'
        if not completed_engagement:await until(lambda k,r:k==MessageKind.FEEDBACK and r['command_id']=='engage' and r['stage']==8)
        process.stdin.write(b'stop\n');await process.stdin.drain()
        try:
            while True:session.consume(await endpoint.inbox.get())
        except TransportClosed:pass
        stdout,_=await asyncio.wait_for(process.communicate(),8)
        assert process.returncode==0 and b'surface_probe_ok' in stdout and session.invalidations==1
        return {'managed_python_wire':'passed','native_feedback_between_observations':True,'speed_and_posture_feedback_without_task_ids':True,'unknown_air_target_admitted':True,
            'terminal_cleanup_confirmed':True,'game_or_model_calls':0}
    finally:
        session.disconnect();await service.close()
        if process is not None and process.returncode is None:process.terminate();await process.wait()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--dotnet',type=Path,required=True);parser.add_argument('--assembly',type=Path,required=True)
    args=parser.parse_args();print(json.dumps(asyncio.run(probe(args.dotnet,args.assembly)),indent=2))
