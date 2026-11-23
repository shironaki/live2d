#!/usr/bin/env python3
"""Inspect a layered PSD before Live2D/Cubism artwork adaptation.

Uses optional 'psd-tools' when installed and falls back to a built-in,
zero-dependency read-only PSD/PSB binary header & layer-tree parser.
Never modifies or exports pixel art from the source PSD.
"""
from __future__ import annotations

import argparse
import json
import re
import struct
import sys
from pathlib import Path
from typing import Any

COLOR_MODES = {
    0: "Bitmap",
    1: "Grayscale",
    2: "Indexed",
    3: "RGB",
    4: "CMYK",
    7: "Multichannel",
    8: "Duotone",
    9: "Lab",
}

PSB_64BIT_BLOCKS = {
    b"LMsk", b"Lr16", b"Lr32", b"Layr", b"Mt16", b"Mt32",
    b"Mtrn", b"Alph", b"FMsk", b"lnk2", b"FEid", b"FXid", b"PxSD",
}

AI_REGION_PATTERNS: dict[str, tuple[str, ...]] = {
    "back_hair": (r"back.?hair", r"hair.?back", r"rear.?hair"),
    "front_hair": (r"front.?hair", r"hair.?front", r"bang", r"fringe", r"facelock", r"side.?hair", r"ahoge", r"stray"),
    "eyes_left": (r"eye.?l\b", r"left.?eye", r"eyel_", r"iris.?l", r"sclera.?l", r"pupil.?l"),
    "eyes_right": (r"eye.?r\b", r"right.?eye", r"eyer_", r"iris.?r", r"sclera.?r", r"pupil.?r"),
    "brows": (r"brow", r"eyebrow"),
    "mouth": (r"mouth", r"lip", r"tongue", r"teeth", r"oral"),
    "face": (r"face", r"head.?base", r"ear", r"nose", r"blush", r"cheek"),
    "neck_torso": (r"neck", r"torso", r"chest", r"body.?base", r"upper.?body", r"shoulder"),
    "arms_hands": (r"arm", r"forearm", r"hand", r"finger", r"wrist"),
    "upper_outfit": (r"jacket", r"coat", r"\btop\b", r"top_", r"shirt", r"lapel", r"sleeve", r"choker", r"collar"),
    "lower_body": (r"skirt", r"\bleg", r"_leg", r"thigh", r"calf", r"stocking", r"tight", r"boot", r"shoe", r"foot", r"lower.?body", r"lower_"),
    "effects": (r"butterfl", r"particle", r"glow", r"effect", r"fx"),
}


def layer_record(layer: Any, depth: int = 0) -> dict[str, Any]:
    is_group = bool(getattr(layer, "is_group", lambda: False)())
    raw_bbox = getattr(layer, "bbox", None)
    bbox: list[int] | None = None
    if raw_bbox:
        coords = list(raw_bbox)
        if len(coords) == 4 and coords[2] > coords[0] and coords[3] > coords[1]:
            bbox = [int(v) for v in coords]
        elif len(coords) == 4 and any(coords):
            bbox = [int(v) for v in coords]
    record: dict[str, Any] = {
        "name": str(layer.name),
        "depth": depth,
        "kind": str(getattr(layer, "kind", "group" if is_group else "unknown")),
        "visible": bool(getattr(layer, "visible", True)),
        "is_group": is_group,
        "bbox": bbox,
        "opacity": int(getattr(layer, "opacity", 255)),
        "children": [layer_record(child, depth + 1) for child in layer] if is_group else [],
    }
    if getattr(layer, "clipping", False):
        record["clipping"] = True
    if getattr(layer, "has_mask", lambda: False)() if callable(getattr(layer, "has_mask", None)) else getattr(layer, "has_mask", False):
        record["has_mask"] = True
    return record


def _union_bbox(children: list[dict[str, Any]]) -> list[int] | None:
    boxes = [child["bbox"] for child in children if isinstance(child.get("bbox"), list) and len(child["bbox"]) == 4]
    if not boxes:
        return None
    left = min(b[0] for b in boxes)
    top = min(b[1] for b in boxes)
    right = max(b[2] for b in boxes)
    bottom = max(b[3] for b in boxes)
    return [left, top, right, bottom] if right > left and bottom > top else None


