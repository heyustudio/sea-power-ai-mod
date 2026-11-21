"""Offline managed observation producer -> Python validated knowledge boundary. No game/model."""
import argparse
import asyncio
import base64
import json
from pathlib import Path
import sys

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from sea_power_ai.readonly_bridge import ReadOnlySession
from sea_power_ai.transport import LoopbackService,MessageKind,TransportClosed,new_run_key
from tools.player_observer import SUPPORTED_SHA256


async def probe(dotnet,assembly):
    key=new_run_key();service=LoopbackService(key);process=None;session=ReadOnlySession(SUPPORTED_SHA256)
    try:
        port=await service.start()
        process=await asyncio.create_subprocess_exec(dotnet,str(assembly),'--readonly-bridge-probe',stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,stderr=asyncio.subprocess.DEVNULL)
        process.stdin.write(json.dumps({'port':port,'key':base64.b64encode(key).decode('ascii')}).encode()+b'\n');await process.stdin.drain()
        endpoint=await asyncio.wait_for(service.wait_for_adapter(),8)
        while session.snapshots==0:session.consume(await asyncio.wait_for(endpoint.inbox.get(),5))
        knowledge=session.knowledge();contact=knowledge['contacts'][0]
        if contact.get('classification',{}).get('label')!='Whale' or contact['affiliation']!=2 or contact['affiliation_basis']!=4 or contact['age_sim_s']!=2:
            raise RuntimeError('readonly_knowledge_mismatch')
        if contact['classification'].get('detail_label')!='Humpback whale' or contact['details']['detections_known'] is not False or abs(contact['uncertainty_ellipse']['semi_major_nmi']-12)>.001:
            raise RuntimeError('readonly_detail_geometry_mismatch')
        motion=contact.get('reported_motion',{})
        if motion.get('source')!='local_detected_velocity' or abs(motion.get('speed_knots',0)-25)>.0001 or motion.get('covariance_native')!=[4,-1,9] or motion.get('state_age_sim_s')!=5 or motion.get('state_max_age_sim_s')!=10 or motion.get('state_epoch_source')!='detected_position':
            raise RuntimeError('reported_sensor_motion_mismatch')
        if contact.get('shared_position_report')!={'position_estimate':{'latitude_deg':12,'longitude_deg':34},'age_sim_s':4,'position_std_dev_native':[.4,.1]}:
            raise RuntimeError('shared_position_estimate_mismatch')
        # Never echo native IDs, payloads, private class codes or authentication material.
        if b'private_fixture_species' in json.dumps(knowledge).encode():raise RuntimeError('private_class_id_exposed')
        process.stdin.write(b'stop\n');await process.stdin.drain();process.stdin.close()
        while True:
            try:session.consume(await asyncio.wait_for(endpoint.inbox.get(),5))
            except TransportClosed:break
        session.disconnect();output,_=await asyncio.wait_for(process.communicate(),8)
        if process.returncode!=0 or output.strip()!=b'readonly_probe_ok' or session.invalidations!=1 or session.knowledge() is not None:
            raise RuntimeError('readonly_shutdown_or_invalidation_failed')
        return {'readonly_interop':'passed','validated_snapshots':session.snapshots,'invalidation_received':True,
                 'known_neutral_affiliation_preserved':True,'known_age_preserved':True,'generic_class_preserved':True,
                  'display_detail_and_ellipse_preserved':True,'unmapped_reports_remain_unknown':True,
                  'reported_motion_estimate_preserved':True,'state_freshness_separate_from_contact_age':True,
                  'received_shared_position_preserved':True,
                'private_ids_exposed':False,'knowledge_cleared_on_disconnect':True,'commands_executed':0,'game_calls':False,'model_calls':False}
    finally:
        session.disconnect();await service.close()
        if process is not None and process.returncode is None:
            process.terminate()
            try:await asyncio.wait_for(process.wait(),3)
            except TimeoutError:process.kill();await process.wait()


def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--dotnet',default='dotnet')
    parser.add_argument('--assembly',type=Path,default=ROOT.parents[1]/'adapter/SeaPowerAi.Experiment.Tests/bin/Release/net10.0/SeaPowerAi.Experiment.Tests.dll')
    args=parser.parse_args();print(json.dumps(asyncio.run(probe(args.dotnet,args.assembly.resolve())),indent=2))


if __name__=='__main__':main()
