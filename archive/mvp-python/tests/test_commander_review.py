from argparse import Namespace
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from tools.review_commander import INPUTS, UPSTREAM, review_routes


class CommanderReviewTests(unittest.TestCase):
    def test_only_selected_files_and_upstream_modules_are_exposed(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            for name in UPSTREAM:
                path = root / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.touch()
            trace = root / "trace.jsonl"
            trace.touch()
            args = Namespace(**dict.fromkeys(INPUTS), viewer=root, title="Fixture", reference_prompt=True,
                             terra_offset=12, game_offset=0)
            args.trace = trace
            routes = review_routes(args)
            self.assertEqual(routes["/input/trace"][1], trace)
            self.assertEqual({name for name in routes if name.startswith("/input/")}, {"/input/trace", "/input/prompt"})
            config = json.loads(routes["/config.json"][1])
            self.assertTrue(config["prompt"]["reference"])
            self.assertEqual(config["terraOffset"], 12)
            self.assertNotIn(str(root), str(config))
            self.assertNotIn("/.env", routes)
            self.assertEqual(len([name for name in routes if name.startswith("/acmi-viewer/")]), len(UPSTREAM))

            hidden = root / ".env.txt"
            hidden.touch()
            args.reference_prompt, args.prompt = False, hidden
            with self.assertRaisesRegex(ValueError, "--prompt"):
                review_routes(args)


if __name__ == "__main__":
    unittest.main()
