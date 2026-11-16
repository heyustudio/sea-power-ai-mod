import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

from tools.review_tacview import bearing, fields, own_track, review


FIXTURE = """FileType=text/acmi/tacview
FileVersion=2.2
0,ReferenceTime=2000-01-01T00:00:00Z
#0
1,T=10|20|0|0|0|359.9,Name=Authored own ship
2,T=40|50|0|0|0|90,Name=Hidden opponent fixture
#10
1,T=10|20.01||||0.1
"""


class TacviewReviewTests(unittest.TestCase):
    def test_selected_only_partial_updates_and_angle_wrap(self):
        header,points = own_track(io.StringIO(FIXTURE),"01")
        self.assertEqual(len(points),2)
        self.assertEqual(points[-1]["longitude"],10)
        self.assertEqual(points[-1]["exported_yaw_deg"],0.1)
        self.assertAlmostEqual(bearing(points[0],points[-1]),0)
        self.assertNotIn("Hidden",json.dumps((header,points)))

    def test_escaped_commas_do_not_shift_transform_fields(self):
        self.assertEqual(fields(r"1,Name=Own\, ship,T=1|2|3"),["1","Name=Own, ship","T=1|2|3"])

    def test_plain_and_zip_reviews_have_same_selected_intervals(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name);plain=root/"fixture.acmi";plain.write_text(FIXTURE)
            archive=root/"fixture.zip"
            with zipfile.ZipFile(archive,"w") as z:z.writestr("nested/fixture.acmi",FIXTURE)
            intervals=[("probe",0,11)]
            first,second=review(plain,"1",intervals),review(archive,"1",intervals)
            self.assertEqual(first["intervals"],second["intervals"])
            self.assertNotIn("longitude",json.dumps(first))
            self.assertNotIn("Hidden opponent",json.dumps(first))

    def test_missing_entity_invalid_position_and_rewind_fail_closed(self):
        for fixture,entity in [(FIXTURE,"3"),(FIXTURE.replace("10|20|0","190|20|0"),"1"),(FIXTURE+"#5\n","1")]:
            with self.assertRaises(ValueError):own_track(io.StringIO(fixture),entity)

    def test_no_motion_does_not_invent_a_course(self):
        point={"latitude":20,"longitude":10}
        self.assertIsNone(bearing(point,point))
