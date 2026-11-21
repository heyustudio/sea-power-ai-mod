import {join} from 'node:path';
import {BACKGROUND_CONTEXT as ctx} from '@earendil-works/chord/context';
import type {Models} from '@earendil-works/pi-ai/models';
import {Harness,createRegistry,defineTool,defineExtension,AgentDoc,AssistantEntry,LiveDoc,configure,defineDoc,type ConversationId,type Conversation,type AgentChange,type Submission,type EntryId,type LiveState as PiLiveState} from '@earendil-works/pi-durable';
import {openNodeSqliteStorage} from '@earendil-works/pi-durable/storage/sqlite/node';
import {createCodemodeExtension} from '@earendil-works/pi-durable/codemode';
import {CodemodeSandbox} from '@earendil-works/pi-codemode';
import {obj,str,num,int,arr,opt,oneOf} from '@earendil-works/pi-schema';
import {verticalReport} from './vertical.ts';
import {formationMemberIds,formationReport,movementScope,movementScopes} from './formation.ts';
import {canReturnToBase,landingReports} from './recovery.ts';
import {silentRunningReport} from './silent-running.ts';
import {doctrineReport,doctrineValues} from './doctrine.ts';
import {canJam,emconReport,emconStates,snorkelReport,snorkelActions} from './platform-switches.ts';
import {pointRef} from './point-ref.ts';
import {sensorPowerReport,radarRoleReport,radarRoles,powerStates} from './sensor-power.ts';
import {activeSonarGroup,sonarModeReport,sonarModes} from './sonar-mode.ts';
import {towedArrayReport,arrayActions} from './towed-array.ts';
import {deckReport,takeoffReports,wireLaunchLimit} from './deck.ts';
import {canCancelAction,canMarkContact,canVisualIdentify,contactsByTrack,knownAffiliations} from './contacts.ts';
import {canRadioIdentify,radioBatchLimit,radioResult} from './radio.ts';
import {targetOrder,storeDeployment,storeReport,storeObservations,type NativeOrder} from './native-orders.ts';
import {ReportCursor} from '../shared/report-delta.ts';
import {referenceQuery} from './reference.ts';
import {analysisPolicy,openingMarker,reviewPrompt,taskPolicy,theaterPolicy} from './commander-prompts.ts';
import {analysisJobs,workerOwner} from './analysis-worker.ts';
import {ReviewClock} from './review-clock.ts';
import {MissionEvents,type MissionEvent} from './mission-events.ts';
import {WaypointPrograms,waypointSubmission,reportedObjectiveState} from './waypoint-program.ts';
import type {Settings} from '../shared/settings.ts';
import type {Row} from '../shared/replay.ts';
import type {FormationSetting,LiveSession} from './live.ts';