def _parse_extra_data(extra: bytes, version: int) -> tuple[str, int, bool]:
    pos = 0
    if len(extra) < 8:
        return ("", 0, False)
    mask_len = struct.unpack_from(">I", extra, pos)[0]
    pos += 4 + mask_len
    has_mask = mask_len > 0
    if pos + 4 > len(extra):
        return ("", 0, has_mask)
    ranges_len = struct.unpack_from(">I", extra, pos)[0]
    pos += 4 + ranges_len
    if pos >= len(extra):
        return ("", 0, has_mask)

    name_len = extra[pos]
    raw_name = extra[pos + 1 : pos + 1 + name_len]
    try:
        layer_name = raw_name.decode("utf-8")
    except UnicodeDecodeError:
        layer_name = raw_name.decode("latin1", errors="replace")
    pos += (1 + name_len + 3) & ~3

    divider_type = 0
    while pos + 12 <= len(extra):
        sig = extra[pos : pos + 4]
        if sig not in (b"8BIM", b"8B64"):
            break
        key = extra[pos + 4 : pos + 8]
        pos += 8
        if version == 2 and key in PSB_64BIT_BLOCKS:
            if pos + 8 > len(extra):
                break
            block_len = struct.unpack_from(">Q", extra, pos)[0]
            pos += 8
        else:
            block_len = struct.unpack_from(">I", extra, pos)[0]
            pos += 4
        bdata = extra[pos : pos + block_len]
        if key == b"luni" and len(bdata) >= 4:
            char_count = struct.unpack_from(">I", bdata, 0)[0]
            raw_u16 = bdata[4 : 4 + char_count * 2]
            layer_name = raw_u16.decode("utf-16-be", errors="replace").rstrip("\x00")
        elif key in (b"lsct", b"lsdk") and len(bdata) >= 4:
            divider_type = struct.unpack_from(">I", bdata, 0)[0]

        next_even = pos + ((block_len + 1) & ~1)
        next_quad = pos + ((block_len + 3) & ~3)
        if next_even + 4 <= len(extra) and extra[next_even : next_even + 4] in (b"8BIM", b"8B64"):
            pos = next_even
        elif next_quad + 4 <= len(extra) and extra[next_quad : next_quad + 4] in (b"8BIM", b"8B64"):
            pos = next_quad
        else:
            pos = next_even

    return (layer_name, divider_type, has_mask)


def parse_psd_binary(path: Path) -> dict[str, Any]:
    """Read-only stdlib parser for PSD (v1) and PSB (v2) header & layer hierarchy."""
    data = path.read_bytes()
    if len(data) < 26 or data[:4] != b"8BPS":
        raise ValueError(f"Not a valid Adobe PSD/PSB file: {path.name}")

    version, _reserved, channels, height, width, depth, color_mode = struct.unpack_from(">H6sHIIHH", data, 4)
    if version not in (1, 2):
        raise ValueError(f"Unsupported PSD/PSB version: {version}")

    pos = 26
    for section in ("color mode data", "image resources"):
        if pos + 4 > len(data):
            raise ValueError(f"Truncated PSD before {section}")
        sec_len = struct.unpack_from(">I", data, pos)[0]
        pos += 4 + sec_len

    len_fmt = ">Q" if version == 2 else ">I"
    len_size = 8 if version == 2 else 4
    if pos + len_size > len(data):
        raise ValueError("Truncated PSD before layer and mask section")
    layer_mask_len = struct.unpack_from(len_fmt, data, pos)[0]
    pos += len_size

    raw_records: list[dict[str, Any]] = []
    if layer_mask_len > 0 and pos + len_size <= len(data):
        layer_info_len = struct.unpack_from(len_fmt, data, pos)[0]
        lpos = pos + len_size
        if layer_info_len > 0 and lpos + 2 <= len(data):
            raw_count = struct.unpack_from(">h", data, lpos)[0]
            lpos += 2
            layer_count = abs(raw_count)
            for _ in range(layer_count):
                if lpos + 18 > len(data):
                    raise ValueError("Truncated PSD inside layer record table")
                top, left, bottom, right, num_channels = struct.unpack_from(">iiiiH", data, lpos)
                lpos += 18
                chan_entry_size = 2 + len_size
                lpos += num_channels * chan_entry_size
                if lpos + 16 > len(data):
                    raise ValueError("Truncated PSD inside layer blend header")
                blend_sig, _blend_key, opacity, clipping, flags, _filler, extra_len = struct.unpack_from(
                    ">4s4sBBBBI", data, lpos
                )
                if blend_sig != b"8BIM":
                    raise ValueError(f"Invalid layer blend signature: {blend_sig!r}")
                lpos += 16
                extra = data[lpos : lpos + extra_len]
                lpos += extra_len

                name, divider_type, has_mask = _parse_extra_data(extra, version)
                bbox = [left, top, right, bottom] if right > left and bottom > top else None
                raw_records.append(
                    {
                        "name": name,
                        "visible": not bool(flags & 0x02),
                        "opacity": int(opacity),
                        "clipping": bool(clipping),
                        "has_mask": has_mask,
                        "bbox": bbox,
                        "divider_type": divider_type,
                    }
                )

    root_layers: list[dict[str, Any]] = []
    stack: list[tuple[list[dict[str, Any]], dict[str, Any] | None]] = [(root_layers, None)]

    for item in reversed(raw_records):
        divider = item["divider_type"]
        if divider in (1, 2):
            depth = len(stack) - 1
            group_node: dict[str, Any] = {
                "name": item["name"],
                "depth": depth,
                "kind": "group",
                "visible": item["visible"],
                "is_group": True,
                "bbox": item["bbox"],
                "opacity": item["opacity"],
                "children": [],
            }
            if item["clipping"]:
                group_node["clipping"] = True
            if item["has_mask"]:
                group_node["has_mask"] = True
            stack[-1][0].append(group_node)
            stack.append((group_node["children"], group_node))
        elif divider == 3:
            if len(stack) > 1:
                children, closed_group = stack.pop()
                if closed_group is not None and closed_group["bbox"] is None:
                    closed_group["bbox"] = _union_bbox(children)
        else:
            depth = len(stack) - 1
            leaf_node: dict[str, Any] = {
                "name": item["name"],
                "depth": depth,
                "kind": "pixel",
                "visible": item["visible"],
                "is_group": False,
                "bbox": item["bbox"],
                "opacity": item["opacity"],
                "children": [],
            }
            if item["clipping"]:
                leaf_node["clipping"] = True
            if item["has_mask"]:
                leaf_node["has_mask"] = True
            stack[-1][0].append(leaf_node)

    while len(stack) > 1:
        children, closed_group = stack.pop()
        if closed_group is not None and closed_group["bbox"] is None:
            closed_group["bbox"] = _union_bbox(children)

    return _finalize_report(
        source=path.name,
        width=width,
        height=height,
        bit_depth=depth,
        color_mode=COLOR_MODES.get(color_mode, f"Unknown({color_mode})"),
        channels=channels,
        layers=root_layers,
        backend="builtin-psd-binary",
    )


