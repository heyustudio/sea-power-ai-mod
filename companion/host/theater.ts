import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {BACKGROUND_CONTEXT as ctx,withCancel} from '@earendil-works/chord/context';
import type {Models} from '@earendil-works/pi-ai/models';
import {isRetryableAssistantError} from '@earendil-works/pi-ai/utils/retry';
import {Harness,createRegistry,defineTool,defineExtension,hook,GenerationTask,CompactionTask,AgentDoc,AssistantEntry,LiveDoc,configure,defineDoc,type ConversationId,type Conversation,type AgentChange,type Submission,type EntryId,type LiveState as PiLiveState} from '@earendil-works/pi-durable';
import {openNodeSqliteStorage} from '@earendil-works/pi-durable/storage/sqlite/node';
import {createCodemodeExtension} from '@earendil-works/pi-durable/codemode';
import {CodemodeSandbox} from '@earendil-works/pi-codemode';
import {obj,str,num,int,arr,opt,oneOf,lit,union} from '@earendil-works/pi-schema';
import {verticalReport} from './vertical.ts';
import {formationReport,movementScope,movementScopes,ownerOf,formationMembers,requireWholeFormations,formationConflicts} from './formation.ts';
import {canReturnToBase,landingReports} from './recovery.ts';
import {silentRunningReport} from './silent-running.ts';
import {doctrineReport,doctrineValues} from './doctrine.ts';
import {canJam,emconReport,emconStates,snorkelReport,snorkelActions} from './platform-switches.ts';
import {point,pointRef} from './point-ref.ts';
import {sensorPowerReport,radarRoleReport,radarRoles,powerStates} from './sensor-power.ts';
import {sonarModeReport,sonarModes} from './sonar-mode.ts';
import {sonobuoyModeReport,sonobuoyModes} from './sonobuoy.ts';
import {towedArrayReport,arrayActions} from './towed-array.ts';
import {deckReport,takeoffReports,wireLaunchLimit} from './deck.ts';
import {canCancelAction,canMarkContact,canVisualIdentify,contactInfo,contactsByTrack,knownAffiliations} from './contacts.ts';
import {canRadioIdentify,radioBatchLimit,radioResult} from './radio.ts';
import {targetOrder,storeDeployment,storeReport,storeObservations,type NativeOrder} from './native-orders.ts';
import {ReportCursor} from '../shared/report-delta.ts';
import {reportedReceipt} from '../shared/feed-display.ts';
import {ReportReads,reportSections,scopedReport} from './report-reads.ts';
import {requestDeadlineMs,withModelDeadline} from './model-deadline.ts';
import {referenceQuery} from './reference.ts';
import {analysisPolicy,openingMarker,reviewPrompt,taskPolicy,theaterPolicy} from './commander-prompts.ts';
import {analysisJobs,workerOwner} from './analysis-worker.ts';
import {ReviewClock} from './review-clock.ts';
import {MissionEvents,type MissionEvent} from './mission-events.ts';
import {WaypointPrograms,waypointSubmission,reportedObjectiveState} from './waypoint-program.ts';
import {canOrderRefuel,waypointToolArgs,nativeRoutesAvailable,nativeWaypointOptions,routeCommand} from './native-route.ts';
import type {Settings} from '../shared/settings.ts';
import type {Row} from '../shared/replay.ts';
import type {LiveSession} from './live.ts';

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
    [r.sonobuoy_mode_choices?.length,'set_sonobuoy_mode'],
    [r.can_radio_identify,'radio_identify'],[r.can_mark_contact,'mark_contact'],[r.can_visual_identify,'visual_identify'],[r.can_cancel_action,'cancel_action'],[r.can_jam,'jam_point'],
    [deck?.can_launch_standby&&deck.standby_aircraft?.some((a:Row)=>a.loadouts.some((f:Row)=>f.available)),'launch_aircraft'],
    [deck?.can_authorize_prepared&&deck.pending_groups?.some((g:Row)=>g.phase==='ready'&&!g.launch_allowed),'launch_prepared_aircraft'],
    [deck?.can_cancel_pending&&deck.owned_pending?.some((p:Row)=>!p.cancel_requested),'cancel_pending_launch'],
    [budget&&(u.engage_contact?.availability===2||u.engage_estimate?.availability===2),'engage_target'],
    [budget&&u.engage_contact?.availability===2&&stores.entries.some((w:Row)=>w.available_rounds>0&&(['Chaff','Noisemaker'].includes(w.weapon_type)||([3,4].includes(u.kind)&&w.weapon_type==='Sonobuoy'))),'deploy_store'],
    [u.cancel_own_task?.availability===2&&u.owned_tasks_known&&u.owned_tasks?.some((t:Row)=>[1,4,5].includes(t.kind)),'release_owned_task'],
  ].filter(([available])=>available).map(([,name])=>name as string);
}
function workingCompaction(context:Settings[keyof Settings]['context'],window:number){
  const target=Math.min(window,context==='standard'?272000:window);
  const reserve=Math.min(16384,Math.floor(target/8));
  return {reserveTokens:window-target+reserve,backgroundTokens:target-reserve-Math.floor(target*0.8),keepRecentTokens:Math.min(32000,Math.floor(target/4))};
}
export function roleAgent(settings:Settings,role:keyof Settings,provider:string,window:number,instructions:string):AgentChange{
  const p=settings[role];
  return {model:{provider,modelId:p.model},thinkingLevel:p.effort==='default'?undefined:p.effort as AgentChange['thinkingLevel'],instructions,
    compaction:workingCompaction(p.context,window)};
}
function missionAreas(areas?:Row){
  if(!areas)return null;
  return {known:areas.known,reason_code:areas.reason_code,by_id:areas.known?Object.fromEntries(areas.entries.map((a:Row)=>[a.area_id,{
    label:a.label??null,center:{latitude_deg:a.center.latitude_deg,longitude_deg:a.center.longitude_deg},radius_nmi:a.radius_nmi??null,moving:a.moving,completed:a.completed}])):null};
}
export function playerReport(snapshot:Row,motion?:(contact:Row)=>Row|undefined){return {link_id:snapshot.session_id,simulation_s:snapshot.simulation_s,simulation_rate:snapshot.simulation_rate,snapshot_sequence:snapshot.snapshot_sequence,
  objectives:snapshot.player_objectives?.entries?.map((e:Row)=>({objective_id:e.objective_id,name:e.text_chunks?.join(''),state:e.state,reported_state:reportedObjectiveState(e.state)})),
  mission_reports:snapshot.mission_reports?.map((r:Row)=>({kind:r.kind,text:r.text_chunks.join(''),time:r.time??null,truncated:r.truncated??false}))??null,
  mission_areas:missionAreas(snapshot.mission_areas),
  relative_reference_ids:snapshot.own_units.map((u:Row)=>u.actor_id),
  own_units:snapshot.own_units.map((u:Row)=>{const r={id:u.actor_id,name:u.identity?.display_name,class:u.identity?.class_label,...verticalReport(u),...deckReport(u),...silentRunningReport(u),...doctrineReport(u),...emconReport(u),...snorkelReport(u),...sensorPowerReport(u),...radarRoleReport(u),...sonarModeReport(u),...towedArrayReport(u),can_radio_identify:canRadioIdentify(u),can_mark_contact:canMarkContact(u),can_visual_identify:canVisualIdentify(u),can_cancel_action:canCancelAction(u),formation:formationReport(u),speed_knots:u.speed_knots,command_speed_knots:u.platform_controls?.command_speed_knots,position:u.position,
      ...storeReport(u),...(u.kind===3||u.kind===4?{can_return_to_base:canReturnToBase(u),fuel_range:u.tactical_state?.fuel_range,...sonobuoyModeReport(u)}:{}),
      damage_state:u.tactical_state?.damage_state??'unknown',critical_effects:u.tactical_state?.critical_effects??null,
      air_defense_busy:u.air_defense_busy??null,resolved_auto_engagement:u.resolved_auto_engagement??null,
      native_engagements:u.native_engagements??null,native_engagements_truncated:u.native_engagements_truncated??false,
       can_jam:canJam(u),maximum_speed_knots:u.maximum_speed_knots,observed_heading_deg:u.tactical_state?.heading_deg,
       course_terrain:u.tactical_state?.course_terrain,
      observed_activity:u.platform_controls?.activity??u.tactical_state?.activity??null,activity_target_track_id:u.tactical_state?.activity_target_track_id,
      observed_activity_reason:u.tactical_state?.activity_reason??null,
      active_tasks:u.owned_tasks?.map(reportedReceipt),active_tasks_known:u.owned_tasks_known,active_waypoint:u.platform_controls?.active_waypoint??null,
      queued_waypoints:u.platform_controls?.waypoints??u.tactical_state?.waypoints,navigation:u.navigation,cancel_own_task:u.cancel_own_task,
      navigation_scope:u.navigation?.availability===2&&u.maximum_waypoints>=1?movementScope(u):null,
      speed_scope:u.speed?.availability===2?movementScope(u):null};return {...r,available_actions:availableActions(u,r)};}),
    reported_contacts:snapshot.contacts.length,contacts:contactsByTrack(snapshot.contacts,motion),
   recent_contact_events:snapshot.battlefield_events?.filter((e:Row)=>e.kind==='contact_destroyed'&&e.track_id)??null};}