import type {ChatLine,PromptPlacement} from '../shared/chat.ts';
export type {ChatLine} from '../shared/chat.ts';
type Assignment={name:string;id:ConversationId;actors:string[];order:string};
const theaterOpeningSimS=30;
const assignments=defineDoc<{items:Assignment[]}>({kind:'commander.assignments',version:1,scope:'conversation',history:'latest',fork:'initial',initial:()=>({items:[]}),checkpointWhen:()=>false});
const unitArgs={actor_id:str(),link_id:str()};
function availableActions(u:Row,r:Row){
  const choices=(entries?:Row)=>Object.values(entries??{}).some((v:Row)=>v.choices?.length);
  const deck=r.flight_deck,stores=u.surface_weapons,budget=stores?.known&&stores.remaining_request_budget>0;
  return [
    [r.speed_scope,'set_unit_speed'],[r.navigation_scope,'submit_waypoint_program'],
    [r.formation?.can_return_to_station,'return_to_station'],[r.can_return_to_base,'return_to_base'],[r.vertical_presets,'set_vertical_preset'],
    [r.can_set_silent_running,'silent_running'],[r.can_set_doctrine,'set_doctrine'],[r.emcon_choices?.length,'set_emcon'],[r.snorkel_choices?.length,'set_submarine_mast'],
    [choices(r.sensor_power),'set_sensor_power'],[choices(r.radar_roles),'set_radar_role'],[choices(r.sonar_modes),'set_sonar_mode'],[choices(r.towed_arrays),'set_towed_array'],
    [r.can_radio_identify,'radio_identify'],[r.can_mark_contact,'mark_contact'],[r.can_visual_identify,'visual_identify'],[r.can_cancel_action,'cancel_action'],[r.can_jam,'jam_point'],
    [deck?.can_launch_standby&&deck.standby_aircraft?.some((a:Row)=>a.loadouts.some((f:Row)=>f.available)),'launch_aircraft'],
    [deck?.can_authorize_prepared&&deck.pending_groups?.some((g:Row)=>g.phase==='ready'&&!g.launch_allowed),'launch_prepared_aircraft'],
    [deck?.can_cancel_pending&&deck.owned_pending?.some((p:Row)=>!p.cancel_requested),'cancel_pending_launch'],
    [budget&&(u.engage_contact?.availability===2||u.engage_estimate?.availability===2),'engage_target'],
    [budget&&u.engage_contact?.availability===2&&stores.entries.some((w:Row)=>w.available_rounds>0&&(['Chaff','Noisemaker'].includes(w.weapon_type)||([3,4].includes(u.kind)&&w.weapon_type==='Sonobuoy'))),'deploy_store'],
    [u.cancel_own_task?.availability===2&&u.owned_tasks_known&&u.owned_tasks?.some((t:Row)=>[1,4,5].includes(t.kind)),'release_owned_task'],
  ].filter(([available])=>available).map(([,name])=>name as string);
}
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
export function playerReport(snapshot:Row,history?:(contact:Row)=>Row|undefined){return {link_id:snapshot.session_id,simulation_s:snapshot.simulation_s,simulation_rate:snapshot.simulation_rate,snapshot_sequence:snapshot.snapshot_sequence,
  objectives:snapshot.player_objectives?.entries?.map((e:Row)=>({objective_id:e.objective_id,name:e.text_chunks?.join(''),state:e.state,reported_state:reportedObjectiveState(e.state)})),
  mission_reports:snapshot.mission_reports?.map((r:Row)=>({kind:r.kind,text:r.text_chunks.join(''),time:r.time??null,truncated:r.truncated??false}))??null,
  mission_areas:missionAreas(snapshot.mission_areas),
  relative_reference_ids:snapshot.own_units.map((u:Row)=>u.actor_id),
  own_units:snapshot.own_units.map((u:Row)=>{const r={id:u.actor_id,name:u.identity?.display_name,class:u.identity?.class_label,...verticalReport(u),...deckReport(u),...silentRunningReport(u),...doctrineReport(u),...emconReport(u),...snorkelReport(u),...sensorPowerReport(u),...radarRoleReport(u),...sonarModeReport(u),...towedArrayReport(u),can_radio_identify:canRadioIdentify(u),can_mark_contact:canMarkContact(u),can_visual_identify:canVisualIdentify(u),can_cancel_action:canCancelAction(u),formation:formationReport(u),...(u.kind===3||u.kind===4?{can_return_to_base:canReturnToBase(u)}:{}),speed_knots:u.speed_knots,command_speed_knots:u.platform_controls?.command_speed_knots,position:u.position,
      ...storeReport(u),air_defense_busy:u.air_defense_busy??null,resolved_auto_engagement:u.resolved_auto_engagement??null,
      native_engagements:u.native_engagements??null,native_engagements_truncated:u.native_engagements_truncated??false,
      can_jam:canJam(u),maximum_speed_knots:u.maximum_speed_knots,observed_heading_deg:u.tactical_state?.heading_deg,
      observed_activity:u.platform_controls?.activity??u.tactical_state?.activity??null,activity_target_track_id:u.tactical_state?.activity_target_track_id,
      observed_activity_reason:u.tactical_state?.activity_reason??null,
     active_tasks:u.owned_tasks,active_tasks_known:u.owned_tasks_known,active_waypoint:u.platform_controls?.active_waypoint??null,
      queued_waypoints:u.platform_controls?.waypoints??u.tactical_state?.waypoints,navigation:u.navigation,cancel_own_task:u.cancel_own_task,
      navigation_scope:u.navigation?.availability===2&&u.maximum_waypoints>=1?movementScope(u):null,
      speed_scope:u.speed?.availability===2?movementScope(u):null};return {...r,available_actions:availableActions(u,r)};}),
   reported_contacts:snapshot.contacts.length,contacts:contactsByTrack(snapshot.contacts,history),
   recent_contact_events:snapshot.battlefield_events?.filter((e:Row)=>e.kind==='contact_destroyed'&&e.track_id)??null};}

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
  const clock=new ReviewClock(),inFlight=new Map<ConversationId,number>(),missionEvents=new MissionEvents(),eventCursors=new Map<ConversationId,number>();let stopped=false,dispatching=false;
  const role=(key:keyof Settings,instructions:string)=>{const m=models.getModel(provider,settings[key].model);if(!m)throw Error('Selected model unavailable');return roleAgent(settings,key,provider,m.contextWindow,instructions);};
  const current=async()=>((await harness.snapshot(assignments,root.id,ctx))?.items??[]);
  const copyRoster=(items:Assignment[])=>items.map(({id,name,order,actors})=>({id,name,order,actors:[...actors]}));
  async function scope(id:ConversationId){const all=await current();const assignment=all.find(g=>g.id===id);if(!assignment&&id!==root.id)throw Error('Assignment ended');return {all,assignment,name:assignment?.name??'Theater'};}
  async function readScope(id:ConversationId){
    const requester=(await harness.snapshot(workerOwner,id,ctx))?.requester;
    return {...await scope(requester??id),worker:requester!==undefined};
  }
  const lastAnswer=new Map<ConversationId,EntryId>();
  function settleTurn(id:ConversationId){const n=inFlight.get(id)??0;if(n<=1)inFlight.delete(id);else inFlight.set(id,n-1);}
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
    finally{settleTurn(c.id);}
  }
  async function deliver(c:Conversation,thread:string,text:string,id:string,sender:string,triggers?:MissionEvent[],scheduled=false){fresh();if(stopped)throw Error('Theater stopped');
    inFlight.set(c.id,(inFlight.get(c.id)??0)+1);
    try{
      const submitted=await c.submit({type:'input',requestId:id,content:text,whenBusy:'followUp'},ctx);
      const admission=await submitted.status(ctx);
      const placement:PromptPlacement=admission.status==='queued'?'queued':admission.type==='input'&&admission.entry!=null?'placed':'not placed';
      const config=settings[c.id===root.id?'theater':'subagents'];record('agent_prompt',text,{sender,submission:submitted.id,placement,model:config.model,effort:config.effort,
        ...(scheduled?{review_interval_sim_s:config.reviewIntervalSeconds}:{}),...(triggers?{triggering_events:triggers}:{})},thread);
      void relayReply(c,thread,submitted,config.model,placement);return submitted.id;
    }catch(e){settleTurn(c.id);throw e;}
  }
  function sharedReport(s:Row,all:Assignment[]){
    const report=playerReport(s,c=>live.contactHistory.read(s,c)),owners=new Map(all.flatMap(g=>g.actors.map(actor=>[actor,g.name] as const)));
    return {...report,own_units:report.own_units.map((u:Row)=>{
      const program=routes.activeReport(u.id);
      return {...u,commander:owners.get(u.id)??'Theater',waypoint_program:program,
        available_actions:program?[...u.available_actions,'stop_waypoint_program',...(program.phase==='holding'?['release_held_station']:[])]:u.available_actions};
    }),...storeObservations(s),recent_observed_takeoffs:takeoffReports(s),recent_observed_landings:landingReports(s),
      recent_unit_events:s.battlefield_events?.filter((e:Row)=>['own_unit_hit','own_unit_destroyed','waypoint_arrived','final_waypoint_reached','waypoint_finished_unconfirmed'].includes(e.kind))??null,
      battlefield_events_degraded:s.battlefield_events_degraded??false,
      assignments:Object.fromEntries(all.map(({name,actors,order})=>[name,{actors,order}])),play_enabled:live.playEnabled,unconfirmed_orders:live.unconfirmedOrders()};
  }
  const inspect=defineTool({name:'read_player_report',description:'Full current picture, with own_units as rows. Resets your report cursor at snapshot_sequence. Use only to recover context or inspect the whole side.',parameters:obj({}),replay:'safe',
    execute:(_,api)=>withLease(async()=>{const {all,name,worker}=await readScope(api.conversationId),s=fresh(),packet=sharedReport(s,all);
      reportChanges(api.conversationId,s,all,undefined,packet);if(!worker)record('agent_tool','read_player_report',{result:packet},name);return result(packet);})});
  const cursors=new Map<ConversationId,ReportCursor>();
  function reportChanges(id:ConversationId,s:Row,all:Assignment[],since?:number,report=sharedReport(s,all)){
    const {own_units,snapshot_sequence,simulation_s,...shared}=report;
    let c=cursors.get(id);if(!c)cursors.set(id,c=new ReportCursor());
    return c.next(JSON.stringify([s.session_id,s.scene_generation,s.execution_profile_id]),snapshot_sequence,simulation_s,{...shared,units:Object.fromEntries(own_units.map((u:Row)=>[u.id,u]))},since);
  }
  const changes=defineTool({name:'read_player_changes',description:'Refresh from your last report: pass its snapshot_sequence as since. Omit since (or supply a missing base) for a baseline. Baselines and deltas key units by id. Event-only notices do not count as reports.',parameters:obj({since:opt(num())}),replay:'safe',
    execute:({since},api)=>withLease(async()=>{const {all,name,worker}=await readScope(api.conversationId);const packet=reportChanges(api.conversationId,fresh(),all,since);
      if(!worker)record('agent_tool','read_player_changes',{result:packet},name);return result(packet);})});
  const lookupReference=defineTool({name:'lookup_reference',description:'Read one definition from Sea Power’s resolved in-game encyclopedia. Pass reference_id or an exact game name (optionally kind). Omit section for all available sections. For ambiguous names, choose a returned reference_id. Never live fit or contact data; unavailable if the resolved catalog cannot be read. Does not advance your report cursor.',parameters:referenceQuery,replay:'safe',
    execute:async(args,api)=>{const {name,worker}=await readScope(api.conversationId);fresh();const card=await live.referenceLookup(session,args)??{status:'reference_unavailable'};fresh();
      if(!worker)record('agent_tool','lookup_reference',{args,result:card},name);return result(card);}});
  const speed=defineTool({name:'set_unit_speed',description:'Set commanded speed in knots. Use the reported speed_scope; a native leader requires movement_scope: formation and sets leader pace. Compare commanded with later measured speed.',parameters:obj({actor_id:str(),speed_knots:num(),link_id:str(),movement_scope:opt(oneOf(movementScopes))}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_unit_speed',a,name=>live.setUnitSpeed(session,a.actor_id,a.speed_knots,name,a.link_id,a.movement_scope))});
  const station=defineTool({name:'return_to_station',description:'Replace an eligible follower’s waypoint queue with its stock return to formation station. formation.on_station records arrival.',parameters:obj({actor_id:str(),link_id:str()}),replay:'unsafe',
    execute:async(args,api)=>{
      const {name,reply}=await withLease(async()=>{const {all,assignment,name}=await scope(api.conversationId);
        if(all.find(g=>g.actors.includes(args.actor_id))?.id!==assignment?.id)throw Error('Unit belongs to a different commander');
        if(stopped||args.link_id!==fresh().session_id)throw Error('Stale connection; read the current player report');
        return {name,reply:live.returnToStation(session,args.actor_id,name,args.link_id)};
      });
      const response={requested:args,native_receipt:await reply};record('agent_tool','return_to_station',response,name);return result(response);
    }});
  const vertical=defineTool({name:'set_vertical_preset',description:'Use a preset_id under the matching action in vertical_presets. Actual altitude or depth is reported in feet.',parameters:obj({actor_id:str(),link_id:str(),action:oneOf(['set_height','set_depth']),preset_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_vertical_preset',a,name=>live.setVerticalPreset(session,a.actor_id,a.action,a.preset_id,name,a.link_id))});
  const recover=defineTool({name:'return_to_base',description:'Request stock recovery to the aircraft’s assigned deck or virtual point. recent_observed_landings confirms physical landing.',parameters:obj({actor_id:str(),link_id:str()}),replay:'unsafe',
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
  async function formationOrder(conversation:ConversationId,tool:string,args:{actor_id:string;link_id:string},setting:FormationSetting,value:string){
    const {name,reply}=await withLease(async()=>{
      const {all,assignment,name}=await scope(conversation),s=fresh();
      if(stopped||args.link_id!==s.session_id)throw Error('Stale connection; read the current player report');
      const members=formationMemberIds(s.own_units.find((u:Row)=>u.actor_id===args.actor_id));
      if(!members)throw Error('Formation order requires the current native leader and a reported roster');
      if(members.some(id=>all.find(g=>g.actors.includes(id))?.id!==assignment?.id))throw Error('All native formation members must belong to this commander');
      return {name,reply:live.setFormationSetting(session,args.actor_id,setting,value,members,name,args.link_id)};
    });
    const response={requested:args,native_receipt:await reply};record('agent_tool',tool,response,name);return result(response);
  }
  const radio=defineTool({name:'radio_identify',description:'Hail 1–8 distinct current tracks, including bearing-only tracks. May disclose the caller. radio_results is the reply outcome, not track identification.',parameters:obj({actor_id:str(),link_id:str(),track_ids:arr(str(),{minItems:1,maxItems:radioBatchLimit,uniqueItems:true})}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'radio_identify',a,name=>live.radioIdentify(session,a.actor_id,a.track_ids,name,a.link_id),radioResult)});
  function storeOrder(id:ConversationId,tool:string,a:{actor_id:string;link_id:string;order:NativeOrder}){
    return assignedOrder(id,tool,a,name=>{
      if((a.order.op==='drop_sonobuoy_at_waypoint'&&routes.busy(a.actor_id))||(a.order.op==='release_owned_task'&&routes.ownsTask(a.actor_id,a.order.task_id)))throw Error('This unit’s navigation program owns the route');
      return live.issueNativeOrder(session,a.actor_id,a.order,name,a.link_id);
    });
  }
  const engage=defineTool({name:'engage_target',description:'Request a stock engagement. Track orders need a current position_estimate. attack uses stock selection; explicit orders use weapons entries. engage_estimate requires the legacy capability. Check native_engagements before adding work; the game owns scheduling and execution.',parameters:obj({...unitArgs,order:targetOrder}),replay:'unsafe',execute:(a,api)=>storeOrder(api.conversationId,'engage_target',a)});
  const deploy=defineTool({name:'deploy_store',description:'Use a fitted expendable for launch_weapon, or an aircraft sonobuoy and a destination for drop_sonobuoy_at_waypoint.',parameters:obj({...unitArgs,order:storeDeployment}),replay:'unsafe',execute:(a,api)=>storeOrder(api.conversationId,'deploy_store',a)});
  const releaseTask=defineTool({name:'release_owned_task',description:'Release an exact task_id from active_tasks. If waypoint_program owns the handle, stop or revise that program instead.',parameters:obj({...unitArgs,task_id:str()}),replay:'unsafe',execute:({task_id,...a},api)=>storeOrder(api.conversationId,'release_owned_task',{...a,order:{op:'release_owned_task',task_id}})});
  const mark=defineTool({name:'mark_contact',description:'Set affiliation for a current track on the shared plot using a unit with can_mark_contact. This is a designation only.',parameters:obj({actor_id:str(),link_id:str(),track_id:str(),affiliation:oneOf(knownAffiliations)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'mark_contact',a,name=>live.markContact(session,a.actor_id,a.track_id,a.affiliation,name,a.link_id))});
  const visual=defineTool({name:'visual_identify',description:'Request a visual check of a track with position_estimate. The observed result is contacts[track_id].identification.',parameters:obj({actor_id:str(),link_id:str(),track_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'visual_identify',a,name=>live.visualIdentify(session,a.actor_id,a.track_id,name,a.link_id))});
  const jam=defineTool({name:'jam_point',description:'Request native point ECM at coordinates, an area_center or a contact_estimate.',parameters:obj({actor_id:str(),link_id:str(),destination:pointRef}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'jam_point',a,name=>live.jamPoint(session,a.actor_id,a.destination,name,a.link_id))});
  const cancelAction=defineTool({name:'cancel_action',description:'Cancel a matching bridge-owned visual check or point jam. can_cancel_action alone does not prove a match.',parameters:obj({actor_id:str(),link_id:str(),action:oneOf(['visual_identify','jam'])}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'cancel_action',a,name=>live.cancelAction(session,a.actor_id,a.action,name,a.link_id))});
  const silent=defineTool({name:'silent_running',description:'Set the submarine’s Cavitation Forbidden switch. observed_silent_running is its reported state.',parameters:obj({actor_id:str(),link_id:str(),state:oneOf(['on','off'])}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'silent_running',a,name=>live.setSilentRunning(session,a.actor_id,a.state,name,a.link_id))});
  const scopeField={scope:opt(oneOf(movementScopes))};
  const doctrine=defineTool({name:'set_doctrine',description:'Set Weapons Hold/Tight/Free. Unit scope is default; explicit formation scope uses the native leader and requires all members under your command. Observe doctrine per member.',parameters:obj({...unitArgs,...scopeField,value:oneOf(doctrineValues)}),replay:'unsafe',
    execute:(a,api)=>a.scope==='formation'?formationOrder(api.conversationId,'set_doctrine',a,'set-doctrine',a.value):assignedOrder(api.conversationId,'set_doctrine',a,name=>live.setDoctrine(session,a.actor_id,a.value,name,a.link_id))});
  const emcon=defineTool({name:'set_emcon',description:'Choose emission posture for the unit, or use explicit formation scope on its leader. observed_emcon is distinct from individual sensor power.',parameters:obj({...unitArgs,...scopeField,state:oneOf(emconStates)}),replay:'unsafe',
    execute:(a,api)=>a.scope==='formation'?formationOrder(api.conversationId,'set_emcon',a,'emcon',a.state):assignedOrder(api.conversationId,'set_emcon',a,name=>live.setEmcon(session,a.actor_id,a.state,name,a.link_id))});
  const mast=defineTool({name:'set_submarine_mast',description:'Choose raise or lower from snorkel_choices for the fitted snorkel. Position: observed_snorkel.',parameters:obj({actor_id:str(),link_id:str(),mast_id:oneOf(['snorkel']),state:oneOf(snorkelActions)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_submarine_mast',a,name=>live.setSnorkel(session,a.actor_id,a.state,name,a.link_id))});
  const sensorPower=defineTool({name:'set_sensor_power',description:'Use a setting_id and choice from sensor_power. Explicit formation scope on the leader accepts fitted sensor-group IDs, not individual device IDs; it applies to members with that group.',parameters:obj({...unitArgs,...scopeField,setting_id:str(),state:oneOf(powerStates)}),replay:'unsafe',
    execute:(a,api)=>{
      if(a.scope!=='formation')return assignedOrder(api.conversationId,'set_sensor_power',a,name=>live.setSensorPower(session,a.actor_id,a.setting_id,a.state,name,a.link_id));
      if(!/^sensor-group-[\w-]+$/.test(a.setting_id)||a.setting_id===activeSonarGroup)throw Error('Use an advertised sensor-power group for formation scope');
      return formationOrder(api.conversationId,'set_sensor_power',a,a.setting_id as `sensor-group-${string}`,a.state);
    }});
  const radar=defineTool({name:'set_radar_role',description:'Use a role from radar_roles. Explicit formation scope on the leader applies it to members fitted for that radar role.',parameters:obj({...unitArgs,...scopeField,role:oneOf(radarRoles),state:oneOf(powerStates)}),replay:'unsafe',
    execute:(a,api)=>a.scope==='formation'?formationOrder(api.conversationId,'set_radar_role',a,a.role,a.state):assignedOrder(api.conversationId,'set_radar_role',a,name=>live.setRadarRole(session,a.actor_id,a.role,a.state,name,a.link_id))});
  const sonar=defineTool({name:'set_sonar_mode',description:'On/off for the active-sonar group; active/passive for a fitted device. Only the active-sonar group supports explicit formation scope.',parameters:obj({...unitArgs,...scopeField,setting_id:str(),mode:oneOf(sonarModes)}),replay:'unsafe',
    execute:(a,api)=>{
      if(a.scope!=='formation')return assignedOrder(api.conversationId,'set_sonar_mode',a,name=>live.setSonarMode(session,a.actor_id,a.setting_id,a.mode,name,a.link_id));
      if(a.setting_id!==activeSonarGroup||!['on','off'].includes(a.mode))throw Error('Formation sonar mode requires the active-sonar group and on/off');
      return formationOrder(api.conversationId,'set_sonar_mode',a,activeSonarGroup,a.mode);
    }});
  const tow=defineTool({name:'set_towed_array',description:'Deploy or retract an advertised towed_arrays system_id within its reported limits. observed_deployment tracks progress.',parameters:obj({actor_id:str(),link_id:str(),system_id:str(),state:oneOf(arrayActions)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_towed_array',a,name=>live.setTowedArray(session,a.actor_id,a.system_id,a.state,name,a.link_id))});
  const standby=defineTool({name:'launch_aircraft',description:'Queue standby aircraft from flight_deck.standby_aircraft with an available loadout. Count must fit stock and max_launch_count; a queued group is not airborne.',parameters:obj({actor_id:str(),link_id:str(),aircraft_id:str(),loadout_id:str(),count:int({minimum:1,maximum:wireLaunchLimit})}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'launch_aircraft',a,name=>live.launchAircraft(session,a.actor_id,a.aircraft_id,a.loadout_id,a.count,name,a.link_id))});
  const prepared=defineTool({name:'launch_prepared_aircraft',description:'Authorize an existing flight_deck.pending_groups launch_id with phase ready and launch_allowed false. Takeoff is a separate observation.',parameters:obj({actor_id:str(),link_id:str(),launch_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'launch_prepared_aircraft',a,name=>live.launchPreparedAircraft(session,a.actor_id,a.launch_id,name,a.link_id))});
  const cancelLaunch=defineTool({name:'cancel_pending_launch',description:'Cancel an exact flight_deck.owned_pending launch_id with cancel_requested false. A pre-existing scenario group is not yours to cancel.',parameters:obj({actor_id:str(),link_id:str(),launch_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'cancel_pending_launch',a,name=>live.cancelPendingLaunch(session,a.actor_id,a.launch_id,name,a.link_id))});
  const message=defineTool({name:'send_message',description:'Send an actionable message to Theater or a named active commander. Submission is not acceptance and does not transfer units.',parameters:obj({to:str(),text:str()}),replay:'unsafe',execute:async({to,text},api)=>{
    const {name,all}=await scope(api.conversationId);const target=to==='Theater'?root.id:all.find(a=>a.name===to)?.id;if(!target||target===api.conversationId)throw Error('Unknown or self recipient');const c=await harness.conversation(target,ctx);if(!c)throw Error('Conversation unavailable');const ticket=await deliver(c,to,`From ${name}: ${text}`,`message-${api.taskId}`,name);record('agent_tool','send_message',{to,submission:ticket},name);return result({submitted_to:to,submission:ticket});}});
  const route=defineTool({name:'submit_waypoint_program',description:'Start a background step sequence; use a new program_id and the exact replace_program_id to revise one. For navigate use the reported navigation_scope; a native leader requires program-level movement_scope: formation for either absolute or relative waypoints. Reference a navigate result in wait_arrival and release. Relative arrival needs radius_nmi; a final relative hold may stay active. An observation wait sends no order.',parameters:waypointSubmission,replay:'unsafe',execute:({replace_program_id,...args},api)=>withLease(async()=>{
    const {all,assignment,name}=await scope(api.conversationId);if(stopped||args.link_id!==fresh().session_id||all.find(g=>g.actors.includes(args.actor_id))?.id!==assignment?.id)throw Error('Waypoint outside current assignment or connection');
    const outcome=routes.submit(api.conversationId,name,args,replace_program_id);record('agent_tool','submit_waypoint_program',{args:{...args,replace_program_id},result:outcome},name);return result(outcome);})});
  const routeStatus=defineTool({name:'waypoint_program_status',description:'Inspect a saved program by actor and ID, including terminal outcomes. The current active program is already in the unit row.',parameters:obj({actor_id:str(),program_id:str()}),replay:'safe',execute:({actor_id,program_id},api)=>withLease(async()=>{const {name,worker}=await readScope(api.conversationId);if(!fresh().own_units.some((u:Row)=>u.actor_id===actor_id))throw Error('Unit not currently owned');const r=routes.inspect(actor_id,program_id)??{reason:'unknown_program'};if(!worker)record('agent_tool','waypoint_program_status',{result:r},name);return result(r);})});
  const routeControl={...unitArgs,program_id:str()};
  const stopRoute=defineTool({name:'stop_waypoint_program',description:'Stop future steps of the exact program. A pure wait stops immediately; any retained native waypoint needs exact cleanup.',parameters:obj(routeControl),replay:'unsafe',execute:(a,api)=>withLease(async()=>{const {all,assignment,name}=await scope(api.conversationId);if(stopped||a.link_id!==fresh().session_id||all.find(g=>g.actors.includes(a.actor_id))?.id!==assignment?.id)throw Error('Waypoint outside current assignment or connection');const r=routes.stop(api.conversationId,a.actor_id,a.program_id,a.link_id);record('agent_tool','stop_waypoint_program',{args:a,result:r},name);return result(r);})});
  const endStation=defineTool({name:'release_held_station',description:'End this unit’s final relative hold using the program’s exact retained waypoint.',parameters:obj(routeControl),replay:'unsafe',execute:(a,api)=>withLease(async()=>{const {name}=await scope(api.conversationId);fresh();const r=routes.releaseStation(api.conversationId,a.actor_id,a.program_id,a.link_id);record('agent_tool','release_held_station',{args:a,result:r},name);return result(r);})});
  function syncHandoffs(before:Assignment[],after:Assignment[]){
    for(const group of before)if(!after.some(g=>g.id===group.id)){clock.forget(group.id);cursors.delete(group.id);eventCursors.delete(group.id);}
    for(const actor of new Set([...before,...after].flatMap(g=>g.actors))){
      const next=after.find(g=>g.actors.includes(actor));routes.handoff(actor,next?.id??root.id,next?.name??'Theater');
    }
  }
  async function notify(group:Assignment,text:string,key:string){
    try{const c=await harness.conversation(group.id,ctx);if(c)await deliver(c,group.name,text,key,'Theater');}
    catch{if(!stopped)record('agent_failure','Assignment was transferred, but the prompt could not be delivered',undefined,group.name);}
  }
  const giveBack=defineTool({name:'release_units',description:'Return specified units and ongoing work to Theater; returning the last unit ends your assignment. Include the handoff here; Theater is notified.',parameters:obj({actors:arr(str(),{minItems:1}),handoff:str()}),replay:'unsafe',execute:async({actors,handoff},api)=>{
    const {name,remaining}=await withLease(async()=>{
      fresh();const {before,after,name,remaining}=await root.commit(async tx=>{const state=await tx.doc(assignments,root.id);const before=copyRoster(state.items);const group=before.find(g=>g.id===api.conversationId);
        if(!group||!actors.every(a=>group.actors.includes(a)))throw Error('Release only units in your current assignment');
        const remaining=group.actors.filter(a=>!actors.includes(a));const after=before.flatMap(g=>g!==group?[g]:remaining.length?[{...g,actors:remaining}]:[]);state.items=after;
        return {before,after,name:group.name,remaining};},ctx);
      syncHandoffs(before,after);return {name,remaining};
    });
    const r={actors:[...new Set(actors)],remaining,to:'Theater',handoff};record('agent_tool','release_units',r,name);
    try{await deliver(root,'Theater',`Handoff from ${name}: You now command ${r.actors.join(', ')}. Existing orders continue. ${handoff}`,`release-${api.taskId}`,name);}
    catch{if(!stopped)record('agent_failure','Units were returned, but the handoff prompt could not be delivered',undefined,name);}
    return result(r);
  }});
  const registry=createRegistry();
  const readTools=defineExtension({name:'player-read',tools:[inspect,changes,lookupReference,routeStatus]});registry.install(readTools);
  const groupTools=defineExtension({name:'player-group',tools:[radio,mark,visual,jam,cancelAction,speed,vertical,silent,doctrine,emcon,mast,sensorPower,radar,sonar,tow,station,recover,standby,prepared,cancelLaunch,engage,deploy,releaseTask,message,route,stopRoute,endStation]});registry.install(groupTools);
  const sandbox=new CodemodeSandbox({timeoutMs:5000,memoryLimitBytes:32*1024*1024});
  const code=createCodemodeExtension({sandbox,models:false});registry.install(code);
  const requester=async(id:ConversationId)=>{
    if(stopped||live.state.session!==session||!live.snapshot||live.snapshot.session_id!==link)return;
    return id===root.id?'Theater':(await current()).find(g=>g.id===id)?.name;
  };
  const delegation=analysisJobs({
    agent:()=>{
      const profile=role('subagents',analysisPolicy+missionOpening);
      return {...profile,thinkingLevel:profile.thinkingLevel??null,extensions:[readTools,code],tools:null,modelTools:null};
    },
    active:async id=>(await requester(id))!==undefined,
    finished:id=>cursors.delete(id),
    launched:async(id,jobId,question)=>{const name=await requester(id);if(name)record('agent_tool','delegate_analysis',{job_id:jobId,question},name);},
    report:(id,jobId,text)=>withLease(async()=>{
      const name=await requester(id);if(!name)return;
      const c=await harness.conversation(id,ctx);if(c)await deliver(c,name,text,`analysis-report:${jobId}`,'Analysis worker');
    })
  });registry.install(delegation);
  const taskTools=defineExtension({name:'task-control',tools:[giveBack]});registry.install(taskTools);
  const taskExtensions=[readTools,groupTools,taskTools,delegation];
  const assign=defineTool({name:'assign_group',description:'Set a task commander’s FULL roster and intent. Added units transfer from any owner; omitted units return to Theater. Empty ends it. Orders continue. The recipient gets the assignment automatically.',parameters:obj({name:str(),actors:arr(str()),order:str()}),replay:'unsafe',execute:async(args,api)=>{
    if(api.conversationId!==root.id||args.name==='Theater'||!args.name.trim())throw Error('Invalid assignment');const actors=[...new Set(args.actors)];
    const {before,after,target,opening,unchanged}=await withLease(async()=>{
      const snap=fresh();if(actors.some(id=>!snap.own_units.some((u:Row)=>u.actor_id===id)))throw Error('Only currently owned units can be assigned');
      const change=await root.commit(async tx=>{const state=await tx.doc(assignments,root.id);const before=copyRoster(state.items),prev=before.find(a=>a.name===args.name);
        if(prev?prev.order===args.order&&prev.actors.length===actors.length&&actors.every(a=>prev.actors.includes(a)):!actors.length)
          return {before,after:before,target:prev,first:false,unchanged:true};
        const id=actors.length?(prev?.id??(await tx.createConversation({ownership:{kind:'ownerless'}})).id):undefined;
        const target=id===undefined?undefined:{id,name:args.name,actors,order:args.order};
        if(target&&!prev)await configure(tx,target.id,{...role('subagents',taskPolicy(target.name)+missionOpening),extensions:taskExtensions});
        const after=before.filter(g=>g!==prev).map(g=>({...g,actors:g.actors.filter(a=>!actors.includes(a))})).filter(g=>g.actors.length);
        if(target)after.push(target);state.items=after;
        return {before,after,target,first:!prev,unchanged:false};},ctx);
      if(change.unchanged)return {...change,opening:undefined};
      syncHandoffs(change.before,change.after);
      const g=change.target,s=fresh();if(g&&change.first){clock.schedule(g.id,s.simulation_s,settings.subagents.reviewIntervalSeconds);eventCursors.set(g.id,missionEvents.cursor);}
      return {...change,opening:g&&change.first?reportChanges(g.id,s,change.after):undefined};
    });
    const r={name:args.name,actors,order:args.order,active:!!target,changed:!unchanged};record('agent_tool','assign_group',r);
    if(target&&!unchanged)await notify(target,JSON.stringify({from:'Theater',assignment:r,...opening}),`assign-${api.taskId}`);
    await Promise.all(after.filter(g=>g.id!==target?.id&&g.actors.length!==before.find(b=>b.id===g.id)?.actors.length).map(g=>notify(g,JSON.stringify({from:'Theater',assignment:{name:g.name,actors:g.actors,order:g.order,active:true,changed:true}}),`transfer-${api.taskId}-${g.id}`)));
    return result(r);
  }});
  const theaterTools=defineExtension({name:'theater-control',tools:[assign]});registry.install(theaterTools);
  const theaterExtensions=[readTools,groupTools,theaterTools,delegation];
  const snapshot=fresh();
  let missionOpening=`${openingMarker}${live.state.title}\n${live.state.description}\n${live.state.briefing}\nInitial orders: ${snapshot.mission_briefing?.initial_orders_chunks?.join('')??snapshot.mission_briefing?.text_chunks?.join('')??''}`;
  harness=await Harness.open(await openNodeSqliteStorage(join(data,'matches',session+'.sqlite')),{models,registry},ctx);
  try{
    root=await harness.root(ctx,{agent:{...role('theater',theaterPolicy+missionOpening),extensions:theaterExtensions}});
    routes=new WaypointPrograms(live,session,join(data,'matches',session+'.routes.sqlite'));
    // Pi keeps prior agent settings on root resume. Update the role policy without replacing the saved opening briefing.
    await root.commit(async tx=>{
      const old=(await tx.doc(AgentDoc,root.id)).instructions,index=old?.indexOf(openingMarker)??-1;
      if(old&&index>=0)missionOpening=old.slice(index);
      if(old!==theaterPolicy+missionOpening)await configure(tx,root.id,{instructions:theaterPolicy+missionOpening,extensions:theaterExtensions});
      for(const a of (await tx.doc(assignments,root.id)).items){const text=taskPolicy(a.name)+missionOpening;
        if((await tx.doc(AgentDoc,a.id)).instructions!==text)await configure(tx,a.id,{instructions:text,extensions:taskExtensions});}
    },ctx);
    missionEvents.observe(fresh(),live.playEnabled);
    async function tick(){
      if(stopped||dispatching||!live.playEnabled||live.state.session!==session)return;
      const snap=live.snapshot;if(!snap||snap.simulation_rate<=0)return;dispatching=true;
      try{const roster=await current(),delegated=new Set(roster.flatMap(g=>g.actors));
        for(const group of [undefined,...roster]){
          const id=group?.id??root.id,isTheater=!group;if(inFlight.has(id))continue;
          const name=group?.name??'Theater',interval=settings[isTheater?'theater':'subagents'].reviewIntervalSeconds;
          if(stopped||!live.playEnabled||live.state.session!==session)break;
          const s=fresh();if(s.simulation_rate<=0)break;
          // Keep collecting events during the opening; neither clock nor events can wake Theater early.
          if(isTheater&&s.simulation_s<theaterOpeningSimS)continue;
          const latest=missionEvents.cursor;
          const triggers=missionEvents.since(eventCursors.get(id)??0,actor=>group?group.actors.includes(actor):!delegated.has(actor),isTheater);
          const routine=clock.due(id,s.simulation_s);
          if(!triggers.length){eventCursors.set(id,latest);if(!routine)continue;}
          const c=isTheater?root:await harness.conversation(id,ctx);if(!c||inFlight.has(id)||stopped||!live.playEnabled||!(live.snapshot?.simulation_rate>0))continue;
          try{
            // Theater can triage event-only notices without pulling the whole plot or moving its report cursor.
            const includeReport=routine||!isTheater;
            const update=includeReport?reportChanges(id,s,roster,cursors.get(id)?.sequence):undefined;
            await deliver(c,name,reviewPrompt(isTheater,routine,triggers,update),triggers.length?`event-${id}-${s.snapshot_sequence}-${latest}`:`review-${id}-${s.snapshot_sequence}`,
              triggers.length?'Game events':'Mission clock',triggers.length?triggers:undefined,routine);
            eventCursors.set(id,latest);
            if(routine)clock.schedule(id,s.simulation_s,interval);
          }catch{cursors.delete(id);if(!stopped)record('agent_failure','Mission review deferred',undefined,name);}
        }
      }finally{dispatching=false;}
    }
    const onSnapshot=(s:Row)=>{if(stopped||live.state.session!==session)return;missionEvents.observe(s,live.playEnabled);void tick().catch(()=>{if(!stopped)record('agent_failure','Mission review unavailable');});};live.on('snapshot',onSnapshot);
    harness.resume();
    return {close:async()=>{stopped=true;live.off('snapshot',onSnapshot);routes.close();try{await harness.close(ctx);}finally{await sandbox.close();}},send:(text:string,id:string)=>deliver(root,'Theater',text,id,'Operator')};
  }catch(e){routes!?.close();await harness.close(ctx);await sandbox.close();throw e;}
}