def _finalize_report(
    *,
    source: str,
    width: int,
    height: int,
    bit_depth: int,
    color_mode: str,
    channels: int | None,
    layers: list[dict[str, Any]],
    backend: str,
) -> dict[str, Any]:
    flat: list[dict[str, Any]] = []

    def walk(items: list[dict[str, Any]]) -> None:
        for item in items:
            flat.append(item)
            walk(item["children"])

    walk(layers)
    names = [item["name"] for item in flat]
    duplicates = sorted({name for name in names if names.count(name) > 1})
    clipping_layers = [item["name"] for item in flat if item.get("clipping")]
    warnings = [
        "A PSD layer inventory does not prove that hidden overlap artwork exists.",
        "A PSD is not a Cubism project; rigging, meshes, deformers, physics, and export still require Cubism Editor.",
        "Do not commit third-party source PSDs until the creator license explicitly permits repository redistribution.",
    ]
    if not flat:
        warnings.append("No layer records found: PSD appears flattened and cannot be rigged without layer separation.")

    canvas: dict[str, Any] = {
        "width": width,
        "height": height,
        "mode": color_mode,
        "bit_depth": bit_depth,
    }
    if channels is not None:
        canvas["channels"] = channels

    return {
        "source": source,
        "inspector_backend": backend,
        "canvas": canvas,
        "layer_count": len(flat),
        "group_count": sum(1 for item in flat if item["is_group"]),
        "leaf_layer_count": sum(1 for item in flat if not item["is_group"]),
        "clipping_layer_count": len(clipping_layers),
        "duplicate_layer_names": duplicates,
        "layers": layers,
        "readiness": "INSPECTED_NOT_CUBISM_VALIDATED" if flat else "FLATTENED_NOT_RIGGABLE",
        "warnings": warnings,
    }


def inspect_psd(path: Path, backend: str = "auto") -> dict[str, Any]:
    if backend not in {"auto", "psd-tools", "binary"}:
        raise ValueError(f"Unsupported inspector backend: {backend}")

    if backend in {"auto", "psd-tools"}:
        try:
            from psd_tools import PSDImage  # type: ignore[import-not-found]
        except ImportError as exc:
            if backend == "psd-tools":
                raise RuntimeError(
                    "Missing optional dependency 'psd-tools'. Install with: pip install psd-tools"
                ) from exc
        else:
            psd = PSDImage.open(path)
            layers = [layer_record(layer) for layer in psd]
            mode_str = str(psd.color_mode)
            if "." in mode_str:
                mode_str = mode_str.split(".")[-1]
            return _finalize_report(
                source=path.name,
                width=int(psd.width),
                height=int(psd.height),
                bit_depth=int(getattr(psd, "depth", 8)),
                color_mode=mode_str,
                channels=int(getattr(psd, "channels", 4)),
                layers=layers,
                backend="psd-tools",
            )

    return parse_psd_binary(path)


