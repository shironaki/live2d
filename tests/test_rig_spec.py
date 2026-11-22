import json
import importlib.util
import unittest
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("rig_validator", ROOT / "tools/validate_rig_spec.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
class RigSpecTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.rig = json.loads((ROOT / "model/rig_spec.json").read_text(encoding="utf-8"))
        cls.params = json.loads((ROOT / "model/parameters.json").read_text(encoding="utf-8"))
    def test_rig_spec_matches_parameter_manifest(self):
        self.assertEqual(module.validate_rig_spec(self.rig, self.params), [])
    def test_unknown_parameter_is_rejected(self):
        bad = json.loads(json.dumps(self.rig)); bad["meshGroups"][0]["parameters"].append("ParamMissing")
        self.assertTrue(any("unknown parameter" in e for e in module.validate_rig_spec(bad, self.params)))
    def test_physics_values_must_be_bounded(self):
        bad = json.loads(json.dumps(self.rig)); bad["physicsGroups"][0]["damping"] = 1.5
        self.assertTrue(any("damping must be between" in e for e in module.validate_rig_spec(bad, self.params)))
    def test_duplicate_deformer_is_rejected(self):
        bad = json.loads(json.dumps(self.rig)); bad["meshGroups"][1]["deformers"].append(bad["meshGroups"][0]["deformers"][0])
        self.assertTrue(any("duplicate deformer" in e for e in module.validate_rig_spec(bad, self.params)))
if __name__ == "__main__": unittest.main()
