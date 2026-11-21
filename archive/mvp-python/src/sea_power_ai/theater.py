"""Application-owned Terra mission state and persistent program executions. No model calls."""
from collections import deque
from dataclasses import dataclass,replace
from hashlib import sha256
import json
import uuid

from .command_program import DEFAULT_CLEANUP_WALL_MS,DEFAULT_MAX_SIM_S,DEFAULT_MAX_WALL_MS,MAX_WAIT_SIM_S,Execution,ProgramError,Scope,compile_program
from .battlefield import battlefield_review
from .mission_briefing import load_published_briefing, opening_briefing
from .contact_motion import ContactMotionHistory
from .program_surface import MOTION_HISTORY_FRAMES,SurfaceProgramApi
from .readonly_bridge import CONTACT_AFFILIATIONS,token
from .surface_bridge import SALVO_MODE,PLATFORM_MODE
from .transport import MessageKind

MAX_REVIEW_BYTES=1024*1024
MAX_PENDING_NATIVE_COMMANDS=8


def contact_states(snapshot):
    return {c['track_id']:(c['affiliation'],c.get('details',{}).get('identification',0)) for c in snapshot['contacts']}


def contact_changes(previous,current):
    if previous is None:return {'changes':[],'omitted_count':0}
    baseline,old=previous
    def named(state):
        affiliation,identification=state
        return {'affiliation':CONTACT_AFFILIATIONS[affiliation],
                'identification':('unknown','detected','classified','identified')[identification]}
    # Changes in what the side knows take precedence over churn in the contact list.
    changes=[{'track_id':track,'previous':named(old[track]),'current':named(report)} for track,report in current.items()
             if track in old and old[track]!=report]
    changes.extend({'track_id':track,'presence':'present_now'} for track in sorted(current.keys()-old.keys()))
    changes.extend({'track_id':track,'presence':'absent_now'} for track in sorted(old.keys()-current.keys()))
    limit=32
    return {'baseline_sim_s':baseline,'changes':changes[:limit],'omitted_count':max(0,len(changes)-limit)}


@dataclass(frozen=True)
class ReviewTicket:
    identity:str
    epoch:tuple
    simulation_s:float
    event_sequence:int
    context:dict
    contact_states:dict
    battlefield_event_sequence:int
    force_scope:Scope|None=None


