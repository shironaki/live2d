#!/usr/bin/env python3
"""Check whether this repository has the inputs for a real Cubism export.

This is a validation helper, not a Live2D rigging/exporter. It reports missing
artwork and model binaries rather than manufacturing placeholder exports.
"""
from __future__ import annotations
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REQUIRED_PARAMETER_IDS = {
    "ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamBodyAngleX",
    "ParamEyeLOpen", "ParamEyeROpen", "ParamEyeBallX", "ParamEyeBallY",
    "ParamMouthForm", "ParamMouthOpenY", "ParamBreath",
}
REQUIRED_EXPORTS = ["model/Ai.moc3", "model/Ai.model3.json", "model/Ai.physics3.json"]


def main() -> int:
    errors: list[str] = []
    pending: list[str] = []
    params_path = ROOT / "model/parameters.json"
    expr_path = ROOT / "model/expressions.json"
    try:
        data = json.loads(params_path.read_text(encoding="utf-8"))
        ids = {p["id"] for p in data.get("parameters", [])}
        missing = sorted(REQUIRED_PARAMETER_IDS - ids)
        if missing:
            errors.append("Missing parameter IDs: " + ", ".join(missing))
    except Exception as exc:
        errors.append(f"Cannot validate parameters.json: {exc}")
    try:
        data = json.loads(expr_path.read_text(encoding="utf-8"))
        if not data.get("expressions"):
            errors.append("No expressions declared")
    except Exception as exc:
        errors.append(f"Cannot validate expressions.json: {exc}")

    for rel in ["artwork/source/ai_fullbody.psd", "artwork/source/ai_reference.jpg", *REQUIRED_EXPORTS]:
        if not (ROOT / rel).exists():
            pending.append(rel)

    print("AI — Living Character preflight")
    for issue in errors:
        print(f"ERROR: {issue}")
    for rel in pending:
        print(f"PENDING: {rel}")
    if errors:
        print("Result: FAIL — resolve schema errors.")
        return 1
    if pending:
        print("Result: NOT EXPORT-READY — listed artwork/model files are still missing.")
        return 2
    print("Result: files present; still validate the Cubism project in the target runtime.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
