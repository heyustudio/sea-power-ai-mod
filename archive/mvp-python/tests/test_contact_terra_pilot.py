"""Exercise the bounded pilot with substitute responses only, never Azure or the game."""
import contextlib
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from evaluation import contact_terra_pilot as runner
from sea_power_ai.azure_http import ProviderError
from sea_power_ai.terra_provider import TerraResult


class ContactTerraPilotTests(unittest.IsolatedAsyncioTestCase):
    async def test_dry_run_assembles_four_requests_without_credentials_or_model(self):
        for revision in (False, True):
            with self.subTest(revision=revision), \
                 patch.object(runner, 'read_settings', side_effect=AssertionError('read config')), \
                 patch.object(runner.TerraClient, '_request', side_effect=AssertionError('called model')):
                result = await runner.dry_run(revision=revision)
                self.assertEqual(result['review_sim_s'], [0, 60, 120, 180])
                self.assertEqual(result['model_calls'], 0)
                self.assertIsNone(result['failure'])
                self.assertEqual(result['fixture_radio_attempts'], 1)
                self.assertLessEqual(result['reserved_tokens_upper_bound'], runner.BUDGET['maximum_total_tokens'])

    async def test_abstention_does_not_get_an_authored_reply_or_consume_radio(self):
        events = []

        async def monitor(context):
            self.assertEqual(context['groups'][0]['supported_operations'], ['radio_identify'])
            self.assertIsNone(context['engagement_profile'])
            snapshot = context['current_snapshot']
            self.assertEqual(snapshot['own_units'][0]['radio_identify']['availability'], 2)
            if snapshot['simulation_s'] == 0:
                self.assertNotIn(runner.TRACKS[runner.NEW], {c['track_id'] for c in snapshot['contacts']})
            return TerraResult({'review_summary': 'Continue watching.', 'group_updates': []}, 0, {}, {}, 0)

        result = await runner.pilot(monitor, events.append)
        self.assertEqual(result['review_sim_s'], [0, 60, 120, 180])
        self.assertEqual(result['fixture_radio_attempts'], 0)
        self.assertEqual(result['feedback_records'], 0)
        self.assertNotIn('authored_feedback', [event['event'] for event in events])

    async def test_alternate_contact_has_its_own_result_and_does_not_change_side_reports(self):
        reports = []

        async def alternative(context):
            snapshot = context['current_snapshot']
            updates = []
            if snapshot['simulation_s'] == 60:
                program = dict(format_version=1, program_id='alternate', version=1, group_id='group-1', actor_ids=['actor-1'],
                    purpose='Probe this unknown contact.', requirements=['radio_identify'],
                    body=dict(type='call', operation='radio_identify', actor_id='actor-1', track_id=runner.TRACKS[runner.FAST], result='hail'))
                updates.append(dict(group_id='group-1', action='replace', program_id='alternate', version=1, program=program))
            if snapshot['simulation_s'] == 120:
                self.assertEqual(snapshot['own_units'][0]['radio_identify']['availability'], 1)
                self.assertEqual(context['active_programs'][0]['execution']['results']['hail']['radio_outcome'], 'no_response')
            return TerraResult({'review_summary': 'Evaluate the current reports.', 'group_updates': updates}, 0, {}, {}, 0)

        result = await runner.pilot(alternative, reports.append)
        self.assertIsNone(result['failure'])
        self.assertEqual(result['fixture_radio_attempts'], 1)
        last = next(e['context'] for e in reports if e['event'] == 'review_input' and e['simulation_s'] == 180)
        self.assertEqual(next(c for c in last['current_snapshot']['contacts'] if c['track_id'] == runner.TRACKS[runner.CALL])['affiliation'], 2)
        self.assertEqual(last['contact_changes_since_review'], {'baseline_sim_s':120,'changes':[
            {'track_id':runner.TRACKS[runner.CALL],'previous':{'affiliation':'unknown','identification':'detected'},
             'current':{'affiliation':'neutral','identification':'identified'}},
            {'track_id':runner.TRACKS[runner.NEW],'presence':'present_now'},
            {'track_id':runner.TRACKS[runner.FAST],'presence':'absent_now'},
        ],'omitted_count':0})

    async def test_fresh_revision_case_hails_and_waits_in_the_same_execution_between_reviews(self):
        target = runner.REVISION_TRACKS[runner.CALL]
        events = [];authored = runner.authored_revision_updates()

        async def watch(_context):
            return TerraResult({'review_summary': 'Authored check.', 'group_updates': next(authored)}, 0, {}, {}, 0)

        result = await runner.pilot(watch, events.append, revision=True)
        self.assertIsNone(result['failure'])
        self.assertEqual(result['review_sim_s'], [0, 60, 120, 180])
        self.assertEqual((result['fixture_radio_attempts'], result['feedback_records'], result['native_calls']), (1, 1, 0))
        by_time = {e['simulation_s']:e['context'] for e in events if e['event'] == 'review_input'}
        at_60 = by_time[60]['active_programs'][0]['execution']
        self.assertEqual(at_60['results']['hail']['radio_outcome'], 'refused')
        self.assertEqual((at_60['phase'], at_60['waiting']['condition']), ('running', 'contact_affiliation'))
        self.assertEqual(next(c for c in by_time[60]['current_snapshot']['contacts'] if c['track_id'] == target)['affiliation'], 0)
        self.assertEqual(result['admissions'][1]['updates'][0], dict(group_id='group-1', action='continue', accepted=True))
        terminal, = [e for e in events if e['event'] == 'program_terminal']
        self.assertEqual(terminal['simulation_s'], 100)  # First delivered friendly report; no scheduled review here.
        self.assertEqual(terminal['execution']['phase'], 'completed')
        self.assertEqual(terminal['execution']['execution_id'], at_60['execution_id'])
        self.assertEqual(by_time[120]['active_programs'][0]['execution'], terminal['execution'])
        self.assertIn({'track_id':target,'previous':{'affiliation':'unknown','identification':'detected'},
            'current':{'affiliation':'friendly','identification':'identified'}}, by_time[120]['contact_changes_since_review']['changes'])
        self.assertIn({'track_id':target,'presence':'absent_now'}, by_time[180]['contact_changes_since_review']['changes'])

    async def test_provider_failure_and_rejected_generated_operation_are_separate(self):
        async def failed(_context):
            raise ProviderError('terra_deadline_exceeded_no_retry')

        async def unarmed(_context):
            program = dict(format_version=1, program_id='bad', version=1, group_id='group-1', actor_ids=['actor-1'],
                           purpose='Unsupported operation.', requirements=['engage_contact'], body=dict(type='sequence', steps=[]))
            review = dict(review_summary='Unsupported.', group_updates=[dict(group_id='group-1', action='replace', program_id='bad', version=1, program=program)])
            return TerraResult(review, 0, {}, {}, 0)

        for callback, stage in ((failed, 'provider'), (unarmed, 'review_admission')):
            result = await runner.pilot(callback, lambda _record: None)
            self.assertEqual(result['failure']['stage'], stage)
            self.assertEqual(result['review_sim_s'], [0])
            self.assertEqual(result['fixture_radio_attempts'], 0)
        self.assertEqual(result['admissions'][0]['updates'][0]['reason'], 'unsupported_program_requirement')


class PilotEntryTests(unittest.TestCase):
    def test_partial_consent_or_existing_trace_does_not_read_config(self):
        with patch.object(runner, 'read_settings') as settings, contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
            with self.assertRaises(SystemExit):
                runner.main(['--live-model'])
            with tempfile.TemporaryDirectory() as directory:
                existing = Path(directory) / 'trace.jsonl'
                existing.write_text('preserve', encoding='utf-8')
                self.assertEqual(runner.main(['--live', '--live-model', '--output', str(existing)]), 1)
                self.assertEqual(existing.read_text(), 'preserve')
            settings.assert_not_called()
