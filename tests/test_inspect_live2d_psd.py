import unittest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from unittest.mock import patch

from inspect_live2d_psd import layer_record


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


if __name__ == "__main__":
    unittest.main()
