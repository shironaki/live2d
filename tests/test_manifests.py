import json
import sys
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

    def test_expression_names_are_unique(self):
        data = json.loads((ROOT / "model/expressions.json").read_text(encoding="utf-8"))
        names = [item["name"] for item in data["expressions"]]
        self.assertEqual(len(names), len(set(names)))
        for item in data["expressions"]:
            self.assertTrue(item["file"].endswith(".exp3.json"))

    def test_production_docs_exist(self):
        for rel in [
            "docs/CHARACTER_SPEC.md",
            "docs/ART_PRODUCTION_BRIEF.md",
            "docs/ARTWORK_ACCEPTANCE.md",
            "docs/RIGGING_PLAN.md",
            "docs/RUNTIME_ARCHITECTURE.md",
            "docs/PLATFORM_PLAN.md",
            "docs/TEST_PLAN.md",
            "docs/DELIVERY_MATRIX.md",
        ]:
            self.assertTrue((ROOT / rel).is_file(), rel)


if __name__ == "__main__":
    unittest.main()
