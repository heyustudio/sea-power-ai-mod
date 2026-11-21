from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

from evaluation.grounded_tasks import GAME_DATA, SOURCES, build_cases
from tools import evaluate_grounded_tasks as evaluator
from tools.run_grounded_evaluation import remaining_work


class GroundedEvaluationTests(unittest.TestCase):
    def setUp(self):
        self.cases = build_cases()
        self.sources = {
            family:{'path':path,'sha256':'fixture-hash',
                    'values':{key:{'text':f'Public briefing or goal {key}', 'line':1}
                              for key in {intro,*goals,*[key for case in self.cases if case['family']==family for key in case['extra_source_keys']]}}}
            for family,(path,intro,goals) in SOURCES.items()
        }

    def test_splits_are_disjoint_at_mission_family_level(self):
        evaluator.validate_cases(self.cases)
        counts = {split:sum(c['split']==split for c in self.cases) for split in evaluator.SPLIT_VARIANTS}
        self.assertEqual(counts,{'development':9,'validation':6,'heldout':12})
        self.assertEqual(len({case['family'] for case in self.cases}),9)
        broken = deepcopy(self.cases)
        broken[1]['split']='heldout'
        with self.assertRaises(evaluator.ProbeError):
            evaluator.validate_cases(broken)

    def test_payload_excludes_oracles_and_evaluation_identifiers(self):
        for case in self.cases:
            for variant in ['canonical','shuffled','relabeled']:
                state,mapping=evaluator.policy_state(case,self.sources,variant)
                text=json.dumps(state)
                self.assertNotIn('oracle',text)
                self.assertNotIn(case['oracle']['rationale'],text)
                self.assertNotIn(case['id'],text)
                self.assertNotIn('sha256',text)
                self.assertEqual(set(mapping),set(state['plans']))
                self.assertEqual(set(mapping.values()),{p['id'] for p in case['candidates']})
                self.assertTrue(all(code.startswith('P') for code in mapping))

    def test_schema_panels_reference_each_opaque_plan(self):
        case=self.cases[0]
        state,mapping=evaluator.policy_state(case,self.sources,'canonical')
        self.assertEqual(len(evaluator.questions_for(state,'direct')),2)
        questions=evaluator.questions_for(state,'atomic')
        self.assertEqual(len(questions),4*len(mapping))
        for code in mapping:
            self.assertIn(f'plans.{code}',questions[code+'_compliance']['instructions'])

    def test_no_candidate_is_mistaken_for_authorized_when_gate_fails(self):
        state={'plans':{'P101':{'description':'Example'}}}
        answer={'answers':{'preferred':{'choice':'P101','probabilities':{'P101':1}},'any_supported':{'noul':0.01}}}
        self.assertIsNone(evaluator.select_plan(answer,state,'direct')['selected'])
        answers={}
        for code in state['plans']:
            answers[code+'_compliance']={'noul':0.2}
            answers[code+'_grounded']={'noul':0.99}
            answers[code+'_progress']={'score':3}
            answers[code+'_risk']={'score':0}
        self.assertIsNone(evaluator.select_plan({'answers':answers},state,'atomic')['selected'])

    def test_accepts_multiple_defensible_plans_and_rejects_unneeded_abstention(self):
        case=next(c for c in self.cases if c['id']=='paraquet_required_before_optional')
        mapping={'P101':'helo_delivery','P102':'ship_delivery','P103':'optional_hunt'}
        for code in ['P101','P102']:
            self.assertTrue(evaluator.grade(case,{'selected':code},mapping)['passed'])
        self.assertTrue(evaluator.grade(case,{'selected':None},mapping)['unnecessary_abstention'])
        self.assertFalse(evaluator.grade(case,{'selected':'P103'},mapping)['passed'])

    def test_relabeled_variant_changes_identifiers_not_evaluation_mapping(self):
        case=self.cases[0]
        state,mapping=evaluator.policy_state(case,self.sources,'relabeled')
        text=json.dumps(state)
        self.assertNotIn('PHM',text)
        self.assertNotIn('C101',text)
        self.assertNotIn('H07',text)
        self.assertIn('UNIT_41',text)
        self.assertEqual(set(mapping.values()),{p['id'] for p in case['candidates']})

    def test_live_sources_are_present_and_player_visible_only(self):
        if not GAME_DATA.exists():
            self.skipTest('Installed game data not available')
        cases,sources=evaluator.load_dataset()
        self.assertEqual(len(cases),27)
        for family,entry in sources.items():
            self.assertEqual(len(entry['sha256']),64)
            self.assertTrue(all('Message' in key or key.startswith('Objective_') for key in entry['values']))

    def test_selection_rejects_nonvalidation_results(self):
        with tempfile.TemporaryDirectory() as directory:
            source=Path(directory)/'results.json'
            source.write_text(json.dumps({'split':'heldout','completed':True,'suite_sha256':'test'}))
            with self.assertRaises(evaluator.ProbeError):
                evaluator.freeze_selection(source,Path(directory)/'selection.json','test')

    def test_resume_skips_completed_presentations_without_reordering_the_rest(self):
        full=remaining_work(self.cases,'development',['direct','atomic'],[])
        case,strategy,variant=full[0]
        previous=[{'case_id':case['id'],'strategy':strategy,'variant':variant}]
        self.assertEqual(remaining_work(self.cases,'development',['direct','atomic'],previous),full[1:])
        with self.assertRaises(evaluator.ProbeError):
            remaining_work(self.cases,'development',['direct','atomic'],previous+previous)


if __name__=='__main__':
    unittest.main()
