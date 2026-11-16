import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

from tools.check_repository import candidate_files, check, local_secret_values, path_problem
from tools.game_paths import find_game_dir, game_candidates, game_data_dir


ROOT = Path(__file__).resolve().parents[1]


class RepositoryScaffoldTests(unittest.TestCase):
    def test_denies_local_data_and_proprietary_outputs(self):
        for path in [".env", ".env.production", "adapter/GameReferences.local.props", "game-data/mission.ini",
                     "artifacts/run.json", "adapter/bin/result.dll", "reference/Seapower-Scripts.dll", "saves/private.ini", "research/raw.acmi", "research/raw.ACMI.gz"]:
            self.assertIsNotNone(path_problem(path), path)
        for path in [".env.example", "src/sea_power_ai/__init__.py", "adapter/GameReferences.props.example", "research/summary.json"]:
            self.assertIsNone(path_problem(path), path)

    def test_secret_detection_does_not_report_contents(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            secret = b"fixture-only-secret-12345"
            (root / "example.txt").write_bytes(secret)
            errors = check(root, ["example.txt"], [secret])
            self.assertEqual(len(errors), 1)
            self.assertNotIn(secret.decode(), errors[0])

    @unittest.skipUnless(shutil.which("git"), "Git is required for index checks")
    def test_staged_guard_checks_index_even_if_working_copy_is_clean_or_missing(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            secret = b"fixture-only-staged-secret-12345"
            subprocess.run(["git", "init", "--quiet"], cwd=root, check=True)
            path = root / "example.txt"
            path.write_bytes(secret)
            subprocess.run(["git", "add", "--", "example.txt"], cwd=root, check=True, capture_output=True)
            path.write_bytes(b"safe working copy\n")
            names = candidate_files(root, staged=True)
            self.assertEqual(names, ["example.txt"])
            self.assertEqual(check(root, names, [secret]), [])
            errors = check(root, names, [secret], staged=True)
            self.assertEqual(len(errors), 1)
            self.assertNotIn(secret.decode(), errors[0])
            path.unlink()
            self.assertEqual(check(root, names, [secret], staged=True), errors)
            path.write_bytes(b"safe staged content\n")
            subprocess.run(["git", "add", "--", "example.txt"], cwd=root, check=True, capture_output=True)
            path.write_bytes(secret)
            self.assertEqual(check(root, names, [secret], staged=True), [])

    def test_local_secret_parser_uses_literal_values_without_execution(self):
        with tempfile.TemporaryDirectory() as name:
            path = Path(name) / ".env"
            path.write_text('export API_KEY="fixture-only-key-12345" # comment\n'
                            'access_token=fixture-only-token-12345 # comment\n'
                            'endpoint=https://example.invalid\n'
                            'key="<placeholder-only>"\n', encoding="utf-8")
            self.assertEqual(local_secret_values(path),
                             [b"fixture-only-key-12345", b"fixture-only-token-12345"])

    def test_explicit_game_path_with_spaces_and_no_discovery_fallback(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name) / "Steam Library" / "Sea Power"
            (root / "Sea Power_Data/StreamingAssets/original").mkdir(parents=True)
            environment = {"SEA_POWER_GAME_DIR": str(root)}
            self.assertEqual(find_game_dir(environment, Path(name)), root)
            self.assertEqual(game_data_dir(environment, Path(name)), root / "Sea Power_Data/StreamingAssets/original")
            environment["SEA_POWER_GAME_DIR"] = str(root / "missing")
            self.assertIsNone(find_game_dir(environment, Path(name)))
            self.assertEqual(len(game_candidates(environment, Path(name))), 1)

    def test_windows_steam_root_is_a_discovery_candidate(self):
        candidates = game_candidates({"ProgramFiles(x86)": "C:/Program Files (x86)"}, Path("home"))
        self.assertIn(Path("C:/Program Files (x86)/Steam/steamapps/common/Sea Power"), candidates)

    def test_cli_version_is_offline_and_exits(self):
        environment = os.environ.copy()
        environment["PYTHONPATH"] = str(ROOT / "src")
        result = subprocess.run([sys.executable, "-m", "sea_power_ai", "--version"], cwd=ROOT, env=environment,
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.stdout.strip(), "0.1.0.dev0")


if __name__ == "__main__":
    unittest.main()
