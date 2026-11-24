import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

from validate_cubism_package import validate_cubism_package  # noqa: E402


class CubismPackageValidatorTests(unittest.TestCase):
    def _write_fixture_package(self, pkg: Path) -> Path:
        (pkg / "textures").mkdir(parents=True)
        (pkg / "expressions").mkdir()
        (pkg / "motions").mkdir()

        # Synthetic 64-byte MOC3 header fixture inside tempdir only (never committed)
        (pkg / "Ai.moc3").write_bytes(b"MOC3\x05\x00" + (b"\x00" * 64))
        (pkg / "textures/texture_00.png").write_bytes(b"\x89PNG\r\n\x1a\n" + (b"\x00" * 24))
        (pkg / "Ai.physics3.json").write_text(
            json.dumps({
                "Version": 3,
                "PhysicsSettings": [
                    {
                        "Id": "HairFront",
                        "Input": [{"Source": {"Target": "Parameter", "Id": "ParamAngleX"}}],
                        "Output": [{"Destination": {"Target": "Parameter", "Id": "ParamHairFront"}}],
                    }
                ],
            }),
            encoding="utf-8",
        )
        (pkg / "expressions/smile.exp3.json").write_text(
            json.dumps({
                "Type": "Live2D Expression",
                "Parameters": [{"Id": "ParamMouthForm", "Value": 0.65, "Blend": "Overwrite"}],
            }),
            encoding="utf-8",
        )
        (pkg / "motions/idle.motion3.json").write_text(
            json.dumps({
                "Version": 3,
                "Meta": {"Duration": 4.0, "Fps": 30.0},
                "Curves": [{"Target": "Parameter", "Id": "ParamBreath", "Segments": [0, 0.1, 0, 2, 0.5]}],
            }),
            encoding="utf-8",
        )
        model3 = pkg / "Ai.model3.json"
        model3.write_text(
            json.dumps({
                "Version": 3,
                "FileReferences": {
                    "Moc": "Ai.moc3",
                    "Textures": ["textures/texture_00.png"],
                    "Physics": "Ai.physics3.json",
                    "Expressions": [{"Name": "smile", "File": "expressions/smile.exp3.json"}],
                    "Motions": {"Idle": [{"File": "motions/idle.motion3.json"}]},
                },
                "Groups": [
                    {"Target": "Parameter", "Name": "EyeBlink", "Ids": ["ParamEyeLOpen", "ParamEyeROpen"]},
                    {"Target": "Parameter", "Name": "LipSync", "Ids": ["ParamMouthOpenY"]},
                ],
            }),
            encoding="utf-8",
        )
        return model3

    def test_valid_package_structure_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            model3 = self._write_fixture_package(Path(tmp))
            errors = validate_cubism_package(
                model3,
                parameter_manifest_path=ROOT / "model/parameters.json",
            )
            self.assertEqual(errors, [])

    def test_rejects_placeholder_moc3_and_template_motions(self):
        with tempfile.TemporaryDirectory() as tmp:
            pkg = Path(tmp)
            model3 = self._write_fixture_package(pkg)
            (pkg / "Ai.moc3").write_text('{"fake": true}', encoding="utf-8")
            (pkg / "motions/idle.motion3.json").write_text(
                json.dumps({"id": "idle", "durationMs": 4000, "tracks": []}),
                encoding="utf-8",
            )
            errors = validate_cubism_package(
                model3,
                parameter_manifest_path=ROOT / "model/parameters.json",
            )
            self.assertTrue(any("not a valid compiled Cubism MOC3" in err for err in errors))
            self.assertTrue(any("not a Cubism .motion3.json export" in err for err in errors))

    def test_rejects_unknown_physics_parameter_and_path_traversal(self):
        with tempfile.TemporaryDirectory() as tmp:
            pkg = Path(tmp)
            model3 = self._write_fixture_package(pkg)
            (pkg / "Ai.physics3.json").write_text(
                json.dumps({
                    "Version": 3,
                    "PhysicsSettings": [
                        {
                            "Id": "Bad",
                            "Input": [{"Source": {"Target": "Parameter", "Id": "ParamNotInSpec"}}],
                            "Output": [],
                        }
                    ],
                }),
                encoding="utf-8",
            )
            payload = json.loads(model3.read_text(encoding="utf-8"))
            payload["FileReferences"]["Textures"].append("../escape.png")
            model3.write_text(json.dumps(payload), encoding="utf-8")
            errors = validate_cubism_package(
                model3,
                parameter_manifest_path=ROOT / "model/parameters.json",
            )
            self.assertTrue(any("undeclared parameter 'ParamNotInSpec'" in err for err in errors))
            self.assertTrue(any("safe relative .png path" in err for err in errors))


if __name__ == "__main__":
    unittest.main()
