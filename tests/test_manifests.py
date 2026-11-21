import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
import preflight  # noqa: E402


class ManifestTests(unittest.TestCase):
    def test_parameter_manifest_is_valid_and_unique(self):
        data = json.loads((ROOT / "model/parameters.json").read_text(encoding="utf-8"))
        ids = [item["id"] for item in data["parameters"]]
        self.assertEqual(len(ids), len(set(ids)), "parameter IDs must be unique")
        for item in data["parameters"]:
            self.assertLessEqual(item["min"], item["default"], item["id"])
            self.assertLessEqual(item["default"], item["max"], item["id"])

    def test_required_parameter_contract_is_present(self):
        data = json.loads((ROOT / "model/parameters.json").read_text(encoding="utf-8"))
        ids = {item["id"] for item in data["parameters"]}
        self.assertTrue(preflight.REQUIRED_PARAMETER_IDS.issubset(ids))

    def test_expression_manifest_points_to_valid_templates(self):
        data = json.loads((ROOT / "model/expressions.json").read_text(encoding="utf-8"))
        names = [item["name"] for item in data["expressions"]]
        self.assertEqual(len(names), len(set(names)))
        parameter_ids = {
            item["id"] for item in json.loads(
                (ROOT / "model/parameters.json").read_text(encoding="utf-8")
            )["parameters"]
        }
        for item in data["expressions"]:
            payload = json.loads((ROOT / "model" / item["file"]).read_text(encoding="utf-8"))
            self.assertEqual(payload["Type"], "Live2D Expression")
            for parameter in payload["Parameters"]:
                self.assertIn(parameter["Id"], parameter_ids)
                self.assertIn(parameter["Blend"], preflight.ALLOWED_BLEND_MODES)

    def test_neutral_expression_explicitly_restores_face(self):
        payload = json.loads(
            (ROOT / "model/expressions/neutral.exp3.json").read_text(encoding="utf-8")
        )
        values = {item["Id"]: item["Value"] for item in payload["Parameters"]}
        self.assertEqual(values["ParamEyeLOpen"], 1)
        self.assertEqual(values["ParamEyeROpen"], 1)
        self.assertEqual(values["ParamEyeBallX"], 0)
        self.assertEqual(values["ParamEyeBallY"], 0)
        self.assertEqual(values["ParamMouthOpenY"], 0)

    def test_runtime_input_contract_references_known_parameters(self):
        contract = json.loads((ROOT / "model/input_contract.json").read_text(encoding="utf-8"))
        params = json.loads((ROOT / "model/parameters.json").read_text(encoding="utf-8"))
        ids = {item["id"] for item in params["parameters"]}
        ranges = {item["id"]: (item["min"], item["max"]) for item in params["parameters"]}
        for item in contract["inputs"]:
            self.assertIn(item["parameter"], ids)
            self.assertLessEqual(item["inputRange"][0], item["inputRange"][1])
            self.assertLessEqual(item["parameterRange"][0], item["parameterRange"][1])
            low, high = ranges[item["parameter"]]
            self.assertGreaterEqual(item["parameterRange"][0], low)
            self.assertLessEqual(item["parameterRange"][1], high)

    def test_preflight_detects_invalid_parameter_range(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "model").mkdir()
            (root / "model/parameters.json").write_text(
                json.dumps({"parameters": [{"id": "ParamAngleX", "min": 10, "default": 0, "max": 5}]}),
                encoding="utf-8",
            )
            (root / "model/expressions.json").write_text(
                json.dumps({"expressions": []}), encoding="utf-8"
            )
            errors = preflight.validate_manifests(root)
            self.assertTrue(any("Invalid min/default/max order" in error for error in errors))

    def test_preflight_rejects_path_traversal(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "model").mkdir()
            (root / "model/parameters.json").write_text(
                json.dumps({"parameters": []}), encoding="utf-8"
            )
            (root / "model/expressions.json").write_text(
                json.dumps({"expressions": [{"name": "escape", "file": "../outside.exp3.json"}]}),
                encoding="utf-8",
            )
            errors = preflight.validate_manifests(root)
            self.assertTrue(any("safe relative" in error for error in errors))

    def test_preflight_detects_unknown_expression_parameter(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "model/expressions").mkdir(parents=True)
            (root / "model/parameters.json").write_text(
                json.dumps({"parameters": [{"id": "ParamEyeLOpen", "min": 0, "default": 1, "max": 1}]}),
                encoding="utf-8",
            )
            (root / "model/expressions.json").write_text(
                json.dumps({"expressions": [{"name": "bad", "file": "expressions/bad.exp3.json"}]}),
                encoding="utf-8",
            )
            (root / "model/expressions/bad.exp3.json").write_text(
                json.dumps({
                    "Type": "Live2D Expression", "FadeInTime": 0.2, "FadeOutTime": 0.2,
                    "Parameters": [{"Id": "ParamDoesNotExist", "Value": 1, "Blend": "Overwrite"}],
                }), encoding="utf-8",
            )
            errors = preflight.validate_manifests(root)
            self.assertTrue(any("unknown/invalid parameter ID" in error for error in errors))

    def test_preflight_rejects_expression_value_outside_parameter_range(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "model/expressions").mkdir(parents=True)
            (root / "model/parameters.json").write_text(
                json.dumps({"parameters": [{"id": "ParamEyeLOpen", "min": 0, "default": 1, "max": 1}]}),
                encoding="utf-8",
            )
            (root / "model/expressions.json").write_text(
                json.dumps({"expressions": [{"name": "bad", "file": "expressions/bad.exp3.json"}]}),
                encoding="utf-8",
            )
            (root / "model/expressions/bad.exp3.json").write_text(
                json.dumps({
                    "Type": "Live2D Expression", "FadeInTime": 0.2, "FadeOutTime": 0.2,
                    "Parameters": [{"Id": "ParamEyeLOpen", "Value": 2, "Blend": "Overwrite"}],
                }), encoding="utf-8",
            )
            errors = preflight.validate_manifests(root)
            self.assertTrue(any("outside ParamEyeLOpen range" in error for error in errors))

    def test_preflight_handles_non_string_runtime_parameter_id(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "model").mkdir()
            (root / "model/parameters.json").write_text(
                json.dumps({"parameters": [{"id": "ParamAngleX", "min": -30, "default": 0, "max": 30}]}),
                encoding="utf-8",
            )
            (root / "model/expressions.json").write_text(
                json.dumps({"expressions": []}), encoding="utf-8"
            )
            (root / "model/input_contract.json").write_text(
                json.dumps({"inputs": [{"input": "bad", "parameter": [], "inputRange": [0, 1], "parameterRange": [0, 1]}]}),
                encoding="utf-8",
            )
            errors = preflight.validate_manifests(root)
            self.assertTrue(any("unknown parameter" in error for error in errors))

    def test_production_docs_exist(self):
        for rel in [
            "docs/CHARACTER_SPEC.md", "docs/ART_PRODUCTION_BRIEF.md",
            "docs/ARTWORK_ACCEPTANCE.md", "docs/RIGGING_PLAN.md",
            "docs/RUNTIME_ARCHITECTURE.md", "docs/PLATFORM_PLAN.md",
            "docs/TEST_PLAN.md", "docs/DELIVERY_MATRIX.md",
            "docs/INTEGRATION_CONTRACT.md",
        ]:
            self.assertTrue((ROOT / rel).is_file(), rel)


if __name__ == "__main__":
    unittest.main()
