#!/usr/bin/env python3
"""Inspect a layered PSD before Live2D/Cubism artwork adaptation.

Requires optional dependency: pip install psd-tools
This tool is read-only. It never modifies or exports the source PSD.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def layer_record(layer, depth=0):
    return {
        "name": str(layer.name),
        "depth": depth,
        "kind": str(getattr(layer, "kind", "unknown")),
        "visible": bool(getattr(layer, "visible", True)),
        "is_group": bool(getattr(layer, "is_group", lambda: False)()),
        "bbox": list(layer.bbox) if getattr(layer, "bbox", None) else None,
        "opacity": int(getattr(layer, "opacity", 255)),
        "children": [layer_record(child, depth + 1) for child in layer]
        if getattr(layer, "is_group", lambda: False)() else [],
    }


def inspect_psd(path: Path):
    try:
        from psd_tools import PSDImage
    except ImportError as exc:
        raise RuntimeError(
            "Missing optional dependency 'psd-tools'. Install with: pip install psd-tools"
        ) from exc

    psd = PSDImage.open(path)
    layers = [layer_record(layer) for layer in psd]
    flat = []

    def walk(items):
        for item in items:
            flat.append(item)
            walk(item["children"])

    walk(layers)
    names = [item["name"] for item in flat]
    duplicates = sorted({name for name in names if names.count(name) > 1})
    return {
        "source": path.name,
        "canvas": {"width": psd.width, "height": psd.height, "mode": str(psd.color_mode)},
        "layer_count": len(flat),
        "group_count": sum(1 for item in flat if item["is_group"]),
        "duplicate_layer_names": duplicates,
        "layers": layers,
        "readiness": "INSPECTED_NOT_CUBISM_VALIDATED",
        "warnings": [
            "A PSD layer inventory does not prove that hidden overlap artwork exists.",
            "A PSD is not a Cubism project; rigging, meshes, deformers, physics, and export still require Cubism Editor.",
            "Do not commit third-party source PSDs until the creator license explicitly permits repository redistribution.",
        ],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("psd", type=Path)
    parser.add_argument("--output", type=Path, help="Write JSON report; defaults to stdout.")
    args = parser.parse_args()
    if not args.psd.is_file():
        parser.error(f"PSD file not found: {args.psd}")
    try:
        report = inspect_psd(args.psd)
    except Exception as exc:
        print(f"PSD inspection failed: {exc}", file=sys.stderr)
        return 2
    payload = json.dumps(report, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        args.output.write_text(payload, encoding="utf-8")
    else:
        print(payload, end="")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
