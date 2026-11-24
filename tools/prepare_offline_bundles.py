#!/usr/bin/env python3
"""
Builds self-contained static `preview/assets/model_bundle.json` and optional
Android/Windows offline asset directories so the 92-layer Studio, Windows WPF
companion, Android companion, and static Telegram Mini App hosts run with zero
backend server required.
"""
from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]


def build_static_model_bundle(repo_root: Path = ROOT) -> dict[str, Any]:
    model_dir = repo_root / "model"
    contract = json.loads((model_dir / "input_contract.json").read_text(encoding="utf-8"))
    parameter_definitions = json.loads(
        (model_dir / "parameters.json").read_text(encoding="utf-8")
    )["parameters"]
    rig_spec = json.loads((model_dir / "rig_spec.json").read_text(encoding="utf-8"))
    motions_index = json.loads((model_dir / "motions.json").read_text(encoding="utf-8"))["clips"]
    expressions_index = json.loads(
        (model_dir / "expressions.json").read_text(encoding="utf-8")
    )["expressions"]

    motions = {
        item["id"]: json.loads((model_dir / item["file"]).read_text(encoding="utf-8"))
        for item in motions_index
    }
    expressions = {
        item["name"]: json.loads((model_dir / item["file"]).read_text(encoding="utf-8"))
        for item in expressions_index
    }
    wardrobe = json.loads((model_dir / "wardrobe.json").read_text(encoding="utf-8"))
    poses = json.loads((model_dir / "poses.json").read_text(encoding="utf-8"))
    hit_zones = json.loads((model_dir / "hit_zones.json").read_text(encoding="utf-8"))
    anatomy_path = model_dir / "anatomy_proportion_spec.json"
    anatomy_spec = (
        json.loads(anatomy_path.read_text(encoding="utf-8"))
        if anatomy_path.exists()
        else {}
    )

    return {
        "contract": contract,
        "parameterDefinitions": parameter_definitions,
        "physicsGroups": rig_spec["physicsGroups"],
        "motionsIndex": motions_index,
        "expressionsIndex": expressions_index,
        "motions": motions,
        "expressions": expressions,
        "wardrobe": wardrobe,
        "poses": poses,
        "hitZones": hit_zones,
        "anatomySpec": anatomy_spec,
    }


def stage_android_assets(repo_root: Path = ROOT, target_dir: Path | None = None) -> Path:
    dest = target_dir or (repo_root / "platforms/android/app/src/main/assets/ai_studio")
    if dest.exists():
        shutil.rmtree(dest)
    (dest / "preview").mkdir(parents=True, exist_ok=True)

    # Copy preview static shell + 3D 360° engine + Three.js vendor + 92 layer PNGs + runtime-core
    for fname in ("index.html", "app.js", "styles.css"):
        shutil.copy2(repo_root / "preview" / fname, dest / "preview" / fname)
    shutil.copytree(repo_root / "preview/character3d", dest / "preview/character3d")
    shutil.copytree(repo_root / "preview/vendor", dest / "preview/vendor")
    shutil.copytree(repo_root / "preview/assets", dest / "preview/assets")
    shutil.copytree(repo_root / "runtime-core/src", dest / "runtime-core/src")
    shutil.copy2(repo_root / "artwork/source/ai_reference.jpg", dest / "fallback-portrait.jpg")
    return dest


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--stage-android-assets",
        action="store_true",
        help="Also copy self-contained studio assets into platforms/android/app/src/main/assets/ai_studio",
    )
    args = parser.parse_args()

    bundle = build_static_model_bundle(ROOT)
    out_path = ROOT / "preview/assets/model_bundle.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(bundle, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote static model bundle: {out_path}")

    if args.stage_android_assets:
        staged = stage_android_assets(ROOT)
        print(f"Staged offline Android WebView assets: {staged}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
