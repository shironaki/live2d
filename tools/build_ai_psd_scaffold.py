#!/usr/bin/env python3
"""Generate an editable 3000x5000 layered PSD scaffold from artwork/layer_manifest.json.

Creates all 12 groups and 92 named transparent layers in exact painter's draw
order, adds non-exporting centerline/safe-frame guides in 00_Guides/Centerline,
and can optionally place a scaled proportion guide from a local donor PSD into
00_Guides/PoseGuide when Pillow + psd-tools are installed.

Important: The output is an empty/guide authoring scaffold for painting in
Clip Studio Paint, Krita, or Photoshop — NOT finished production artwork.
"""
from __future__ import annotations

import argparse
import json
import struct
from pathlib import Path
from typing import Any


def _packbits_encode_row(row: bytes) -> bytes:
    out = bytearray()
    n = len(row)
    i = 0
    while i < n:
        run_end = i + 1
        while run_end < n and (run_end - i) < 128 and row[run_end] == row[i]:
            run_end += 1
        run_len = run_end - i
        if run_len >= 3:
            out.append((257 - run_len) & 0xFF)
            out.append(row[i])
            i = run_end
            continue
        lit_start = i
        while i < n and (i - lit_start) < 128:
            if i + 2 < n and row[i] == row[i + 1] == row[i + 2]:
                break
            i += 1
        lit_len = i - lit_start
        out.append(lit_len - 1)
        out.extend(row[lit_start:i])
    return bytes(out)


def _encode_channel_rle(plane: bytes, width: int, height: int) -> bytes:
    if width <= 0 or height <= 0:
        return struct.pack(">H", 0)
    rows = [_packbits_encode_row(plane[y * width : (y + 1) * width]) for y in range(height)]
    counts = b"".join(struct.pack(">H", len(r)) for r in rows)
    return struct.pack(">H", 1) + counts + b"".join(rows)


def _pascal_padded(name: str) -> bytes:
    ascii_bytes = name.encode("ascii", errors="replace")[:255]
    raw = bytes([len(ascii_bytes)]) + ascii_bytes
    pad = ((len(raw) + 3) & ~3) - len(raw)
    return raw + (b"\x00" * pad)


def _tagged_block(key: bytes, payload: bytes) -> bytes:
    padded = payload + (b"\x00" if len(payload) % 2 else b"")
    return b"8BIM" + key + struct.pack(">I", len(payload)) + padded


