import importlib.util
import unittest

from tools.scenario_ui import UiRefused, matches, replay


@unittest.skipUnless(importlib.util.find_spec("PIL"), "Optional Pillow desktop image backend unavailable")
class ScenarioUiImageTests(unittest.TestCase):
    def test_only_stable_anchors_are_compared(self):
        from PIL import Image, ImageDraw
        reference = Image.new("RGB", (200, 100), "black")
        current = reference.copy(); ImageDraw.Draw(current).rectangle((100, 0, 199, 99), fill="white")
        self.assertTrue(matches(current, reference, [[0, 0, .4, 1]]))
        self.assertFalse(matches(current, reference, [[.6, 0, 1, 1]]))

    def test_unknown_layout_or_empty_anchors_never_accepts(self):
        from PIL import Image
        reference = Image.new("RGB", (200, 100), "black")
        self.assertFalse(matches(Image.new("RGB", (100, 200), "black"), reference, [[0, 0, 1, 1]]))
        for anchors in ([], [[0, 0, 2, 1]], [[.5, 0, .1, 1]]):
            with self.assertRaises(UiRefused): matches(reference, reference, anchors)


class ScenarioUiSafetyTests(unittest.TestCase):
    def test_no_desktop_action_without_explicit_live(self):
        with self.assertRaises(UiRefused): replay(None, None, live=False)