class TheaterSession:
    """One host owner; a routine review never expires or restarts accepted programs."""
    def __init__(self,native_session,*,interval_sim_s=60,directives='Follow the current native mission orders and objectives.',maximum_program_commands=16,
                 maximum_pending_native_commands=MAX_PENDING_NATIVE_COMMANDS,reference=None,briefing_root=None):
        self.native=native_session;self.interval=interval_sim_s;self.directives=directives
        self.api=None;self.epoch=None;self.executions={};self.replacements={};self.artifacts={}
        self.maximum_program_commands=maximum_program_commands
        self.maximum_pending_native_commands=maximum_pending_native_commands
        self.pending_review=None;self.next_review=None;self.event_sequence=0;self.reviewed_event_sequence=0
        self.events=deque(maxlen=64);self.memory=deque(maxlen=16)
        self.retired=deque(maxlen=8)
        self.motion_samples=deque(maxlen=MOTION_HISTORY_FRAMES)
        self.contact_motion=ContactMotionHistory()
        self.last_review_contacts=None
        self.reference=reference;self.track_marks={};self.reference_queries=[]
        self.briefing_root=briefing_root;self.pane_paths=();self.pane_text=None
        self.last_battlefield_event=0
        self.dispatch_cursor=0

    def opening_briefing(self,snapshot):
        briefing=snapshot.get('mission_briefing',{})
        paths=tuple(briefing.get('briefing_text_panes',()))
        if paths!=self.pane_paths:
            self.pane_paths=paths;self.pane_text=load_published_briefing(self.briefing_root,paths)
        return opening_briefing(briefing,self.pane_text)

    def _event(self,kind,simulation_s,**values):
        self.event_sequence+=1;self.events.append({'sequence':self.event_sequence,'simulation_s':simulation_s,'event':kind,**values})

    def ingest(self,message,now_ms):
        row=self.native.consume(message)
        if message.kind==MessageKind.PROFILE:
            self.api=SurfaceProgramApi(row);self.motion_samples.clear();self.contact_motion.clear()
            self.last_review_contacts=None
            self.track_marks.clear()
            self.reference_queries=[]
        elif message.kind==MessageKind.OBSERVATION:
            epoch=(row['session_id'],row['scene_generation'])
            if self.epoch is not None and epoch!=self.epoch:
                # Old authority is not revived on reset. Retain the cleanup limits as history;
                # native lifecycle cleanup still belongs to the existing adapter.
                for execution in self.executions.values():
                    execution.advance(row,now_ms);self.retired.append(execution.summary())
                self.executions.clear();self.replacements.clear();self.artifacts.clear();self.memory.clear();self.events.clear()
                self.event_sequence=self.reviewed_event_sequence=0;self.next_review=None
                self.motion_samples.clear()
                self.contact_motion.clear()
                self.last_review_contacts=None
                self.last_battlefield_event=0
                self.track_marks.clear()
                self.reference_queries=[]
                self.pane_paths=();self.pane_text=None
            self.epoch=epoch
            if self.track_marks:
                self.track_marks={c['track_id']:self.track_marks[c['track_id']] for c in row['contacts'] if c['track_id'] in self.track_marks}
            self.contact_motion.observe(row)
            if self.api is not None and (not self.motion_samples or row['simulation_s']>self.motion_samples[-1][0]):
                self.motion_samples.append((row['simulation_s'],{u['actor_id']:dict(u['position']) for u in row['own_units'] if self.api.commands(u) and u.get('position') is not None}))
        elif message.kind==MessageKind.FEEDBACK:
            event=SurfaceProgramApi.feedback(row)
            for execution in self.executions.values():execution.receive(event)
            self._event('native_feedback',row['simulation_s'],command_id=event.command_id,state=event.state,reason=event.reason)
        elif message.kind==MessageKind.INVALIDATE:
            self.motion_samples.clear()
            self.contact_motion.clear()
            self.last_review_contacts=None
            self.track_marks.clear()
            self.reference_queries=[]
            for execution in self.executions.values():execution.stop('knowledge_invalidated')
        return row

    def groups(self):
        snapshot=self.native.knowledge()
        if snapshot is None or self.api is None:return {}
        scope=self.api.scope(snapshot)
        if not self.api.platform:return {scope.group_id:scope} if scope.actors else {}
        assigned={group:replace(scope,group_id=group,actors=scope.actors.intersection(program.actor_ids))
                  for group,program in self._assignments().items()}
        free=scope.actors.difference(*(s.actors for s in assigned.values()))
        if free:
            group='unassigned' if assigned else scope.group_id
            assigned[group]=replace(scope,group_id=group,actors=free)
        return assigned

    def _assignments(self):
        return {**{group:e.program for group,e in self.executions.items() if e.phase=='running'},**self.replacements}

    def _start_ready(self,snapshot,now_ms):
        present={u['actor_id'] for u in snapshot['own_units'] if self.api.commands(u)}
        busy={actor for e in self.executions.values() if e.phase in ('running','stopping') or e.owned or e.pending
              for actor in e.program.actor_ids}
        for group,program in list(self.replacements.items()):
            if not present.issuperset(program.actor_ids):
                self.replacements.pop(group)
                self._event('assignment_actor_no_longer_owned',snapshot['simulation_s'],group_id=group)
                continue
            if busy.isdisjoint(program.actor_ids):
                prior=self.executions.get(group)
                if prior is not None:
                    if prior.phase in ('running','stopping') or prior.owned or prior.pending:continue
                    self.memory.append({'source':'program_outcome','simulation_s':snapshot['simulation_s'],'outcome':prior.summary()})
                self.executions[group]=self._execution(self.replacements.pop(group),snapshot,now_ms)
                busy.update(program.actor_ids)

    def advance(self,now_ms):
        snapshot=self.native.knowledge()
        if snapshot is None:return []
        commands=[]
        self._start_ready(snapshot,now_ms)
        items=[e for e in self.executions.values() if e.phase in ('running','stopping')]
        if not items:return commands
        self.dispatch_cursor%=len(items)
        credit=self.maximum_pending_native_commands-sum(len(e.pending) for e in self.executions.values())
        eligible=deque(items[self.dispatch_cursor:]+items[:self.dispatch_cursor])
        while credit>0 and eligible:
            execution=eligible.popleft()
            message=execution.advance(snapshot,now_ms)
            self.dispatch_cursor=(self.dispatch_cursor+1)%len(items)
            if message is not None:
                commands.append(message);credit-=1
                # Other groups get first use of credit; an issuing group can then try
                # its next independent step if there are still slots available.
                eligible.append(execution)
        if self.replacements:self._start_ready(snapshot,now_ms)
        return commands

    def _execution(self,program,snapshot,now_ms):
        # A platform program can stay useful for the whole operator-bounded episode.
        # The host still stops and drains it at the episode watchdog or an explicit stop.
        limits={'max_wall_ms':None,'max_sim_s':None} if self.api.platform else {}
        return Execution(program,self.api,snapshot,now_ms,max_commands=self.maximum_program_commands,**limits)

    def review_due(self):
        snapshot=self.native.knowledge()
        return snapshot is not None and self.api is not None and self.pending_review is None and (self.next_review is None or snapshot['simulation_s']>=self.next_review)

    def begin_review(self):
        if not self.review_due():return None
        snapshot=self.native.knowledge();groups=self.groups()
        if not groups:return None
        motion=self.api.motion_facts(snapshot,self.motion_samples)
        contacts=contact_states(snapshot)
        events=[event for event in self.events if event['sequence']>self.reviewed_event_sequence]
        battlefield_event_sequence=self.last_battlefield_event
        if self.api.platform:
            context=battlefield_review(self,snapshot,groups,motion,contact_changes(self.last_review_contacts,contacts),events)
            if snapshot.get('battlefield_events'):battlefield_event_sequence=snapshot['battlefield_events'][-1]['sequence']
        else:context={'directives':self.directives,'current_snapshot':snapshot,
            'contact_changes_since_review':contact_changes(self.last_review_contacts,contacts),
            'contact_changes_semantics':'Compares reported identification and affiliation with the last accepted review input. Presence is relative to those two snapshots; absence does not mean destruction. This is not a complete event history. The current snapshot is authoritative.',
            'groups':[{'group_id':scope.group_id,'actor_ids':sorted(scope.actors),'supported_operations':sorted(scope.operations)} for scope in groups.values()],
            'own_motion_facts':motion,
            'contact_motion_facts':self.contact_motion.facts(snapshot),
            'reported_contact_motion_semantics':'Optional current_snapshot.contacts[].reported_motion is an explicit local detected-velocity component from a side/table-matching admitted plot state, not object velocity or the shared ReportedVelocity cache. Native X/Z velocity and covariance components retain their native units/packing; speed_knots uses the pinned native unit conversion. Native-grid direction is not necessarily true north, and covariance packing is not asserted as a speed/course confidence interval. state_age_sim_s and state_max_age_sim_s describe an associated position-state epoch/validity, NOT an independent velocity sample timestamp. Missing, stale, invalid, self/shared or otherwise unsupported estimates remain absent/unknown, never stationary/exact. This source is separate from apparent plot displacement and does not infer affiliation or weapon permission.',
            'contact_motion_semantics':'Apparent displacement of admitted controlled-side position estimates, not measured target speed/course or hull heading. Sample times are observation-clock times, not detection epochs. Samples are at least10simseconds apart over at most60simseconds; both plot ages must be known and at most10simseconds. Plot corrections/extrapolation can create apparent motion. Reported error extents are ellipse semi-major axes, not confidence intervals; null means unknown, not zero error. Dormant/lost, stale, missing and bearing-only plots break history. Speed/course alone never establish affiliation, identification or firing permission; no scenario-specific threshold is applied.',
            'shared_report_motion_semantics':'Optional shared_report_motion compares fresh positions from two distinct native reports already delivered to this contact, using their report epochs. It is displacement, not a received velocity measurement. Native position standard deviations are retained as reported, not converted to speed confidence. Report source changes and position corrections can affect it; no sender state is queried.',
            'navigation_facts':[fact for scope in groups.values() for fact in self.api.navigation_facts(snapshot,scope,motion)],
            'active_navigation_facts':[fact for execution in self.executions.values() for fact in self.api.active_navigation_facts(snapshot,execution,motion)],
            'engagement_profile':None if self.api.engagement_mode is None else {'mode':self.api.engagement_mode,
                'maximum_requests_per_episode':self.api.maximum_engagement_requests,'rounds_per_request':self.api.maximum_engagement_rounds,
                'semantics':'Explicit owned anti-surface engagement. Point mode resolves an admitted estimate; contact mode binds a reported-hostile plot only in trusted native execution. Surface-salvo mode allows one owned waypoint and one engagement concurrently while the native controller permits it. It offers surface-capable missiles and the main gun. For a weapon with gun_window_sim_s, use rounds=1 for one time-limited gun request, not one shell. also_air_defense marks shared inventory; automatic defense remains native. Completed means scheduling handoff or the end of the exact gun request, not proof of firing, hit or mission success. Release ends only owned work; in-flight effects may continue. Friendly and neutral tracks are never permitted; unknown tracks require the separate known-point profile.'},
            'radio_identification_profile':None if not self.api.radio_enabled else {'maximum_attempts_per_episode':1,
                'semantics':'Explicit owned surface caller and current controlled-side contact. Native submerged/LOS/radio-horizon/compliance checks remain in trusted execution. A request may disclose the caller even on no response or refusal; this cannot be undone. Typed radio_outcome reports unavailable/communication_failed/no_response/refused/reply_received/effects_unconfirmed, never hidden identity, actual affiliation or distance. Completed is a communication result, not contact identification or weapon permission. Reply knowledge arrives through later side observations; use contact_identified if needed. No cancellable radio task or blind retry.'},
            'navigation_facts_semantics':'Great-circle geometry and straight-line ETA at observed speed, excluding turning, terrain and interruptions. Course over ground estimates recent own displacement over the reported simulation-time sample, not hull heading or a turn-rate/arrival guarantee; absent or negligible motion stays unknown. Active targets are the actual issued operands, not new centers of moving area references; task Running is not goal satisfaction.',
            'active_programs':[{'program':json.loads(execution.program.encoded),'execution':execution.summary()} for execution in self.executions.values()],
            'pending_replacements':[json.loads(program.encoded) for program in self.replacements.values()],
            'events_since_review':events,'omitted_event_count':max(0,self.event_sequence-self.reviewed_event_sequence-len(events)),
            'memory':list(self.memory),'memory_semantics':'Planner notes and old outcomes are historical. The current snapshot is authoritative; old estimates are not current facts.',
            'api_semantics':{'navigate':'Insert one cooperative native waypoint; preserve speed/posture/native queue. Result supplies this execution\'s task reference.',
                'program_limits':{'nodes':64,'depth':8,'ordinary_native_commands':self.maximum_program_commands,
                    'maximum_wait_sim_s':MAX_WAIT_SIM_S,'maximum_execution_sim_s':DEFAULT_MAX_SIM_S,'maximum_execution_wall_ms':DEFAULT_MAX_WALL_MS,
                    'cleanup_wall_ms':DEFAULT_CLEANUP_WALL_MS,'cleanup':'Separate wall-bounded grace for late admission and exact-owned release feedback; no blind retries.'},
                'release':'Release only a resource returned by this execution\'s navigate or separately armed engage_estimate/engage_contact call. No arbitrary native task IDs. A scheduling-request release cannot undo accepted native execution or launched weapons.',
                'own_identity':'Optional current owned-unit display/class labels bind mission prose to actor IDs. Null/absent labels are unknown and may change or repeat. Command references remain actor IDs; class labels do not establish stores, weapon capability or contact identity.',
                'contact_estimate':'Point reference to a current controlled-side plot track with a reported position estimate. Resolves at dispatch, not to an underlying target or invented bearing-only range. An issued waypoint does not automatically track later estimates.',
                 'contact_identified':'Typed wait/branch condition on the controlled-side reported identification flag. Missing track/report or unknown identification is unknown, not false. It does not imply affiliation, species, weapon authority, radio hailing or execution of the stock native visual-ID order.',
                 'contact_affiliation':'Typed wait/branch condition for friendly, neutral or hostile on a grounded track. Reads the currently reported side affiliation, independently of identification and radio results. An unknown or missing contact does not satisfy a wait or take the else branch. Does not grant command or weapon authority.',
                 'wait':'Yield on observations/feedback. Unknown conditions do not satisfy waits. A wait expires as a failure unless it has an on_timeout node. On expiry that node replaces the rest of the execution, not just the wait. It uses the same authority and budgets; handling timeout is not goal satisfaction.',
                'branch':'Use typed reported conditions; unknown is not a false/else decision.',
                'limitations':'One logical group with one or explicitly armed two independent surface actors. Engagement and radio_identify are available ONLY in their declared separately armed single-actor profiles. No formation/speed/aircraft launch/stock VID or arbitrary target-object/identity-reveal APIs. Local arrival, a radio reply or program completion is not mission victory.'}}
        if self.api.engagement_mode==SALVO_MODE:
            context['engagement_profile']['target_selection']='Propose engage_contact only for currently positioned, reported-hostile tracks whose controlled-side classification supports a surface vessel. A controlled-side classification.label is required; the identified flag alone, proximity or motion is not a class or domain report. If surface domain remains unclear, defer engagement. A label does not guarantee native admission.'
        if not self.api.platform:
            context['opening_mission']=self.opening_briefing(snapshot)
            context['current_snapshot']={key:value for key,value in snapshot.items() if key!='mission_briefing'}
        ticket=ReviewTicket(uuid.uuid4().hex,self.epoch,snapshot['simulation_s'],self.event_sequence,context,contacts,
                            battlefield_event_sequence,self.api.scope(snapshot) if self.api.platform else None)
        self.pending_review=ticket;self.next_review=snapshot['simulation_s']+self.interval
        return ticket

    def accept_review(self,ticket,review,now_ms):
        if ticket is None or self.pending_review is not ticket:return {'accepted':False,'reason':'review_not_pending'}
        self.pending_review=None;snapshot=self.native.knowledge()
        if snapshot is None or self.epoch!=ticket.epoch:return {'accepted':False,'reason':'review_mission_changed'}
        keys={'review_summary','group_updates'}
        if isinstance(review,dict) and self.api.platform:keys.update(review.keys()&{'track_marks','reference_queries','session_memory'})
        if type(review) is not dict or set(review)!=keys or type(review['review_summary']) is not str or len(review['review_summary'])>2048 or type(review['group_updates']) is not list:
            raise ProgramError('invalid_theater_review')
        try:
            if len(json.dumps(review,allow_nan=False).encode())>MAX_REVIEW_BYTES:raise ProgramError('theater_review_byte_limit')
        except ProgramError:raise
        except (ValueError,TypeError,RecursionError):raise ProgramError('invalid_theater_review') from None
        if 'session_memory' in review and (type(review['session_memory']) is not str or len(review['session_memory'])>2400):raise ProgramError('invalid_session_memory')
        marks=review.get('track_marks',[])
        if type(marks) is not list or len(marks)>16 or any(type(m) is not dict or set(m)!={'track_id','affiliation'} or
                type(m['track_id']) is not str or m['affiliation'] not in CONTACT_AFFILIATIONS for m in marks):
            raise ProgramError('invalid_track_marks')
        queries=review.get('reference_queries',[])
        if type(queries) is not list or len(queries)>4 or any(type(q) is not str or not 1<=len(q)<=128 for q in queries):
            raise ProgramError('invalid_reference_queries')
        groups=self.groups();force=self.api.scope(snapshot);reviewed=ticket.force_scope
        updates=review['group_updates'];seen=set();outcomes=[];changes=[]
        for update in updates:
            if type(update) is not dict or set(update)!={'group_id','action','program_id','version','program'}:raise ProgramError('invalid_group_update')
            group=update['group_id']
            if not token(group) or group=='unassigned' or (not self.api.platform and group not in groups) or group in seen:
                raise ProgramError('group_not_grounded_or_repeated')
            seen.add(group)
        for update in updates:
            group=update['group_id'];current=self.executions.get(group);identity=(update['program_id'],update['version'])
            try:
                action=update['action']
                if not token(identity[0]) or type(identity[1]) is not int or identity[1]<1:raise ProgramError('program_identity_mismatch')
                if action in ('continue','stop'):
                    pending=self.replacements.get(group)
                    if pending is not None and identity==(pending.program_id,pending.version) and update['program'] is None:
                        if action=='stop':changes.append((group,None,None,None))
                        outcomes.append({'group_id':group,'action':action+'_pending','accepted':True});continue
                    if update['program'] is not None or current is None or identity!=(current.program.program_id,current.program.version):raise ProgramError('program_identity_mismatch')
                    if action=='continue':
                        if current.phase=='stopping':raise ProgramError('program_already_stopping')
                        if current.phase!='running':raise ProgramError('program_not_running')
                    if action=='stop':changes.append((group,None,None,None))
                    outcomes.append({'group_id':group,'action':action,'accepted':True});continue
                if action!='replace':raise ProgramError('unsupported_group_update')
                scope=replace(force,group_id=group) if self.api.platform else groups[group]
                if reviewed is not None:
                    scope=replace(scope,actors=scope.actors&reviewed.actors,tracks=reviewed.tracks,positioned_tracks=reviewed.positioned_tracks,
                                  engagement_tracks=reviewed.engagement_tracks,radio_tracks=reviewed.radio_tracks,
                                  sonobuoys=scope.sonobuoys&reviewed.sonobuoys,
                                  prepared_launches=scope.prepared_launches&reviewed.prepared_launches,
                                  relative_anchors=scope.relative_anchors&reviewed.relative_anchors)
                program=compile_program(update['program'],scope)
                if identity!=(program.program_id,program.version):raise ProgramError('program_identity_mismatch')
                key=(group,*identity)
                digest=sha256(program.encoded.encode()).digest()
                if key in self.artifacts and self.artifacts[key]!=digest:raise ProgramError('immutable_program_redefined')
                if current is not None and identity==(current.program.program_id,current.program.version):
                    if current.phase=='stopping':raise ProgramError('program_already_stopping')
                    if current.phase!='running':raise ProgramError('program_not_running')
                    outcomes.append({'group_id':group,'action':'continue','accepted':True});continue
                pending=self.replacements.get(group)
                if pending is not None and identity==(pending.program_id,pending.version):
                    outcomes.append({'group_id':group,'action':'continue_pending','accepted':True});continue
                if key in self.artifacts:raise ProgramError('program_not_running')
                changes.append((group,program,key,digest))
                outcomes.append({'group_id':group,'action':'replace','accepted':True})
            except ProgramError as error:outcomes.append({'group_id':group,'accepted':False,'reason':str(error)})
        desired=self._assignments()
        for group,program,_,_ in changes:
            if program is None:desired.pop(group,None)
            else:desired[group]=program
        assigned=set();conflict=False
        for program in desired.values():
            if not assigned.isdisjoint(program.actor_ids):conflict=True;break
            assigned.update(program.actor_ids)
        if conflict:
            changed={group for group,_,_,_ in changes}
            outcomes=[{'group_id':o['group_id'],'accepted':False,'reason':'conflicting_group_actor_assignments'}
                      if o['group_id'] in changed else o for o in outcomes]
        else:
            for group,program,key,digest in changes:
                current=self.executions.get(group)
                if current is not None:current.stop('planner_stopped' if program is None else 'program_replaced')
                if program is None:self.replacements.pop(group,None)
                else:
                    self.artifacts[key]=digest;self.replacements[group]=program
            if self.replacements:self._start_ready(snapshot,now_ms)
        tracks={c['track_id'] for c in snapshot['contacts']}
        self.track_marks={track:mark for track,mark in self.track_marks.items() if track in tracks}
        for mark in marks:
            track=mark['track_id']
            if track not in tracks:continue
            if mark['affiliation']=='unknown':self.track_marks.pop(track,None)
            else:self.track_marks[track]=mark['affiliation']
        self.reference_queries=queries
        self.last_review_contacts=(ticket.simulation_s,ticket.contact_states)
        self.last_battlefield_event=ticket.battlefield_event_sequence
        self.reviewed_event_sequence=ticket.event_sequence
        self.memory.append({'source':'terra_note_not_observed_fact','simulation_s':snapshot['simulation_s'],'text':review['review_summary']})
        self._event('review_reconciled',snapshot['simulation_s'],updates=outcomes)
        return {'accepted':True,'updates':outcomes}

    def review_failed(self,ticket,reason):
        if self.pending_review is ticket:
            self.pending_review=None;snapshot=self.native.knowledge()
            self._event('review_failed',snapshot['simulation_s'] if snapshot else ticket.simulation_s,reason=reason)

    def stop(self):
        for execution in self.executions.values():execution.stop('host_stopped')
        self.replacements.clear()

    def summary(self):
        return {'groups':{group:execution.summary() for group,execution in self.executions.items()},
            'pending_review':self.pending_review is not None,'next_review_sim_s':self.next_review,'pending_replacements':list(self.replacements),
            'prior_scene_cleanup_limits':list(self.retired),'mission_success_claimed':False,'decision_1_calls':0}
