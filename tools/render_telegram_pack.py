#!/usr/bin/env python3
"""
Batch-renders Ai's 11 expression portraits (PNG) and 6 motion reaction clips (GIF)
for Telegram Bot API delivery (Gate E) using the HiDPI 92-layer rig bundle,
stencil-clipped anime eyes/mouth, and exact parameter trajectories produced by
`@ai-living-character/runtime-core`.
"""
from __future__ import annotations

import argparse
import json
import math
import subprocess
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw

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


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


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
  let frame = rt.update({}, 16);
  for (let i = 0; i < 12; i += 1) frame = rt.update({}, 33);
  expressionFrames[name] = frame;
}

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
    ny = (yy - height * 0.36) / (height * 0.65)
    g = np.clip(1.0 - np.sqrt(nx * nx + ny * ny), 0.0, 1.0) ** 1.55
    arr = np.zeros((height, width, 4), dtype=np.uint8)
    arr[:, :, 0] = np.round(11 + 25 * g).astype(np.uint8)
    arr[:, :, 1] = np.round(7 + 9 * g).astype(np.uint8)
    arr[:, :, 2] = np.round(17 + 20 * g).astype(np.uint8)
    arr[:, :, 3] = 255
    return Image.fromarray(arr, "RGBA")


def _scale_alpha(im: Image.Image, alpha_mul: float) -> Image.Image:
    if alpha_mul >= 0.995:
        return im
    if alpha_mul <= 0.01:
        return Image.new("RGBA", im.size, (0, 0, 0, 0))
    arr = np.asarray(im).copy()
    arr[:, :, 3] = np.round(arr[:, :, 3].astype(np.float32) * alpha_mul).astype(np.uint8)
    return Image.fromarray(arr, "RGBA")


def _paste_master(canvas: Image.Image, src_master_im: Image.Image, mx: float, my: float, alpha_mul: float = 1.0) -> None:
    im = _scale_alpha(src_master_im, alpha_mul)
    canvas.alpha_composite(im, (int(round(mx)), int(round(my))))


