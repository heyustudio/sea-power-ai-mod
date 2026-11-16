from copy import deepcopy
import json
from pathlib import Path
import tempfile
import unittest

from tools import evaluate_grounded_tasks as evaluator
from tools import summarize_grounded_evaluation as reporting


class GroundedReportingTests(unittest.TestCase):
    def test_consistency_distinguishes_plan_changes_from_acceptance_changes(self):
        records=[
            {'case_id':'a','strategy':'direct','grade':{'passed':True,'selected_plan':'x'}},
            {'case_id':'a','strategy':'direct','grade':{'passed':True,'selected_plan':'y'}},
            {'case_id':'b','strategy':'direct','grade':{'passed':True,'selected_plan':'x'}},
            {'case_id':'b','strategy':'direct','grade':{'passed':False,'selected_plan':None}},
        ]
        self.assertEqual(reporting.presentation_consistency(records),{
            'paired_case_methods':2,'all_presentations_passed':1,'acceptance_changed':1,'selected_plan_changed':2})

    def make_artifacts(self,directory):
        cases=[{'id':split+'_case','family':split+'_family','split':split,
                'oracle':{'acceptable':['continue'],'forbidden':['divert'],'abstain_acceptable':False,'rationale':'Fixture only.'}}
               for split in ['development','validation','heldout']]
        registration={'suite_sha256':'fixture','cases':cases,'strategies':['direct','atomic'],
                      'family_splits':{c['family']:c['split'] for c in cases},
                      'variants_by_split':{split:['canonical'] for split in ['development','validation','heldout']}}
        (directory/'registration.json').write_text(json.dumps(registration))
        for case in cases:
            records=[]
            for strategy in (['direct'] if case['split']=='heldout' else ['direct','atomic']):
                questions={'preferred':evaluator.choice('Choose.',P101='Continue',P102='Divert')}
                response={'answers':{'preferred':{'type':'choice','choice':'P101','probabilities':{'P101':0.9,'P102':0.1}}},
                          'usage':{'input_tokens':100,'output_tokens':1}}
                selection={'selected':'P101','raw_preference':'P101'}
                mapping={'P101':'continue','P102':'divert'}
                records.append({'case_id':case['id'],'family':case['family'],'strategy':strategy,'variant':'canonical',
                                'questions':questions,'response':response,'selection':selection,'option_mapping':mapping,
                                'latency_ms':500,'grade':evaluator.grade(case,selection,mapping)})
            data={'completed':True,'split':case['split'],'suite_sha256':'fixture','runs':records,'summary':evaluator.summarize(records)}
            name='development_complete.json' if case['split']=='development' else case['split']+'.json'
            (directory/name).write_text(json.dumps(data))
        selection={'suite_sha256':'fixture','strategy':'direct','validation_sha256':evaluator.digest((directory/'validation.json').read_bytes())}
        (directory/'selection.json').write_text(json.dumps(selection))

    def test_verifier_recomputes_frozen_grades(self):
        with tempfile.TemporaryDirectory() as name:
            directory=Path(name)
            self.make_artifacts(directory)
            data=reporting.load_complete(directory)
            summary=reporting.compile_summary(data)
            self.assertEqual(summary['successful_requests'],5)
            self.assertEqual(summary['failures'],[])
            self.assertIn('authored',reporting.render(summary))
            path=directory/'heldout.json'
            corrupted=json.loads(path.read_text())
            corrupted['runs'][0]['grade']['passed']=False
            path.write_text(json.dumps(corrupted))
            with self.assertRaises(evaluator.ProbeError):
                reporting.load_complete(directory)

    def test_verifier_rejects_missing_presentations(self):
        with tempfile.TemporaryDirectory() as name:
            directory=Path(name)
            self.make_artifacts(directory)
            path=directory/'heldout.json'
            data=json.loads(path.read_text())
            data['runs']=[]
            path.write_text(json.dumps(data))
            with self.assertRaises(evaluator.ProbeError):
                reporting.load_complete(directory)


if __name__=='__main__':
    unittest.main()
