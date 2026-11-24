import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

from inspect_live2d_psd import assess_ai_adaptation, inspect_psd  # noqa: E402


class AiFullbodyPsdTests(unittest.TestCase):
    def test_canonical_reference_and_psd_files_exist(self):
        for rel in (
            "artwork/source/ai_reference.jpg",
            "artwork/source/ai_character_sheet.png",
            "artwork/source/ai_fullbody_concept.png",
            "artwork/source/ai_fullbody.psd",
        ):
            p = ROOT / rel
            self.assertTrue(p.is_file(), f"Missing canonical artwork file: {rel}")
            self.assertGreater(p.stat().st_size, 10_000, f"Unexpectedly small file: {rel}")

    def test_ai_fullbody_psd_matches_92_layer_manifest_and_draw_order(self):
        manifest = json.loads((ROOT / "artwork/layer_manifest.json").read_text(encoding="utf-8"))
        report = inspect_psd(ROOT / "artwork/source/ai_fullbody.psd", backend="binary")

        self.assertEqual(report["canvas"]["width"], 3000)
        self.assertEqual(report["canvas"]["height"], 5000)
        self.assertEqual(report["canvas"]["mode"], "RGB")
        self.assertEqual(report["canvas"]["bit_depth"], 8)
        self.assertEqual(report["group_count"], 12)
        self.assertEqual(report["leaf_layer_count"], 92)
        self.assertEqual(report["clipping_layer_count"], 0)
        self.assertEqual(report["empty_placeholder_layers"], [])
        self.assertEqual(report["edge_clipped_layers"], [])
        self.assertEqual(report["duplicate_layer_names"], [])

        assessment = assess_ai_adaptation(report, manifest)
        self.assertEqual(assessment["exact_manifest_layer_matches"], 92)
        self.assertEqual(assessment["non_empty_leaf_layers"], 92)
        self.assertEqual(assessment["missing_required_regions"], [])

        # Verify Photoshop top-to-bottom stack order matches model/rig_spec.json drawOrder
        group_order = [
            layer["name"]
            for layer in report["layers"]
            if layer.get("kind") == "group"
        ]
        expected_top_to_bottom = [
            "11_Effects",
            "08_FrontHair",
            "07_Mouth",
            "06_Brows",
            "05_Eyes_R",
            "04_Eyes_L",
            "03_Face",
            "09_Outfit",
            "10_LowerBody",
            "02_Body",
            "01_BackHair",
            "00_Guides",
        ]
        self.assertEqual(group_order, expected_top_to_bottom)

    def test_pixel_stats_report_and_web_preview_bundle_cover_all_92_layers(self):
        report = json.loads(
            (ROOT / "artwork/inspections/ai_fullbody_psd_report.json").read_text(encoding="utf-8")
        )
        self.assertEqual(report["art_fill_profile"], "PAINTED_OR_SHADED_LAYERS")
        leaf_layers = []
        for group in report["layers"]:
            for child in group.get("children", []):
                if not child.get("is_group"):
                    leaf_layers.append(child)
        self.assertEqual(len(leaf_layers), 92)
        for layer in leaf_layers:
            nz = layer.get("non_transparent_pixels", 0)
            self.assertGreater(nz, 0, f"Leaf layer {layer['name']} has zero painted pixels")

        bundle = json.loads((ROOT / "preview/assets/rig_bundle.json").read_text(encoding="utf-8"))
        # Web rig bundle exports all 89 deformable/effect layers (excluding 3 hidden 00_Guides layers)
        self.assertEqual(len(bundle["layers"]), 89)
        for item in bundle["layers"]:
            png_path = ROOT / "preview/assets" / item["file"]
            self.assertTrue(png_path.is_file(), f"Missing preview layer PNG: {item['file']}")


if __name__ == "__main__":
    unittest.main()
