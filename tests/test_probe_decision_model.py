import importlib.util
from email.message import Message
import json
from pathlib import Path
import tempfile
import unittest


spec = importlib.util.spec_from_file_location('probe', Path(__file__).resolve().parents[1]/'tools/probe_decision_model.py')
probe = importlib.util.module_from_spec(spec)
spec.loader.exec_module(probe)


class ProbeTests(unittest.TestCase):
    def test_normalizes_provider_base_without_duplication(self):
        root = 'https://example.services.ai.azure.com'
        expected = root + '/providers/microsoft/v1/systemone'
        for suffix in ['', '/', '/providers/microsoft', '/providers/microsoft/', '/providers/microsoft/v1/systemone']:
            self.assertEqual(probe.normalize_endpoint(root + suffix), expected)

    def test_rejects_unexpected_or_unsafe_endpoint(self):
        for url in ['http://example.services.ai.azure.com', 'https://example.com',
                    'https://example.services.ai.azure.com.evil.test',
                    'https://key@example.services.ai.azure.com',
                    'https://example.services.ai.azure.com?api-key=x']:
            with self.assertRaises(probe.ProbeError):
                probe.normalize_endpoint(url)

    def test_parses_spaced_quoted_config_without_executing_it(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/'.env'
            path.write_text('endpoint = "https://example.services.ai.azure.com/providers/microsoft"\n'
                            'deployment_name = "Decision-1"\napi_key = "dummy-test-key" # fixture only\n')
            config = probe.read_config(path)
            self.assertEqual(config['api_key'], 'dummy-test-key')
            self.assertEqual(config['deployment_name'], 'Decision-1')

    def test_validates_response_shapes(self):
        questions = {'a':probe.choice('Choose.', x='X', y='Y'), 'b':probe.noul('True?'),
                     'c':probe.score('Level?', ['zero','one','two'])}
        payload = {'answers': {'a': {'type':'choice','choice':'x','probabilities':{'x':0.8,'y':0.2}},
                               'b': {'type':'noul','noul':0.1},
                               'c': {'type':'score','score':1.5,'probabilities':{'0':0,'1':0.5,'2':0.5}}}}
        self.assertEqual(probe.validate_answers(payload,questions), [])
        payload['answers']['a']['choice'] = 'invented'
        self.assertTrue(probe.validate_answers(payload,questions))
        payload['answers']['b']['noul'] = float('nan')
        self.assertGreaterEqual(len(probe.validate_answers(payload,questions)), 2)

    def test_panels_are_json_and_keep_state_fixed_across_sizes(self):
        baseline = probe.batch_panel(1)[0]
        for count in [1,8,32,64]:
            state,questions,expected = probe.batch_panel(count)
            self.assertEqual(state,baseline)
            self.assertEqual(len(questions),count)
            self.assertEqual(set(questions),set(expected))
            json.dumps({'state':state,'questions':questions})

    def test_quota_metadata_excludes_credentials_and_unvalidated_text(self):
        headers=Message()
        headers['x-ratelimit-limit-tokens']='2160000'
        headers['retry-after']='12'
        headers['api-key']='dummy-secret'
        headers['set-cookie']='dummy-session'
        headers['x-ratelimit-remaining-tokens']='unexpected text'
        self.assertEqual(probe.safe_rate_limit_headers(headers),{
            'retry-after':'12','x-ratelimit-limit-tokens':'2160000'})
        error=probe.ProbeError('HTTP 429',status_code=429,rate_limit_headers=probe.safe_rate_limit_headers(headers))
        self.assertEqual(error.status_code,429)
        self.assertNotIn('dummy-secret',str(error))


if __name__ == '__main__':
    unittest.main()
