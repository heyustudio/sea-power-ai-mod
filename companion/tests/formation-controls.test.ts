import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createModels} from '@earendil-works/pi-ai/models';
import {fauxProvider,fauxAssistantMessage,fauxToolCall} from '@earendil-works/pi-ai/providers/faux';
import {LiveSession} from '../host/live.ts';
import {openTheater,type ChatLine} from '../host/theater.ts';
import {defaults} from '../shared/settings.ts';
import type {Row} from '../shared/replay.ts';
import {fixtureBridge} from './fixture-bridge.ts';

test('formation tools send the native roster, not just the leader or a logical group',{timeout:10000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'sp-formation-settings-')),live=new LiveSession(dir,dir),bridge=await fixtureBridge(live,dir);
  let theater:Awaited<ReturnType<typeof openTheater>>|undefined;
  try{
    const link='formation-link',member_ids=['lead','wing'];
    await bridge.observation({session_id:link,scene_generation:1,execution_profile_id:'fixture-profile',snapshot_sequence:1,simulation_s:1,simulation_rate:1,contacts:[],
      own_units:[{actor_id:'lead',formation_control:2,native_formation:{member_ids}},
        {actor_id:'wing',formation_control:3,tactical_state:{formation_leader_id:'lead',native_actions:['set_doctrine']}}]});
    live.playEnabled=true;
    const models=createModels(),fake=fauxProvider({models:[defaults.theater,defaults.subagents].map(s=>({id:s.model,reasoning:true}))});models.setProvider(fake.provider);
    const a={actor_id:'lead',link_id:link},scope='formation';
    const calls:[string,Row][]=[['set_doctrine',{...a,scope,value:'free'}],['set_sensor_power',{...a,scope,setting_id:'sensor-group-esm',state:'on'}],
      ['set_sonar_mode',{...a,scope,setting_id:'sensor-group-active-sonar',mode:'off'}],['set_radar_role',{...a,scope,role:'radar-air-search',state:'on'}],
      ['set_sensor_power',{...a,scope,setting_id:'sensor-1',state:'on'}],['assign_group',{name:'Wing',actors:['wing'],order:'Continue your current assignment'}],
      ['set_doctrine',{...a,scope,value:'tight'}]];
    let n=0;const failures:string[]=[];
    fake.setResponses(Array.from({length:13},()=> (ctx,_,__,model)=>{
      if(model.id===defaults.subagents.model)return fauxAssistantMessage('Acknowledged.');
      const last=ctx.messages.at(-1);
      if(last?.role==='toolResult'&&last.isError)failures.push(last.content.filter(b=>b.type==='text').map(b=>b.text).join(' '));
      const next=calls[n++];return next?fauxAssistantMessage(fauxToolCall(...next),{stopReason:'toolUse'}):fauxAssistantMessage('Done.');
    }));
    theater=await openTheater(live,dir,models,'faux',defaults,live.state.session!);
    const done=new Promise<void>(ok=>{function visit(line:ChatLine){if(line.event==='agent_reply'&&line.thread==='Theater'){live.off('chat',visit);ok();}}live.on('chat',visit);});
    await theater.send('Exercise the formation settings.','formation-settings');
    for(const [setting,value] of [['set-doctrine','free'],
      ['sensor-group-esm','on'],['sensor-group-active-sonar','off'],['radar-air-search','on']]){
      const command=await bridge.command();assert.deepEqual([command.actor_id,command.setting_id,command.setting_value,command.formation_member_ids],['lead',setting,value,member_ids]);
      await bridge.receipt({session_id:link,scene_generation:1,actor_id:'lead',command_id:command.command_id,simulation_s:1,stage:8,reason_code:'authored_formation_receipt'});
    }
    await done;assert.equal(failures.length,2);assert.match(failures[0]!,/sensor-power group/);assert.match(failures[1]!,/All native formation members/);
    live.close();await bridge.assertNoMoreCommandsAfterClose();
  }finally{await theater?.close();live.close();bridge.socket.destroy();await rm(dir,{recursive:true,force:true});}
});
