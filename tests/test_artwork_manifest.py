import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
from validate_artwork_manifest import validate_manifest


class ArtworkManifestTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.manifest = json.loads(
            (ROOT / "artwork/layer_manifest.json").read_text(encoding="utf-8")
        )

    def test_repository_layer_manifest_is_valid(self):
        self.assertEqual(validate_manifest(self.manifest), [])

    def test_all_required_groups_have_layer_definitions(self):
        required = [group for group in self.manifest["groups"] if group["required"]]
        self.assertTrue(required)
        self.assertTrue(all(group["layers"] for group in required))

    def test_lower_body_tracks_working_concept_and_visual_review_gate(self):
        lower = next(group for group in self.manifest["groups"] if group["id"] == "10_LowerBody")
        self.assertFalse(lower["approvalRequired"])
        self.assertTrue(lower["visualReviewRequired"])
        self.assertEqual(
            self.manifest["approvalGates"]["lowerBodyExtension"],
            "APPROVED_AS_WORKING_CONCEPT_PRODUCTION_ART_PENDING",
        )

    def test_inconsistent_lower_body_approval_gate_is_rejected(self):
        bad_missing_review = json.loads(json.dumps(self.manifest))
        lower = next(group for group in bad_missing_review["groups"] if group["id"] == "10_LowerBody")
        lower["visualReviewRequired"] = False
        self.assertTrue(any("visualReviewRequired=true" in error for error in validate_manifest(bad_missing_review)))

        bad_state = json.loads(json.dumps(self.manifest))
        bad_state["approvalGates"]["lowerBodyExtension"] = "UNVERIFIED_PRODUCTION_COMPLETE"
        self.assertTrue(any("approvalGates.lowerBodyExtension" in error for error in validate_manifest(bad_state)))

    def test_duplicate_layer_ids_are_rejected(self):
        bad = json.loads(json.dumps(self.manifest))
        bad["groups"][1]["layers"].append(dict(bad["groups"][1]["layers"][0]))
        self.assertTrue(any("duplicate layer id" in error for error in validate_manifest(bad)))

    def test_unmatched_hidden_coverage_pattern_is_rejected(self):
        bad = json.loads(json.dumps(self.manifest))
        bad["requiredHiddenCoverage"][0]["under"].append("LayerThatDoesNotExist")
        self.assertTrue(any("matches no declared layer" in error for error in validate_manifest(bad)))


if __name__ == "__main__":
    unittest.main()