const defaultTiming={deadlineMs:requestDeadlineMs,delayedMs:30_000,backoffMs:2000};
export async function openTheater(live:LiveSession,data:string,models:Models,provider:string,settings:Settings,session:string,wallSeconds=()=>performance.now()/1000,timing=defaultTiming){
  const link=live.snapshot?.session_id,openingEpoch=live.playEpoch;
  const theaterInstructions=theaterPolicy(live.opposing),taskInstructions=(name:string)=>taskPolicy(name,live.opposing);
  const fresh=()=>{if(live.state.session!==session||!live.snapshot||live.snapshot.session_id!==link)throw Error('Match is no longer attached');return live.snapshot;};
  const record=(event:ChatLine['event'],text:string,data?:Row,thread='Theater')=>{if(live.state.session!==session)return;live.reportChat({event,text,data,session,thread,simulation_s:live.snapshot?.simulation_s??0});};
  const result=(data:unknown)=>({output:[{type:'text' as const,text:JSON.stringify(data)}]});
  let harness:Harness,root:Conversation;
  let routes:WaypointPrograms;
  // Admission and roster transfer touch the same ownership boundary. Serialize only
  // these short operations, never the trip, native feedback or another model turn.
  let leaseTail=Promise.resolve();function withLease<T>(fn:(epoch:number)=>Promise<T>,epoch=live.playEpoch){
    const op=leaseTail.then(()=>{requirePlay(epoch);return fn(epoch);});leaseTail=op.then(()=>{},()=>{});return op;
  }
  const clock=new ReviewClock(),inFlight=new Map<ConversationId,number>(),missionEvents=new MissionEvents(),eventCursors=new Map<ConversationId,number>();let stopped=false,dispatching=false;
  let playRun=withCancel(ctx),quiescing:Promise<void>|undefined,pauseFailed=false;
  const admitting=new Set<Promise<Submission>>();
  const playing=(epoch=live.playEpoch)=>!stopped&&!quiescing&&!pauseFailed&&live.playEnabled&&epoch===live.playEpoch&&live.state.session===session&&live.snapshot?.session_id===link;
  function requirePlay(epoch:number){if(!playing(epoch))throw Error('AI Commander is off or changing mode');return playRun.context;}
  const modelWindow=(model:string)=>{const m=models.getModel(provider,model);if(!m)throw Error('Selected model unavailable');return m.contextWindow;};
  const role=(key:keyof Settings,instructions:string)=>roleAgent(settings,key,provider,modelWindow(settings[key].model),instructions);
  const current=async()=>((await harness.snapshot(assignments,root.id,ctx))?.items??[]);
  function assertControl(all:Assignment[],owner:ConversationId|undefined,actor:string){
    const members=formationMembers(fresh(),actor)??[actor];
    if(members.some(id=>ownerOf(all,id)!==owner))throw Error('Unit or native formation belongs to a different commander');
  }
  const copyRoster=(items:Assignment[])=>items.map(({id,name,order,actors})=>({id,name,order,actors:[...actors]}));
  async function scope(id:ConversationId){const all=await current();const assignment=all.find(g=>g.id===id);if(!assignment&&id!==root.id)throw Error('Assignment ended');return {all,assignment,name:assignment?.name??'Theater'};}
  async function readScope(id:ConversationId){
    const epoch=live.playEpoch;requirePlay(epoch);
    const requester=(await harness.snapshot(workerOwner,id,ctx))?.requester;
    const result=await scope(requester??id);requirePlay(epoch);return {...result,worker:requester!==undefined};
  }
  const lastAnswer=new Map<ConversationId,EntryId>();
  function settleTurn(id:ConversationId){const n=inFlight.get(id)??0;if(n<=1)inFlight.delete(id);else inFlight.set(id,n-1);}
  async function relayReply(c:Conversation,thread:string,submitted:Submission,model:string,placement:PromptPlacement,epoch:number,placed?:()=>void){
    let primary=submitted.id,previous='';
    const meta=()=>({submission:primary,model});
    function finishPlacement(next:'placed'|'not placed'){
      if(placement!=='queued')return;placement=next;
      if(next==='placed')placed?.();
      record('agent_prompt_status','',{submission:submitted.id,placement},thread);
    }
    function preview(state:Readonly<PiLiveState>){
      if(!playing(epoch)||!state.run?.inputs.includes(submitted.id))return;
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
      if(final.status!=='done'||final.type!=='input'){record('agent_failure',`Turn ended: ${final.status==='unanswered'?final.reason:final.status}`,meta(),thread);return;}
      const answer=await c.commit(tx=>tx.entry(AssistantEntry,final.answer),ctx);
      if(stopped||lastAnswer.get(c.id)===final.answer)return;
      lastAnswer.set(c.id,final.answer);
      const output=(answer?.model??[]).flatMap(m=>m.role==='assistant'?m.content.filter(b=>b.type==='text').map(b=>b.text):[]).join('\n');
      record('agent_reply',output||'(No text output)',meta(),thread);
    }catch{if(!stopped)record('agent_failure','Turn interrupted',meta(),thread);}
    finally{settleTurn(c.id);}
  }
  async function deliver(c:Conversation,thread:string,text:string,id:string,sender:string,epoch:number,details?:{triggers?:MissionEvent[];scheduled?:boolean;placed?:()=>void;recover?:boolean}){
    const context=requirePlay(epoch);fresh();
    inFlight.set(c.id,(inFlight.get(c.id)??0)+1);
    try{
      const admissionPending=c.submit({type:'input',requestId:id,content:text,whenBusy:details?.recover?'steer':'followUp'},context);
      admitting.add(admissionPending);
      let submitted:Submission;try{submitted=await admissionPending;}finally{admitting.delete(admissionPending);}
      const admission=await submitted.status(ctx);
      const placement:PromptPlacement=admission.status==='queued'?'queued':admission.type==='input'&&admission.entry!=null?'placed':'not placed';
      if(placement==='placed')details?.placed?.();
      const config=settings[c.id===root.id?'theater':'subagents'];record('agent_prompt',text,{sender,submission:submitted.id,placement,model:config.model,effort:config.effort,
        ...(details?.scheduled?{review_interval_wall_s:config.reviewIntervalSeconds}:{}),...(details?.triggers?{triggering_events:details.triggers}:{})},thread);
      void relayReply(c,thread,submitted,config.model,placement,epoch,details?.placed);return submitted.id;
    }catch(e){settleTurn(c.id);throw e;}
  }
  function sharedReport(s:Row,all:Assignment[]){
    const report=playerReport(s,c=>live.contactHistory.motion.read(s,c)),owners=new Map(all.flatMap(g=>g.actors.map(actor=>[actor,g.name] as const)));
    return {...report,own_units:report.own_units.map((u:Row,i:number)=>{
      const program=routes.activeReport(u.id);
      const raw=s.own_units[i],modern=nativeRoutesAvailable(live.profile);
      const actions=modern?u.available_actions.filter((a:string)=>!['submit_waypoint_program','deploy_store','release_owned_task'].includes(a)):u.available_actions;
      if(modern&&u.available_actions.includes('deploy_store'))actions.push('launch_weapon');
      if(modern&&(u.navigation_scope||raw?.native_route?.length))actions.push('plan_waypoints');
      if(modern&&u.formation.id)actions.push('detach_formation',...(u.formation.role==='leader'?['set_formation_mode','disband_formation','merge_formation']:[]));
      if(modern&&u.formation.role==='independent')actions.push('join_formation');
      if(modern&&raw.tactical_state?.native_actions?.includes('cease_fire'))actions.push('cease_fire');
      if(modern&&u.formation.role==='leader'&&raw.tactical_state?.native_actions?.includes('formation_cease_fire'))actions.push('formation_cease_fire');
       if(modern&&canOrderRefuel(raw))actions.push('refuel');
      if(modern&&u.available_actions.includes('release_owned_task')){
        if(raw.owned_tasks?.some((t:Row)=>[4,5].includes(t.kind)))actions.push('release_engagement');
        if(raw.owned_tasks?.some((t:Row)=>t.kind===1)&&!program)actions.push('release_route');
      }
      const commander=owners.get(u.id)??'Theater';
       return {...u,commander,...(u.flight_deck?{flight_deck:{...u.flight_deck,commander:'Theater'}}:{}),waypoint_program:program,
          ...(modern?{native_route:raw.native_route??null,waypoint_queue:raw.waypoint_queue,native_route_loop:raw.native_route_loop===true,can_tanker:raw.tactical_state?.can_tanker===true,
           can_receive_fuel:raw.tactical_state?.can_receive_fuel===true,native_waypoint_options:u.navigation_scope||raw.native_route?.length?nativeWaypointOptions(raw,u):null}:{}),
        available_actions:program?[...actions,'stop_waypoint_program',...(program.phase==='holding'?['release_held_station']:[])]:actions};
    }),...storeObservations(s),recent_observed_takeoffs:takeoffReports(s),recent_observed_landings:landingReports(s),
      recent_unit_events:s.battlefield_events?.filter((e:Row)=>['own_unit_hit','own_unit_destroyed','waypoint_arrived','final_waypoint_reached','waypoint_finished_unconfirmed','attack_waypoint_triggered'].includes(e.kind))??null,
      battlefield_events_degraded:s.battlefield_events_degraded??false,
       assignments:Object.fromEntries(all.map(({name,actors,order})=>[name,{actors,order}])),play_enabled:live.playEnabled,command_rate_limit:live.commandRateLimit,unconfirmed_orders:live.unconfirmedOrders()};
  }
  const reads=new ReportReads<ConversationId>();
  const readScopeKey=(s:Row)=>JSON.stringify([s.session_id,s.scene_generation,s.execution_profile_id]);
  const inspect=defineTool({name:'read_player_report',description:'Inspect your side. Select actor_ids and/or a section for a scoped read without moving your report cursor. With no arguments a complete read resets your cursor. For report_page, call with page_token: next_page until null; concatenate json_fragment strings before parsing. Pages share one observation. Aircraft recovery_margin already budgets fuel for recovery.',parameters:obj({actor_ids:opt(arr(str({maxLength:64}),{minItems:1,maxItems:16,uniqueItems:true})),section:opt(oneOf(reportSections)),page_token:opt(str({maxLength:64}))}),replay:'safe',
    execute:({actor_ids,section,page_token},api)=>withLease(async epoch=>{const id=api.conversationId,{all,name,worker}=await readScope(id);requirePlay(epoch);const s=fresh(),key=readScopeKey(s);
      let packet:Row;
      if(page_token){if(actor_ids||section)throw Error('Use page_token alone');packet=reads.next(id,key,page_token);}
      else{const shared=sharedReport(s,all);packet=actor_ids||section?reads.start(id,key,s,scopedReport(shared,actor_ids,section)):
        reads.start(id,key,s,shared,prepareReport(id,s,all,undefined,shared).placed);}
      if(!worker)record('agent_tool','read_player_report',{result:packet},name);return result(packet);})});
  const cursors=new Map<ConversationId,ReportCursor>();
  function prepareReport(id:ConversationId,s:Row,all:Assignment[],since?:number,report=sharedReport(s,all)){
    const {own_units,snapshot_sequence,simulation_s,...shared}=report;
    const previous=cursors.get(id),c=previous?.fork()??new ReportCursor();
    const packet=c.next(readScopeKey(s),snapshot_sequence,simulation_s,{...shared,units:Object.fromEntries(own_units.map((u:Row)=>[u.id,u]))},since);
    // A withdrawn follow-up never became part of the recipient's picture.
    return {packet,placed:()=>{if(cursors.get(id)===previous)cursors.set(id,c);}};
  }
  const changes=defineTool({name:'read_player_changes',description:'Use the last battlefield report’s snapshot_sequence as since. Omit since (or supply a missing base) for a baseline. Baselines and deltas key units by id. Continue report_page results with read_player_report(page_token: next_page).',parameters:obj({since:opt(num())}),replay:'safe',
    execute:({since},api)=>withLease(async epoch=>{const id=api.conversationId,{all,name,worker}=await readScope(id);requirePlay(epoch);const s=fresh(),update=prepareReport(id,s,all,since),packet=reads.start(id,readScopeKey(s),s,update.packet,update.placed);
      if(!worker)record('agent_tool','read_player_changes',{result:packet},name);return result(packet);})});
  const inspectContact=defineTool({name:'contact_info',description:'Inspect one current track on your side by track_id: detected signatures, sensor reports and ages, uncertainty, and history. Signatures are accumulated evidence.',parameters:obj({track_id:str()}),replay:'safe',
     execute:async({track_id},api)=>{const {name,worker}=await readScope(api.conversationId),s=fresh();
       const c=s.contacts.find((c:Row)=>c.track_id===track_id);
       const loss=c?undefined:s.battlefield_events?.findLast((e:Row)=>e.kind==='contact_destroyed'&&e.track_id===track_id);
       const card={track_id,snapshot_sequence:s.snapshot_sequence,simulation_s:s.simulation_s,
         ...(c?{status:'ok',contact:contactInfo(c,live.contactHistory.read(s,c))}:loss?{status:'destroyed',event:loss}:{status:'track_unavailable'})};
      if(!worker)record('agent_tool','contact_info',{result:card},name);return result(card);}});
  const lookupReference=defineTool({name:'lookup_reference',description:'Read one definition from Sea Power’s resolved in-game encyclopedia. Pass reference_id or an exact game name (optionally kind). Omit section for all available sections. For ambiguous names, choose a returned reference_id.',parameters:referenceQuery,replay:'safe',
    execute:async(args,api)=>{const epoch=live.playEpoch,{name,worker}=await readScope(api.conversationId);requirePlay(epoch);const card=await live.referenceLookup(session,args)??{status:'reference_unavailable'};requirePlay(epoch);
       if(!worker)record('agent_tool','lookup_reference',{args,result:card},name);return result(card);}});
  const terrainMap=defineTool({name:'terrain_map',description:'Sample Sea Power’s terrain around center for coastal route planning. Returns 15 north-to-south rows of west-to-east samples: . water, # land, ? unknown. Pixel centers: latitude = north_latitude_deg - row * latitude_step_deg; longitude = west_longitude_deg + column * longitude_step_deg (wrap to ±180). Zero-based indices. spacing_nmi defaults to 1. Water samples do not certify clearance between samples or depth.',
    parameters:obj({center:point,spacing_nmi:opt(num({minimum:.25,maximum:5}))}),replay:'safe',
    execute:async({center,spacing_nmi=1},api)=>{const epoch=live.playEpoch,{name,worker}=await readScope(api.conversationId);requirePlay(epoch);
      const scene=fresh().scene_generation,card=await live.terrainMap(session,center,spacing_nmi);requirePlay(epoch);
      const map=fresh().scene_generation===scene&&card&&(card.status!=='ok'||card.scene_generation===scene)?card:{status:'terrain_unavailable'};
      if(!worker)record('agent_tool','terrain_map',{center,spacing_nmi,status:map.status},name);return result(map);}});
  const engagementRange=defineTool({name:'engagement_range',description:'Get the min and max range in nautical miles of given weapon against a current positioned track. Use an owned actor_id and that unit’s fitted weapon_id. Compare estimated_contact_distance_nmi to the envelope.',
    parameters:obj({actor_id:str({maxLength:64}),weapon_id:str({maxLength:64}),track_id:str({maxLength:64})}),replay:'safe',
    execute:async(args,api)=>{const epoch=live.playEpoch,{name,worker}=await readScope(api.conversationId);requirePlay(epoch);
      const scene=fresh().scene_generation,card=await live.engagementRange(session,args.actor_id,args.weapon_id,args.track_id);requirePlay(epoch);
      const preview=fresh().scene_generation===scene&&card&&(card.status!=='ok'||card.scene_generation===scene)?card:{status:'engagement_range_unavailable'};
      if(!worker)record('agent_tool','engagement_range',{args,result:preview},name);return result(preview);}});
  const speed=defineTool({name:'set_unit_speed',description:'Set commanded speed in knots. Use the reported speed_scope; a native leader requires movement_scope: formation and sets leader pace. Compare commanded with later measured speed.',parameters:obj({actor_id:str(),speed_knots:num(),link_id:str(),movement_scope:opt(oneOf(movementScopes))}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_unit_speed',a,name=>live.setUnitSpeed(session,a.actor_id,a.speed_knots,name,a.link_id,a.movement_scope))});
  const station=defineTool({name:'return_to_station',description:'Replace an eligible follower’s waypoint queue with its stock return to formation station. formation.on_station records arrival.',parameters:obj({actor_id:str(),link_id:str()}),replay:'unsafe',
    execute:async(args,api)=>{
      const {name,reply}=await withLease(async epoch=>{const {all,assignment,name}=await scope(api.conversationId);requirePlay(epoch);
        assertControl(all,assignment?.id,args.actor_id);
        if(args.link_id!==fresh().session_id)throw Error('Stale connection; read the current player report');
        return {name,reply:live.returnToStation(session,args.actor_id,name,args.link_id)};
      });
      const response={requested:args,native_receipt:await reply};record('agent_tool','return_to_station',response,name);return result({...response,native_receipt:reportedReceipt(response.native_receipt)});
    }});
  const vertical=defineTool({name:'set_vertical_preset',description:'Use a preset_id under the matching action in vertical_presets. Actual altitude or depth is reported in feet.',parameters:obj({actor_id:str(),link_id:str(),action:oneOf(['set_height','set_depth']),preset_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_vertical_preset',a,name=>live.setVerticalPreset(session,a.actor_id,a.action,a.preset_id,name,a.link_id))});
  const recover=defineTool({name:'return_to_base',description:'Request stock recovery to the aircraft’s assigned deck or virtual point. recent_observed_landings confirms physical landing.',parameters:obj({actor_id:str(),link_id:str()}),replay:'unsafe',
    execute:async(args,api)=>{const {name,reply}=await withLease(async epoch=>{const {all,assignment,name}=await scope(api.conversationId);requirePlay(epoch);
        assertControl(all,assignment?.id,args.actor_id);
      if(args.link_id!==fresh().session_id)throw Error('Stale connection; read the current player report');
      return {name,reply:live.returnToBase(session,args.actor_id,name,args.link_id)};
    });const response={requested:args,native_receipt:await reply};record('agent_tool','return_to_base',response,name);return result({...response,native_receipt:reportedReceipt(response.native_receipt)});}});
  async function assignedOrder(conversation:ConversationId,tool:string,args:{actor_id:string;link_id:string;leader_id?:string},send:(thread:string)=>Promise<Row>,describe?:(receipt:Row)=>Row,authority:'unit'|'deck'='unit'){
    const expires=Date.now()+4000,epoch=live.playEpoch;
    for(;;){
      const dispatch=await withLease(async()=>{const {all,assignment,name}=await scope(conversation);requirePlay(epoch);
        const unit=fresh().own_units.find((u:Row)=>u.actor_id===args.actor_id);
        if(authority==='deck'){
          if(conversation!==root.id)throw Error('Theater commands all flight decks');
        }else assertControl(all,assignment?.id,args.actor_id);
        if(args.leader_id)assertControl(all,assignment?.id,args.leader_id);
        if(args.link_id!==fresh().session_id)throw Error('Stale connection; read the current player report');
        if(!live.movementCredit())return;
        return {name,actorName:unit?.identity?.display_name,reply:send(name)};
      },epoch);
      // Wait outside the ownership lease; resolve fresh ownership and operands on admission.
      if(!dispatch){await live.waitForCommandCredit(expires-Date.now());continue;}
      const native_receipt=await dispatch.reply,response={requested:args,native_receipt,...describe?.(native_receipt)};
      record('agent_tool',tool,{...response,actor_name:dispatch.actorName},dispatch.name);return result({...response,native_receipt:reportedReceipt(native_receipt)});
    }
  }
  const radio=defineTool({name:'radio_identify',description:'Hail 1–8 distinct current tracks, including bearing-only tracks. May disclose the caller. radio_results reports the hail outcome. Check the player plot for identification.',parameters:obj({actor_id:str(),link_id:str(),track_ids:arr(str(),{minItems:1,maxItems:radioBatchLimit,uniqueItems:true})}),replay:'unsafe',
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
  const cancelAction=defineTool({name:'cancel_action',description:'Cancel a matching bridge-owned visual check or point jam.',parameters:obj({actor_id:str(),link_id:str(),action:oneOf(['visual_identify','jam'])}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'cancel_action',a,name=>live.cancelAction(session,a.actor_id,a.action,name,a.link_id))});
  const silent=defineTool({name:'silent_running',description:'Set the submarine’s Cavitation Forbidden switch. observed_silent_running is its reported state.',parameters:obj({actor_id:str(),link_id:str(),state:oneOf(['on','off'])}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'silent_running',a,name=>live.setSilentRunning(session,a.actor_id,a.state,name,a.link_id))});
  const doctrine=defineTool({name:'set_doctrine',description:'Set the unit’s Weapons Hold/Tight/Free. Read observed_doctrine to check the setting.',parameters:obj({...unitArgs,value:oneOf(doctrineValues)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_doctrine',a,name=>live.setDoctrine(session,a.actor_id,a.value,name,a.link_id))});
  const emcon=defineTool({name:'set_emcon',description:'Choose the unit’s emission posture from emcon_choices. observed_emcon is distinct from individual sensor power.',parameters:obj({...unitArgs,state:oneOf(emconStates)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_emcon',a,name=>live.setEmcon(session,a.actor_id,a.state,name,a.link_id))});
  const mast=defineTool({name:'set_submarine_mast',description:'Choose raise or lower from snorkel_choices for the fitted snorkel. Position: observed_snorkel.',parameters:obj({actor_id:str(),link_id:str(),mast_id:oneOf(['snorkel']),state:oneOf(snorkelActions)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_submarine_mast',a,name=>live.setSnorkel(session,a.actor_id,a.state,name,a.link_id))});
  const sensorPower=defineTool({name:'set_sensor_power',description:'Use a setting_id and choice from the unit’s sensor_power. A fitted group’s observed_power may be mixed.',parameters:obj({...unitArgs,setting_id:str(),state:oneOf(powerStates)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_sensor_power',a,name=>live.setSensorPower(session,a.actor_id,a.setting_id,a.state,name,a.link_id))});
  const radar=defineTool({name:'set_radar_role',description:'Use a role and choice from the unit’s radar_roles. observed_power is the aggregate for that role.',parameters:obj({...unitArgs,role:oneOf(radarRoles),state:oneOf(powerStates)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_radar_role',a,name=>live.setRadarRole(session,a.actor_id,a.role,a.state,name,a.link_id))});
  const sonar=defineTool({name:'set_sonar_mode',description:'Use a setting_id and choice from the unit’s sonar_modes: on/off for the active group, active/passive for device mode.',parameters:obj({...unitArgs,setting_id:str(),mode:oneOf(sonarModes)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_sonar_mode',a,name=>live.setSonarMode(session,a.actor_id,a.setting_id,a.mode,name,a.link_id))});
  const buoyMode=defineTool({name:'set_sonobuoy_mode',description:'Set the aircraft-wide native buoy deployment mode from sonobuoy_mode_choices. Intermittent alternates layer choices across releases.',parameters:obj({...unitArgs,mode:oneOf(sonobuoyModes)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_sonobuoy_mode',a,name=>live.setSonobuoyMode(session,a.actor_id,a.mode,name,a.link_id))});
  const tow=defineTool({name:'set_towed_array',description:'Deploy or retract an advertised towed_arrays system_id within its reported limits. observed_deployment tracks progress.',parameters:obj({actor_id:str(),link_id:str(),system_id:str(),state:oneOf(arrayActions)}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'set_towed_array',a,name=>live.setTowedArray(session,a.actor_id,a.system_id,a.state,name,a.link_id))});
  const standby=defineTool({name:'launch_aircraft',description:'Queue standby aircraft from flight_deck.standby_aircraft with an available loadout on a deck you command. Count must fit stock and max_launch_count.',parameters:obj({actor_id:str(),link_id:str(),aircraft_id:str(),loadout_id:str(),count:int({minimum:1,maximum:wireLaunchLimit})}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'launch_aircraft',a,name=>live.launchAircraft(session,a.actor_id,a.aircraft_id,a.loadout_id,a.count,name,a.link_id),undefined,'deck')});
  const prepared=defineTool({name:'launch_prepared_aircraft',description:'Authorize an existing flight_deck.pending_groups launch_id on a deck you command with phase ready and launch_allowed false. Takeoff is a separate observation.',parameters:obj({actor_id:str(),link_id:str(),launch_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'launch_prepared_aircraft',a,name=>live.launchPreparedAircraft(session,a.actor_id,a.launch_id,name,a.link_id),undefined,'deck')});
  const cancelLaunch=defineTool({name:'cancel_pending_launch',description:'Cancel an exact flight_deck.owned_pending launch_id on a deck you command with cancel_requested false.',parameters:obj({actor_id:str(),link_id:str(),launch_id:str()}),replay:'unsafe',
    execute:(a,api)=>assignedOrder(api.conversationId,'cancel_pending_launch',a,name=>live.cancelPendingLaunch(session,a.actor_id,a.launch_id,name,a.link_id),undefined,'deck')});
  const message=defineTool({name:'send_message',description:'Wake a named commander only for a needed action, decision, or changed commitment. Do not send shared plot summaries, unchanged status, or acknowledgments.',parameters:obj({to:str(),text:str()}),replay:'unsafe',execute:async({to,text},api)=>{
    const epoch=live.playEpoch;requirePlay(epoch);const {name,all}=await scope(api.conversationId);const target=to==='Theater'?root.id:all.find(a=>a.name===to)?.id;if(!target||target===api.conversationId)throw Error('Unknown or self recipient');const c=await harness.conversation(target,ctx);if(!c)throw Error('Conversation unavailable');const ticket=await deliver(c,to,`From ${name}: ${text}`,`message-${api.taskId}`,name,epoch);record('agent_tool','send_message',{to,submission:ticket,message:text},name);return result({submitted_to:to,submission:ticket});}});
  const route=defineTool({name:'submit_waypoint_program',description:'Start a background step sequence; use a new program_id and the exact replace_program_id to revise one. For navigate use the reported navigation_scope; a native leader requires program-level movement_scope: formation for either absolute or relative waypoints. Reference a navigate result in wait_arrival and release. Relative arrival needs radius_nmi; a final relative hold may stay active. An observation wait watches the reported picture until its condition is met.',parameters:waypointSubmission,replay:'unsafe',execute:({replace_program_id,...args},api)=>withLease(async epoch=>{
    const {all,assignment,name}=await scope(api.conversationId);requirePlay(epoch);if(args.link_id!==fresh().session_id)throw Error('Waypoint outside current connection');assertControl(all,assignment?.id,args.actor_id);
    const outcome=routes.submit(api.conversationId,name,args,replace_program_id);record('agent_tool','submit_waypoint_program',{args:{...args,replace_program_id},result:outcome},name);return result(outcome);})});
  const routeStatus=defineTool({name:'waypoint_program_status',description:'Inspect a legacy saved waypoint program. For a native waypoint plan use the unit report and its active_tasks handle.',parameters:obj({actor_id:str(),program_id:str()}),replay:'safe',execute:({actor_id,program_id},api)=>withLease(async()=>{const {name,worker}=await readScope(api.conversationId);if(!fresh().own_units.some((u:Row)=>u.actor_id===actor_id))throw Error('Unit not currently owned');const r=routes.inspect(actor_id,program_id)??{reason:'unknown_program'};if(!worker)record('agent_tool','waypoint_program_status',{result:r},name);return result(r);})});
  const routeControl={...unitArgs,program_id:str()};
  const stopRoute=defineTool({name:'stop_waypoint_program',description:'Stop future steps of the exact program. A pure wait stops immediately; any retained native waypoint needs exact cleanup.',parameters:obj(routeControl),replay:'unsafe',execute:(a,api)=>withLease(async epoch=>{const {all,assignment,name}=await scope(api.conversationId);requirePlay(epoch);if(a.link_id!==fresh().session_id||all.find(g=>g.actors.includes(a.actor_id))?.id!==assignment?.id)throw Error('Waypoint outside current assignment or connection');const r=routes.stop(api.conversationId,a.actor_id,a.program_id,a.link_id);record('agent_tool','stop_waypoint_program',{args:a,result:r},name);return result(r);})});
  const endStation=defineTool({name:'release_held_station',description:'End this unit’s final relative hold using the program’s exact retained waypoint.',parameters:obj(routeControl),replay:'unsafe',execute:(a,api)=>withLease(async epoch=>{const {name}=await scope(api.conversationId);requirePlay(epoch);const r=routes.releaseStation(api.conversationId,a.actor_id,a.program_id,a.link_id);record('agent_tool','release_held_station',{args:a,result:r},name);return result(r);})});
  const queueEdits=live.profile?.native_settings?.some((s:Row)=>s.code==='waypoint_queue_edit'&&s.known&&s.value==='leg-id-v1');
  const queuePlacement=queueEdits?'Use edit with a waypoint_queue leg_id and placement before, after, or replace. A new unanchored attack-first plan replaces scenario waypoints.':'A leading attack appends after existing waypoints.';
  const submitRoute=defineTool({name:'plan_waypoints',description:`Queue up to eight native legs. Use formation scope on a leader. ${queuePlacement} replace_route_id revises unstarted owned legs; release_route clears the owned route. loop repeats a navigation circuit. A sonobuoy_line includes its approach and individual drops in the leg limit. For a land refusal, native_receipt.route_land_intersection gives the leg number and first land point. Use finish: refuel on the final leg or op: refuel now with tanker_id before BingoFuel. Other movement ops: return_to_base or return_to_station.`,parameters:waypointToolArgs,replay:'unsafe',execute:(a,api)=>assignedOrder(api.conversationId,'plan_waypoints',a,name=>{
    if(!nativeRoutesAvailable(live.profile))throw Error('Native waypoint planning requires the current bridge');
    if(a.edit&&!queueEdits)throw Error('This bridge does not support waypoint queue edits');
    const s=fresh();
    if(a.op){
      if(a.legs!==undefined||a.edit||a.replace_route_id!==undefined||a.loop!==undefined||a.tanker_id!==undefined&&a.op!=='refuel')throw Error('Use a movement op or route legs, not both');
      if(a.op==='release_route'){
        const unit=s.own_units.find((u:Row)=>u.actor_id===a.actor_id);
        if(!a.route_id||routes.ownsTask(a.actor_id,a.route_id)||!unit?.owned_tasks?.some((t:Row)=>t.kind===1&&t.task_id===a.route_id))throw Error('Use an exact owned route ID');
        return live.issueMovement(session,a.actor_id,name,a.link_id,randomUUID(),{kind:3,target_task_id:a.route_id});
      }
      if(a.route_id!==undefined)throw Error('route_id is only used to release a route');
      if(a.movement_scope==='formation')throw Error('Recovery, station return and refuel address one actor; omit formation scope');
      if(a.op==='refuel'){
        if(!a.tanker_id)throw Error('Provide an owned airborne tanker_id');
        return live.issueMovement(session,a.actor_id,name,a.link_id,randomUUID(),{kind:7,setting_id:'refuel-aircraft',setting_value:'start',target_actor_id:a.tanker_id});
      }
      return a.op==='return_to_base'?live.returnToBase(session,a.actor_id,name,a.link_id):live.returnToStation(session,a.actor_id,name,a.link_id);
    }
    if(!a.legs||a.route_id!==undefined||a.tanker_id!==undefined)throw Error('Provide route legs or a movement op');
    if(routes.busy(a.actor_id))throw Error('Stop the legacy waypoint program before starting a native route');
    return live.issueMovement(session,a.actor_id,name,a.link_id,randomUUID(),routeCommand(s,{...a,legs:a.legs},formationMembers(s,a.actor_id)));
  })});
  function syncHandoffs(before:Assignment[],after:Assignment[]){
    for(const group of before)if(!after.some(g=>g.id===group.id)){clock.forget(group.id);cursors.delete(group.id);eventCursors.delete(group.id);reads.forget(group.id);forgetRequest(group.id);}
    for(const actor of new Set([...before,...after].flatMap(g=>g.actors))){
      const next=after.find(g=>g.actors.includes(actor));routes.handoff(actor,next?.id??root.id,next?.name??'Theater');
    }
    publishOwnership(after);
  }
  function publishOwnership(roster:Assignment[]){live.reportOwnership(session,Object.fromEntries(roster.flatMap(g=>g.actors.map(id=>[id,g.name]))));}
  function pendingAlerts(s:Row,roster:Assignment[],group?:Assignment){
    const actors=new Set(group?group.actors:roster.flatMap(g=>g.actors));
    const owns=(id:string)=>group?actors.has(id):!actors.has(id);
    const watch=modern&&group?new Set<string>(s.own_units.filter((u:Row)=>owns(u.actor_id)).flatMap((u:Row)=>
      (u.native_route??[]).flatMap((l:Row)=>[l.attack?.track_id,l.visual_track_id].filter(Boolean)))):undefined;
    const cursor=eventCursors.get(group?.id??root.id)??0;
    return {cursor,...missionEvents.pending(cursor,owns,!group,watch)};
  }
  async function notify(group:Assignment,text:string,key:string,epoch:number,placed?:()=>void){
    try{if(!playing(epoch))return;const c=await harness.conversation(group.id,ctx);if(c)await deliver(c,group.name,text,key,'Theater',epoch,{placed});}
    catch{if(playing(epoch))record('agent_failure','Assignment was transferred, but the prompt could not be delivered',undefined,group.name);}
  }
  const giveBack=defineTool({name:'release_units',description:'Return specified units and ongoing work to Theater; returning the last unit ends your assignment. Include the handoff here; Theater is notified.',parameters:obj({actors:arr(str(),{minItems:1}),handoff:str()}),replay:'unsafe',execute:async({actors,handoff},api)=>{
    const epoch=live.playEpoch;
    const {name,remaining}=await withLease(async()=>{
      const snap=fresh();const {before,after,name,remaining}=await root.commit(async tx=>{const state=await tx.doc(assignments,root.id);const before=copyRoster(state.items);const group=before.find(g=>g.id===api.conversationId);
        if(!group||!actors.every(a=>group.actors.includes(a)))throw Error('Release only units in your current assignment');
        const remaining=group.actors.filter(a=>!actors.includes(a));const after=before.flatMap(g=>g!==group?[g]:remaining.length?[{...g,actors:remaining}]:[]);requireWholeFormations(snap,after);requirePlay(epoch);state.items=after;
        return {before,after,name:group.name,remaining};},requirePlay(epoch));
      syncHandoffs(before,after);return {name,remaining};
    },epoch);
    const r={actors:[...new Set(actors)],remaining,to:'Theater',handoff};record('agent_tool','release_units',r,name);
    try{await deliver(root,'Theater',`Handoff from ${name}: You now command ${r.actors.join(', ')}. Existing orders continue. ${handoff}`,`release-${api.taskId}`,name,epoch);}
    catch{if(playing(epoch))record('agent_failure','Units were returned, but the handoff prompt could not be delivered',undefined,name);}
    return result(r);
  }});
  const registry=createRegistry();
  const rangeAvailable=live.profile?.native_settings?.some((s:Row)=>s.code==='engagement_range'&&s.known===true&&s.value==='native-hover-v1');
  const readTools=defineExtension({name:'player-read',tools:[inspect,changes,inspectContact,lookupReference,...(rangeAvailable?[engagementRange]:[]),terrainMap,routeStatus]});registry.install(readTools);
  const immediate=[radio,mark,visual,jam,cancelAction,speed,vertical,silent,doctrine,emcon,mast,sensorPower,radar,sonar,buoyMode,tow,standby,prepared,cancelLaunch,engage];
  const takeAction=defineTool({name:'take_action',description:'Apply one immediate native action. cease_fire clears the unit’s attack work, including attack waypoints, stops offensive jamming and laser guidance, and sets Weapons Tight. formation_cease_fire addresses the leader and stops the native formation attack without recall; independent members may continue. Neither orders recovery or a withdrawal course. Use release_engagement for one exact owned engagement. Use flight_deck.commander for launch orders and pending launch cancellation. Formation controls can change routes: detach a member (including the leader), join an independent unit to a leader, or merge two formations you command. Use current IDs and advertised choices.',parameters:obj({action:union([
    obj({op:lit('radio_identify'),...unitArgs,track_ids:arr(str(),{minItems:1,maxItems:radioBatchLimit,uniqueItems:true})}),
    obj({op:lit('mark_contact'),...unitArgs,track_id:str(),affiliation:oneOf(knownAffiliations)}),obj({op:lit('visual_identify'),...unitArgs,track_id:str()}),
    obj({op:lit('jam_point'),...unitArgs,destination:pointRef}),obj({op:lit('cancel_action'),...unitArgs,action:oneOf(['visual_identify','jam'])}),
    obj({op:lit('set_unit_speed'),...unitArgs,speed_knots:num(),movement_scope:opt(oneOf(movementScopes))}),
    obj({op:lit('set_vertical_preset'),...unitArgs,action:oneOf(['set_height','set_depth']),preset_id:str()}),
    obj({op:lit('silent_running'),...unitArgs,state:oneOf(['on','off'])}),obj({op:lit('set_doctrine'),...unitArgs,value:oneOf(doctrineValues)}),
    obj({op:lit('set_emcon'),...unitArgs,state:oneOf(emconStates)}),obj({op:lit('set_submarine_mast'),...unitArgs,action:oneOf(snorkelActions)}),
    obj({op:lit('set_sensor_power'),...unitArgs,setting_id:str(),state:oneOf(powerStates)}),obj({op:lit('set_radar_role'),...unitArgs,role:oneOf(radarRoles),state:oneOf(powerStates)}),
    obj({op:lit('set_sonar_mode'),...unitArgs,setting_id:str(),mode:oneOf(sonarModes)}),obj({op:lit('set_towed_array'),...unitArgs,system_id:str(),state:oneOf(arrayActions)}),
    obj({op:lit('set_sonobuoy_mode'),...unitArgs,mode:oneOf(sonobuoyModes)}),
    obj({op:lit('launch_aircraft'),...unitArgs,aircraft_id:str(),loadout_id:str(),count:int({minimum:1,maximum:wireLaunchLimit})}),
    obj({op:oneOf(['launch_prepared_aircraft','cancel_pending_launch']),...unitArgs,launch_id:str()}),
    obj({op:lit('engage_target'),...unitArgs,order:targetOrder}),obj({op:lit('launch_weapon'),...unitArgs,weapon_id:str()}),
    obj({op:lit('release_engagement'),...unitArgs,task_id:str()}),
    obj({op:oneOf(['cease_fire','formation_cease_fire']),...unitArgs}),
    obj({op:lit('set_formation_mode'),...unitArgs,mode:oneOf(['local','follow_leader','synchronized'])}),
    obj({op:oneOf(['detach_formation','disband_formation']),...unitArgs}),
    obj({op:oneOf(['join_formation','merge_formation']),...unitArgs,leader_id:str()}),
  ])}),replay:'unsafe',execute:async({action},api,context)=>{
    if(action.op==='cease_fire'||action.op==='formation_cease_fire')return assignedOrder(api.conversationId,'take_action',action,name=>{
      if(action.op==='cease_fire')return live.issueMovement(session,action.actor_id,name,action.link_id,randomUUID(),{kind:7,setting_id:'cease-fire',setting_value:'start'});
      const roster=formationMembers(fresh(),action.actor_id);if(!roster)throw Error('Current native formation required');
      return live.issueMovement(session,action.actor_id,name,action.link_id,randomUUID(),{kind:7,setting_id:'formation-cease-fire',setting_value:'start',formation_roster:roster});
    });
    if('leader_id' in action)return assignedOrder(api.conversationId,'take_action',action,name=>{
      const s=fresh(),target=formationMembers(s,action.leader_id),origin=formationMembers(s,action.actor_id);
      if(!nativeRoutesAvailable(live.profile)||!target||target.includes(action.actor_id)||
         (action.op==='merge_formation'?!origin:!!origin))throw Error('Join an independent unit or merge an entire formation into another native formation');
      return live.issueMovement(session,action.actor_id,name,action.link_id,randomUUID(),{kind:7,
        setting_id:action.op==='join_formation'?'join-formation':'merge-formation',setting_value:'start',
        target_actor_id:action.leader_id,target_formation_roster:target,...(origin?{formation_roster:origin}:{})});
    });
    if(action.op==='set_formation_mode'||action.op==='detach_formation'||action.op==='disband_formation')
      return assignedOrder(api.conversationId,'take_action',action,name=>{
        const roster=formationMembers(fresh(),action.actor_id);if(!nativeRoutesAvailable(live.profile)||!roster)throw Error('Current native formation required');
        return live.issueMovement(session,action.actor_id,name,action.link_id,randomUUID(),{kind:7,formation_roster:roster,
          setting_id:action.op==='set_formation_mode'?'formation-mode':action.op==='detach_formation'?'detach-formation':'disband-formation',setting_value:'mode' in action?action.mode:'start'});
      });
    const {op,...a}=action;
    if(action.op==='release_engagement')return assignedOrder(api.conversationId,'take_action',action,name=>{
      const unit=fresh().own_units.find((u:Row)=>u.actor_id===action.actor_id);
      if(!unit?.owned_tasks?.some((t:Row)=>[4,5].includes(t.kind)&&t.task_id===action.task_id))throw Error('Use an exact owned engagement ID');
      return live.issueMovement(session,action.actor_id,name,action.link_id,randomUUID(),{kind:3,target_task_id:action.task_id});
    });
    if(action.op==='launch_weapon')return deploy.execute({...a,order:{op:action.op,weapon_id:action.weapon_id}} as never,api,context);
    // The discriminated schema above validates these arguments before handing the
    // same typed operation to the existing one-order authority and receipt path.
    return immediate.find(tool=>tool.name===op)!.execute(a as never,api,context);
  }});
  const groupTools=defineExtension({name:'player-group',tools:[...immediate,takeAction,station,recover,deploy,releaseTask,message,route,submitRoute,stopRoute,endStation]});registry.install(groupTools);
  const modern=nativeRoutesAvailable(live.profile),modelTools={remove:modern?[...immediate,deploy,route,station,recover,releaseTask]:[takeAction,submitRoute]};
  const sandbox=new CodemodeSandbox({timeoutMs:5000,memoryLimitBytes:32*1024*1024});
  const code=createCodemodeExtension({sandbox,models:false});registry.install(code);
  const requester=async(id:ConversationId)=>{
    const epoch=live.playEpoch;if(!playing(epoch))return;
    const name=id===root.id?'Theater':(await current()).find(g=>g.id===id)?.name;
    return playing(epoch)?name:undefined;
  };
  const contextRecovery=defineExtension({name:'commander-context-recovery',hooks:[hook(CompactionTask,{
    beforeCompact:async({reason},api,context)=>{
      if(reason==='manual')return;
      const failure=(await api.snapshot(LiveDoc,api.conversationId,context))?.compactionFailure;
      // Pi only records this once its summarizer settles unsuccessfully, after any provider retries.
      if(!failure?.error.startsWith('Summarization '))return;
      const name=await requester(api.conversationId);if(!name)return;
      cursors.delete(api.conversationId);
      record('agent_failure','Model compaction failed; attempting local context recovery',{reason:'local_context_recovery'},name);
      return {summary:'Local context recovery: older history could not be summarized. On the first turn after recovery, call read_player_changes without since before issuing orders. Use that fresh baseline for the current assignment, objectives, plot and active work, then resume normal delta updates. Keep valid native orders and programs running; never resend an uncertain order. Confirm any missing operator or peer commitment before relying on it.'};
    }
  })]});registry.install(contextRecovery);
  type RequestWatch={name:string;epoch:number;scene:number;simulation_s:number;started:number;late:ReturnType<typeof setTimeout>;stop:AbortController};
  const watches=new Map<ConversationId,RequestWatch>();
  const episodes=new Map<ConversationId,{failures:number;delayed:boolean}>();
  function forgetRequest(id:ConversationId){const w=watches.get(id);if(w){clearTimeout(w.late);w.stop.abort();watches.delete(id);}episodes.delete(id);}
  function clearRequests(){for(const id of watches.keys())forgetRequest(id);episodes.clear();}
  const requestHealth=defineExtension({name:'commander-request-health',hooks:[hook(GenerationTask,{
    beforeRequest:async(_,api)=>{
      const id=api.conversationId,epoch=live.playEpoch,name=await requester(id);if(!name||!playing(epoch))return;
      const s=fresh(),episode=episodes.get(id)??{failures:0,delayed:false};episodes.set(id,episode);
      const w:RequestWatch={name,epoch,scene:s.scene_generation,simulation_s:s.simulation_s,started:performance.now(),stop:new AbortController(),late:setTimeout(()=>{
        if(watches.get(id)!==w||!playing(epoch)||episode.delayed)return;episode.delayed=true;
        record('agent_status','Waiting for model response',{state:'delayed',attempt:episode.failures+1,source_simulation_s:w.simulation_s,wall_elapsed_ms:Math.round(performance.now()-w.started)},name);
      },timing.delayedMs)};watches.set(id,w);return undefined;
    },
    afterResponse:async(message,api,context)=>{
      const id=api.conversationId,w=watches.get(id),episode=episodes.get(id);if(!w||!episode)return;clearTimeout(w.late);
      const active=()=>playing(w.epoch)&&live.snapshot?.scene_generation===w.scene&&!w.stop.signal.aborted;
      if(!active()){forgetRequest(id);return;}
      const meta={attempt:episode.failures+1,source_simulation_s:w.simulation_s,wall_elapsed_ms:Math.round(performance.now()-w.started)};
      if(message.stopReason!=='error'||!isRetryableAssistantError(message)){
        if((episode.delayed||episode.failures)&&['toolUse','stop','length'].includes(message.stopReason))record('agent_status','Model response resumed',{state:'recovered',...meta},w.name);
        forgetRequest(id);return;
      }
      const timeout=/timeout|timed out/i.test(message.errorMessage??'');
      if(!episode.failures)record('agent_status',timeout?'Model request timed out':'Model temporarily unavailable',{state:timeout?'timed_out':'unavailable',...meta},w.name);
      episode.failures++;
      const signal=AbortSignal.any([w.stop.signal,...[context.abortSignal,playRun.context.abortSignal].filter((s):s is AbortSignal=>!!s)]);
      try{
        await delay(Math.min(60_000,timing.backoffMs*2**Math.min(episode.failures-1,8)),undefined,{signal});
        const c=await harness.conversation(id,context);if(!c)return;
        while(active()&&!signal.aborted){
          if(!(live.snapshot!.simulation_rate>0)||live.compressionHeld){await once(live,'snapshot',{signal});continue;}
          const settled=await withLease(async()=>{
            const all=await current();if(!active()||signal.aborted||id!==root.id&&!all.some(g=>g.id===id))return true;
            const s=fresh();if(!(s.simulation_rate>0)||live.compressionHeld)return false;
            const latest=missionEvents.cursor,update=prepareReport(id,s,all);
            const {cursor,immediate,deferred}=pendingAlerts(s,all,all.find(g=>g.id===id));
            const facts={...missionEvents.recoveryFacts(cursor),triggering_events:immediate,deferred_events:deferred};
            // A steer and the oldest queued follow-up are placed together at Pi's failed-run
            // boundary. This is a durable new input; no retry can run against the old cutoff.
            await deliver(c,w.name,`Recovery review\n${JSON.stringify({reason:'model_request_interrupted',...facts,...update.packet})}`,
              `recover-${api.taskId}`,'Recovery',w.epoch,{recover:true,placed:()=>{
                if(!active())return;update.placed();eventCursors.set(id,latest);clock.schedule(id,wallSeconds(),settings[id===root.id?'theater':'subagents'].reviewIntervalSeconds);
              }});
            return true;
          },w.epoch);
          if(settled)break;
        }
      }catch{if(active()&&!signal.aborted)record('agent_failure','Could not deliver the recovery review',undefined,w.name);}
      finally{if(watches.get(id)===w)watches.delete(id);}
    }
  })]});registry.install(requestHealth);
  const delegation=analysisJobs({
    agent:()=>{
      const profile=role('subagents',analysisPolicy+missionOpening);
      return {...profile,thinkingLevel:profile.thinkingLevel??null,extensions:[readTools,code],tools:null,modelTools:null};
    },
    active:async id=>(await requester(id))!==undefined,
    finished:id=>{cursors.delete(id);reads.forget(id);},
    launched:async(id,jobId,question)=>{const name=await requester(id);if(name)record('agent_tool','delegate_analysis',{job_id:jobId,question},name);},
    report:async(id,jobId,text)=>{
      const epoch=live.playEpoch;if(!playing(epoch))return;
      try{await withLease(async()=>{
        const name=await requester(id);if(!name)return;
        const c=await harness.conversation(id,ctx);if(c)await deliver(c,name,text,`analysis-report:${jobId}`,'Analysis worker',epoch);
      },epoch);}catch(e){if(playing(epoch))throw e;}
    }
  });registry.install(delegation);
  const taskTools=defineExtension({name:'task-control',tools:[giveBack]});registry.install(taskTools);
  const taskExtensions=[readTools,groupTools,taskTools,delegation,contextRecovery,requestHealth];
  const assign=defineTool({name:'assign_group',description:'Create with the full actors roster and one short order. For an existing group, actors replaces the full roster; order replaces the objective and limits. Omitted fields stay as they are. Added units transfer; removed units return to Theater. An empty roster ends the group. Existing native orders continue.',parameters:obj({name:str(),actors:opt(arr(str())),order:opt(str())}),replay:'unsafe',execute:async(args,api)=>{
    if(api.conversationId!==root.id||args.name==='Theater'||!args.name.trim())throw Error('Invalid assignment');
    const epoch=live.playEpoch,roster=args.actors===undefined?undefined:[...new Set(args.actors)],directive=args.order?.trim();
    if((roster===undefined&&directive===undefined)||directive==='')throw Error('Supply a roster or a nonblank order');
    const {before,after,target,opening,rosterChanged,orderChanged}=await withLease(async()=>{
      const snap=fresh();if(roster?.some(id=>!snap.own_units.some((u:Row)=>u.actor_id===id)))throw Error('Only currently owned units can be assigned');
      const change=await root.commit(async tx=>{const state=await tx.doc(assignments,root.id);const before=copyRoster(state.items),prev=before.find(a=>a.name===args.name);
        if(!prev&&(roster===undefined||(roster.length>0&&directive===undefined)))throw Error('A new assignment requires a roster and an order');
        const actors=roster??prev?.actors??[],order=directive??prev?.order??'';
        const rosterChanged=prev?prev.actors.length!==actors.length||actors.some(a=>!prev.actors.includes(a)):actors.length>0;
        const orderChanged=actors.length>0&&order!==prev?.order;
        if(!rosterChanged&&!orderChanged)return {before,after:before,target:prev,first:false,rosterChanged,orderChanged};
        const after=before.filter(g=>g!==prev).map(g=>({...g,actors:g.actors.filter(a=>!actors.includes(a))})).filter(g=>g.actors.length);
        requireWholeFormations(snap,actors.length?[...after,{id:prev?.id??-1,actors}]:after);
        const id=actors.length?(prev?.id??(await tx.createConversation({ownership:{kind:'ownerless'}})).id):undefined;
        const target=id===undefined?undefined:{id,name:args.name,actors,order};
        if(target&&!prev)await configure(tx,target.id,{...role('subagents',taskInstructions(target.name)+missionOpening),extensions:taskExtensions,modelTools});
        requirePlay(epoch);if(target)after.push(target);state.items=after;
        return {before,after,target,first:!prev,rosterChanged,orderChanged};},requirePlay(epoch));
      if(change.rosterChanged)syncHandoffs(change.before,change.after);
      const g=change.target;if(!g||!change.first||!playing(epoch))return {...change,opening:undefined};
      const s=fresh();clock.schedule(g.id,wallSeconds(),settings.subagents.reviewIntervalSeconds);eventCursors.set(g.id,missionEvents.cursor);
      return {...change,opening:prepareReport(g.id,s,change.after)};
    },epoch);
    const r={name:args.name,actors:target?.actors??[],order:target?.order,active:!!target,changed:rosterChanged||orderChanged};record('agent_tool','assign_group',r);
    if(target&&r.changed)await notify(target,JSON.stringify({from:'Theater',assignment:{name:target.name,
      ...(rosterChanged?{actors:target.actors}:{}),...(orderChanged?{order:target.order}:{})},...opening?.packet}),`assign-${api.taskId}`,epoch,opening?.placed);
    await Promise.all(after.filter(g=>g.id!==target?.id&&g.actors.length!==before.find(b=>b.id===g.id)?.actors.length).map(g=>notify(g,JSON.stringify({from:'Theater',assignment:{name:g.name,actors:g.actors}}),`transfer-${api.taskId}-${g.id}`,epoch)));
    return result(r);
  }});
  const theaterTools=defineExtension({name:'theater-control',tools:[assign]});registry.install(theaterTools);
  const theaterExtensions=[readTools,groupTools,theaterTools,delegation,contextRecovery,requestHealth];
  async function reconcileFormations(s:Row,epoch:number,sendNotices:boolean){
    const change=await withLease(async()=>{
      const before=copyRoster(await current()),splits=formationConflicts(fresh(),before);
      if(!splits.length)return;
      const after=copyRoster(before);
      for(const {members,owner} of splits){
        for(const group of after)if(group.id!==owner)group.actors=group.actors.filter(id=>!members.includes(id));
        const target=after.find(g=>g.id===owner);
        if(target)for(const member of members)if(!target.actors.includes(member))target.actors.push(member);
      }
      const remaining=after.filter(g=>g.actors.length);
      await root.commit(async tx=>{const state=await tx.doc(assignments,root.id);requirePlay(epoch);state.items=remaining;},requirePlay(epoch));
      syncHandoffs(before,remaining);return {before,after:remaining,splits};
    },epoch);
    if(!change||!sendNotices||!playing(epoch))return;
    const changed=change.after.filter(g=>{const old=change.before.find(b=>b.id===g.id)!;return old.actors.length!==g.actors.length||g.actors.some(id=>!old.actors.includes(id));});
    const key=`native-formation-${s.session_id}-${s.snapshot_sequence}`;
    for(const g of changed)await notify(g,JSON.stringify({from:'Theater',assignment:{name:g.name,actors:g.actors}}),`${key}-${g.id}`,epoch);
    await deliver(root,'Theater',`Native formation membership changed. Each formation follows its current leader's commander. Reconciled: ${JSON.stringify(change.splits.map(x=>x.members))}.`,key,'Game events',epoch);
  }
  const snapshot=fresh();
  let missionOpening=`${openingMarker}${live.state.title}\n${live.state.description}\n${live.state.briefing}\nInitial orders: ${snapshot.mission_briefing?.initial_orders_chunks?.join('')??snapshot.mission_briefing?.text_chunks?.join('')??''}`;
  // Pi's default parks queued follow-ups after a failed run. A parked submission
  // still counts as in flight here, so the review clock can't wake the conversation.
  harness=await Harness.open(await openNodeSqliteStorage(join(data,'matches',session+'.sqlite')),{models:withModelDeadline(models,timing.deadlineMs),registry,
    settings:{afterFailedRun:'continue',retry:{enabled:false},stream:{maxRetries:0}}},ctx);
  try{
    root=await harness.root(ctx,{agent:{...role('theater',theaterInstructions+missionOpening),extensions:theaterExtensions,modelTools}});
    routes=new WaypointPrograms(live,session,join(data,'matches',session+'.routes.sqlite'));
    // Keep the persisted model and effort on resume; refresh the policy and local compaction settings.
    await root.commit(async tx=>{
      const old=(await tx.doc(AgentDoc,root.id)).instructions,index=old?.indexOf(openingMarker)??-1;
      if(old&&index>=0)missionOpening=old.slice(index);
      await configure(tx,root.id,{instructions:theaterInstructions+missionOpening,compaction:workingCompaction(settings.theater.context,modelWindow(settings.theater.model)),extensions:theaterExtensions,modelTools});
      for(const a of (await tx.doc(assignments,root.id)).items)
        await configure(tx,a.id,{instructions:taskInstructions(a.name)+missionOpening,compaction:workingCompaction(settings.subagents.context,modelWindow(settings.subagents.model)),extensions:taskExtensions,modelTools});
    },ctx);
    publishOwnership(await current());
    missionEvents.observe(fresh(),live.playEnabled,modern);
    let resumeReview=false;
    function quiesce(){
      clock.reset();clearRequests();reads.clear();resumeReview=true;
      if(quiescing)return;
      // Fence new work immediately. Let admissions already crossing the Pi boundary settle
      // before withdrawing queued inputs, including those for retired ownerless groups.
      quiescing=(async()=>{
        await Promise.allSettled([leaseTail,...admitting]);if(stopped)return;
        const ids=await root.commit(async tx=>{
          const owners:ConversationId[]=[];
          for(let page=await tx.scanConversations({},32);;page=await tx.scanConversations({},32,page.next)){
            for(const conversation of page.items)if(!conversation.owner)owners.push(conversation.id);
            if(!page.next)return owners;
          }
        },ctx);
        const settled=await Promise.allSettled(ids.map(async id=>{
          const conversation=id===root.id?root:await harness.conversation(id,ctx);
          await conversation?.abort(ctx,{background:true});
        }));
        if(settled.some(result=>result.status==='rejected'))throw Error('Commander abort failed');
      })().then(()=>{pauseFailed=false;},()=>{
        pauseFailed=true;if(!stopped)record('agent_failure','Could not stop every turn; switch AI Commander off and on to retry.');
      }).finally(()=>{quiescing=undefined;});
    }
    const onPlayMode=()=>{
      if(live.playEnabled)playRun=withCancel(ctx);
      else {playRun.cancel();quiesce();}
    };
    async function tick(){
      const epoch=live.playEpoch;
      if(dispatching||!playing(epoch)||live.compressionHeld)return;
      const snap=live.snapshot;if(!snap||snap.simulation_rate<=0)return;dispatching=true;
      try{if(modern)await reconcileFormations(snap,epoch,!resumeReview);
        if(!playing(epoch))return;resumeReview=false;
        const roster=await current();
        for(const group of [undefined,...roster]){
          const id=group?.id??root.id,isTheater=!group;if(inFlight.has(id))continue;
          const name=group?.name??'Theater',interval=settings[isTheater?'theater':'subagents'].reviewIntervalSeconds;
          if(!playing(epoch)||live.compressionHeld)break;
          const s=fresh();if(s.simulation_rate<=0)break;
          // Keep collecting events during the opening; neither clock nor events can wake Theater early.
          if(isTheater&&s.simulation_s<theaterOpeningSimS)continue;
          const latest=missionEvents.cursor;
          const {cursor,immediate:triggers,deferred}=pendingAlerts(s,roster,group),gap=missionEvents.hasGap(cursor);
          const routine=clock.due(id,wallSeconds());
          if(!triggers.length&&!routine&&!gap){if(!deferred.length)eventCursors.set(id,latest);continue;}
          const c=isTheater?root:await harness.conversation(id,ctx);if(!c||inFlight.has(id)||!playing(epoch)||live.compressionHeld||!(live.snapshot?.simulation_rate>0))continue;
          try{
            // Theater can triage event-only notices without pulling the whole plot or moving its report cursor.
            const includeReport=routine||!isTheater||gap;
            const update=includeReport?prepareReport(id,s,roster,gap?undefined:cursors.get(id)?.sequence):undefined;
            const packet=gap?{...missionEvents.recoveryFacts(cursor),...update?.packet}:update?.packet;
            await deliver(c,name,reviewPrompt(isTheater,routine,triggers,packet,deferred,live.opposing),triggers.length?`event-${id}-${s.snapshot_sequence}-${latest}`:`review-${id}-${s.snapshot_sequence}`,
              triggers.length?'Game events':'Review clock',epoch,{triggers:triggers.length?triggers:undefined,scheduled:routine,placed:update?.placed});
            if(!playing(epoch))break;
            eventCursors.set(id,latest);
            if(routine)clock.schedule(id,wallSeconds(),interval);
          }catch{if(playing(epoch))record('agent_failure','Mission review deferred',undefined,name);}
        }
      }finally{dispatching=false;}
    }
    const onSnapshot=(s:Row)=>{if(stopped||live.state.session!==session||s.session_id!==link)return;const epoch=live.playEpoch;missionEvents.observe(s,live.playEnabled,modern);
      if(!playing(epoch))return;
      if(live.compressionHeld){clock.reset();return;} // Review once with a fresh report when the rate is lowered, not once per missed interval.
      void tick().catch(()=>{if(playing(epoch))record('agent_failure','Mission review unavailable');});};live.on('snapshot',onSnapshot);
    const onReceipt=(f:Row)=>{if(modern&&!stopped&&live.playEnabled&&f.session_id===link&&f.task_id?.startsWith('route-')&&
      (f.stage===7||f.reason_code==='native_route_finished_not_effect_proof'))missionEvents.routeOutcome(f,f.simulation_s??live.snapshot?.simulation_s??0);};
    live.on('receipt',onReceipt);
    live.on('play_mode',onPlayMode);
    if(openingEpoch!==live.playEpoch)quiesce();else if(live.playEnabled)harness.resume();
    return {close:async()=>{stopped=true;clearRequests();playRun.cancel();live.off('play_mode',onPlayMode);live.off('snapshot',onSnapshot);live.off('receipt',onReceipt);routes.close();try{await harness.close(ctx);}finally{await sandbox.close();}},
      send:(text:string,id:string)=>deliver(root,'Theater',text,id,'Operator',live.playEpoch)};
  }catch(e){routes!?.close();await harness.close(ctx);await sandbox.close();throw e;}
}