def _render_clipped_eye_master(
    head_canvas: Image.Image,
    layer_by_id: dict[str, dict[str, Any]],
    prefix: str,
    is_left: bool,
    open_raw: float,
    smile_raw: float,
    gaze_x: float,
    gaze_y: float,
    parallax_mx: float,
    parallax_my: float,
) -> None:
    sc = layer_by_id.get(f"{prefix}_Sclera")
    ir = layer_by_id.get(f"{prefix}_Iris")
    pu = layer_by_id.get(f"{prefix}_Pupil")
    hl1 = layer_by_id.get(f"{prefix}_Highlight_Main")
    hl2 = layer_by_id.get(f"{prefix}_Highlight_Secondary")
    lash_up = layer_by_id.get(f"{prefix}_Lashes_Upper")
    lash_lo = layer_by_id.get(f"{prefix}_Lashes_Lower")
    if sc is None:
        return

    open_v = clamp(open_raw, 0.0, 1.08)
    smile = clamp(smile_raw, 0.0, 1.0)
    closed_t = 1.0 - min(1.0, open_v)

    # Master coordinates (2.0x logical)
    sc_mx = sc["x"] * 2.0
    sc_my = sc["y"] * 2.0
    sc_mw = max(2, int(round(sc["w"] * 2.0)))
    sc_mh = max(2, int(round(sc["h"] * 2.0)))

    ox = int(round(sc_mx - 64))
    oy = int(round(sc_my - 64))
    bw, bh = 280, 180
    eye_buf = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))

    def upper_drop_at_mx(xm: float) -> float:
        u = clamp((xm - sc_mx) / max(1.0, float(sc_mw)), 0.0, 1.0)
        arch = math.sin(math.pi * u) ** 0.76
        return closed_t * (sc_mh * 0.80) * (0.12 + 0.88 * arch) - smile * (2.5 - 1.7 * arch)

    def lower_lift_at_mx(xm: float) -> float:
        u = clamp((xm - sc_mx) / max(1.0, float(sc_mw)), 0.0, 1.0)
        arch = math.sin(math.pi * u) ** 0.82
        return closed_t * (sc_mh * 0.14) * arch + smile * (sc_mh * 0.32) * arch

    if open_v > 0.045:
        # 1. Column-warped Sclera aperture stencil (pinned inner & outer corners!)
        sc_im = sc["master_image"]
        sc_cols = 24
        for c in range(sc_cols):
            sx0 = int(round((c / sc_cols) * sc_mw))
            sx1 = int(round(((c + 1) / sc_cols) * sc_mw))
            if sx1 <= sx0:
                continue
            u_mid = (c + 0.5) / sc_cols
            x_mid = sc_mx + (sx0 + sx1) * 0.5
            corner_pinch = (1.0 - (math.sin(math.pi * u_mid) ** 1.8)) * (closed_t * 14.4 + smile * 5.6)
            top_drop = upper_drop_at_mx(x_mid) + corner_pinch
            bot_lift = lower_lift_at_mx(x_mid) + corner_pinch * 0.45
            dh = int(round(sc_mh - top_drop - bot_lift))
            if dh >= 1:
                col_im = sc_im.crop((sx0, 0, sx1, sc_mh)).resize((sx1 - sx0, dh), Image.Resampling.LANCZOS)
                eye_buf.alpha_composite(
                    col_im,
                    (int(round(sc_mx + sx0)) - ox, int(round(sc_my + top_drop)) - oy),
                )

        stencil_a = np.asarray(eye_buf)[:, :, 3].astype(np.float32) / 255.0

        # 2. Composite iris + pupil + highlights onto an inner buffer and mask strictly by stencil_a!
        inner = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
        gx = gaze_x * 10.4
        gy = -gaze_y * 5.2 + closed_t * 4.0 - smile * 1.8

        if ir is not None:
            inner.alpha_composite(
                ir["master_image"],
                (int(round(ir["x"] * 2.0 + gx)) - ox, int(round(ir["y"] * 2.0 + gy)) - oy),
            )
        if pu is not None:
            inner.alpha_composite(
                pu["master_image"],
                (int(round(pu["x"] * 2.0 + gx)) - ox, int(round(pu["y"] * 2.0 + gy)) - oy),
            )
        hl_alpha = clamp((open_v - 0.12) / 0.35, 0.0, 1.0)
        if hl_alpha > 0.01:
            if hl2 is not None:
                inner.alpha_composite(
                    _scale_alpha(hl2["master_image"], hl_alpha),
                    (int(round(hl2["x"] * 2.0 + gx * 0.82)) - ox, int(round(hl2["y"] * 2.0 + gy * 0.82)) - oy),
                )
            if hl1 is not None:
                inner.alpha_composite(
                    _scale_alpha(hl1["master_image"], hl_alpha),
                    (int(round(hl1["x"] * 2.0 + gx * 0.72)) - ox, int(round(hl1["y"] * 2.0 + gy * 0.72)) - oy),
                )

        in_arr = np.asarray(inner).copy()
        in_arr[:, :, 3] = np.round(in_arr[:, :, 3].astype(np.float32) * stencil_a).astype(np.uint8)
        eye_buf.alpha_composite(Image.fromarray(in_arr, "RGBA"), (0, 0))

    # 3. Column-warped Lower & Upper Eyelashes riding the EXACT same pinned-canthus curve (never crosses iris!)
    if lash_lo is not None and open_v > 0.08:
        lo_im = _scale_alpha(lash_lo["master_image"], clamp(open_v * 1.15, 0.0, 1.0))
        lo_w, lo_h = lo_im.size
        lo_mx = lash_lo["x"] * 2.0
        lo_my = lash_lo["y"] * 2.0
        lo_cols = 16
        for c in range(lo_cols):
            sx0 = int(round((c / lo_cols) * lo_w))
            sx1 = int(round(((c + 1) / lo_cols) * lo_w))
            if sx1 <= sx0:
                continue
            x_mid = lo_mx + (sx0 + sx1) * 0.5
            col_im = lo_im.crop((sx0, 0, sx1, lo_h))
            eye_buf.alpha_composite(
                col_im,
                (int(round(lo_mx + sx0)) - ox, int(round(lo_my - lower_lift_at_mx(x_mid))) - oy),
            )

    if lash_up is not None:
        lu_im = lash_up["master_image"]
        lw, lh = lu_im.size
        lu_mx = lash_up["x"] * 2.0
        lu_my = lash_up["y"] * 2.0
        squash_h = max(4, int(round(lh * (1.0 - closed_t * 0.18))))
        pad_y = (lh - squash_h) * 0.65
        up_cols = 26
        for c in range(up_cols):
            sx0 = int(round((c / up_cols) * lw))
            sx1 = int(round(((c + 1) / up_cols) * lw))
            if sx1 <= sx0:
                continue
            x_mid = lu_mx + (sx0 + sx1) * 0.5
            dy_col = upper_drop_at_mx(x_mid)
            col_im = lu_im.crop((sx0, 0, sx1, lh)).resize((sx1 - sx0, squash_h), Image.Resampling.LANCZOS)
            eye_buf.alpha_composite(
                col_im,
                (int(round(lu_mx + sx0)) - ox, int(round(lu_my + pad_y + dy_col)) - oy),
            )

    head_canvas.alpha_composite(
        eye_buf,
        (int(round(ox + parallax_mx)), int(round(oy + parallax_my))),
    )


