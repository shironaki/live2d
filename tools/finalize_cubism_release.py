#!/usr/bin/env python3
"""
One-command post-Cubism Editor release finalizer & VTube Studio packager.

Once `Ai.moc3`, textures, and `Ai.physics3.json` have been exported from
Live2D Cubism Editor into `model/`, run:

    python3 tools/finalize_cubism_release.py

This script:
1. Generates `Ai.cdi3.json` display metadata if not already exported.
2. Emits Cubism `Version: 3` `.motion3.json` curve files in `model/motions_exported/`
   for any clip not yet exported directly from Cubism Animator.
3. Wires all 11 expressions, 6 motions, `EyeBlink`, and `LipSync` groups into
   `model/Ai.model3.json`.
4. Certifies the package with `validate_cubism_package` (Gate C).
5. Stages a ready-to-import VTube Studio model folder at `dist/vtube-studio/Ai/`.
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from typing import Any

from validate_cubism_package import validate_cubism_package

ROOT = Path(__file__).resolve().parents[1]


def build_cdi3_payload(parameters_manifest: dict[str, Any], layer_manifest: dict[str, Any]) -> dict[str, Any]:
    groups_seen: list[str] = []
    for p in parameters_manifest["parameters"]:
        g = p.get("group", "default")
        if g not in groups_seen:
            groups_seen.append(g)

    return {
        "Version": 3,
        "Parameters": [
            {
                "Id": p["id"],
                "GroupId": f"ParamGroup_{p.get('group', 'default')}",
                "Name": p.get("name", p["id"]),
            }
            for p in parameters_manifest["parameters"]
        ],
        "ParameterGroups": [
            {
                "Id": f"ParamGroup_{g}",
                "GroupId": "",
                "Name": g.capitalize(),
            }
            for g in groups_seen
        ],
        "Parts": [
            {
                "Id": grp["id"],
                "Name": grp["id"],
            }
            for grp in layer_manifest["groups"]
        ],
        "CombinedParameters": [
            ["ParamAngleX", "ParamAngleY"],
            ["ParamEyeBallX", "ParamEyeBallY"],
            ["ParamMouthForm", "ParamMouthOpenY"],
        ],
    }


def convert_template_clip_to_motion3(clip: dict[str, Any], fps: int = 30) -> dict[str, Any]:
    """Convert a renderer-neutral keyframe clip into a valid Cubism Version 3 .motion3.json curve object."""
    duration_sec = round(float(clip.get("durationMs", 2000)) / 1000.0, 3)
    curves: list[dict[str, Any]] = []
    total_points = 0
    total_segments = 0

    for track in clip.get("tracks", []):
        param_id = track["parameter"]
        keys = track.get("keyframes", [])
        if not keys:
            continue

        segments: list[float | int] = [
            round(keys[0]["timeMs"] / 1000.0, 4),
            float(keys[0]["value"]),
        ]
        total_points += 1

        for idx in range(1, len(keys)):
            t_prev = keys[idx - 1]["timeMs"] / 1000.0
            v_prev = float(keys[idx - 1]["value"])
            t_next = keys[idx]["timeMs"] / 1000.0
            v_next = float(keys[idx]["value"])
            easing = keys[idx - 1].get("easing", "linear")

            if easing == "smoothstep" and t_next > t_prev:
                # Cubic Bezier segment (tag = 1): [1, c1t, c1v, c2t, c2v, t_next, v_next]
                dt = t_next - t_prev
                segments.extend(
                    [
                        1,
                        round(t_prev + dt / 3.0, 4),
                        round(v_prev, 5),
                        round(t_prev + (2.0 * dt) / 3.0, 4),
                        round(v_next, 5),
                        round(t_next, 4),
                        round(v_next, 5),
                    ]
                )
                total_points += 3
            else:
                # Linear segment (tag = 0): [0, t_next, v_next]
                segments.extend([0, round(t_next, 4), round(v_next, 5)])
                total_points += 1
            total_segments += 1

        curves.append(
            {
                "Target": "Parameter",
                "Id": param_id,
                "Segments": segments,
            }
        )

    return {
        "Version": 3,
        "Meta": {
            "Duration": duration_sec,
            "Fps": float(fps),
            "Loop": bool(clip.get("loop", False)),
            "AreBeziersRestricted": True,
            "CurveCount": len(curves),
            "TotalSegmentCount": total_segments,
            "TotalPointCount": total_points,
            "UserDataCount": 0,
            "TotalUserDataSize": 0,
        },
        "Curves": curves,
    }


def finalize_cubism_package(
    model_dir: Path,
    repo_root: Path = ROOT,
    vts_out_dir: Path | None = None,
) -> dict[str, Any]:
    moc_path = model_dir / "Ai.moc3"
    physics_path = model_dir / "Ai.physics3.json"
    model3_path = model_dir / "Ai.model3.json"

    missing = [
        p.name for p in (moc_path, physics_path, model3_path) if not p.is_file()
    ]
    if missing:
        return {
            "ready": False,
            "missing": missing,
            "errors": [
                f"Cubism Editor export files not yet present in {model_dir}: {', '.join(missing)}"
            ],
        }

    params_manifest = json.loads((repo_root / "model/parameters.json").read_text(encoding="utf-8"))
    layer_manifest = json.loads((repo_root / "artwork/layer_manifest.json").read_text(encoding="utf-8"))
    expr_manifest = json.loads((repo_root / "model/expressions.json").read_text(encoding="utf-8"))
    motions_manifest = json.loads((repo_root / "model/motions.json").read_text(encoding="utf-8"))

    # 1. Ensure Ai.cdi3.json exists
    cdi_path = model_dir / "Ai.cdi3.json"
    if not cdi_path.is_file():
        cdi_payload = build_cdi3_payload(params_manifest, layer_manifest)
        cdi_path.write_text(json.dumps(cdi_payload, indent=2) + "\n", encoding="utf-8")

    # 2. Ensure expressions directory exists in model_dir
    target_expr_dir = model_dir / "expressions"
    target_expr_dir.mkdir(parents=True, exist_ok=True)
    expr_refs: list[dict[str, str]] = []
    for item in expr_manifest["expressions"]:
        src_exp = repo_root / "model" / item["file"]
        dst_rel = f"expressions/{Path(item['file']).name}"
        dst_exp = model_dir / dst_rel
        if src_exp.resolve() != dst_exp.resolve() and not dst_exp.is_file():
            shutil.copy2(src_exp, dst_exp)
        expr_refs.append({"Name": item["name"], "File": dst_rel})

    # 3. Ensure .motion3.json files exist in model_dir/motions_exported/
    mot_out_dir = model_dir / "motions_exported"
    mot_out_dir.mkdir(parents=True, exist_ok=True)
    idle_refs: list[dict[str, str]] = []
    tap_refs: list[dict[str, str]] = []

    for clip_entry in motions_manifest["clips"]:
        cid = clip_entry["id"]
        rel_mot = f"motions_exported/{cid}.motion3.json"
        dst_mot = model_dir / rel_mot
        if not dst_mot.is_file():
            raw_clip = json.loads((repo_root / "model" / clip_entry["file"]).read_text(encoding="utf-8"))
            mot3 = convert_template_clip_to_motion3(raw_clip)
            dst_mot.write_text(json.dumps(mot3, indent=2) + "\n", encoding="utf-8")
        if clip_entry["kind"] == "loop":
            idle_refs.append({"File": rel_mot})
        else:
            tap_refs.append({"File": rel_mot})

    # 4. Patch Ai.model3.json with complete FileReferences & Groups
    model3 = json.loads(model3_path.read_text(encoding="utf-8"))
    refs = model3.setdefault("FileReferences", {})
    refs["Moc"] = refs.get("Moc") or "Ai.moc3"
    refs["Physics"] = refs.get("Physics") or "Ai.physics3.json"
    refs["DisplayInfo"] = refs.get("DisplayInfo") or "Ai.cdi3.json"
    refs["Expressions"] = expr_refs
    refs["Motions"] = {
        "Idle": idle_refs,
        "TapBody": tap_refs,
    }
    model3["Groups"] = [
        {
            "Target": "Parameter",
            "Name": "EyeBlink",
            "Ids": ["ParamEyeLOpen", "ParamEyeROpen"],
        },
        {
            "Target": "Parameter",
            "Name": "LipSync",
            "Ids": ["ParamMouthOpenY"],
        },
    ]
    model3_path.write_text(json.dumps(model3, indent=2) + "\n", encoding="utf-8")

    # 5. Validate Gate C
    errors = validate_cubism_package(
        model3_path,
        parameter_manifest_path=repo_root / "model/parameters.json",
        require_physics=True,
    )
    if errors:
        return {"ready": False, "missing": [], "errors": errors}

    # 6. Stage VTube Studio folder
    staged_vts = None
    if vts_out_dir is not None:
        if vts_out_dir.exists():
            shutil.rmtree(vts_out_dir)
        vts_out_dir.mkdir(parents=True, exist_ok=True)
        for fname in ("Ai.moc3", "Ai.model3.json", "Ai.physics3.json", "Ai.cdi3.json"):
            shutil.copy2(model_dir / fname, vts_out_dir / fname)
        for tex_rel in refs.get("Textures", []):
            src_tex = model_dir / tex_rel
            dst_tex = vts_out_dir / tex_rel
            dst_tex.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_tex, dst_tex)
        shutil.copytree(target_expr_dir, vts_out_dir / "expressions")
        shutil.copytree(mot_out_dir, vts_out_dir / "motions_exported")
        staged_vts = str(vts_out_dir)

    return {
        "ready": True,
        "missing": [],
        "errors": [],
        "model3Path": str(model3_path),
        "stagedVtsDir": staged_vts,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--model-dir",
        type=Path,
        default=ROOT / "model",
        help="Directory containing Cubism-exported Ai.moc3, Ai.model3.json, and Ai.physics3.json",
    )
    parser.add_argument(
        "--vts-out",
        type=Path,
        default=ROOT / "dist/vtube-studio/Ai",
        help="Output folder ready to copy into VTube Studio Live2DModels/",
    )
    args = parser.parse_args()

    result = finalize_cubism_package(args.model_dir, ROOT, args.vts_out)
    if not result["ready"]:
        if result["missing"]:
            print("PENDING CUBISM EXPORT:")
            for item in result["missing"]:
                print(f"  - {args.model_dir / item}")
            print("Export these files in Live2D Cubism Editor first (see docs/CUBISM_EDITOR_AUTHORING_GUIDE.md), then re-run this script.")
            return 2
        print("FINALIZE FAILED:")
        for err in result["errors"]:
            print(f"  ERROR: {err}")
        return 1

    print(f"Gate C CERTIFIED: {result['model3Path']}")
    if result["stagedVtsDir"]:
        print(f"VTube Studio package staged at: {result['stagedVtsDir']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
