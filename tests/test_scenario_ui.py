import importlib.util
import unittest

from tools.scenario_ui import UiRefused, matches, replay, validate_recipe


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

    def test_dark_panel_background_cannot_hide_different_small_text(self):
        from PIL import Image, ImageDraw
        reference=Image.new("RGB",(400,60),(30,30,30));current=reference.copy()
        ImageDraw.Draw(reference).text((5,20),"Sub Duel Pacific Shield 1971",fill="white")
        ImageDraw.Draw(current).text((5,20),"A different unrelated mission",fill="white")
        self.assertFalse(matches(current,reference,[[0,0,1,1]]))


class ScenarioUiSafetyTests(unittest.TestCase):
    def test_no_desktop_action_without_explicit_live(self):
        with self.assertRaises(UiRefused): replay(None, None, live=False)

    def test_entire_recipe_validated_before_any_desktop_input(self):
        terminal = {"state":"active","reference":"private.png","anchors":[[0,0,1,1]],"action":None}
        validate_recipe({"schema":1,"steps":[terminal]})
        for action in ({"click":[2,0]}, {"key":"attack"}, {"scroll":{"point":[.5,.5],"notches":100}}, {"type":"arbitrary"}):
            with self.assertRaises(UiRefused):
                validate_recipe({"schema":1,"steps":[{"state":"menu","reference":"private.png","anchors":[[0,0,1,1]],"action":action},terminal]})
        with self.assertRaises(UiRefused): validate_recipe({"schema":1,"steps":[]})

    def test_menu_learning_is_explicit_and_never_accepted_as_active_launch(self):
        menu={'schema':1,'steps':[{'state':'scenarios','reference':'private.png','anchors':[[0,0,1,1]],'action':None}]}
        validate_recipe(menu,navigation_only=True)
        with self.assertRaises(UiRefused):validate_recipe(menu)
        active={'schema':1,'steps':[{'state':'active','reference':'private.png','anchors':[[0,0,1,1]],'action':None}]}
        with self.assertRaises(UiRefused):validate_recipe(active,navigation_only=True)