def _luni_block(name: str) -> bytes:
    u16 = name.encode("utf-16-be")
    return _tagged_block(b"luni", struct.pack(">I", len(u16) // 2) + u16)


def _lsct_block(divider_type: int, blend_key: bytes | None = None) -> bytes:
    if blend_key is not None:
        payload = struct.pack(">I4s4s", divider_type, b"8BIM", blend_key)
    else:
        payload = struct.pack(">I", divider_type)
    return _tagged_block(b"lsct", payload)


def _make_centerline_layer_planes(width: int, height: int) -> tuple[tuple[int, int, int, int], dict[int, bytes]]:
    """Build a crisp 1px cyan centerline + safe margin box inside a compact bounding box."""
    margin_x = 120
    margin_y = 120
    left, top, right, bottom = margin_x, margin_y, width - margin_x, height - margin_y
    bw = right - left
    bh = bottom - top

    r_plane = bytearray(bw * bh)
    g_plane = bytearray(bw * bh)
    b_plane = bytearray(bw * bh)
    a_plane = bytearray(bw * bh)

    cx = (width // 2) - left
    for y in range(bh):
        idx = y * bw + cx
        r_plane[idx] = 0
        g_plane[idx] = 170
        b_plane[idx] = 230
        a_plane[idx] = 180

    # Top and bottom safe margin ticks
    for x in range(bw):
        for y in (0, bh - 1):
            idx = y * bw + x
            r_plane[idx] = 120
            g_plane[idx] = 150
            b_plane[idx] = 210
            a_plane[idx] = 140
    for y in range(bh):
        for x in (0, bw - 1):
            idx = y * bw + x
            r_plane[idx] = 120
            g_plane[idx] = 150
            b_plane[idx] = 210
            a_plane[idx] = 140

    return (left, top, right, bottom), {
        -1: bytes(a_plane),
        0: bytes(r_plane),
        1: bytes(g_plane),
        2: bytes(b_plane),
    }


def _make_donor_pose_guide_planes(
    donor_psd_path: Path,
    canvas_width: int,
    canvas_height: int,
) -> tuple[tuple[int, int, int, int], dict[int, bytes]]:
    """Render selected A-pose mannequin lineart from Alta Frost PSD scaled into 00_Guides/PoseGuide."""
    try:
        from PIL import Image  # type: ignore[import-not-found]
        from psd_tools import PSDImage  # type: ignore[import-not-found]
    except ImportError as exc:
        raise RuntimeError(
            "Rendering --donor-guide requires optional 'psd-tools' and 'Pillow' packages."
        ) from exc

    psd = PSDImage.open(donor_psd_path)
    by_name: dict[str, Any] = {}
    for top in psd:
        if top.is_group():
            for ch in top:
                by_name[f"{top.name}/{ch.name}"] = ch
        else:
            by_name[top.name] = top

    selected_keys = [
        "Legs/leg right feminine", "Legs/leg left feminine",
        "Arms/arm right", "Arms/arm left",
        "Bodies/body - feminine",
        "Breasts/medium",
        "neck",
        "Ears/ear right", "Ears/ear left",
        "Heads/head",
        "nose", "iris right", "iris left",
        "Eyes/eyeline right", "Eyes/eyeline left",
        "Eyes/eyeline right bottom", "Eyes/eyeline left bottom",
        "Eyebrows/eyebrow right", "Eyebrows/eyebrow left",
        "mouth bottom lip", "mouth top lip",
    ]
    composite = Image.new("RGBA", (psd.width, psd.height), (0, 0, 0, 0))
    for key in selected_keys:
        lyr = by_name.get(key)
        if lyr is None:
            continue
        im = lyr.topil()
        if im is not None and lyr.bbox and lyr.bbox[2] > lyr.bbox[0] and lyr.bbox[3] > lyr.bbox[1]:
            composite.alpha_composite(im.convert("RGBA"), (lyr.bbox[0], lyr.bbox[1]))

    nonzero = composite.getbbox()
    if nonzero is None:
        raise ValueError(f"Donor PSD {donor_psd_path.name} produced an empty guide composite")
    cropped = composite.crop(nonzero)

    # Fit inside 84% of target height (leaving room for head crown + platform boots)
    target_h = int(canvas_height * 0.84)
    scale = target_h / cropped.height
    target_w = max(1, int(round(cropped.width * scale)))
    resized = cropped.resize((target_w, target_h), Image.Resampling.BILINEAR)

    dest_left = (canvas_width - target_w) // 2
    dest_top = int(canvas_height * 0.07)
    dest_right = dest_left + target_w
    dest_bottom = dest_top + target_h

    r_im, g_im, b_im, a_im = resized.split()
    return (dest_left, dest_top, dest_right, dest_bottom), {
        -1: a_im.tobytes(),
        0: r_im.tobytes(),
        1: g_im.tobytes(),
        2: b_im.tobytes(),
    }


def build_psd_scaffold_bytes(
    manifest: dict[str, Any],
    *,
    include_centerline_guide: bool = True,
    donor_psd_path: Path | None = None,
) -> bytes:
    canvas = manifest["canvas"]
    width = int(canvas["width"])
    height = int(canvas["height"])

    guide_layers: dict[str, tuple[tuple[int, int, int, int], dict[int, bytes], int]] = {}
    if include_centerline_guide:
        bbox, planes = _make_centerline_layer_planes(width, height)
        guide_layers["Centerline"] = (bbox, planes, 160)
    if donor_psd_path is not None:
        bbox, planes = _make_donor_pose_guide_planes(donor_psd_path, width, height)
        guide_layers["PoseGuide"] = (bbox, planes, 95)

    layer_records: list[bytes] = []
    channel_blobs: list[bytes] = []
    channel_order = (-1, 0, 1, 2)

    def emit_record(
        name: str,
        *,
        visible: bool = True,
        opacity: int = 255,
        blend_key: bytes = b"norm",
        bbox: tuple[int, int, int, int] = (0, 0, 0, 0),
        planes: dict[int, bytes] | None = None,
        divider_type: int | None = None,
        section_blend: bytes | None = None,
    ) -> None:
        left, top, right, bottom = bbox
        bw = max(0, right - left)
        bh = max(0, bottom - top)

        encoded_channels: list[tuple[int, bytes]] = []
        for cid in channel_order:
            if bw > 0 and bh > 0 and planes is not None:
                blob = _encode_channel_rle(planes[cid], bw, bh)
            else:
                blob = struct.pack(">H", 0)
            encoded_channels.append((cid, blob))

        extra_parts = [
            struct.pack(">I", 0),
            struct.pack(">I", 0),
            _pascal_padded(name),
            _luni_block(name),
        ]
        if divider_type is not None:
            extra_parts.append(_lsct_block(divider_type, blend_key=section_blend))
        extra = b"".join(extra_parts)

        flags = 0 if visible else 0x02
        chan_header = b"".join(struct.pack(">hI", cid, len(blob)) for cid, blob in encoded_channels)
        record = (
            struct.pack(">iiiiH", top, left, bottom, right, len(encoded_channels))
            + chan_header
            + struct.pack(">4s4sBBBBI", b"8BIM", blend_key, opacity, 0, flags, 0, len(extra))
            + extra
        )
        layer_records.append(record)
        for _cid, blob in encoded_channels:
            channel_blobs.append(blob)

    for group in manifest["groups"]:
        group_visible = bool(group.get("export", True))
        emit_record("</Layer group>", visible=True, divider_type=3)
        for layer in group["layers"]:
            lid = layer["id"]
            if lid in guide_layers:
                gbbox, gplanes, gopacity = guide_layers[lid]
                emit_record(lid, visible=True, opacity=gopacity, bbox=gbbox, planes=gplanes)
            else:
                emit_record(lid, visible=True, opacity=255)
        emit_record(
            group["id"],
            visible=group_visible,
            opacity=255,
            blend_key=b"pass",
            divider_type=1,
            section_blend=b"pass",
        )

    header = struct.pack(">4sH6sHIIHH", b"8BPS", 1, b"\x00" * 6, 4, height, width, 8, 3)
    color_mode_section = struct.pack(">I", 0)
    image_resources_section = struct.pack(">I", 0)

    layer_info_body = (
        struct.pack(">h", -len(layer_records))
        + b"".join(layer_records)
        + b"".join(channel_blobs)
    )
    if len(layer_info_body) % 2:
        layer_info_body += b"\x00"
    layer_info = struct.pack(">I", len(layer_info_body)) + layer_info_body
    global_mask = struct.pack(">I", 0)
    lm_body = layer_info + global_mask
    layer_and_mask_section = struct.pack(">I", len(lm_body)) + lm_body

    # Merged transparent RGBA composite encoded with PackBits RLE
    zero_row_rle = _packbits_encode_row(b"\x00" * width)
    row_count_entry = struct.pack(">H", len(zero_row_rle))
    total_rows = 4 * height
    merged_image_data = (
        struct.pack(">H", 1)
        + (row_count_entry * total_rows)
        + (zero_row_rle * total_rows)
    )

    return (
        header
        + color_mode_section
        + image_resources_section
        + layer_and_mask_section
        + merged_image_data
    )


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--manifest",
        type=Path,
        default=root / "artwork/layer_manifest.json",
        help="Path to artwork/layer_manifest.json",
    )
    parser.add_argument(
        "--output",
        type=Path,
        required=True,
        help="Destination path for the generated editable PSD scaffold.",
    )
    parser.add_argument(
        "--donor-guide",
        type=Path,
        help="Optional donor PSD to rasterize as a scaled mannequin reference inside 00_Guides/PoseGuide.",
    )
    parser.add_argument(
        "--no-centerline",
        action="store_true",
        help="Omit automatic centerline and safe-margin guides in 00_Guides/Centerline.",
    )
    args = parser.parse_args()

    manifest = json.loads(args.manifest.read_text(encoding="utf-8"))
    psd_bytes = build_psd_scaffold_bytes(
        manifest,
        include_centerline_guide=not args.no_centerline,
        donor_psd_path=args.donor_guide,
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_bytes(psd_bytes)
    print(
        f"Wrote Ai PSD scaffold: {args.output} "
        f"({manifest['canvas']['width']}x{manifest['canvas']['height']} px, "
        f"{len(manifest['groups'])} groups, "
        f"{sum(len(g['layers']) for g in manifest['groups'])} layers, "
        f"{len(psd_bytes)} bytes)."
    )
    print("Note: This is an authoring scaffold, not painted production artwork.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
