#!/usr/bin/env python3
"""Validate Ai model manifests and report missing production inputs."""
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
REQUIRED_EXPORTS = ("model/Ai.moc3", "model/Ai.model3.json", "model/Ai.physics3.json")
ALLOWED_BLEND_MODES = {"Add", "Multiply", "Overwrite"}


def _read_json(path: Path, errors: list[str], root: Path) -> Any | None:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        errors.append(f"Cannot read {path.relative_to(root)}: {exc}")
        return None


def _finite_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _safe_relative_file(base: Path, relative: Any) -> Path | None:
    if not isinstance(relative, str) or not relative.strip():
        return None
    rel = Path(relative)
    if rel.is_absolute() or ".." in rel.parts:
        return None
    return base / rel


def validate_manifests(root: Path) -> list[str]:
    errors: list[str] = []
    params = _read_json(root / "model/parameters.json", errors, root)
    parameter_ranges: dict[str, tuple[float, float]] = {}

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
                values = [item.get("min"), item.get("default"), item.get("max")]
                if not all(_finite_number(value) for value in values):
                    errors.append(f"{label} ({param_id}) must have finite numeric min/default/max")
                elif not values[0] <= values[1] <= values[2]:
                    errors.append(f"Invalid min/default/max order for {param_id}")
                elif isinstance(param_id, str) and param_id not in parameter_ranges:
                    parameter_ranges[param_id] = (values[0], values[2])
            missing = sorted(REQUIRED_PARAMETER_IDS - set(parameter_ranges))
            if missing:
                errors.append("Missing required parameter IDs: " + ", ".join(missing))

    manifest = _read_json(root / "model/expressions.json", errors, root)
    declared_expressions: dict[str, str] = {}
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
                expression_path = _safe_relative_file(root / "model", rel)
                if expression_path is None or not rel.endswith(".exp3.json"):
                    errors.append(f"{label} file must be a safe relative .exp3.json path")
                    continue
                if isinstance(name, str) and name.strip():
                    declared_expressions[name] = rel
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
                    if not isinstance(param_id, str) or param_id not in parameter_ranges:
                        errors.append(f"{rel}: unknown/invalid parameter ID {param_id!r}")
                    elif param_id in seen_expression_ids:
                        errors.append(f"{rel}: duplicate parameter ID {param_id}")
                    else:
                        seen_expression_ids.add(param_id)
                    value = parameter.get("Value")
                    if not _finite_number(value):
                        errors.append(f"{rel}: Value for {param_id!r} must be finite numeric")
                    elif isinstance(param_id, str) and param_id in parameter_ranges:
                        low, high = parameter_ranges[param_id]
                        if not low <= value <= high:
                            errors.append(f"{rel}: Value {value} is outside {param_id} range [{low}, {high}]")
                    if parameter.get("Blend") not in ALLOWED_BLEND_MODES:
                        errors.append(f"{rel}: invalid Blend for {param_id!r}")

    contract = _read_json(root / "model/input_contract.json", errors, root)
    if contract is not None:
        if not isinstance(contract, dict) or not isinstance(contract.get("inputs"), list):
            errors.append("model/input_contract.json must contain an 'inputs' array")
        else:
            seen_inputs: set[str] = set()
            for index, item in enumerate(contract["inputs"]):
                if not isinstance(item, dict):
                    errors.append(f"input mapping #{index + 1} must be an object")
                    continue
                input_name, param_id = item.get("input"), item.get("parameter")
                if not isinstance(input_name, str) or not input_name.strip():
                    errors.append(f"input mapping #{index + 1} has an invalid input name")
                elif input_name in seen_inputs:
                    errors.append(f"Duplicate runtime input: {input_name}")
                else:
                    seen_inputs.add(input_name)
                if not isinstance(param_id, str) or param_id not in parameter_ranges:
                    errors.append(f"Runtime input {input_name!r} maps to unknown parameter {param_id!r}")
                for range_key in ("inputRange", "parameterRange"):
                    value_range = item.get(range_key)
                    if (not isinstance(value_range, list) or len(value_range) != 2
                            or not all(_finite_number(value) for value in value_range)
                            or value_range[0] > value_range[1]):
                        errors.append(f"Runtime input {input_name!r} has invalid {range_key}")
                    elif range_key == "parameterRange" and isinstance(param_id, str) and param_id in parameter_ranges:
                        low, high = parameter_ranges[param_id]
                        if value_range[0] < low or value_range[1] > high:
                            errors.append(f"Runtime input {input_name!r} exceeds {param_id} model range")
            audio = contract.get("audio", {})
            if isinstance(audio, dict):
                audio_param = audio.get("parameter")
                if not isinstance(audio_param, str) or audio_param not in parameter_ranges:
                    errors.append("Audio mapping points to an unknown parameter")
            triggers = contract.get("expressionTriggers")
            if isinstance(triggers, list) and declared_expressions:
                trigger_map: dict[str, str] = {}
                for trigger in triggers:
                    if isinstance(trigger, dict) and isinstance(trigger.get("event"), str):
                        trigger_map[trigger["event"]] = str(trigger.get("file", ""))
                for exp_name, exp_file in declared_expressions.items():
                    if trigger_map.get(exp_name) != exp_file:
                        errors.append(
                            f"Expression {exp_name!r} in model/expressions.json is missing or mismatched in input_contract.json expressionTriggers"
                        )
    return errors


def missing_production_files(root: Path) -> list[str]:
    required = ("artwork/source/ai_fullbody.psd", "artwork/source/ai_reference.jpg", *REQUIRED_EXPORTS)
    return [rel for rel in required if not (root / rel).is_file()]


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    errors = validate_manifests(root)
    from validate_artwork_manifest import validate_manifest as validate_artwork
    from validate_cubism_package import validate_cubism_package
    from validate_motion_manifest import validate_motion_manifest
    from validate_rig_spec import validate_rig_spec

    errors.extend(validate_motion_manifest(root))
    artwork_path = root / "artwork/layer_manifest.json"
    artwork_data = _read_json(artwork_path, errors, root)
    if artwork_data is not None:
        errors.extend(validate_artwork(artwork_data))
    rig_data = _read_json(root / "model/rig_spec.json", errors, root)
    params_data = _read_json(root / "model/parameters.json", errors, root)
    if rig_data is not None and params_data is not None:
        errors.extend(validate_rig_spec(rig_data, params_data))
    model3_path = root / "model/Ai.model3.json"
    if model3_path.is_file():
        errors.extend(validate_cubism_package(model3_path, parameter_manifest_path=root / "model/parameters.json"))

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
