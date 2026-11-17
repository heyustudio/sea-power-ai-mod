import unittest
from tools.observer_evidence import ClassificationCriterion


class EvidenceCriterionTests(unittest.TestCase):
    def row(self,n,label="Whale",scene=1,track="track-1"):
        return {"snapshot_sequence":n,"session_id":"authored","scene_generation":scene,"execution_profile_id":"profile",
                "simulation_s":n,"contacts":[] if label is None else [{"track_id":track,"classification":{"label":label}}]}

    def test_requires_consistent_label_track_and_lifecycle_not_elapsed_time(self):
        criterion=ClassificationCriterion("Whale",3)
        self.assertIsNone(criterion.observe(self.row(1)))
        self.assertIsNone(criterion.observe(self.row(2)))
        self.assertIsNone(criterion.observe(self.row(3,None)))
        self.assertIsNone(criterion.observe(self.row(4)))
        self.assertIsNone(criterion.observe(self.row(5,scene=2)))
        self.assertIsNone(criterion.observe(self.row(6,scene=2)))
        result=criterion.observe(self.row(7,scene=2))
        self.assertEqual(result["status"],"ready_for_ui_review")
        self.assertFalse(result["source_information_boundary_verified"])
        self.assertNotIn("track-1",str(result))

    def test_does_not_combine_different_tracks_or_accept_stale_work(self):
        criterion=ClassificationCriterion("Whale",2)
        self.assertIsNone(criterion.observe(self.row(1,track="track-a")))
        self.assertIsNone(criterion.observe(self.row(2,track="track-b")))
        with self.assertRaises(ValueError): criterion.observe(self.row(2))

    def test_invalidation_and_sequence_gaps_reset_the_evidence_streak(self):
        criterion=ClassificationCriterion("Whale",2)
        self.assertIsNone(criterion.observe(self.row(1)))
        criterion.observe({"capture_state":"waiting"})
        self.assertIsNone(criterion.observe(self.row(2)))
        self.assertIsNone(criterion.observe(self.row(9)))
        self.assertEqual(criterion.observe(self.row(10))["status"],"ready_for_ui_review")
