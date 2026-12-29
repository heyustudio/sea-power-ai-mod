import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from publish import PLUGIN, TAGS, check_history, inventory, listing_fields, run_helper


class PublisherTests(unittest.TestCase):
    def test_failed_launch_removes_only_its_helper_and_retires_the_ticket(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            build = root / 'bin/Release/net472'
            build.mkdir(parents=True)
            (build / PLUGIN).write_bytes(b'fixture helper')
            plugins = root / 'game/BepInEx/plugins'
            plugins.mkdir(parents=True)
            history = root / 'publishes'
            run = history / 'fixture'
            run.mkdir(parents=True)
            with patch('publish.PROJECT', root), patch('publish.check_game_closed'):
                args = (run, {'mode': 'submit'}, [str(root / 'missing-launcher')], root / 'game', {})
                with self.assertRaises(FileNotFoundError):
                    run_helper(*args)
                self.assertEqual(list(plugins.iterdir()), [])
                self.assertTrue((run / 'not-launched.json').is_file())
                check_history(history)
                (plugins / PLUGIN).write_bytes(b'existing helper')
                with self.assertRaisesRegex(ValueError, 'already exists'):
                    run_helper(*args)
                self.assertEqual((plugins / PLUGIN).read_bytes(), b'existing helper')

    def test_release_digest_and_folder_guards(self):
        with TemporaryDirectory() as temp:
            folder = Path(temp)
            for name in ('_info.ini', 'SeaPowerAi.PlayerBridge.dll', 'runtime/node.exe', 'app/companion/host/server.js'):
                path = folder / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b'fixture')
            original = inventory(folder)
            self.assertEqual(original['files'], 4)
            self.assertEqual(original['bytes'], 28)
            (folder / '_info.ini').write_bytes(b'changed')
            self.assertNotEqual(original['sha256'], inventory(folder)['sha256'])
            (folder / '.commander-development').touch()
            with self.assertRaisesRegex(ValueError, 'development item'):
                inventory(folder)
            (folder / '.commander-development').unlink()
            (folder / 'redirect').symlink_to(folder / '_info.ini')
            with self.assertRaisesRegex(ValueError, 'Redirected'):
                inventory(folder)

    def test_interrupted_submissions_require_reconciliation(self):
        with TemporaryDirectory() as temp:
            history = Path(temp)
            run = history / 'run'
            run.mkdir()
            ticket = run / 'request.json'
            ticket.write_text(json.dumps({'mode': 'dry-run'}))
            check_history(history)
            ticket.write_text(json.dumps({'mode': 'submit'}))
            with self.assertRaisesRegex(ValueError, 'Unresolved'):
                check_history(history)
            (run / 'claimed').touch()
            result = run / 'result.json'
            result.write_text(json.dumps({'status': 'refused'}))
            check_history(history)  # Owner or target check failed before submission.
            (run / 'submitting.json').touch()
            result.unlink()
            with self.assertRaisesRegex(ValueError, 'Unresolved'):
                check_history(history)
            (run / 'accepted.json').touch()
            result.write_text(json.dumps({'status': 'accepted-unverified'}))
            with self.assertRaisesRegex(ValueError, 'Unresolved'):
                check_history(history)
            result.write_text(json.dumps({'status': 'verified'}))
            check_history(history)

    def test_listing_fields_include_realism_tag_only_when_updating_listing(self):
        self.assertEqual(listing_fields(False), {})
        fields = listing_fields(True)
        self.assertEqual(fields['tags'], ['Realism', 'Scripting'])
        self.assertEqual(tuple(fields['tags']), TAGS)
        self.assertTrue(fields['description'])
