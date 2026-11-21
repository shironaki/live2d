#!/usr/bin/env python3
"""Validate Ai model manifests and report missing production inputs.

This checker does not generate artwork, edit Cubism projects, or manufacture
runtime binaries. It deliberately distinguishes schema errors from missing
production deliverables.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

REQUIRED_PARAMETER_IDS = {
    "ParamAngleX", "ParamAngleY", "ParamAngleZ", "ParamBodyAngleX",
    "ParamEyeLOpen", "ParamEyeROpen", "ParamEyeBallX", "ParamEyeBallY",
    "ParamMouthForm", "ParamMouthOpenY", "ParamBreath",
}
REQUIRED_EXPORTS = (
    "model/Ai.moc3",
    "model/Ai.model3.json",
    "model/Ai.physics3.json",
)
ALLOWED_BLEND_MODES = {"Add", "Multiply", "Overwrite"}


def _read_json(path: Path, errors: list[str], root: Path) -> Any | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        errors.append(f"Cannot read {path.relative_to(root)}: {exc}")
        return None


def _finite_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def validate_manifests(root: Path) -> list[str]:
    """Return all manifest/schema errors without raising for malformed input."""
    errors: list[str] = []
    params_path = root / "model/parameters.json"
    params = _read_json(params_path, errors, root)
    parameter_ids: set[str] = set()

    if params is not None:
        if not isinstance(params, dict) or not isinstance(params.get("parameters"), list):
            errors.append("model/parameters.json must contain a 'parameters' array")
        else:
            seen: set[str] = set()
            for index, item in enumerate(params["parameters"]):
                label = f"parameter #{index + 1}"
                if not isinstance(item, dict):
                    errors.append(f"{label} must be an object")
                    continue
                param_id = item.get("id")
                if not isinstance(param_id, str) or not param_id.strip():
                    errors.append(f"{label} has a missing/invalid id")
                elif param_id in seen:
                    errors.append(f"Duplicate parameter ID: {param_id}")
                else:
                    seen.add(param_id)
                    parameter_ids.add(param_id)

                values = [item.get("min"), item.get("default"), item.get("max")]
                if not all(_finite_number(value) for value in values):
                    errors.append(f"{label} ({param_id}) must have finite numeric min/default/max")
                elif not values[0] <= values[1] <= values[2]:
                    errors.append(f"Invalid min/default/max order for {param_id}")

            missing = sorted(REQUIRED_PARAMETER_IDS - parameter_ids)
            if missing:
                errors.append("Missing required parameter IDs: " + ", ".join(missing))

    manifest_path = root / "model/expressions.json"
    manifest = _read_json(manifest_path, errors, root)
    if manifest is not None:
        if not isinstance(manifest, dict) or not isinstance(manifest.get("expressions"), list):
            errors.append("model/expressions.json must contain an 'expressions' array")
        else:
            seen_names: set[str] = set()
            for index, item in enumerate(manifest["expressions"]):
                label = f"expression #{index + 1}"
                if not isinstance(item, dict):
                    errors.append(f"{label} must be an object")
                    continue
                name, rel = item.get("name"), item.get("file")
                if not isinstance(name, str) or not name.strip():
                    errors.append(f"{label} has a missing/invalid name")
                elif name in seen_names:
                    errors.append(f"Duplicate expression name: {name}")
                else:
                    seen_names.add(name)

                if not isinstance(rel, str) or not rel.endswith(".exp3.json"):
                    errors.append(f"{label} file must be a relative .exp3.json path")
                    continue
                relative = Path(rel)
                if relative.is_absolute() or ".." in relative.parts:
                    errors.append(f"Unsafe expression path: {rel}")
                    continue
                expression_path = root / "model" / relative
                payload = _read_json(expression_path, errors, root)
                if payload is None:
                    continue
                if not isinstance(payload, dict) or payload.get("Type") != "Live2D Expression":
                    errors.append(f"Invalid Live2D Expression Type in {rel}")
                    continue

                for fade_key in ("FadeInTime", "FadeOutTime"):
                    fade = payload.get(fade_key)
                    if not _finite_number(fade) or fade < 0:
                        errors.append(f"{rel}: {fade_key} must be a finite non-negative number")

                values = payload.get("Parameters")
                if not isinstance(values, list):
                    errors.append(f"{rel}: Parameters must be an array")
                    continue
                seen_expression_ids: set[str] = set()
                for p_index, parameter in enumerate(values):
                    if not isinstance(parameter, dict):
                        errors.append(f"{rel}: parameter entry #{p_index + 1} must be an object")
                        continue
                    param_id = parameter.get("Id")
                    if not isinstance(param_id, str) or param_id not in parameter_ids:
                        errors.append(f"{rel}: unknown/invalid parameter ID {param_id!r}")
                    elif param_id in seen_expression_ids:
                        errors.append(f"{rel}: duplicate parameter ID {param_id}")
                    else:
                        seen_expression_ids.add(param_id)
                    if not _finite_number(parameter.get("Value")):
                        errors.append(f"{rel}: Value for {param_id!r} must be finite numeric")
                    if parameter.get("Blend") not in ALLOWED_BLEND_MODES:
                        errors.append(f"{rel}: invalid Blend for {param_id!r}")

    return errors


def missing_production_files(root: Path) -> list[str]:
    required = (
        "artwork/source/ai_fullbody.psd",
        "artwork/source/ai_reference.jpg",
        *REQUIRED_EXPORTS,
    )
    return [rel for rel in required if not (root / rel).is_file()]


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    errors = validate_manifests(root)
    pending = missing_production_files(root)

    print("AI — Living Character preflight")
    for error in errors:
        print(f"ERROR: {error}")
    for rel in pending:
        print(f"PENDING: {rel}")
    if errors:
        print("Result: FAIL — resolve manifest/schema errors.")
        return 1
    if pending:
        print("Result: NOT EXPORT-READY — production files are missing.")
        return 2
    print("Result: manifest and file checks passed; validate the Cubism project in a target runtime.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
