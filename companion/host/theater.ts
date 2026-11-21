import {join} from 'node:path';
import {BACKGROUND_CONTEXT as ctx} from '@earendil-works/chord/context';
import type {Models} from '@earendil-works/pi-ai/models';
import {Harness,createRegistry,defineTool,defineExtension,AssistantEntry,LiveDoc,configure,defineDoc,type ConversationId,type Conversation,type AgentChange,type Submission,type EntryId,type LiveState as PiLiveState} from '@earendil-works/pi-durable';
import {openNodeSqliteStorage} from '@earendil-works/pi-durable/storage/sqlite/node';
import {obj,str,num,int,arr,opt,oneOf} from '@earendil-works/pi-schema';
import {verticalReport} from './vertical.ts';
import {formationReport} from './formation.ts';
import {canReturnToBase,landingReports} from './recovery.ts';
import {silentRunningReport} from './silent-running.ts';
import {doctrineReport,doctrineValues} from './doctrine.ts';
import {canJam,emconReport,emconStates,snorkelReport,snorkelActions} from './platform-switches.ts';
import {pointRef} from './point-ref.ts';
import {sensorPowerReport,radarRoleReport,radarRoles,powerStates} from './sensor-power.ts';
import {sonarModeReport,sonarModes} from './sonar-mode.ts';
import {towedArrayReport,arrayActions} from './towed-array.ts';
import {deckReport,takeoffReports,wireLaunchLimit} from './deck.ts';
import {canCancelAction,canMarkContact,canVisualIdentify,contactsByTrack,knownAffiliations} from './contacts.ts';
import {canRadioIdentify,radioBatchLimit,radioResult} from './radio.ts';
import {nativeOrder,storeReport,storeObservations} from './native-orders.ts';
import {ReportCursor} from '../shared/report-delta.ts';
import {ReviewClock} from './review-clock.ts';
import {catalogLookup} from './catalog.ts';
import {WaypointPrograms,waypointParameters,reportedObjectiveState} from './waypoint-program.ts';
import type {Settings} from '../shared/settings.ts';
import type {Row} from '../shared/replay.ts';
import type {LiveSession} from './live.ts';

import type {ChatLine,PromptPlacement} from '../shared/chat.ts';
export type {ChatLine} from '../shared/chat.ts';
type Assignment={name:string;id:ConversationId;actors:string[];order:string};
const assignments=defineDoc<{items:Assignment[]}>({kind:'commander.assignments',version:1,scope:'conversation',history:'latest',fork:'initial',initial:()=>({items:[]}),checkpointWhen:()=>false});
export function roleAgent(settings:Settings,role:keyof Settings,provider:string,window:number,instructions:string):AgentChange{
  const p=settings[role],target=Math.min(window,p.context==='standard'?272000:window);
  return {model:{provider,modelId:p.model},thinkingLevel:p.effort==='default'?undefined:p.effort as AgentChange['thinkingLevel'],instructions,
    compaction:{reserveTokens:window-target+Math.min(16384,Math.floor(target/4)),keepRecentTokens:Math.min(32000,Math.floor(target/4))}};
}
function missionAreas(areas?:Row){
  if(!areas)return null;
  return {known:areas.known,reason_code:areas.reason_code,by_id:areas.known?Object.fromEntries(areas.entries.map((a:Row)=>[a.area_id,{
    label:a.label??null,center:{latitude_deg:a.center.latitude_deg,longitude_deg:a.center.longitude_deg},moving:a.moving,completed:a.completed}])):null};
}
export function playerReport(snapshot:Row){return {link_id:snapshot.session_id,simulation_s:snapshot.simulation_s,simulation_rate:snapshot.simulation_rate,snapshot_sequence:snapshot.snapshot_sequence,
  objectives:snapshot.player_objectives?.entries?.map((e:Row)=>({objective_id:e.objective_id,name:e.text_chunks?.join(''),state:e.state,reported_state:reportedObjectiveState(e.state)})),
  mission_reports:snapshot.mission_reports?.map((r:Row)=>({kind:r.kind,text:r.text_chunks.join(''),time:r.time??null,truncated:r.truncated??false}))??null,
  mission_areas:missionAreas(snapshot.mission_areas),
  relative_reference_ids:snapshot.own_units.map((u:Row)=>u.actor_id),
  own_units:snapshot.own_units.map((u:Row)=>({id:u.actor_id,name:u.identity?.display_name,class:u.identity?.class_label,...verticalReport(u),...deckReport(u),...silentRunningReport(u),...doctrineReport(u),...emconReport(u),...snorkelReport(u),...sensorPowerReport(u),...radarRoleReport(u),...sonarModeReport(u),...towedArrayReport(u),can_radio_identify:canRadioIdentify(u),can_mark_contact:canMarkContact(u),can_visual_identify:canVisualIdentify(u),can_cancel_action:canCancelAction(u),formation:formationReport(u),...(u.kind===3||u.kind===4?{can_return_to_base:canReturnToBase(u)}:{}),speed_knots:u.speed_knots,command_speed_knots:u.platform_controls?.command_speed_knots,position:u.position,
    ...storeReport(u),can_jam:canJam(u),observed_activity:u.platform_controls?.activity??u.tactical_state?.activity??null,active_tasks:u.owned_tasks,active_waypoint:u.platform_controls?.active_waypoint??null,
    queued_waypoints:u.platform_controls?.waypoints??u.tactical_state?.waypoints,navigation:u.navigation,cancel_own_task:u.cancel_own_task})),
  reported_contacts:snapshot.contacts.length,contacts:contactsByTrack(snapshot.contacts)};}

