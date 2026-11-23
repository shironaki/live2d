#!/usr/bin/env python3
"""Validate a Cubism Editor runtime export package (Gate C).

Checks .model3.json references, .moc3 binary signature, PNG texture headers,
.physics3.json structure/parameter bindings, and exported .exp3.json /
.motion3.json schemas. Rejects renderer-neutral template files masquerading
as Cubism Editor exports.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path, PurePosixPath
from typing import Any

PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
MOC3_MAGIC = b"MOC3"
MIN_MOC3_BYTES = 64


def _safe_package_file(package_dir: Path, relative: Any) -> Path | None:
    if not isinstance(relative, str) or not relative.strip() or "\\" in relative:
        return None
    posix = PurePosixPath(relative)
    if posix.is_absolute() or ".." in posix.parts:
        return None
    return package_dir / Path(*posix.parts)


def _load_known_parameters(parameter_manifest_path: Path | None, errors: list[str]) -> set[str] | None:
    if parameter_manifest_path is None:
        return None
    try:
        payload = json.loads(parameter_manifest_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        errors.append(f"Cannot read parameter manifest {parameter_manifest_path.name}: {exc}")
        return None
    items = payload.get("parameters") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        errors.append("Parameter manifest must contain a parameters array")
        return None
    return {item["id"] for item in items if isinstance(item, dict) and isinstance(item.get("id"), str)}


def validate_cubism_package(
    model3_path: Path,
    *,
    parameter_manifest_path: Path | None = None,
    require_physics: bool = True,
) -> list[str]:
    errors: list[str] = []
    if not model3_path.is_file():
        return [f"Missing model3 manifest: {model3_path}"]

    known_params = _load_known_parameters(parameter_manifest_path, errors)
    package_dir = model3_path.parent

    try:
        model3 = json.loads(model3_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        return errors + [f"Cannot parse {model3_path.name}: {exc}"]

    if not isinstance(model3, dict):
        return errors + [f"{model3_path.name} root must be an object"]

    version = model3.get("Version")
    if not isinstance(version, int) or isinstance(version, bool) or version < 3:
        errors.append(f"{model3_path.name}: Version must be an integer >= 3")

    refs = model3.get("FileReferences")
    if not isinstance(refs, dict):
        return errors + [f"{model3_path.name}: FileReferences must be an object"]

    # 1. .moc3 binary check
    moc_rel = refs.get("Moc")
    moc_path = _safe_package_file(package_dir, moc_rel)
    if moc_path is None or not str(moc_rel).endswith(".moc3"):
        errors.append("FileReferences.Moc must be a safe relative .moc3 path")
    elif not moc_path.is_file():
        errors.append(f"Missing compiled Moc file: {moc_rel}")
    else:
        header = moc_path.read_bytes()[:64]
        file_size = moc_path.stat().st_size
        if file_size < MIN_MOC3_BYTES or header[:4] != MOC3_MAGIC:
            errors.append(f"{moc_rel} is not a valid compiled Cubism MOC3 binary")
        elif not (1 <= header[4] <= 6):
            errors.append(f"{moc_rel} has unsupported MOC3 format version: {header[4]}")

    # 2. Textures check
    textures = refs.get("Textures")
    if not isinstance(textures, list) or not textures:
        errors.append("FileReferences.Textures must be a non-empty array")
    else:
        for index, tex_rel in enumerate(textures):
            tex_path = _safe_package_file(package_dir, tex_rel)
            if tex_path is None or not str(tex_rel).lower().endswith(".png"):
                errors.append(f"Texture #{index + 1} must be a safe relative .png path")
            elif not tex_path.is_file():
                errors.append(f"Missing referenced texture: {tex_rel}")
            elif tex_path.read_bytes()[:8] != PNG_MAGIC:
                errors.append(f"Referenced texture is not a valid PNG: {tex_rel}")

    # 3. Physics check
    physics_rel = refs.get("Physics")
    if physics_rel is None:
        if require_physics:
            errors.append("FileReferences.Physics is required for Ai production package")
    else:
        physics_path = _safe_package_file(package_dir, physics_rel)
        if physics_path is None or not str(physics_rel).endswith(".physics3.json"):
            errors.append("FileReferences.Physics must be a safe relative .physics3.json path")
        elif not physics_path.is_file():
            errors.append(f"Missing referenced physics file: {physics_rel}")
        else:
            try:
                physics = json.loads(physics_path.read_text(encoding="utf-8"))
            except (OSError, UnicodeError, json.JSONDecodeError) as exc:
                errors.append(f"Cannot parse {physics_rel}: {exc}")
            else:
                if not isinstance(physics, dict) or not isinstance(physics.get("Version"), int) or physics["Version"] < 3:
                    errors.append(f"{physics_rel}: Version must be an integer >= 3")
                settings = physics.get("PhysicsSettings") if isinstance(physics, dict) else None
                if not isinstance(settings, list) or not settings:
                    errors.append(f"{physics_rel}: PhysicsSettings must be a non-empty array")
                elif known_params is not None:
                    for setting in settings:
                        if not isinstance(setting, dict):
                            continue
                        for io_key, endpoint_key in (("Input", "Source"), ("Output", "Destination")):
                            for item in setting.get(io_key, []) if isinstance(setting.get(io_key), list) else []:
                                endpoint = item.get(endpoint_key) if isinstance(item, dict) else None
                                if (
                                    isinstance(endpoint, dict)
                                    and endpoint.get("Target") == "Parameter"
                                    and endpoint.get("Id") not in known_params
                                ):
                                    errors.append(
                                        f"{physics_rel}: {io_key} references undeclared parameter {endpoint.get('Id')!r}"
                                    )

    # 4. Expressions check
    expressions = refs.get("Expressions")
    if expressions is not None:
        if not isinstance(expressions, list):
            errors.append("FileReferences.Expressions must be an array when present")
        else:
            seen_exp: set[str] = set()
            for index, entry in enumerate(expressions):
                if not isinstance(entry, dict):
                    errors.append(f"Expression #{index + 1} must be an object")
                    continue
                name, exp_rel = entry.get("Name"), entry.get("File")
                if not isinstance(name, str) or not name.strip():
                    errors.append(f"Expression #{index + 1} requires a non-empty Name")
                elif name in seen_exp:
                    errors.append(f"Duplicate expression Name in model3: {name}")
                else:
                    seen_exp.add(name)
                exp_path = _safe_package_file(package_dir, exp_rel)
                if exp_path is None or not str(exp_rel).endswith(".exp3.json"):
                    errors.append(f"Expression {name!r} File must be a safe relative .exp3.json path")
                elif not exp_path.is_file():
                    errors.append(f"Missing referenced expression file: {exp_rel}")
                else:
                    try:
                        exp_data = json.loads(exp_path.read_text(encoding="utf-8"))
                    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
                        errors.append(f"Cannot parse {exp_rel}: {exc}")
                    else:
                        if not isinstance(exp_data, dict) or exp_data.get("Type") != "Live2D Expression":
                            errors.append(f"{exp_rel}: Type must be 'Live2D Expression'")
                        elif known_params is not None and isinstance(exp_data.get("Parameters"), list):
                            for param in exp_data["Parameters"]:
                                if isinstance(param, dict) and param.get("Id") not in known_params:
                                    errors.append(
                                        f"{exp_rel}: expression references undeclared parameter {param.get('Id')!r}"
                                    )

    # 5. Motions check (must be Cubism .motion3.json, never renderer-neutral templates)
    motions = refs.get("Motions")
    if motions is not None:
        if not isinstance(motions, dict):
            errors.append("FileReferences.Motions must be an object when present")
        else:
            for group_name, items in motions.items():
                if not isinstance(items, list):
                    errors.append(f"Motions[{group_name!r}] must be an array")
                    continue
                for index, entry in enumerate(items):
                    mot_rel = entry.get("File") if isinstance(entry, dict) else None
                    mot_path = _safe_package_file(package_dir, mot_rel)
                    if mot_path is None or not str(mot_rel).endswith(".motion3.json"):
                        errors.append(
                            f"Motions[{group_name!r}][{index}] File must be a safe relative .motion3.json path"
                        )
                    elif not mot_path.is_file():
                        errors.append(f"Missing referenced motion3 file: {mot_rel}")
                    else:
                        try:
                            mot_data = json.loads(mot_path.read_text(encoding="utf-8"))
                        except (OSError, UnicodeError, json.JSONDecodeError) as exc:
                            errors.append(f"Cannot parse {mot_rel}: {exc}")
                        else:
                            if not isinstance(mot_data, dict):
                                errors.append(f"{mot_rel} must contain a JSON object")
                            elif "tracks" in mot_data or mot_data.get("Version", 0) < 3 or not isinstance(mot_data.get("Curves"), list):
                                errors.append(
                                    f"{mot_rel} is not a Cubism .motion3.json export (missing Version >= 3 / Curves)"
                                )

    # 6. Groups check (EyeBlink / LipSync)
    groups = model3.get("Groups")
    if groups is not None:
        if not isinstance(groups, list):
            errors.append("Groups must be an array when present")
        else:
            for index, group in enumerate(groups):
                if (
                    not isinstance(group, dict)
                    or group.get("Target") not in {"Parameter", "PartOpacity"}
                    or not isinstance(group.get("Name"), str)
                    or not isinstance(group.get("Ids"), list)
                ):
                    errors.append(f"Groups[{index}] must define Target, Name, and Ids array")
                elif group["Target"] == "Parameter" and known_params is not None:
                    for pid in group["Ids"]:
                        if pid not in known_params:
                            errors.append(f"Groups[{group['Name']!r}] references undeclared parameter {pid!r}")

    return errors


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "model3",
        nargs="?",
        type=Path,
        default=root / "model/Ai.model3.json",
        help="Path to .model3.json (defaults to model/Ai.model3.json).",
    )
    parser.add_argument(
        "--parameters",
        type=Path,
        default=root / "model/parameters.json",
        help="Path to canonical parameter manifest.",
    )
    parser.add_argument("--allow-no-physics", action="store_true")
    args = parser.parse_args()

    if not args.model3.is_file():
        print(f"PENDING: {args.model3} does not exist yet (Cubism export not delivered).")
        return 2

    errors = validate_cubism_package(
        args.model3,
        parameter_manifest_path=args.parameters if args.parameters.is_file() else None,
        require_physics=not args.allow_no_physics,
    )
    if errors:
        print("Cubism package validation: FAIL")
        for error in errors:
            print(f"ERROR: {error}")
        return 1
    print(f"Cubism package validation: PASS ({args.model3.name})")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
