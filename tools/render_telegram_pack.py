#!/usr/bin/env python3
"""
Batch-renders Ai's 11 expression portraits (PNG) and 6 motion reaction clips (GIF)
for Telegram Bot API delivery (Gate E) using the 92-layer rig bundle and exact
parameter trajectories produced by `@ai-living-character/runtime-core`.
"""
from __future__ import annotations

import argparse
import json
import math
import subprocess
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]

HEAD_GROUPS = {
    "03_Face",
    "04_Eyes_L",
    "05_Eyes_R",
    "06_Brows",
    "07_Mouth",
    "08_FrontHair",
}

BODY_SWAY_GROUPS = {
    "02_Body",
    "09_Outfit",
    "10_LowerBody",
}


def sample_runtime_trajectories() -> dict[str, Any]:
    """Query @ai-living-character/runtime-core in Node for exact expression & motion frames."""
    node_script = """
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createCharacterRuntime } from "./runtime-core/src/index.js";

const root = process.cwd();
const read = (p) => JSON.parse(readFileSync(resolve(root, p), "utf8"));
const contract = read("model/input_contract.json");
const parameterDefinitions = read("model/parameters.json").parameters;
const rigSpec = read("model/rig_spec.json");
const motionsIndex = read("model/motions.json").clips;
const expressionsIndex = read("model/expressions.json").expressions;

const motions = Object.fromEntries(motionsIndex.map(({ id, file }) => [id, read(`model/${file}`)]));
const expressions = Object.fromEntries(expressionsIndex.map(({ name, file }) => [name, read(`model/${file}`)]));

// 1. Sample settled frame for each of the 11 expressions
const expressionFrames = {};
for (const { name } of expressionsIndex) {
  const rt = createCharacterRuntime({
    contract,
    parameterDefinitions,
    motions,
    expressions,
    autoBlink: false,
    physicsGroups: rigSpec.physicsGroups,
  });
  rt.setExpression(name, { fadeMs: 0 });
  // Step a few ticks so secondary physics settles cleanly
  let frame = rt.update({}, 16);
  for (let i = 0; i < 12; i += 1) frame = rt.update({}, 33);
  expressionFrames[name] = frame;
}

// 2. Sample 15fps trajectories for each of the 6 motions paired with natural expressions
const MOTION_EXPR = {
  idle: "neutral",
  greeting: "smile",
  blink: "neutral",
  curious: "curious",
  laugh: "laugh",
  farewell: "shy",
};

const motionClips = {};
const dtMs = 1000 / 15;
for (const { id, kind } of motionsIndex) {
  const clip = motions[id];
  const durationMs = Math.min(3200, Math.max(1000, clip.durationMs || 2000));
  const steps = Math.max(12, Math.round(durationMs / dtMs));
  const rt = createCharacterRuntime({
    contract,
    parameterDefinitions,
    motions,
    expressions,
    autoBlink: false,
    physicsGroups: rigSpec.physicsGroups,
  });
  rt.setExpression(MOTION_EXPR[id] || "neutral", { fadeMs: 0 });
  if (kind === "loop") {
    rt.setIdleMotion(id);
  } else {
    rt.playMotion(id, { restart: true });
  }
  const frames = [];
  for (let s = 0; s < steps; s += 1) {
    frames.push(rt.update({}, dtMs));
  }
  motionClips[id] = {
    durationSeconds: Number(((steps * dtMs) / 1000).toFixed(2)),
    fps: 15,
    expression: MOTION_EXPR[id] || "neutral",
    frames,
  };
}

console.log(JSON.stringify({ expressionFrames, motionClips }));
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", node_script],
        cwd=str(ROOT),
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(proc.stdout)


def make_studio_backdrop(width: int, height: int) -> Image.Image:
    yy, xx = np.mgrid[0:height, 0:width].astype(np.float32)
    nx = (xx - width * 0.5) / (width * 0.65)
    ny = (yy - height * 0.38) / (height * 0.65)
    g = np.clip(1.0 - np.sqrt(nx * nx + ny * ny), 0.0, 1.0) ** 1.6
    arr = np.zeros((height, width, 4), dtype=np.uint8)
    arr[:, :, 0] = np.round(13 + 18 * g).astype(np.uint8)
    arr[:, :, 1] = np.round(9 + 6 * g).astype(np.uint8)
    arr[:, :, 2] = np.round(19 + 14 * g).astype(np.uint8)
    arr[:, :, 3] = 255
    return Image.fromarray(arr, "RGBA")


def render_rig_frame(
    layers: list[dict[str, Any]],
    pivots: dict[str, list[float]],
    frame: dict[str, float],
    time_sec: float,
    out_w: int,
    out_h: int,
    cam_cx: float = 540.0,
    cam_cy: float = 355.0,
    cam_scale: float = 2.05,
) -> Image.Image:
    stage = make_studio_backdrop(out_w, out_h)

    breath_y = -(frame.get("ParamBreath", 0.0)) * 2.2
    body_yaw_x = frame.get("ParamBodyAngleX", 0.0) * 0.35
    head_yaw_x = frame.get("ParamAngleX", 0.0) * 0.24
    head_pitch_y = -(frame.get("ParamAngleY", 0.0)) * 0.20
    head_roll_deg = -(frame.get("ParamAngleZ", 0.0) * 0.28 + frame.get("ParamBodyAngleZ", 0.0) * 0.14)

    eye_l_open = frame.get("ParamEyeLOpen", 1.0)
    eye_r_open = frame.get("ParamEyeROpen", 1.0)
    gaze_x = frame.get("ParamEyeBallX", 0.0)
    gaze_y = frame.get("ParamEyeBallY", 0.0)
    mouth_open = frame.get("ParamMouthOpenY", 0.0)
    mouth_form = frame.get("ParamMouthForm", 0.0)
    cheek = frame.get("ParamCheek", 0.0)
    hair_front = frame.get("ParamHairFront", 0.0)
    hair_side_l = frame.get("ParamHairSideL", 0.0)
    hair_side_r = frame.get("ParamHairSideR", 0.0)
    jacket_sway = frame.get("ParamJacket", 0.0)

    # Render head groups onto a dedicated sub-canvas so head rotation is crisp & artifact-free
    work_w, work_h = 1080, 1800
    body_canvas = Image.new("RGBA", (work_w, work_h), (0, 0, 0, 0))
    head_canvas = Image.new("RGBA", (work_w, work_h), (0, 0, 0, 0))
    fx_canvas = Image.new("RGBA", (work_w, work_h), (0, 0, 0, 0))

    for layer in layers:
        lid = layer["id"]
        group = layer["group"]
        if group == "00_Guides":
            continue

        dx = 0.0
        dy = 0.0
        alpha_mul = 1.0

        if group == "11_Effects":
            if lid == "Effect_RedGlow":
                alpha_mul = 0.25
            dy += math.sin(time_sec * 2.1 + layer["x"] * 0.02) * 3.0
            dx += math.cos(time_sec * 1.6 + layer["y"] * 0.01) * 2.0
        elif group == "01_BackHair":
            dx += head_yaw_x * 0.45 + (
                hair_side_l * 5.0
                if "Left" in lid
                else hair_side_r * 5.0
                if "Right" in lid
                else (hair_side_l + hair_side_r) * 2.2
            )
            dy += breath_y * 0.6
        elif group in BODY_SWAY_GROUPS:
            is_lower = group == "10_LowerBody" or any(k in lid for k in ("Leg", "Foot", "Body_LowerBody"))
            if not is_lower:
                dx += body_yaw_x
                dy += breath_y
            elif lid.startswith("Lower_Skirt") or lid == "Lower_Chain":
                dx += jacket_sway * 2.4
                dy += breath_y * 0.35
            if lid.startswith("Jacket_") or lid.startswith("Sleeve_"):
                dx += jacket_sway * 3.2
                dy += breath_y * 0.25

        if group in ("04_Eyes_L", "05_Eyes_R"):
            open_v = eye_l_open if group == "04_Eyes_L" else eye_r_open
            closed = 1.0 - max(0.0, min(1.0, open_v))
            if lid.endswith("_Iris") or lid.endswith("_Pupil"):
                dx += gaze_x * 4.0
                dy += -gaze_y * 2.2
            elif "_Highlight_" in lid:
                dx += gaze_x * 3.2
                dy += -gaze_y * 1.8
                alpha_mul = max(0.0, 1.0 - closed * 1.35)
            elif lid.endswith("_Lid_Upper"):
                dy += closed * 13.0
            elif lid.endswith("_Lashes_Upper"):
                dy += closed * 13.6
            elif lid.endswith("_Lid_Lower") or lid.endswith("_Lashes_Lower"):
                dy += -closed * 2.0
        elif group == "06_Brows":
            brow_val = frame.get("ParamBrowLY", 0.0) if lid == "Brow_L" else frame.get("ParamBrowRY", 0.0)
            dy += -brow_val * 5.2
        elif group == "07_Mouth":
            if lid == "Mouth_UpperLip":
                dy += -mouth_open * 4.5
            elif lid == "Mouth_LowerLip":
                dy += mouth_open * 7.2
            elif lid in ("Mouth_Corner_L", "Mouth_Corner_R"):
                dy += -mouth_form * 2.5 + mouth_open * 1.8
            elif lid == "Mouth_Tongue":
                dy += mouth_open * 2.0
        elif group == "03_Face" and lid.startswith("Face_Blush_"):
            alpha_mul = min(1.0, 0.72 + max(0.0, cheek) * 0.5)
        elif group == "08_FrontHair":
            if lid.startswith("Bangs_"):
                dx += hair_front * 3.4
            elif "Left" in lid:
                dx += hair_side_l * 5.2
            elif "Right" in lid:
                dx += hair_side_r * 5.2

        img: Image.Image = layer["image"]
        if alpha_mul < 0.995:
            if alpha_mul <= 0.01:
                continue
            r, g, b, a = img.split()
            a = a.point(lambda p, m=alpha_mul: int(p * m))
            img = Image.merge("RGBA", (r, g, b, a))

        px = int(round(layer["x"] + dx))
        py = int(round(layer["y"] + dy))

        target = (
            head_canvas
            if group in HEAD_GROUPS
            else fx_canvas
            if group == "11_Effects"
            else body_canvas
        )
        target.alpha_composite(img, (px, py))

    # Rotate & translate head around neck/head pivot
    hx, hy = pivots["head"]
    if abs(head_roll_deg) > 0.05:
        head_rot = head_canvas.rotate(
            head_roll_deg,
            resample=Image.Resampling.BICUBIC,
            center=(hx, hy),
        )
    else:
        head_rot = head_canvas

    shift_x = int(round(body_yaw_x + head_yaw_x))
    shift_y = int(round(breath_y + head_pitch_y))
    body_canvas.alpha_composite(head_rot, (shift_x, shift_y))
    body_canvas.alpha_composite(fx_canvas, (0, 0))

    # Crop/project camera into output frame
    crop_w = out_w / cam_scale
    crop_h = out_h / cam_scale
    left = cam_cx - crop_w / 2.0
    top = cam_cy - crop_h / 2.0
    projected = body_canvas.transform(
        (out_w, out_h),
        Image.Transform.EXTENT,
        (left, top, left + crop_w, top + crop_h),
        resample=Image.Resampling.BICUBIC,
    )
    stage.alpha_composite(projected, (0, 0))
    return stage.convert("RGB")


def build_telegram_pack(bundle_path: Path, out_dir: Path) -> dict[str, Any]:
    bundle = json.loads(bundle_path.read_text(encoding="utf-8"))
    assets_dir = bundle_path.parent
    layers = []
    for item in bundle["layers"]:
        img = Image.open(assets_dir / item["file"]).convert("RGBA")
        layers.append({**item, "image": img})

    trajectories = sample_runtime_trajectories()
    expr_dir = out_dir / "expressions"
    mot_dir = out_dir / "motions"
    expr_dir.mkdir(parents=True, exist_ok=True)
    mot_dir.mkdir(parents=True, exist_ok=True)

    manifest: dict[str, Any] = {
        "schemaVersion": 1,
        "character": "Ai",
        "generator": "tools/render_telegram_pack.py",
        "runtimeVersion": "0.6.0",
        "expressions": {},
        "motions": {},
    }

    # 1. Render 11 expression portraits (720x900 PNG)
    pw, ph = 720, 900
    for name, frame in trajectories["expressionFrames"].items():
        rgb = render_rig_frame(
            layers,
            bundle["pivots"],
            frame,
            time_sec=0.0,
            out_w=pw,
            out_h=ph,
            cam_cx=540.0,
            cam_cy=335.0,
            cam_scale=1.95 * (pw / 720.0),
        )
        out_file = expr_dir / f"{name}.png"
        rgb.save(out_file, format="PNG", optimize=True)
        manifest["expressions"][name] = {
            "file": f"expressions/{name}.png",
            "mediaType": "photo",
            "width": pw,
            "height": ph,
            "sizeBytes": out_file.stat().st_size,
        }

    # 2. Render 6 motion reaction animations (400x500 GIF @ 15fps)
    gw, gh = 400, 500
    for motion_id, clip_info in trajectories["motionClips"].items():
        frames_rgb: list[Image.Image] = []
        fps = clip_info["fps"]
        for idx, frame in enumerate(clip_info["frames"]):
            rgb = render_rig_frame(
                layers,
                bundle["pivots"],
                frame,
                time_sec=idx / fps,
                out_w=gw,
                out_h=gh,
                cam_cx=540.0,
                cam_cy=340.0,
                cam_scale=1.95 * (gw / 720.0),
            )
            frames_rgb.append(rgb.quantize(colors=128, method=Image.Quantize.MEDIANCUT))

        out_gif = mot_dir / f"{motion_id}.gif"
        frame_ms = int(round(1000 / fps))
        frames_rgb[0].save(
            out_gif,
            format="GIF",
            save_all=True,
            append_images=frames_rgb[1:],
            duration=frame_ms,
            loop=0,
            optimize=True,
        )
        manifest["motions"][motion_id] = {
            "file": f"motions/{motion_id}.gif",
            "mediaType": "animation",
            "width": gw,
            "height": gh,
            "durationSeconds": clip_info["durationSeconds"],
            "fps": fps,
            "frameCount": len(frames_rgb),
            "fallbackExpression": clip_info["expression"],
            "sizeBytes": out_gif.stat().st_size,
        }

    manifest_path = out_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bundle",
        type=Path,
        default=ROOT / "preview/assets/rig_bundle.json",
        help="Path to exported 92-layer rig_bundle.json",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=ROOT / "artwork/renders/telegram",
        help="Output directory for rendered Telegram portraits and animations",
    )
    args = parser.parse_args()
    manifest = build_telegram_pack(args.bundle, args.out_dir)
    print(
        f"Rendered {len(manifest['expressions'])} expression PNGs and "
        f"{len(manifest['motions'])} motion GIFs to {args.out_dir}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
