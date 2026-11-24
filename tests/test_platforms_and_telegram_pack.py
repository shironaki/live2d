import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class PlatformsAndTelegramPackTests(unittest.TestCase):
    def test_rendered_telegram_pack_has_11_pngs_and_6_gifs_with_valid_headers(self):
        pack_dir = ROOT / "artwork/renders/telegram"
        manifest = json.loads((pack_dir / "manifest.json").read_text(encoding="utf-8"))

        self.assertEqual(len(manifest["expressions"]), 11)
        self.assertEqual(len(manifest["motions"]), 6)

        for name, desc in manifest["expressions"].items():
            f = pack_dir / desc["file"]
            self.assertTrue(f.is_file(), f"Missing expression portrait {name}")
            header = f.read_bytes()[:8]
            self.assertEqual(header, b"\x89PNG\r\n\x1a\n", f"Invalid PNG header for {name}")
            self.assertEqual(desc["sizeBytes"], f.stat().st_size)

        for mid, desc in manifest["motions"].items():
            f = pack_dir / desc["file"]
            self.assertTrue(f.is_file(), f"Missing motion animation {mid}")
            header = f.read_bytes()[:6]
            self.assertIn(header, (b"GIF87a", b"GIF89a"), f"Invalid GIF header for {mid}")
            self.assertEqual(desc["sizeBytes"], f.stat().st_size)

    def test_vts_parameter_map_references_valid_model_parameters(self):
        params = {
            p["id"]
            for p in json.loads((ROOT / "model/parameters.json").read_text(encoding="utf-8"))[
                "parameters"
            ]
        }
        vts_map = json.loads(
            (ROOT / "platforms/vtube-studio/ai_vts_parameter_map.json").read_text(encoding="utf-8")
        )
        for src_id in vts_map["standardMapping"].keys():
            self.assertIn(src_id, params, f"Unknown standard VTS source param: {src_id}")
        for custom in vts_map["customParameters"]:
            self.assertIn(custom["source"], params, f"Unknown custom VTS source param: {custom}")

    def test_windows_and_android_hosts_and_cubism_guide_meet_contracts(self):
        win_cs = (ROOT / "platforms/windows/MainWindow.xaml.cs").read_text(encoding="utf-8")
        self.assertIn("WS_EX_TRANSPARENT", win_cs)
        self.assertIn("RegisterHotKey", win_cs)
        self.assertIn("ActivateStaticPortraitFallback", win_cs)

        android_manifest = (
            ROOT / "platforms/android/app/src/main/AndroidManifest.xml"
        ).read_text(encoding="utf-8")
        self.assertIn('android:name="android.hardware.microphone" android:required="false"', android_manifest)
        self.assertIn('android:name="android.hardware.camera" android:required="false"', android_manifest)

        android_act = (
            ROOT
            / "platforms/android/app/src/main/java/ai/livingcharacter/companion/AiCharacterActivity.kt"
        ).read_text(encoding="utf-8")
        self.assertIn("audioCapture?.stop()", android_act)
        self.assertIn("activateStaticPortraitFallback", android_act)

        guide = (ROOT / "docs/CUBISM_EDITOR_AUTHORING_GUIDE.md").read_text(encoding="utf-8")
        params = json.loads((ROOT / "model/parameters.json").read_text(encoding="utf-8"))[
            "parameters"
        ]
        for p in params:
            self.assertIn(p["id"], guide, f"Cubism authoring guide missing parameter {p['id']}")


if __name__ == "__main__":
    unittest.main()