def _render_clipped_mouth_master(
    head_canvas: Image.Image,
    mouth_mx: float,
    mouth_my: float,
    open_raw: float,
    form_raw: float,
    parallax_mx: float,
    parallax_my: float,
) -> None:
    open_v = clamp(open_raw, 0.0, 1.0)
    form = clamp(form_raw, -1.0, 1.0)

    ss = 2
    bw, bh = 180, 140
    sw, sh = bw * ss, bh * ss
    cx, cy = sw // 2, sh // 2
    ox = int(round(mouth_mx - bw // 2))
    oy = int(round(mouth_my - bh // 2))

    im = Image.new("RGBA", (sw, sh), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)

    half_w = (29.6 + form * 5.6 + open_v * 3.2) * ss
    corner_lift = (-form * 4.7 - 1.5) * ss
    mid_dip = (2.3 + form * 1.7) * ss

    if open_v > 0.035:
        open_h = (2.8 + open_v * 37.0) * ss
        top_y = cy - open_v * 7.6 * ss
        bot_y = top_y + open_h

        # Polygon sampling of smooth organic open mouth shape
        pts = []
        for i in range(25):
            t = i / 24.0
            x = (cx - half_w) * (1 - t) + (cx + half_w) * t
            # Quadratic upper arch
            u = 2.0 * t - 1.0
            y = (cy + corner_lift * 0.65) * (u * u) + (top_y - 2.4 * ss) * (1.0 - u * u)
            pts.append((x, y))
        for i in range(25):
            t = i / 24.0
            x = (cx + half_w) * (1 - t) + (cx - half_w) * t
            u = 2.0 * t - 1.0
            y = (cy + corner_lift * 0.65) * (u * u) + (bot_y + 2.0 * ss) * (1.0 - (u * u) ** 1.35)
            pts.append((x, y))

        mask = Image.new("L", (sw, sh), 0)
        ImageDraw.Draw(mask).polygon(pts, fill=255)

        interior = Image.new("RGBA", (sw, sh), (92, 17, 37, 255))
        idraw = ImageDraw.Draw(interior)
        # Tongue
        idraw.ellipse(
            (
                cx - half_w * 0.76,
                bot_y - open_h * 0.62,
                cx + half_w * 0.76,
                bot_y + open_h * 0.30,
            ),
            fill=(226, 93, 119, 255),
        )
        # Upper teeth
        if open_v > 0.12:
            th = min(8.4 * ss, open_h * 0.28)
            idraw.rounded_rectangle(
                (cx - half_w * 0.68, top_y - 2.4 * ss, cx + half_w * 0.68, top_y - 2.4 * ss + th),
                radius=int(3 * ss),
                fill=(253, 248, 250, 255),
            )
        im.paste(interior, (0, 0), mask)

        # Upper lip stroke & lower gloss
        d.line(pts[:25], fill=(110, 28, 48, 238), width=max(2, int(round(2.5 * ss))))
        d.line(pts[28:49], fill=(132, 42, 62, 148), width=max(2, int(round(1.9 * ss))))
        d.ellipse(
            (cx - 9 * ss, bot_y + 2.2 * ss, cx + 9 * ss, bot_y + 6.6 * ss),
            fill=(255, 235, 240, 132),
        )
    else:
        # Soft lower-lip gloss
        d.ellipse((cx - 17 * ss, cy + 2.0 * ss, cx + 17 * ss, cy + 11.0 * ss), fill=(244, 152, 170, 88))
        d.ellipse((cx - 6.5 * ss, cy + 5.2 * ss, cx + 6.5 * ss, cy + 8.6 * ss), fill=(255, 246, 248, 148))

        pts = []
        for i in range(33):
            t = i / 32.0
            u = 2.0 * t - 1.0
            x = cx + u * half_w
            y = cy + mid_dip * (1.0 - u * u) + corner_lift * (u * u)
            pts.append((x, y))
        d.line(pts, fill=(116, 32, 52, 232), width=max(2, int(round(2.45 * ss))))
        r_dot = 1.9 * ss
        for sgn in (-1.0, 1.0):
            px_c = cx + sgn * half_w
            py_c = cy + corner_lift
            d.ellipse((px_c - r_dot, py_c - r_dot, px_c + r_dot, py_c + r_dot), fill=(110, 28, 48, 212))

    down = im.resize((bw, bh), Image.Resampling.LANCZOS)
    head_canvas.alpha_composite(down, (int(round(ox + parallax_mx)), int(round(oy + parallax_my))))


def _paste_articulated_bands_master(
    canvas: Image.Image,
    src_im: Image.Image,
    base_mx: float,
    base_my: float,
    world_top_y: float,
    shift_fn,
    bands: int = 18,
    alpha_mul: float = 1.0,
) -> None:
    im = _scale_alpha(src_im, alpha_mul)
    tw, th = im.size
    if tw <= 0 or th <= 0:
        return
    for b in range(bands):
        sy0 = max(0, int(math.floor((b / bands) * th)) - (1 if b > 0 else 0))
        sy1 = min(th, int(math.ceil(((b + 1) / bands) * th)) + (1 if b < bands - 1 else 0))
        if sy1 <= sy0:
            continue
        tm = (b + 0.5) / bands
        world_y = world_top_y + tm * th
        dx_m, dy_m = shift_fn(tm, world_y)
        strip = im.crop((0, sy0, tw, sy1))
        canvas.alpha_composite(strip, (int(round(base_mx + dx_m)), int(round(base_my + sy0 + dy_m))))


def render_rig_frame(
    layers: list[dict[str, Any]],
    layer_by_id: dict[str, dict[str, Any]],
    pivots: dict[str, list[float]],
    frame: dict[str, float],
    time_sec: float,
    out_w: int,
    out_h: int,
    cam_cx_master: float = 1500.0,
    cam_cy_master: float = 920.0,
    crop_h_master: float = 1360.0,
    layer_filter=None,
) -> Image.Image:
    stage = make_studio_backdrop(out_w, out_h)

    angle_x = frame.get("ParamAngleX", 0.0)
    angle_y = frame.get("ParamAngleY", 0.0)
    angle_z = frame.get("ParamAngleZ", 0.0)
    body_x = frame.get("ParamBodyAngleX", 0.0)
    body_z = frame.get("ParamBodyAngleZ", 0.0)

    # Master-space offsets (2.0x logical)
    breath_my = -(frame.get("ParamBreath", 0.0)) * 5.6
    body_yaw_mx = body_x * 0.84
    head_yaw_mx = angle_x * 0.68
    head_pitch_my = -angle_y * 0.48
    head_roll_deg = -(angle_z * 0.28 + body_z * 0.13)

    eye_l_open = frame.get("ParamEyeLOpen", 1.0)
    eye_r_open = frame.get("ParamEyeROpen", 1.0)
    eye_l_smile = frame.get("ParamEyeLSmile", 0.0)
    eye_r_smile = frame.get("ParamEyeRSmile", 0.0)
    gaze_x = frame.get("ParamEyeBallX", 0.0)
    gaze_y = frame.get("ParamEyeBallY", 0.0)
    mouth_open = frame.get("ParamMouthOpenY", 0.0)
    mouth_form = frame.get("ParamMouthForm", 0.0)
    cheek = frame.get("ParamCheek", 0.0)
    hair_front = frame.get("ParamHairFront", 0.0)
    hair_side_l = frame.get("ParamHairSideL", 0.0)
    hair_side_r = frame.get("ParamHairSideR", 0.0)
    jacket_sway = frame.get("ParamJacket", 0.0)

    # Composite portrait window in master coordinates (x=600..2400, y=100..2300 -> 1800x2200)
    win_x, win_y = 600, 80
    win_w, win_h = 1800, 2240
    body_canvas = Image.new("RGBA", (win_w, win_h), (0, 0, 0, 0))
    head_canvas = Image.new("RGBA", (win_w, win_h), (0, 0, 0, 0))
    fx_canvas = Image.new("RGBA", (win_w, win_h), (0, 0, 0, 0))

    mouth_px, mouth_py = pivots.get("mouth", [750.0, 395.5])
    mouth_mx = mouth_px * 2.0 - win_x
    mouth_my = mouth_py * 2.0 - win_y

    drew_eye_l = False
    drew_eye_r = False
    drew_mouth = False

    # Shift layer master coords into local portrait window
    shifted_by_id = {}
    for lid, item in layer_by_id.items():
        shifted_by_id[lid] = {
            **item,
            "x": item["x"] - win_x * 0.5,
            "y": item["y"] - win_y * 0.5,
        }

    for layer in layers:
        lid = layer["id"]
        group = layer["group"]
        if group == "00_Guides":
            continue
        if layer_filter is not None and not layer_filter(group, lid):
            continue
        # Skip layers completely below portrait window
        if layer["y"] * 2.0 > win_y + win_h:
            continue

        if group == "04_Eyes_L":
            if not drew_eye_l:
                drew_eye_l = True
                _render_clipped_eye_master(
                    head_canvas,
                    shifted_by_id,
                    "EyeL",
                    True,
                    eye_l_open,
                    eye_l_smile,
                    gaze_x,
                    gaze_y,
                    angle_x * 0.32,
                    -angle_y * 0.20,
                )
            continue

        if group == "05_Eyes_R":
            if not drew_eye_r:
                drew_eye_r = True
                _render_clipped_eye_master(
                    head_canvas,
                    shifted_by_id,
                    "EyeR",
                    False,
                    eye_r_open,
                    eye_r_smile,
                    gaze_x,
                    gaze_y,
                    angle_x * 0.32,
                    -angle_y * 0.20,
                )
            continue

        if group == "07_Mouth":
            if not drew_mouth:
                drew_mouth = True
                _render_clipped_mouth_master(
                    head_canvas,
                    mouth_mx,
                    mouth_my,
                    mouth_open,
                    mouth_form,
                    angle_x * 0.40,
                    -angle_y * 0.26,
                )
            continue

        dx_m = 0.0
        dy_m = 0.0
        alpha_mul = 1.0

        if group == "11_Effects":
            if lid == "Effect_RedGlow":
                alpha_mul = 0.32
            dy_m += math.sin(time_sec * 2.2 + layer["x"] * 0.02) * 7.0
            dx_m += math.cos(time_sec * 1.6 + layer["y"] * 0.01) * 4.5
        elif group == "01_BackHair":
            head_mx_w = pivots["head"][0] * 2.0
            head_my_w = pivots["head"][1] * 2.0
            rot_rad = -math.radians(head_roll_deg)
            cos_h = math.cos(rot_rad)
            sin_h = math.sin(rot_rad)
            side_force_m = (
                hair_side_l * 22.0
                if "Left" in lid
                else hair_side_r * 22.0
                if "Right" in lid
                else (hair_side_l + hair_side_r) * 10.4
            ) - angle_x * 0.44
            layer_cx_m = layer["x"] * 2.0 + layer["w"]

            def bh_shift(_tm: float, world_y_m: float) -> tuple[float, float]:
                raw_t = clamp(1.0 - (world_y_m - (head_my_w - 20.0)) / 640.0, 0.0, 1.0)
                hw = raw_t * raw_t * (3.0 - 2.0 * raw_t)
                rx = layer_cx_m - head_mx_w
                ry = world_y_m - head_my_w
                rot_dx = rx * cos_h - ry * sin_h - rx
                rot_dy = rx * sin_h + ry * cos_h - ry
                h_dx = body_yaw_mx + head_yaw_mx - angle_x * 0.12 + rot_dx
                h_dy = breath_my + head_pitch_my + rot_dy
                flow_t = clamp((world_y_m - 1000.0) / 1760.0, 0.0, 1.0)
                b_dx = body_yaw_mx * 0.72 - angle_x * 0.28 + side_force_m * (flow_t * flow_t)
                b_dy = breath_my * 0.82
                return (h_dx * hw + b_dx * (1.0 - hw), h_dy * hw + b_dy * (1.0 - hw))

            _paste_articulated_bands_master(
                body_canvas,
                layer["master_image"],
                layer["x"] * 2.0 - win_x,
                layer["y"] * 2.0 - win_y,
                layer["y"] * 2.0,
                bh_shift,
                bands=20,
            )
            continue
        elif lid == "Body_Neck":
            head_my_w = pivots["head"][1] * 2.0
            rot_rad = -math.radians(head_roll_deg)

            def neck_shift(_tm: float, world_y_m: float) -> tuple[float, float]:
                nhw = (clamp(1.0 - (world_y_m - 810.0) / 236.0, 0.0, 1.0) ** 1.15) * 0.72
                bend_dx = -math.sin(rot_rad) * (world_y_m - head_my_w) * nhw
                return (
                    body_yaw_mx + head_yaw_mx * nhw + bend_dx,
                    breath_my + head_pitch_my * nhw * 0.85,
                )

            _paste_articulated_bands_master(
                body_canvas,
                layer["master_image"],
                layer["x"] * 2.0 - win_x,
                layer["y"] * 2.0 - win_y,
                layer["y"] * 2.0,
                neck_shift,
                bands=14,
            )
            continue
        elif group in BODY_SWAY_GROUPS:
            is_lower_pinned = any(k in lid for k in ("Boot", "Foot", "Stocking", "Leg"))
            if not is_lower_pinned:
                dx_m += body_yaw_mx
                dy_m += breath_my
            if lid.startswith("Choker_"):
                dx_m += head_yaw_mx * 0.45 - math.sin(-math.radians(head_roll_deg)) * 28.0
                dy_m += head_pitch_my * 0.38
            if lid.startswith("Jacket_") or lid.startswith("Sleeve_"):
                dx_m += jacket_sway * 6.5
                dy_m += breath_my * 0.25

        if group == "03_Face":
            if lid.startswith("Face_Ear_"):
                dx_m += -angle_x * 0.48
                dy_m += angle_y * 0.16
            elif lid == "Face_Nose":
                dx_m += angle_x * 0.48
                dy_m += -angle_y * 0.30
            elif lid.startswith("Face_Blush_"):
                dx_m += angle_x * 0.28
                dy_m += -angle_y * 0.16
                alpha_mul = clamp(0.62 + cheek * 0.45, 0.35, 1.0)
        elif group == "06_Brows":
            brow_val = frame.get("ParamBrowLY", 0.0) if lid == "Brow_L" else frame.get("ParamBrowRY", 0.0)
            dx_m += angle_x * 0.36
            dy_m += -angle_y * 0.24 - brow_val * 11.0
        elif group == "08_FrontHair":
            dx_m += angle_x * 0.40
            dy_m += -angle_y * 0.22
            if lid.startswith("Bangs_"):
                dx_m += hair_front * 9.0
            elif "Left" in lid:
                dx_m += hair_side_l * 12.0
            elif "Right" in lid:
                dx_m += hair_side_r * 12.0

        mx = layer["x"] * 2.0 - win_x + dx_m
        my = layer["y"] * 2.0 - win_y + dy_m

        target = (
            head_canvas
            if group in HEAD_GROUPS
            else fx_canvas
            if group == "11_Effects"
            else body_canvas
        )
        _paste_master(target, layer["master_image"], mx, my, alpha_mul)

    hx = pivots["head"][0] * 2.0 - win_x
    hy = pivots["head"][1] * 2.0 - win_y
    if abs(head_roll_deg) > 0.05:
        head_rot = head_canvas.rotate(
            head_roll_deg,
            resample=Image.Resampling.BICUBIC,
            center=(hx, hy),
        )
    else:
        head_rot = head_canvas

    shift_x = int(round(body_yaw_mx + head_yaw_mx))
    shift_y = int(round(breath_my + head_pitch_my))
    body_canvas.alpha_composite(head_rot, (shift_x, shift_y))
    body_canvas.alpha_composite(fx_canvas, (0, 0))

    crop_w_master = crop_h_master * (out_w / out_h)
    left = (cam_cx_master - win_x) - crop_w_master * 0.5
    top = (cam_cy_master - win_y) - crop_h_master * 0.5
    projected = body_canvas.transform(
        (out_w, out_h),
        Image.Transform.EXTENT,
        (left, top, left + crop_w_master, top + crop_h_master),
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
        mw = max(1, int(round(item["w"] * 2.0)))
        mh = max(1, int(round(item["h"] * 2.0)))
        master_img = img if img.size == (mw, mh) else img.resize((mw, mh), Image.Resampling.LANCZOS)
        layers.append({**item, "master_image": master_img})

    layer_by_id = {l["id"]: l for l in layers}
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

    # 1. Render 11 expression portraits (720x900 PNG — crisp bust portrait framing!)
    pw, ph = 720, 900
    for name, frame in trajectories["expressionFrames"].items():
        rgb = render_rig_frame(
            layers,
            layer_by_id,
            bundle["pivots"],
            frame,
            time_sec=0.0,
            out_w=pw,
            out_h=ph,
            cam_cx_master=1500.0,
            cam_cy_master=885.0,
            crop_h_master=1360.0,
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
                layer_by_id,
                bundle["pivots"],
                frame,
                time_sec=idx / fps,
                out_w=gw,
                out_h=gh,
                cam_cx_master=1500.0,
                cam_cy_master=905.0,
                crop_h_master=1420.0,
            )
            frames_rgb.append(rgb.quantize(colors=192, method=Image.Quantize.MEDIANCUT))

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
