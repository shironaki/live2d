import json
import tempfile
import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from validate_motion_manifest import validate_motion_manifest


class MotionManifestTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "model/motions").mkdir(parents=True)
        (self.root / "model/parameters.json").write_text(json.dumps({
            "parameters": [{"id": "ParamAngleX", "min": -30, "default": 0, "max": 30}]
        }), encoding="utf-8")
        clip = {
            "id": "test", "durationMs": 100, "loop": False,
            "fadeInMs": 0, "fadeOutMs": 10,
            "tracks": [{"parameter": "ParamAngleX", "keyframes": [
                {"timeMs": 0, "value": 0, "easing": "smoothstep"},
                {"timeMs": 100, "value": 5}
            ]}]
        }
        (self.root / "model/motions/test.json").write_text(json.dumps(clip), encoding="utf-8")
        (self.root / "model/motions.json").write_text(json.dumps({
            "clips": [{"id": "test", "file": "motions/test.json"}]
        }), encoding="utf-8")

    def tearDown(self):
        self.temp.cleanup()

    def test_valid_motion_manifest_passes(self):
        self.assertEqual(validate_motion_manifest(self.root), [])

    def test_out_of_range_value_fails(self):
        path = self.root / "model/motions/test.json"
        clip = json.loads(path.read_text())
        clip["tracks"][0]["keyframes"][1]["value"] = 99
        path.write_text(json.dumps(clip))
        self.assertTrue(any("outside ParamAngleX range" in e for e in validate_motion_manifest(self.root)))

    def test_duplicate_track_fails(self):
        path = self.root / "model/motions/test.json"
        clip = json.loads(path.read_text())
        clip["tracks"].append(clip["tracks"][0])
        path.write_text(json.dumps(clip))
        self.assertTrue(any("duplicate track" in e for e in validate_motion_manifest(self.root)))

    def test_bad_timeline_and_path_fail(self):
        path = self.root / "model/motions/test.json"
        clip = json.loads(path.read_text())
        clip["tracks"][0]["keyframes"][1]["timeMs"] = 90
        path.write_text(json.dumps(clip))
        errors = validate_motion_manifest(self.root)
        self.assertTrue(any("must end at durationMs" in e for e in errors))
        manifest = json.loads((self.root / "model/motions.json").read_text())
        manifest["clips"][0]["file"] = "../escape.json"
        (self.root / "model/motions.json").write_text(json.dumps(manifest))
        self.assertTrue(any("unsafe relative" in e for e in validate_motion_manifest(self.root)))


if __name__ == "__main__":
    unittest.main()
