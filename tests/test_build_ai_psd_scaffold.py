import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

from build_ai_psd_scaffold import build_psd_scaffold_bytes  # noqa: E402
from inspect_live2d_psd import assess_ai_adaptation, inspect_psd  # noqa: E402


class BuildAiPsdScaffoldTests(unittest.TestCase):
    def test_generates_valid_92_layer_psd_scaffold_matching_manifest(self):
        manifest = json.loads((ROOT / "artwork/layer_manifest.json").read_text(encoding="utf-8"))
        # Use smaller test canvas for fast unit test execution while keeping all 12 groups & 92 layers
        test_manifest = json.loads(json.dumps(manifest))
        test_manifest["canvas"]["width"] = 600
        test_manifest["canvas"]["height"] = 1000

        psd_bytes = build_psd_scaffold_bytes(test_manifest, include_centerline_guide=True)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "scaffold.psd"
            out.write_bytes(psd_bytes)
            report = inspect_psd(out, backend="binary")

        self.assertEqual(report["canvas"]["width"], 600)
        self.assertEqual(report["canvas"]["height"], 1000)
        self.assertEqual(report["canvas"]["mode"], "RGB")
        self.assertEqual(report["canvas"]["bit_depth"], 8)
        self.assertEqual(report["group_count"], 12)
        self.assertEqual(report["leaf_layer_count"], 92)
        self.assertEqual(report["duplicate_layer_names"], [])

        assessment = assess_ai_adaptation(report, test_manifest)
        self.assertEqual(assessment["exact_manifest_layer_matches"], 92)
        self.assertEqual(assessment["suitability"], "AI_SCAFFOLD_STRUCTURE_VALID_NEEDS_ARTWORK_PAINT")


if __name__ == "__main__":
    unittest.main()
