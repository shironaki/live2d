import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

from finalize_cubism_release import finalize_cubism_package  # noqa: E402
from prepare_offline_bundles import build_static_model_bundle, stage_android_assets  # noqa: E402


class FinalizeAndOfflineBundleTests(unittest.TestCase):
    def test_static_model_bundle_and_android_offline_staging(self):
        bundle = build_static_model_bundle(ROOT)
        self.assertEqual(len(bundle["parameterDefinitions"]), 31)
        self.assertEqual(len(bundle["expressionsIndex"]), 11)
        self.assertEqual(len(bundle["motionsIndex"]), 6)
        self.assertIn("wardrobe", bundle)
        self.assertIn("poses", bundle)
        self.assertIn("hitZones", bundle)

        with tempfile.TemporaryDirectory() as tmp:
            staged = stage_android_assets(ROOT, Path(tmp) / "ai_studio")
            self.assertTrue((staged / "preview/index.html").is_file())
            self.assertTrue((staged / "preview/assets/model_bundle.json").is_file())
            self.assertTrue((staged / "runtime-core/src/index.js").is_file())
            self.assertTrue((staged / "fallback-portrait.jpg").is_file())

    def test_finalize_cubism_package_reports_pending_then_certifies_and_stages_vts(self):
        with tempfile.TemporaryDirectory() as tmp:
            model_dir = Path(tmp) / "model"
            vts_dir = Path(tmp) / "vts/Ai"
            model_dir.mkdir(parents=True)

            # 1. Missing Cubism exports -> ready=False with clear missing list
            pending = finalize_cubism_package(model_dir, ROOT, vts_dir)
            self.assertFalse(pending["ready"])
            self.assertEqual(set(pending["missing"]), {"Ai.moc3", "Ai.physics3.json", "Ai.model3.json"})

            # 2. Simulate Cubism Editor export drop (MOC3 header + PNG texture + physics3 + bare model3)
            (model_dir / "Ai.moc3").write_bytes(b"MOC3\x05" + b"\x00" * 128)
            tex_dir = model_dir / "textures"
            tex_dir.mkdir()
            # Copy 1 tiny valid PNG from preview/assets/layers
            sample_png = (ROOT / "preview/assets/layers/Choker_Ring.png").read_bytes()
            (tex_dir / "texture_00.png").write_bytes(sample_png)

            (model_dir / "Ai.physics3.json").write_text(
                json.dumps(
                    {
                        "Version": 3,
                        "PhysicsSettings": [
                            {
                                "Id": "HairFront_Physics",
                                "Input": [
                                    {
                                        "Source": {"Target": "Parameter", "Id": "ParamAngleX"},
                                        "Weight": 100,
                                        "Type": "X",
                                    }
                                ],
                                "Output": [
                                    {
                                        "Destination": {"Target": "Parameter", "Id": "ParamHairFront"},
                                        "VertexIndex": 1,
                                        "Scale": 1.0,
                                    }
                                ],
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            (model_dir / "Ai.model3.json").write_text(
                json.dumps(
                    {
                        "Version": 3,
                        "FileReferences": {
                            "Moc": "Ai.moc3",
                            "Textures": ["textures/texture_00.png"],
                            "Physics": "Ai.physics3.json",
                        },
                    }
                ),
                encoding="utf-8",
            )

            certified = finalize_cubism_package(model_dir, ROOT, vts_dir)
            self.assertTrue(certified["ready"], certified["errors"])
            self.assertEqual(certified["errors"], [])

            # Verify VTube Studio output folder is complete
            self.assertTrue((vts_dir / "Ai.moc3").is_file())
            self.assertTrue((vts_dir / "Ai.model3.json").is_file())
            self.assertTrue((vts_dir / "Ai.cdi3.json").is_file())
            self.assertTrue((vts_dir / "Ai.physics3.json").is_file())
            self.assertTrue((vts_dir / "textures/texture_00.png").is_file())
            self.assertEqual(len(list((vts_dir / "expressions").glob("*.exp3.json"))), 11)
            self.assertEqual(len(list((vts_dir / "motions_exported").glob("*.motion3.json"))), 6)


if __name__ == "__main__":
    unittest.main()
