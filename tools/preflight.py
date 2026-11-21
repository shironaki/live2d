#!/usr/bin/env python3
"""Validate manifests and report whether the repository is ready for Cubism export.

This is a preflight checker, not a PSD generator, Cubism editor, or model exporter.
It intentionally reports missing production inputs instead of creating fake binaries.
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


def load_json(path: Path, errors: list[str]):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception as exc:
        errors.append(f"Cannot read {path.relative_to(ROOT)}: {exc}")
        return None


def main() -> int:
    errors: list[str] = []
    pending: list[str] = []
    params = load_json(ROOT / "model/parameters.json", errors)
    if params is not None:
        entries = params.get("parameters", [])
        ids = [item.get("id") for item in entries]
        if len(ids) != len(set(ids)):
            errors.append("Duplicate parameter IDs found")
        missing = sorted(REQUIRED_PARAMETER_IDS - set(ids))
        if missing:
            errors.append("Missing required parameter IDs: " + ", ".join(missing))
        for item in entries:
            try:
                lo, default, hi = item["min"], item["default"], item["max"]
                if not lo <= default <= hi:
                    errors.append(f"Invalid range/default for {item.get('id')}")
            except (KeyError, TypeError):
                errors.append(f"Incomplete parameter entry: {item}")

    manifest = load_json(ROOT / "model/expressions.json", errors)
    if manifest is not None:
        names = [item.get("name") for item in manifest.get("expressions", [])]
        if not names:
            errors.append("No expressions declared")
        if len(names) != len(set(names)):
            errors.append("Duplicate expression names found")
        for item in manifest.get("expressions", []):
            rel = item.get("file", "")
            path = ROOT / "model" / rel
            if not rel.endswith(".exp3.json"):
                errors.append(f"Expression file must end in .exp3.json: {rel}")
                continue
            payload = load_json(path, errors)
            if payload is not None:
                if payload.get("Type") != "Live2D Expression":
                    errors.append(f"Invalid expression Type in {rel}")
                for parameter in payload.get("Parameters", []):
                    if parameter.get("Id") not in set(ids if params else []):
                        errors.append(f"Unknown parameter {parameter.get('Id')} in {rel}")
                    if parameter.get("Blend") not in {"Add", "Multiply", "Overwrite"}:
                        errors.append(f"Invalid Blend in {rel}: {parameter.get('Blend')}")

    required = [
        "artwork/source/ai_fullbody.psd",
        "artwork/source/ai_reference.jpg",
        *REQUIRED_EXPORTS,
    ]
    for rel in required:
        if not (ROOT / rel).exists():
            pending.append(rel)

    print("AI — Living Character preflight")
    for issue in errors:
        print(f"ERROR: {issue}")
    for rel in pending:
        print(f"PENDING: {rel}")
    if errors:
        print("Result: FAIL — fix manifest/schema errors.")
        return 1
    if pending:
        print("Result: NOT EXPORT-READY — required artwork/model assets are missing.")
        return 2
    print("Result: required files present; validate the Cubism project in a target runtime.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
