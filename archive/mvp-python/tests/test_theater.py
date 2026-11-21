"""Persistent Terra-only program state and authoritative simulation cadence; no model/game."""
import copy
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from sea_power_ai.theater import TheaterSession
from sea_power_ai.program_surface import SurfaceProgramApi
from sea_power_ai.command_program import Execution,compile_program
from sea_power_ai.surface_bridge import SurfaceSession
from sea_power_ai.transport import MessageKind
from test_readonly_bridge import HASH,frame,invalidation
from test_surface_bridge import surface_fixture
from test_commander import feedback
from test_command_program import active,example


def review(program=None,action='replace',version=1):
    return {'review_summary':'Continue the useful commitment; this is a planner note, not an observed fact.',
        'group_updates':[{'group_id':'group-1','action':action,'program_id':'transit-program','version':version,'program':program}]}


class TheaterTests(unittest.TestCase):
    def session(self):
        profile,row=surface_fixture();row['simulation_s']=30;session=TheaterSession(SurfaceSession(HASH))
        session.ingest(frame(MessageKind.PROFILE,profile),0);session.ingest(frame(MessageKind.OBSERVATION,row),100)
        return session,row

    def observe(self,session,row,simulation):
        row['snapshot_sequence']+=1;row['simulation_s']=simulation
        session.ingest(frame(MessageKind.OBSERVATION,row),int(simulation*1000))

    def test_sixty_second_review_continues_the_same_live_execution(self):
        session,row=self.session();ticket=session.begin_review();session.accept_review(ticket,review(example()),100)
        execution=session.executions['group-1'];command=json.loads(session.advance(101)[0].payload)
        session.ingest(feedback(row,command['command_id'],3),102);active(row,'navigation-1')
        self.observe(session,row,89);self.assertFalse(session.review_due());self.assertEqual(session.advance(59000),[])
        self.observe(session,row,90);ticket=session.begin_review()
        self.assertIn('active_programs',ticket.context);self.assertEqual(session.advance(60000),[])
        result=session.accept_review(ticket,review(action='continue'),60001)
        self.assertTrue(result['updates'][0]['accepted']);self.assertIs(session.executions['group-1'],execution)
        self.assertEqual(execution.command_count,1);self.assertEqual(session.summary()['decision_1_calls'],0)
        self.assertEqual(execution.summary()['waiting']['deadline_sim_s'],149)
        self.assertEqual(execution.summary()['remaining_execution_sim_s'],1740)
        self.assertEqual(execution.summary()['remaining_execution_wall_ms'],540100)

    def test_completed_program_does_not_accept_continue_or_restart_with_the_same_identity(self):
        session,row=self.session();program=example();program['body']={'type':'sequence','steps':[]};program['requirements']=[]
        session.accept_review(session.begin_review(),review(program),100)
        self.assertEqual(session.advance(101),[]);old=session.executions['group-1']
        self.assertEqual(old.phase,'completed')
        for at,update in ((90,review(action='continue')),(150,review(program))):
            self.observe(session,row,at)
            outcome=session.accept_review(session.begin_review(),update,at*1000)['updates'][0]
            self.assertFalse(outcome['accepted']);self.assertEqual(outcome['reason'],'program_not_running')
            self.assertIs(session.executions['group-1'],old);self.assertEqual(session.advance(at*1000),[])
        self.observe(session,row,210)
        idle=session.accept_review(session.begin_review(),{'review_summary':'No new work.','group_updates':[]},210000)
        self.assertEqual(idle,{'accepted':True,'updates':[]})
        self.observe(session,row,270);replacement=copy.deepcopy(program);replacement['version']=2
        outcome=session.accept_review(session.begin_review(),review(replacement,version=2),270000)
        self.assertTrue(outcome['updates'][0]['accepted']);self.assertIsNot(session.executions['group-1'],old)

    def test_reported_affiliation_can_release_owned_work_before_next_review(self):
        session,row=self.session();contact=row['contacts'][0]
        contact.update(affiliation=0,affiliation_basis=0)
        contact['details']['identification']=1
        self.observe(session,row,31)
        program=example();program['body']['steps'][1]={
            'type':'wait','until':{'kind':'contact_affiliation','track_id':contact['track_id'],'affiliation':'neutral'},'timeout_sim_s':45}
        session.accept_review(session.begin_review(),review(program),31000)
        execution=session.executions['group-1']
        move=json.loads(session.advance(31001)[0].payload)
        session.ingest(feedback(row,move['command_id'],3),31002);active(row)
        self.observe(session,row,32);self.assertEqual(session.advance(32000),[])
        self.assertEqual(execution.summary()['waiting']['condition'],'contact_affiliation')

        # A reported relation can change while identification is still unresolved.
        contact.update(affiliation=2,affiliation_basis=4)
        self.observe(session,row,52);self.assertFalse(session.review_due())
        release=json.loads(session.advance(52000)[0].payload)
        self.assertEqual((release['kind'],release['target_task_id'],release['source_snapshot_sequence']),
                         (3,'navigation-1',row['snapshot_sequence']))
        session.ingest(feedback(row,release['command_id'],9,'exact_native_task_absence_confirmed'),52001)
        self.assertEqual(session.advance(52002),[])
        self.assertIs(session.executions['group-1'],execution)
        self.assertEqual(execution.phase,'completed');self.assertTrue(execution.summary()['cleanup_confirmed'])
        self.assertEqual(session.next_review,91)

    def test_navigation_facts_use_actual_units_and_keep_unknown_eta_unknown(self):
        profile,row=surface_fixture();api=SurfaceProgramApi(profile)
        row['own_units'][0].update(position={'latitude_deg':0,'longitude_deg':0},speed_knots=30)
        row['mission_areas']={'known':True,'entries':[{'area_id':'area-1','center':{'latitude_deg':1,'longitude_deg':0}}]}
        facts=api.navigation_facts(row,api.scope(row))
        self.assertAlmostEqual(facts[0]['distance_to_center_nmi'],60.04046,places=4)
        self.assertAlmostEqual(facts[0]['straight_line_eta_sim_s_at_observed_speed'],facts[0]['distance_to_center_nmi']/30*3600)
        row['own_units'][0]['speed_knots']=0
        self.assertIsNone(api.navigation_facts(row,api.scope(row))[0]['straight_line_eta_sim_s_at_observed_speed'])

    def test_motion_geometry_handles_date_line_unknown_course_and_large_turns(self):
        profile,row=surface_fixture();api=SurfaceProgramApi(profile);row['simulation_s']=20
        row['own_units'][0]['position']={'latitude_deg':0,'longitude_deg':-179.99}
        samples=[(15,{'actor-1':{'latitude_deg':0,'longitude_deg':179.99}})]
        motion=api.motion_facts(row,samples)
        self.assertAlmostEqual(motion[0]['course_over_ground_estimate_true_deg'],90)
        self.assertEqual(motion[0]['sample_duration_sim_s'],5)
        row['mission_areas']={'known':True,'entries':[{'area_id':'area-1','center':{'latitude_deg':0,'longitude_deg':179.98}}]}
        fact=api.navigation_facts(row,api.scope(row),motion)[0]
        self.assertAlmostEqual(fact['absolute_course_change_to_center_deg'],180)
        still=api.motion_facts(row,[(15,{'actor-1':row['own_units'][0]['position']})])
        self.assertIsNone(still[0]['course_over_ground_estimate_true_deg'])
        self.assertIsNone(api.motion_facts(row,[(1,samples[0][1])])[0]['sample_start_sim_s'])

    def test_active_navigation_geometry_keeps_the_issued_point_when_an_area_moves(self):
        profile,row=surface_fixture();api=SurfaceProgramApi(profile);raw=example()
        original={'latitude_deg':30.005,'longitude_deg':40.002}
        row['mission_areas']={'known':True,'entries':[{'area_id':'area-1','center':original.copy()}]}
        raw['body']['steps'][0]['destination']={'kind':'area_center','area_id':'area-1'}
        execution=Execution(compile_program(raw,api.scope(row)),api,row,100)
        command=json.loads(execution.advance(row,101).payload)
        row['mission_areas']['entries'][0]['center']={'latitude_deg':31,'longitude_deg':41}
        fact=api.active_navigation_facts(row,execution,[])[0]
        self.assertEqual(fact['issued_destination'],original);self.assertEqual(fact['reported_state'],'pending')
        self.assertEqual(fact['issued_destination'],command['waypoints'][0])
        self.assertGreater(api.navigation_facts(row,api.scope(row))[0]['distance_to_center_nmi'],fact['distance_to_issued_destination_nmi'])

    def test_motion_history_is_bounded_and_cleared_on_authority_lifecycle_change(self):
        session,row=self.session()
        for sim in range(31,45):
            row['own_units'][0]['position']['longitude_deg']+=.0001;self.observe(session,row,sim)
        self.assertEqual(len(session.motion_samples),8)
        motion=session.begin_review().context['own_motion_facts'][0]
        self.assertIsNotNone(motion['course_over_ground_estimate_true_deg'])
        session.ingest(frame(MessageKind.INVALIDATE,invalidation(row)),45000)
        self.assertEqual(len(session.motion_samples),0)
        row.update(scene_generation=3,simulation_s=0,snapshot_sequence=row['snapshot_sequence']+1)
        session.ingest(frame(MessageKind.OBSERVATION,row),46000)
        fresh=session.api.motion_facts(session.native.knowledge(),session.motion_samples)[0]
        self.assertIsNone(fresh['course_over_ground_estimate_true_deg'])

    def test_contact_changes_compare_review_inputs_not_motion_or_planner_notes(self):
        session,row=self.session();contact=row['contacts'][0];track=contact['track_id']
        contact.update(affiliation=0,affiliation_basis=0)
        contact['details']['identification']=1
        self.observe(session,row,31)
        first=session.begin_review()
        self.assertEqual(first.context['contact_changes_since_review']['changes'],[])
        session.accept_review(first,{'review_summary':'Unidentified contact.','group_updates':[]},31000)
        # A newer side report arrives independently of the earlier planner note.
        contact.update(affiliation=2,affiliation_basis=4)
        contact['details']['identification']=3
        self.observe(session,row,75)
        self.assertFalse(session.review_due())
        self.observe(session,row,91)
        ticket=session.begin_review();changes=ticket.context['contact_changes_since_review']
        self.assertEqual(changes,{'baseline_sim_s':31,'changes':[{'track_id':track,
            'previous':{'affiliation':'unknown','identification':'detected'},'current':{'affiliation':'neutral','identification':'identified'}}],
            'omitted_count':0})
        session.accept_review(ticket,{'review_summary':'No new orders.','group_updates':[]},91000)
        contact['position_estimate']['longitude_deg']+=.01
        self.observe(session,row,151)
        self.assertEqual(session.begin_review().context['contact_changes_since_review']['changes'],[])
        session.ingest(frame(MessageKind.INVALIDATE,invalidation(row)),151001)
        self.assertIsNone(session.last_review_contacts)

    def test_contact_change_limit_prioritizes_reported_status_over_new_tracks(self):
        session,row=self.session();first=session.begin_review()
        session.accept_review(first,{'review_summary':'Observe.','group_updates':[]},100)
        contact=row['contacts'][0];contact['details']['identification']=1
        row['contacts'].extend(dict(contact,track_id=f'new-{n}') for n in range(35))
        self.observe(session,row,90)
        delta=session.begin_review().context['contact_changes_since_review']
        self.assertEqual((len(delta['changes']),delta['omitted_count']),(32,4))
        self.assertEqual(delta['changes'][0]['track_id'],contact['track_id'])

    def test_overdue_reviews_coalesce_without_a_backlog_or_action_ttl(self):
        session,row=self.session();old=session.begin_review();self.observe(session,row,300)
        self.assertIsNone(session.begin_review())
        session.accept_review(old,review(example()),300000)
        command=json.loads(session.advance(300001)[0].payload)
        self.assertEqual(command['source_snapshot_sequence'],row['snapshot_sequence'])
        self.assertEqual(command['valid_until_sim_s'],330)
        latest=session.begin_review();self.assertEqual(latest.simulation_s,300);self.assertEqual(session.next_review,360)
        session.accept_review(latest,review(action='continue'),300002)
        row['simulation_rate']=0;self.observe(session,row,300);self.assertFalse(session.review_due())

    def test_replacement_waits_for_exact_old_cleanup_and_rejects_mutated_identity(self):
        session,row=self.session();session.accept_review(session.begin_review(),review(example()),100)
        old=session.executions['group-1'];move=json.loads(session.advance(101)[0].payload)
        self.observe(session,row,90);changed=example();changed['body']['steps'][0]['destination']['latitude_deg']=31
        result=session.accept_review(session.begin_review(),review(changed),90000)
        self.assertEqual(result['updates'][0]['reason'],'immutable_program_redefined');self.assertEqual(old.phase,'running')
        self.observe(session,row,150);changed['version']=2
        session.accept_review(session.begin_review(),review(changed,version=2),150000)
        self.assertEqual(old.phase,'stopping');self.assertIs(session.executions['group-1'],old)
        session.ingest(feedback(row,move['command_id'],3),150001);active(row,'navigation-1');self.observe(session,row,151)
        release=json.loads(session.advance(151000)[0].payload);self.assertEqual(release['target_task_id'],'navigation-1')
        session.ingest(feedback(row,release['command_id'],9,'exact_native_task_absence_confirmed'),151001)
        session.advance(151002);self.assertEqual(session.executions['group-1'].program.version,2)
        self.assertNotEqual(session.executions['group-1'].execution_id,old.execution_id)

    def test_native_interruption_then_later_review_replaces_after_navigation_recovers(self):
        session,row=self.session()
        self.assertTrue(session.accept_review(session.begin_review(),review(example()),100)['updates'][0]['accepted'])
        old=session.executions['group-1'];move=json.loads(session.advance(101)[0].payload)
        session.ingest(feedback(row,move['command_id'],3),102)
        session.ingest(feedback(row,move['command_id'],4,'native_running_target_matches'),103)
        active(row,'navigation-1');self.observe(session,row,31)
        self.assertEqual(session.advance(31000),[])
        self.assertEqual(old.summary()['owned_task_ids'],['navigation-1'])
        self.assertEqual(old.summary()['results']['move']['state'],'running')

        unit=row['own_units'][0]
        unit.update(movement_owner=0,movement_owner_reason_code='unmapped_or_competing_controller',
                    cancel_own_task={'availability':1,'reason':8},owned_tasks=[])
        self.observe(session,row,50)
        reason='native_interruption_exact_task_released'
        interrupted=json.loads(feedback(row,move['command_id'],7,reason).payload)
        interrupted['interruption_check']='movement_owner_not_native_route'
        session.ingest(frame(MessageKind.FEEDBACK,interrupted),50001)
        self.assertEqual(session.advance(50002),[])  # No cancel for an already released task.
        self.assertFalse(session.review_due())

        self.observe(session,row,90);blocked=session.begin_review()
        result=blocked.context['active_programs'][0]['execution']
        self.assertEqual((result['phase'],result['reason'],result['owned_task_ids']),('interrupted','native_task_interrupted',[]))
        self.assertTrue(result['cleanup_confirmed'])
        self.assertEqual(result['results']['move'],{'state':'interrupted','task_id':'navigation-1','reason':reason,'resource_released':True})
        self.assertEqual(blocked.context['current_snapshot']['own_units'][0]['navigation']['availability'],1)
        denied=session.accept_review(blocked,review(action='continue'),90000)['updates'][0]
        self.assertEqual((denied['accepted'],denied['reason']),(False,'program_not_running'))
        self.assertEqual(session.advance(90001),[])

        unit.update(movement_owner=1,movement_owner_reason_code='surface_default_route_controller',
                    navigation={'availability':2,'reason':1},maximum_waypoints=1)
        self.observe(session,row,149)
        self.assertIsNone(session.begin_review());self.assertEqual(session.advance(149000),[])
        self.assertIs(session.executions['group-1'],old)  # Recovery is not permission to reissue.

        self.observe(session,row,150);ready=session.begin_review()
        self.assertEqual(ready.context['current_snapshot']['own_units'][0]['navigation']['availability'],2)
        replacement=example();replacement['version']=2
        for point in (replacement['body']['steps'][0]['destination'],replacement['body']['steps'][1]['until']['destination']):
            point['longitude_deg']=40.004
        self.assertTrue(session.accept_review(ready,review(replacement,version=2),150000)['updates'][0]['accepted'])
        new=session.executions['group-1'];self.assertNotEqual(new.execution_id,old.execution_id)
        self.assertEqual(new.program.version,2)
        (message,)=session.advance(150001);next_move=json.loads(message.payload)
        self.assertNotEqual(next_move['command_id'],move['command_id'])
        self.assertEqual(next_move['waypoints'],[{'latitude_deg':30.005,'longitude_deg':40.004}])
        self.assertEqual((next_move['kind'],next_move['actor_id'],next_move['source_snapshot_sequence']),
                         (1,move['actor_id'],row['snapshot_sequence']))
        self.assertEqual(session.advance(150002),[])

        self.observe(session,row,151)
        session.ingest(feedback(row,next_move['command_id'],3,task='navigation-2'),151001)
        active(row,'navigation-2');self.observe(session,row,152)
        self.assertEqual(session.advance(152000),[])
        unit['position']=next_move['waypoints'][0];self.observe(session,row,153)
        (message,)=session.advance(153000);release=json.loads(message.payload)
        self.assertEqual((release['kind'],release['target_task_id']),(3,'navigation-2'))
        session.ingest(feedback(row,release['command_id'],9,'exact_native_task_absence_confirmed',task='navigation-2'),153001)
        self.assertEqual(session.advance(153002),[])
        self.assertEqual(new.phase,'completed');self.assertTrue(new.summary()['cleanup_confirmed'])
        self.assertFalse(session.summary()['mission_success_claimed'])