def assess_ai_adaptation(report: dict[str, Any], manifest: dict[str, Any]) -> dict[str, Any]:
    """Compare an inspected PSD inventory against Ai's target layer specification."""
    declared_layers = {
        layer["id"]
        for group in manifest.get("groups", [])
        if isinstance(group, dict)
        for layer in group.get("layers", [])
        if isinstance(layer, dict) and isinstance(layer.get("id"), str)
    }

    leaves: list[dict[str, Any]] = []

    def walk(items: list[dict[str, Any]], group_path: tuple[str, ...] = ()) -> None:
        for item in items:
            if item.get("is_group"):
                walk(item.get("children", []), (*group_path, item["name"]))
            else:
                leaves.append({**item, "group_path": "/".join(group_path)})

    walk(report.get("layers", []))

    exact_matches = sorted({leaf["name"] for leaf in leaves if leaf["name"] in declared_layers})
    region_hits: dict[str, list[str]] = {region: [] for region in AI_REGION_PATTERNS}
    for leaf in leaves:
        haystack = f"{leaf.get('group_path', '')}/{leaf['name']}".lower()
        for region, patterns in AI_REGION_PATTERNS.items():
            if any(re.search(pattern, haystack) for pattern in patterns):
                region_hits[region].append(leaf["name"])

    covered_regions = sorted(region for region, hits in region_hits.items() if hits)
    missing_regions = sorted(region for region, hits in region_hits.items() if not hits and region != "effects")

    target_canvas = manifest.get("canvas", {})
    actual_canvas = report.get("canvas", {})
    canvas_notes: list[str] = []
    if actual_canvas.get("mode") != target_canvas.get("colorMode", "RGB"):
        canvas_notes.append(
            f"Color mode is {actual_canvas.get('mode')!r}; target requires {target_canvas.get('colorMode', 'RGB')!r}."
        )
    if actual_canvas.get("bit_depth") and actual_canvas.get("bit_depth") != target_canvas.get("bitDepth", 8):
        canvas_notes.append(
            f"Bit depth is {actual_canvas.get('bit_depth')}; target requires {target_canvas.get('bitDepth', 8)}-bit RGB."
        )
    if (
        actual_canvas.get("width") != target_canvas.get("width")
        or actual_canvas.get("height") != target_canvas.get("height")
    ):
        canvas_notes.append(
            f"Canvas is {actual_canvas.get('width')}x{actual_canvas.get('height')} px "
            f"(Ai target spec is {target_canvas.get('width')}x{target_canvas.get('height')} px)."
        )

    core_anatomy = {"face", "eyes_left", "eyes_right", "brows", "mouth", "front_hair", "back_hair", "neck_torso"}
    has_core_base = len(core_anatomy & set(covered_regions)) >= 6 and len(leaves) >= 15
    if not leaves:
        suitability = "UNSUITABLE_FLATTENED_SOURCE"
    elif len(exact_matches) >= 60 and not missing_regions:
        suitability = "DIRECT_AI_SPEC_CANDIDATE_NEEDS_VISUAL_OVERLAP_REVIEW"
    elif has_core_base:
        suitability = "DONOR_BASE_SUITABLE_FOR_PRIVATE_REPAINT_AND_OUTFIT_EXTENSION"
    else:
        suitability = "INSUFFICIENT_SEPARATION_NEW_OR_HEAVILY_SPLIT_PSD_RECOMMENDED"

    return {
        "suitability": suitability,
        "exact_manifest_layer_matches": len(exact_matches),
        "declared_manifest_layers": len(declared_layers),
        "covered_regions": covered_regions,
        "missing_required_regions": missing_regions,
        "region_layer_counts": {region: len(hits) for region, hits in region_hits.items()},
        "canvas_notes": canvas_notes,
        "mandatory_manual_gates": [
            "Inspect visual layer renders for hidden overlap coverage behind bangs, eyelids, jaw/neck, jacket, sleeves, and skirt.",
            "Repaint donor identity into Ai's approved crimson eyes, straight black hair with crimson highlights, choker, burgundy top, and black leather jacket.",
            "Verify creator license terms before committing or redistributing any donor or derivative files.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("psd", type=Path)
    parser.add_argument("--output", type=Path, help="Write JSON report; defaults to stdout.")
    parser.add_argument(
        "--backend",
        choices=("auto", "psd-tools", "binary"),
        default="auto",
        help="PSD parser backend (defaults to psd-tools if installed, else built-in binary parser).",
    )
    parser.add_argument(
        "--compare-manifest",
        type=Path,
        help="Optional path to artwork/layer_manifest.json for Ai adaptation assessment.",
    )
    args = parser.parse_args()
    if not args.psd.is_file():
        parser.error(f"PSD file not found: {args.psd}")
    try:
        report = inspect_psd(args.psd, backend=args.backend)
        if args.compare_manifest:
            manifest = json.loads(args.compare_manifest.read_text(encoding="utf-8"))
            report["ai_adaptation"] = assess_ai_adaptation(report, manifest)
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