export async function openTheater(live:LiveSession,data:string,models:Models,provider:string,settings:Settings,session:string){
  const link=live.snapshot?.session_id;
  const fresh=()=>{if(live.state.session!==session||!live.snapshot||live.snapshot.session_id!==link)throw Error('Match is no longer attached');return live.snapshot;};
  const record=(event:ChatLine['event'],text:string,data?:Row,thread='Theater')=>{if(live.state.session!==session)return;live.reportChat({event,text,data,session,thread,simulation_s:live.snapshot?.simulation_s??0});};
  const result=(data:unknown)=>({output:[{type:'text' as const,text:JSON.stringify(data)}]});
  let harness:Harness,root:Conversation;
  let routes:WaypointPrograms;
  // Admission and roster transfer touch the same ownership boundary. Serialize only
  // these short operations, never the trip, native feedback or another model turn.
  let leaseTail=Promise.resolve();function withLease<T>(fn:()=>Promise<T>){const op=leaseTail.then(fn);leaseTail=op.then(()=>{},()=>{});return op;}
  const clock=new ReviewClock();let stopped=false,dispatching=false;
  const role=(key:keyof Settings,instructions:string)=>{const m=models.getModel(provider,settings[key].model);if(!m)throw Error('Selected model unavailable');return roleAgent(settings,key,provider,m.contextWindow,instructions);};
  const current=async()=>((await harness.snapshot(assignments,root.id,ctx))?.items??[]);
  async function scope(id:ConversationId){const all=await current();const assignment=all.find(g=>g.id===id);if(!assignment&&id!==root.id)throw Error('Assignment ended');return {all,assignment,name:assignment?.name??'Theater'};}
  const lastAnswer=new Map<ConversationId,EntryId>();
  async function relayReply(c:Conversation,thread:string,submitted:Submission,model:string,placement:PromptPlacement){
    let primary=submitted.id,previous='';
    const meta=()=>({submission:primary,model});
    function finishPlacement(next:'placed'|'not placed'){
      if(placement!=='queued')return;placement=next;
      record('agent_prompt_status','',{submission:submitted.id,placement},thread);
    }
    function preview(state:Readonly<PiLiveState>){
      if(stopped||!state.run?.inputs.includes(submitted.id))return;
      finishPlacement('placed'); // Every input in Pi's run is placed, including coalesced follow-ups.
      // Pi can place several inputs in one run. Only its leading input publishes the draft.
      primary=state.run.inputs[0];if(primary!==submitted.id)return;
      const text=(state.generation?.message?.content??[]).filter(b=>b.type==='text').map(b=>b.text).join('\n');
      if(text!==previous){previous=text;record('agent_partial',text,meta(),thread);}
    }
    try{
      const watch=await harness.watchDoc(LiveDoc,c.id,ctx);
      let final:Awaited<ReturnType<Submission['wait']>>;
      try{
        if(watch){preview(watch.value);watch.start(async call=>{if(call.kind==='value')preview(call.value);});}
        final=await submitted.wait(ctx);
      }finally{await watch?.stop();}
      if(stopped)return;
      // A fast settlement can outrun the live-doc watch. A terminal input with an entry was placed.
      if(final.type==='input')finishPlacement(final.entry!=null?'placed':'not placed');
      if(final.status!=='done'||final.type!=='input'){record('agent_failure',`Turn ended: ${final.status}`,meta(),thread);return;}
      const answer=await c.commit(tx=>tx.entry(AssistantEntry,final.answer),ctx);
      if(stopped||lastAnswer.get(c.id)===final.answer)return;
      lastAnswer.set(c.id,final.answer);
      const output=(answer?.model??[]).flatMap(m=>m.role==='assistant'?m.content.filter(b=>b.type==='text').map(b=>b.text):[]).join('\n');
      record('agent_reply',output||'(No text output)',meta(),thread);
    }catch{if(!stopped)record('agent_failure','Turn interrupted',meta(),thread);}
  }
  async function deliver(c:Conversation,thread:string,text:string,id:string,sender:string,routine=false){const snapshot=fresh();if(stopped)throw Error('Theater stopped');
    const submitted=await c.submit({type:'input',requestId:id,content:text,whenBusy:routine?'reject':'followUp'},ctx);
    clock.schedule(c.id,snapshot.simulation_s,c.id===root.id?300:60);
    const admission=await submitted.status(ctx);
    const placement:PromptPlacement=admission.status==='queued'?'queued':admission.type==='input'&&admission.entry!=null?'placed':'not placed';
    const config=settings[c.id===root.id?'theater':'subagents'];record('agent_prompt',text,{sender,submission:submitted.id,placement,model:config.model,effort:config.effort},thread);
    void relayReply(c,thread,submitted,config.model,placement);return submitted.id;}
  const inspect=defineTool({name:'read_player_report',description:'Read the player-side clock, objectives, published messages, mission areas, roster, observed activity, waypoint queues, motion and contact reports. Match named areas by label in mission_areas.by_id. A center is an approach reference, not evidence of unit arrival. A bearing sector describes a direction from its origin; only position_estimate locates a contact.',parameters:obj({}),replay:'safe',
    execute:async(_,api)=>{const {all,assignment,name}=await scope(api.conversationId);const s=fresh(),r=playerReport(s);if(assignment)r.own_units=r.own_units.filter((u:Row)=>assignment.actors.includes(u.id));const packet={...r,...storeObservations(s,assignment?.actors),recent_observed_takeoffs:takeoffReports(s,assignment?.actors),recent_observed_landings:landingReports(s,assignment?.actors),assignments:all.map(({name,actors,order})=>({name,actors,order})),play_enabled:live.playEnabled,unconfirmed_orders:live.pendingRecovery.filter(x=>!assignment||assignment.actors.includes(x.actor_id))};record('agent_tool','read_player_report',{result:packet},name);return result(packet);}});
  const cursors=new Map<ConversationId,ReportCursor>();
  const changes=defineTool({name:'read_player_changes',description:'On first read omit since. Later pass the last snapshot sequence you have. A baseline replaces prior state. A delta patches that baseline: set replaces fields; patch updates nested fields; remove deletes keys. Missing fields are unchanged. Each group has its own cursor.',parameters:obj({since:opt(num())}),replay:'safe',
    execute:async({since},api)=>{const {all,assignment,name}=await scope(api.conversationId);const s=fresh(),report=playerReport(s);
      const units=report.own_units.filter((u:Row)=>!assignment||assignment.actors.includes(u.id));const owners=all.map(g=>[g.name,{actors:g.actors,order:g.order}]);
      const state={link_id:s.session_id,relative_reference_ids:report.relative_reference_ids,units:Object.fromEntries(units.map((u:Row)=>[u.id,u])),...storeObservations(s,assignment?.actors),recent_observed_takeoffs:takeoffReports(s,assignment?.actors),recent_observed_landings:landingReports(s,assignment?.actors),objectives:report.objectives,mission_reports:report.mission_reports,mission_areas:report.mission_areas,reported_contacts:report.reported_contacts,contacts:report.contacts,assignments:Object.fromEntries(owners),simulation_rate:s.simulation_rate,unconfirmed_orders:live.pendingRecovery.filter(x=>!assignment||assignment.actors.includes(x.actor_id))};
      let c=cursors.get(api.conversationId);if(!c)cursors.set(api.conversationId,c=new ReportCursor());const key=JSON.stringify([s.session_id,s.scene_generation,assignment?.actors,assignment?.order]);const packet=c.next(key,s.snapshot_sequence,s.simulation_s,state,since);
      record('agent_tool','read_player_changes',{result:packet},name);return result(packet);}});
  const speed=defineTool({name:'set_unit_speed',description:'Request a game speed for one owned unit, citing link_id from your current report. Read again after reconnect; do not repeat unconfirmed orders. Check observed speed separately.',parameters:obj({actor_id:str(),speed_knots:num(),link_id:str()}),replay:'unsafe',
    execute:async(args,api)=>{const {all,assignment,name}=await scope(api.conversationId);const owner=all.find(a=>a.actors.includes(args.actor_id));if(owner?.id!==assignment?.id)throw Error('Unit belongs to a different commander');
      if(args.link_id!==fresh().session_id)throw Error('Stale connection; read the current player report');const receipt=await live.setUnitSpeed(session,args.actor_id,args.speed_knots,name,args.link_id);record('agent_tool','set_unit_speed',{args,receipt},name);return result(receipt);}});
  const lookup=defineTool({name:'action_catalog',description:'Inspect game catalog by family or action ID; empty query lists families. Bridge evidence and callable v2 tools are distinct.',parameters:obj({query:str()}),replay:'safe',execute:async({query},api)=>{const {name}=await scope(api.conversationId);const r=catalogLookup(query);record('agent_tool','action_catalog',{query,result:r},name);return result(r);}});
  const station=defineTool({name:'return_to_station',description:'Replace only the addressed eligible follower’s waypoint queue with the stock approach to its assigned station. Read formation.on_station on a later snapshot for arrival.',parameters:obj({actor_id:str(),link_id:str()}),replay:'unsafe',
    execute:async(args,api)=>{
      const {name,reply}=await withLease(async()=>{const {all,assignment,name}=await scope(api.conversationId);
        if(all.find(g=>g.actors.includes(args.actor_id))?.id!==assignment?.id)throw Error('Unit belongs to a different commander');
        if(stopped||args.link_id!==fresh().session_id)throw Error('Stale connection; read the current player report');
        return {name,reply:live.returnToStation(session,args.actor_id,name,args.link_id)};
      });
      const response={requested:args,native_receipt:await reply};record('agent_tool','return_to_station',response,name);return result(response);
    }});
  const vertical=defineTool({name:'set_vertical_preset',description:'Select a preset_id from this unit’s current vertical_presets for set_height or set_depth. A receipt acknowledges the native order; consult later snapshots for observed_altitude_ft or observed_depth_ft.',parameters:obj({actor_id:str(),link_id:str(),action:oneOf(['set_height','set_depth']),preset_id:str()}),replay:'unsafe',
    execute:async(args,api)=>{const {all,assignment,name}=await scope(api.conversationId);if(all.find(a=>a.actors.includes(args.actor_id))?.id!==assignment?.id)throw Error('Unit belongs to a different commander');
      if(args.link_id!==fresh().session_id)throw Error('Stale connection; read the current player report');
      const native_receipt=await live.setVerticalPreset(session,args.actor_id,args.action,args.preset_id,name,args.link_id);
      const response={requested:args,native_receipt};record('agent_tool','set_vertical_preset',response,name);return result(response);}});
  const recover=defineTool({name:'return_to_base',description:'Request ordinary stock recovery for your eligible airborne aircraft at its assigned owned deck or configured virtual point. Read recent_observed_landings for later physical landing evidence.',parameters:obj({actor_id:str(),link_id:str()}),replay:'unsafe',
    execute:async(args,api)=>{const {name,reply}=await withLease(async()=>{const {all,assignment,name}=await scope(api.conversationId);
      if(all.find(g=>g.actors.includes(args.actor_id))?.id!==assignment?.id)throw Error('Unit belongs to a different commander');
      if(stopped||args.link_id!==fresh().session_id)throw Error('Stale connection; read the current player report');
      return {name,reply:live.returnToBase(session,args.actor_id,name,args.link_id)};
    });const response={requested:args,native_receipt:await reply};record('agent_tool','return_to_base',response,name);return result(response);}});
  async function assignedOrder(conversation:ConversationId,tool:string,args:{actor_id:string;link_id:string},send:(thread:string)=>Promise<Row>,describe?:(receipt:Row)=>Row){
    const {name,reply}=await withLease(async()=>{const {all,assignment,name}=await scope(conversation);
      if(all.find(g=>g.actors.includes(args.actor_id))?.id!==assignment?.id)throw Error('Unit belongs to a different commander');
      if(stopped||args.link_id!==fresh().session_id)throw Error('Stale connection; read the current player report');
      return {name,reply:send(name)};
    });const native_receipt=await reply,response={requested:args,native_receipt,...describe?.(native_receipt)};record('agent_tool',tool,response,name);return result(response);
  }
  const radio=defineTool({name:'radio_identify',description:'Hail one to eight current player-side track IDs using an assigned caller with can_radio_identify. A hail can disclose the caller. Read radio_results for the native outcome per track and later contact reports for identification.',parameters:obj({actor_id:str(),link_id:str(),track_ids:arr(str(),{minItems:1,maxItems:radioBatchLimit,uniqueItems:true})}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'radio_identify',a,name=>live.radioIdentify(session,a.actor_id,a.track_ids,name,a.link_id),radioResult)});
  const stores=defineTool({name:'issue_native_order',description:'Submit one stock game order for an assigned unit. Use the unit’s reported weapon IDs, current plotted tracks or published points. attack uses native selection; engage_estimate needs its separate legacy capability. release_owned_task takes an exact task_id from active_tasks. The receipt is separate from launch, deployment and objective evidence.',parameters:obj({actor_id:str(),link_id:str(),order:nativeOrder}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'issue_native_order',a,name=>{
      if((a.order.op==='drop_sonobuoy_at_waypoint'&&routes.busy(a.actor_id))||(a.order.op==='release_owned_task'&&routes.ownsTask(a.actor_id,a.order.task_id)))throw Error('This unit’s navigation program owns the route');
      return live.issueNativeOrder(session,a.actor_id,a.order,name,a.link_id);
    })});
  const mark=defineTool({name:'mark_contact',description:'Set the affiliation label on the shared player-side plot. Use an assigned unit with can_mark_contact and an exact track_id from contacts. Check the track’s reported affiliation in a later snapshot.',parameters:obj({actor_id:str(),link_id:str(),track_id:str(),affiliation:oneOf(knownAffiliations)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'mark_contact',a,name=>live.markContact(session,a.actor_id,a.track_id,a.affiliation,name,a.link_id))});
  const visual=defineTool({name:'visual_identify',description:'Request native visual identification from an assigned unit with can_visual_identify. Choose a current track_id with a position_estimate. Check contacts[track_id].identification in later snapshots.',parameters:obj({actor_id:str(),link_id:str(),track_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'visual_identify',a,name=>live.visualIdentify(session,a.actor_id,a.track_id,name,a.link_id))});
  const jam=defineTool({name:'jam_point',description:'Request the game’s point ECM order for one assigned unit with can_jam. Supply coordinates, an area_center or a contact_estimate. The tool returns the native receipt.',parameters:obj({actor_id:str(),link_id:str(),destination:pointRef}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'jam_point',a,name=>live.jamPoint(session,a.actor_id,a.destination,name,a.link_id))});
  const cancelAction=defineTool({name:'cancel_action',description:'Request cancellation of the assigned unit’s bridge-owned visual identification order or point jam. can_cancel_action is a general availability flag; the bridge checks ownership of the requested action at application.',parameters:obj({actor_id:str(),link_id:str(),action:oneOf(['visual_identify','jam'])}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'cancel_action',a,name=>live.cancelAction(session,a.actor_id,a.action,name,a.link_id))});
  const silent=defineTool({name:'silent_running',description:'Set the game’s Cavitation Forbidden switch on or off for an assigned submarine with can_set_silent_running. The receipt acknowledges the order; read observed_silent_running for the actual switch state.',parameters:obj({actor_id:str(),link_id:str(),state:oneOf(['on','off'])}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'silent_running',a,name=>live.setSilentRunning(session,a.actor_id,a.state,name,a.link_id))});
  const doctrine=defineTool({name:'set_doctrine',description:'Request a doctrine value for an assigned unit with can_set_doctrine. Read observed_doctrine in later snapshots to verify the setting.',parameters:obj({actor_id:str(),link_id:str(),value:oneOf(doctrineValues)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_doctrine',a,name=>live.setDoctrine(session,a.actor_id,a.value,name,a.link_id))});
  const emcon=defineTool({name:'set_emcon',description:'Request emission control for one assigned unit using a state from its current emcon_choices. Read observed_emcon in a later snapshot for the unit’s actual setting.',parameters:obj({actor_id:str(),link_id:str(),state:oneOf(emconStates)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_emcon',a,name=>live.setEmcon(session,a.actor_id,a.state,name,a.link_id))});
  const mast=defineTool({name:'set_submarine_mast',description:'Request raise or lower for the assigned unit’s fitted snorkel. Select a current snorkel_choices value and read observed_snorkel in a later snapshot to verify its position.',parameters:obj({actor_id:str(),link_id:str(),mast_id:oneOf(['snorkel']),state:oneOf(snorkelActions)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_submarine_mast',a,name=>live.setSnorkel(session,a.actor_id,a.state,name,a.link_id))});
  const sensorPower=defineTool({name:'set_sensor_power',description:'Request on/off for one sensor group or device in the assigned unit’s sensor_power report. Copy its setting_id and an offered choice. Check observed_power in later snapshots for the actual state.',parameters:obj({actor_id:str(),link_id:str(),setting_id:str(),state:oneOf(powerStates)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_sensor_power',a,name=>live.setSensorPower(session,a.actor_id,a.setting_id,a.state,name,a.link_id))});
  const radar=defineTool({name:'set_radar_role',description:'Request on/off for a role in the assigned unit’s radar_roles. Use its advertised role ID and choice. Check observed_power in later snapshots for the role’s actual aggregate state.',parameters:obj({actor_id:str(),link_id:str(),role:oneOf(radarRoles),state:oneOf(powerStates)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_radar_role',a,name=>live.setRadarRole(session,a.actor_id,a.role,a.state,name,a.link_id))});
  const sonar=defineTool({name:'set_sonar_mode',description:'Select a setting_id and mode from the assigned unit’s sonar_modes. The active-sonar group uses on/off; individual mode controls use active/passive. Read observed_mode in later snapshots to verify the change.',parameters:obj({actor_id:str(),link_id:str(),setting_id:str(),mode:oneOf(sonarModes)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_sonar_mode',a,name=>live.setSonarMode(session,a.actor_id,a.setting_id,a.mode,name,a.link_id))});
  const tow=defineTool({name:'set_towed_array',description:'Request deploy or retract for one advertised system_id in the assigned unit’s towed_arrays. Use a current choice; read observed_deployment in later snapshots for physical progress.',parameters:obj({actor_id:str(),link_id:str(),system_id:str(),state:oneOf(arrayActions)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_towed_array',a,name=>live.setTowedArray(session,a.actor_id,a.system_id,a.state,name,a.link_id))});
  const standby=defineTool({name:'launch_aircraft',description:'Queue standby aircraft from your deck’s flight_deck.standby_aircraft. Use an available loadout on that aircraft and a count within stock and max_launch_count. The receipt acknowledges the request; read owned_pending for cancellable IDs and recent_observed_takeoffs for flight.',parameters:obj({actor_id:str(),link_id:str(),aircraft_id:str(),loadout_id:str(),count:int({minimum:1,maximum:wireLaunchLimit})}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'launch_aircraft',a,name=>live.launchAircraft(session,a.actor_id,a.aircraft_id,a.loadout_id,a.count,name,a.link_id))});
  const prepared=defineTool({name:'launch_prepared_aircraft',description:'Authorize one existing ready, held group on your assigned deck. Copy launch_id from flight_deck.pending_groups. Check recent_observed_takeoffs separately for airborne actors; authorization does not identify a spawned actor.',parameters:obj({actor_id:str(),link_id:str(),launch_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'launch_prepared_aircraft',a,name=>live.launchPreparedAircraft(session,a.actor_id,a.launch_id,name,a.link_id))});
  const cancelLaunch=defineTool({name:'cancel_pending_launch',description:'Request cancellation of one exact bridge-owned pending launch on your assigned deck. Copy a launch_id with cancel_requested=false from flight_deck.owned_pending. Check later deck reports for removal; authorizing a prepared group does not make it owned.',parameters:obj({actor_id:str(),link_id:str(),launch_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'cancel_pending_launch',a,name=>live.cancelPendingLaunch(session,a.actor_id,a.launch_id,name,a.link_id))});
  const message=defineTool({name:'send_message',description:'Send a nonblocking, addressed follow-up to an active group or Theater. Never transfers units.',parameters:obj({to:str(),text:str()}),replay:'unsafe',execute:async({to,text},api)=>{
    const {name,all}=await scope(api.conversationId);const target=to==='Theater'?root.id:all.find(a=>a.name===to)?.id;if(!target||target===api.conversationId)throw Error('Unknown or self recipient');const c=await harness.conversation(target,ctx);if(!c)throw Error('Conversation unavailable');const ticket=await deliver(c,to,`From ${name}: ${text}`,`message-${api.taskId}`,name);record('agent_tool','send_message',{to,submission:ticket},name);return result({submitted_to:to,submission:ticket});}});
  const route=defineTool({name:'submit_waypoint_program',description:'Submit steps for your assigned unit. Use wait.until to wait for a reported contact_identified, contact_affiliation, objective_state, or distance_within condition. Navigate to coordinates, area_center or contact_estimate (fixed at dispatch), or to a relative_actor offset from another owned unit. A true bearing fixes the chart offset; heading rotates with the reference. Use wait_arrival with the navigate result, then release that result. Relative arrival requires radius_nmi; a final hold_station stays active until released. Reuse the program ID to inspect the same execution.',parameters:waypointParameters,replay:'unsafe',execute:(args,api)=>withLease(async()=>{
    const {all,assignment,name}=await scope(api.conversationId);if(stopped||args.link_id!==fresh().session_id||all.find(g=>g.actors.includes(args.actor_id))?.id!==assignment?.id)throw Error('Waypoint outside current assignment or connection');
    const outcome=routes.submit(api.conversationId,name,args);record('agent_tool','submit_waypoint_program',{args,result:outcome},name);return result(outcome);})});
  const routeStatus=defineTool({name:'waypoint_program_status',description:'Inspect your saved waypoint program without changing it.',parameters:obj({program_id:str()}),replay:'safe',execute:async({program_id},api)=>{await scope(api.conversationId);return result(routes.status(api.conversationId,program_id)??{reason:'unknown_program'});}});
  const endStation=defineTool({name:'release_held_station',description:'End your program’s final relative station hold. Uses its exact retained waypoint; unrelated orders are preserved.',parameters:obj({program_id:str(),link_id:str()}),replay:'unsafe',execute:({program_id,link_id},api)=>withLease(async()=>{const {name}=await scope(api.conversationId);fresh();const r=routes.releaseStation(api.conversationId,program_id,link_id);record('agent_tool','release_held_station',{result:r},name);return result(r);})});
  const registry=createRegistry();const groupTools=defineExtension({name:'player-group',tools:[inspect,changes,lookup,radio,mark,visual,jam,cancelAction,speed,vertical,silent,doctrine,emcon,mast,sensorPower,radar,sonar,tow,station,recover,standby,prepared,cancelLaunch,stores,message,route,routeStatus,endStation]});registry.install(groupTools);
  const assign=defineTool({name:'assign_group',description:'Create or update a task commander with the specified roster and order. Returns immediately; children can work at the same time. Empty roster releases its assignment.',parameters:obj({name:str(),actors:arr(str()),order:str()}),replay:'unsafe',execute:async(args,api)=>{
    if(api.conversationId!==root.id||args.name==='Theater'||!args.name.trim())throw Error('Invalid assignment');const snapshot=fresh(),actors=[...new Set(args.actors)];if(actors.some(id=>!snapshot.own_units.some((u:Row)=>u.actor_id===id)))throw Error('Only currently owned units can be assigned');
    const id=await withLease(()=>root.commit(async tx=>{const state=await tx.doc(assignments,root.id);const other=state.items.find(i=>i.name!==args.name&&i.actors.some(id=>actors.includes(id)));if(other)throw Error(`Unit still assigned to ${other.name}`);
      const prev=state.items.find(a=>a.name===args.name);const was=prev?.actors??[];
      if([...was,...actors].some(id=>was.includes(id)!==actors.includes(id)&&routes.busy(id)))throw Error('Unit still executing an owned navigation program');
      if(!actors.length){state.items=state.items.filter(i=>i.name!==args.name);return undefined;}
      const id=prev?.id??(await tx.createConversation({ownership:{kind:'ownerless'}})).id;
      if(!prev)await configure(tx,id,{...role('subagents',`You are ${args.name}, a temporary task commander in Sea Power. Consult read_player_report for current assignment and facts, use only your units, and message Theater for decisions outside your assignment.`),extensions:[groupTools]});
      state.items=state.items.filter(i=>i.name!==args.name);state.items.push({id,name:args.name,actors,order:args.order});return id;},ctx));
    const r={name:args.name,actors,order:args.order,active:id!==undefined};record('agent_tool','assign_group',r);if(id!==undefined){const c=(await harness.conversation(id,ctx))!;const view=playerReport(fresh());view.own_units=view.own_units.filter((u:Row)=>actors.includes(u.id));await deliver(c,args.name,JSON.stringify({from:'Theater',assignment:r,baseline:view}),`assign-${api.taskId}`,'Theater');}return result(r);}});
  const theaterTools=defineExtension({name:'theater-control',tools:[assign]});registry.install(theaterTools);
  const snapshot=fresh();const instructions=`You are the theater commander for a Sea Power video game session. Answer the operator concisely. Use read_player_report for current facts; report unknowns as unknown. You can give separate focused assignments to independent task commanders and continue immediately. Commands require Play with AI. Distinguish your proposal, a native receipt and a later observed effect.\nOpening scenario: ${live.state.title}\n${live.state.description}\n${live.state.briefing}\nInitial orders: ${snapshot.mission_briefing?.initial_orders_chunks?.join('')??snapshot.mission_briefing?.text_chunks?.join('')??''}`;
  harness=await Harness.open(await openNodeSqliteStorage(join(data,'matches',session+'.sqlite')),{models,registry},ctx);
  try{
    root=await harness.root(ctx,{agent:{...role('theater',instructions),extensions:[groupTools,theaterTools]}});
    routes=new WaypointPrograms(live,session,join(data,'matches',session+'.routes.sqlite'));
    async function tick(){
      if(stopped||dispatching||!live.playEnabled||live.state.session!==session)return;
      const snap=live.snapshot;if(!snap||snap.simulation_rate<=0)return;dispatching=true;
      try{const roster=await current();const targets=[{id:root.id,name:'Theater',interval:300},...roster.map(g=>({id:g.id,name:g.name,interval:60}))];
        for(const target of targets){if(!clock.due(target.id,snap.simulation_s,target.interval))continue;
          const c=target.id===root.id?root:await harness.conversation(target.id,ctx);if(!c||stopped||!live.playEnabled)continue;
          try{await deliver(c,target.name,'Scheduled mission review. Read the current player-side changes. Keep valid assignments and orders running; issue changes only when needed.','review-'+c.id+'-'+snap.snapshot_sequence,'Mission clock',true);}
          catch(e){if((e as Error).name!=='ConversationBusy'&&!stopped)record('agent_failure','Scheduled review deferred',undefined,target.name);}
        }
      }finally{dispatching=false;}
    }
    const onSnapshot=()=>{void tick().catch(()=>{if(!stopped)record('agent_failure','Scheduled review unavailable');});};live.on('snapshot',onSnapshot);
    return {close:async()=>{stopped=true;live.off('snapshot',onSnapshot);routes.close();await harness.close(ctx);},send:(text:string,id:string)=>deliver(root,'Theater',text,id,'Operator')};
  }catch(e){await harness.close(ctx);throw e;}
}
