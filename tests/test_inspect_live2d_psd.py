import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))

from inspect_live2d_psd import (  # noqa: E402
    assess_ai_adaptation,
    inspect_psd,
    layer_record,
    parse_psd_binary,
)


class FakeLayer:
    def __init__(self, name, children=(), bbox=(0, 0, 10, 10), group=False):
        self.name = name
        self.visible = True
        self.kind = "pixel"
        self.opacity = 255
        self.bbox = bbox
        self._children = list(children)
        self._group = group

    def is_group(self):
        return self._group

    def __iter__(self):
        return iter(self._children)


def _pascal_padded(text: str) -> bytes:
    encoded = text.encode("ascii", errors="replace")[:255]
    raw = bytes([len(encoded)]) + encoded
    pad = ((len(raw) + 3) & ~3) - len(raw)
    return raw + (b"\x00" * pad)


def _tagged_block(key: bytes, payload: bytes) -> bytes:
    padded_payload = payload + (b"\x00" if len(payload) % 2 else b"")
    return b"8BIM" + key + struct.pack(">I", len(payload)) + padded_payload


def _luni_block(name: str) -> bytes:
    u16 = name.encode("utf-16-be")
    payload = struct.pack(">I", len(u16) // 2) + u16
    return _tagged_block(b"luni", payload)


def _lsct_block(divider_type: int) -> bytes:
    return _tagged_block(b"lsct", struct.pack(">I", divider_type))


def _psd_layer_record(
    name: str,
    *,
    bbox: tuple[int, int, int, int] = (0, 0, 0, 0),
    visible: bool = True,
    opacity: int = 255,
    clipping: int = 0,
    has_mask: bool = False,
    divider_type: int | None = None,
) -> bytes:
    left, top, right, bottom = bbox
    flags = 0 if visible else 0x02
    mask_data = struct.pack(">iiiiBBBB", 0, 0, 10, 10, 0, 0, 0, 0) if has_mask else b""
    extra_parts = [
        struct.pack(">I", len(mask_data)) + mask_data,
        struct.pack(">I", 0),
        _pascal_padded(name if name.isascii() else "layer"),
        _luni_block(name),
    ]
    if divider_type is not None:
        extra_parts.append(_lsct_block(divider_type))
    extra = b"".join(extra_parts)
    channels = struct.pack(">hI", 0, 2) + struct.pack(">hI", -1, 2)
    return (
        struct.pack(">iiiiH", top, left, bottom, right, 2)
        + channels
        + struct.pack(">4s4sBBBBI", b"8BIM", b"norm", opacity, clipping, flags, 0, len(extra))
        + extra
    )


def _build_minimal_psd(records_bottom_to_top: list[bytes], width: int = 2000, height: int = 3500) -> bytes:
    header = struct.pack(">4sH6sHIIHH", b"8BPS", 1, b"\x00" * 6, 4, height, width, 8, 3)
    color_mode_data = struct.pack(">I", 0)
    image_resources = struct.pack(">I", 0)
    if not records_bottom_to_top:
        layer_and_mask = struct.pack(">I", 0)
    else:
        pixel_stubs = b"\x00\x00" * (2 * len(records_bottom_to_top))
        layer_info_body = struct.pack(">h", len(records_bottom_to_top)) + b"".join(records_bottom_to_top) + pixel_stubs
        if len(layer_info_body) % 2:
            layer_info_body += b"\x00"
        layer_info = struct.pack(">I", len(layer_info_body)) + layer_info_body
        global_mask = struct.pack(">I", 0)
        lm_body = layer_info + global_mask
        layer_and_mask = struct.pack(">I", len(lm_body)) + lm_body
    return header + color_mode_data + image_resources + layer_and_mask


class PsdLayerInspectionTests(unittest.TestCase):
    def test_records_leaf_layer(self):
        result = layer_record(FakeLayer("Hair_Front"))
        self.assertEqual(result["name"], "Hair_Front")
        self.assertEqual(result["depth"], 0)
        self.assertFalse(result["is_group"])
        self.assertEqual(result["children"], [])

    def test_records_nested_group(self):
        child = FakeLayer("Hair_01")
        group = FakeLayer("Hair", [child], group=True)
        result = layer_record(group)
        self.assertTrue(result["is_group"])
        self.assertEqual(result["children"][0]["name"], "Hair_01")
        self.assertEqual(result["children"][0]["depth"], 1)

    def test_records_empty_bounds(self):
        result = layer_record(FakeLayer("Empty", bbox=None))
        self.assertIsNone(result["bbox"])

    def test_binary_psd_parser_reconstructs_groups_unicode_bitdepth_and_placeholders(self):
        records = [
            _psd_layer_record("</Layer group>", divider_type=3),
            _psd_layer_record("eye skin left - FILL THIS IN", bbox=(0, 0, 1, 1)),
            _psd_layer_record("EyeL_Iris", bbox=(120, 200, 180, 260), clipping=1),
            _psd_layer_record("EyeL_Sclera", bbox=(100, 190, 200, 270), has_mask=True),
            _psd_layer_record("04_Eyes_L", divider_type=1),
            _psd_layer_record("Аи_Гид", bbox=(0, 0, 2000, 3500), visible=False, opacity=128),
        ]
        psd_bytes = _build_minimal_psd(records)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "sample.psd"
            path.write_bytes(psd_bytes)
            report = inspect_psd(path, backend="binary")

        self.assertEqual(report["inspector_backend"], "builtin-psd-binary")
        self.assertEqual(report["canvas"]["width"], 2000)
        self.assertEqual(report["canvas"]["height"], 3500)
        self.assertEqual(report["canvas"]["mode"], "RGB")
        self.assertEqual(report["canvas"]["bit_depth"], 8)
        self.assertEqual(report["group_count"], 1)
        self.assertEqual(report["leaf_layer_count"], 4)
        self.assertEqual(report["clipping_layer_count"], 1)
        self.assertEqual(report["empty_placeholder_layers"], ["eye skin left - FILL THIS IN"])
        self.assertEqual(report["edge_clipped_layers"], ["Аи_Гид"])
        eye_group = report["layers"][1]
        self.assertEqual(eye_group["name"], "04_Eyes_L")
        self.assertTrue(eye_group["is_group"])
        self.assertEqual(eye_group["bbox"], [100, 190, 200, 270])

    def test_binary_psd_parser_rejects_invalid_signature(self):
        with tempfile.TemporaryDirectory() as tmp:
            bad = Path(tmp) / "not_a_psd.psd"
            bad.write_bytes(b"NOT_A_PSD_HEADER")
            with self.assertRaises(ValueError):
                parse_psd_binary(bad)

    def test_assess_ai_adaptation_classifies_donor_lineart_and_flattened(self):
        manifest = json.loads((ROOT / "artwork/layer_manifest.json").read_text(encoding="utf-8"))
        donor_names = [
            "BackHair_Main", "Bangs_Center_01", "FaceLock_Left_Upper",
            "Face_Base", "Face_Ear_L", "EyeL_Sclera", "EyeL_Iris", "EyeL_Lid_Upper",
            "EyeR_Sclera", "EyeR_Iris", "EyeR_Lid_Upper", "Brow_L", "Brow_R",
            "mouth top lip", "mouth bottom lip", "Body_Neck", "Body_Torso",
        ]
        donor_report = {
            "canvas": {"width": 1048, "height": 2048, "mode": "RGB", "bit_depth": 8},
            "empty_placeholder_layers": [],
            "layers": [
                {"name": name, "depth": 0, "kind": "pixel", "visible": True, "is_group": False, "bbox": [10, 10, 80, 80], "opacity": 255, "children": []}
                for name in donor_names
            ],
        }
        assessment = assess_ai_adaptation(donor_report, manifest)
        self.assertEqual(assessment["suitability"], "DONOR_BASE_SUITABLE_FOR_PRIVATE_REPAINT_AND_OUTFIT_EXTENSION")
        self.assertIn("lower_body", assessment["missing_required_regions"])
        self.assertIn("upper_outfit", assessment["missing_required_regions"])

        lineart_report = dict(donor_report, art_fill_profile="UNCOLORED_LINEART_TEMPLATE")
        self.assertEqual(
            assess_ai_adaptation(lineart_report, manifest)["suitability"],
            "PROPORTION_GUIDE_ONLY_UNCOLORED_LINEART_KIT",
        )

        flattened_assessment = assess_ai_adaptation(
            {"canvas": {"width": 3000, "height": 5000, "mode": "RGB", "bit_depth": 8}, "layers": []},
            manifest,
        )
        self.assertEqual(flattened_assessment["suitability"], "UNSUITABLE_FLATTENED_SOURCE")


if __name__ == "__main__":
    unittest.main()
