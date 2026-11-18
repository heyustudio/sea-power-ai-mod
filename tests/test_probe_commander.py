"""Probe import/dry-run safety only. No private config, native capture or provider calls."""
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'src'))
from tools import probe_commander


class CommanderProbeSafetyTests(unittest.IsolatedAsyncioTestCase):
    async def test_dry_run_does_not_read_config_capture_or_construct_provider(self):
        with patch.object(probe_commander,'read_config') as config,patch.object(probe_commander,'captured_commander') as capture,patch.object(probe_commander,'DecisionClient') as provider:
            result=await probe_commander.run(SimpleNamespace(live=False))
        config.assert_not_called();capture.assert_not_called();provider.assert_not_called()
        self.assertEqual(result['native_commands_sent'],0);self.assertFalse(result['credentials_read'])
