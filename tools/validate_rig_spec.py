#!/usr/bin/env python3
"""Validate Ai's renderer-neutral rig design against parameter definitions."""
from __future__ import annotations
import json
from pathlib import Path
from typing import Any

def validate_rig_spec(spec: Any, parameter_manifest: Any) -> list[str]:
    errors: list[str] = []
    if not isinstance(spec, dict): return ["Rig spec root must be an object"]
    if spec.get("schemaVersion") != 1: errors.append("schemaVersion must be 1")
    if spec.get("character") != "Ai": errors.append("character must be Ai")
    if spec.get("status") != "RIG_DESIGN_SPECIFICATION_NOT_CUBISM_PROJECT":
        errors.append("status must clearly identify a design spec, not a Cubism project")
    params = parameter_manifest.get("parameters") if isinstance(parameter_manifest, dict) else None
    if not isinstance(params, list): return errors + ["Parameter manifest must contain a parameters array"]
    definitions = {p.get("id"): p for p in params if isinstance(p, dict)}
    if len(definitions) != len(params): errors.append("Parameter IDs must be present and unique")
    meshes = spec.get("meshGroups")
    if not isinstance(meshes, list) or not meshes:
        errors.append("meshGroups must be a non-empty array"); meshes = []
    mesh_ids: set[str] = set(); deformer_ids: set[str] = set()
    for i, mesh in enumerate(meshes):
        if not isinstance(mesh, dict):
            errors.append(f"mesh group #{i+1} must be an object"); continue
        mid = mesh.get("id")
        if not isinstance(mid, str) or not mid.strip(): errors.append(f"mesh group #{i+1} has invalid id")
        elif mid in mesh_ids: errors.append(f"duplicate mesh group: {mid}")
        else: mesh_ids.add(mid)
        if not isinstance(mesh.get("drawOrder"), int): errors.append(f"mesh group {mid!r} needs integer drawOrder")
        if not isinstance(mesh.get("deformers"), list) or not mesh["deformers"]:
            errors.append(f"mesh group {mid!r} needs deformers")
        else:
            for item in mesh["deformers"]:
                if not isinstance(item, str) or not item.strip(): errors.append(f"mesh group {mid!r} has invalid deformer id")
                elif item in deformer_ids: errors.append(f"duplicate deformer id: {item}")
                else: deformer_ids.add(item)
        if not isinstance(mesh.get("parameters"), list) or not mesh["parameters"]:
            errors.append(f"mesh group {mid!r} needs parameter bindings")
        else:
            for pid in mesh["parameters"]:
                if pid not in definitions: errors.append(f"mesh group {mid!r} references unknown parameter: {pid}")
    order = spec.get("deformerOrder")
    if not isinstance(order, list) or not order: errors.append("deformerOrder must be a non-empty array")
    else:
        if len(order) != len(set(order)): errors.append("deformerOrder contains duplicate IDs")
        unknown = [item for item in order if item not in deformer_ids and item != "Character_Root"]
        if unknown: errors.append(f"deformerOrder references undeclared deformers: {unknown}")
    physics = spec.get("physicsGroups")
    if not isinstance(physics, list): errors.append("physicsGroups must be an array"); physics = []
    physics_ids: set[str] = set()
    for i, group in enumerate(physics):
        if not isinstance(group, dict):
            errors.append(f"physics group #{i+1} must be an object"); continue
        gid = group.get("id")
        if not isinstance(gid, str) or not gid.strip() or gid in physics_ids:
            errors.append(f"physics group #{i+1} has invalid or duplicate id")
        physics_ids.add(gid)
        for field in ("input", "output"):
            if group.get(field) not in definitions: errors.append(f"physics group {gid!r} references unknown {field} parameter")
        for field in ("stiffness", "damping", "delay"):
            value = group.get(field)
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not 0 <= value <= 1:
                errors.append(f"physics group {gid!r} {field} must be between 0 and 1")
    if not isinstance(spec.get("drawOrderRules"), list) or not spec["drawOrderRules"]: errors.append("drawOrderRules must be a non-empty array")
    if not isinstance(spec.get("releaseGates"), list) or not spec["releaseGates"]: errors.append("releaseGates must be a non-empty array")
    return errors

def main() -> int:
    root = Path(__file__).resolve().parent.parent
    try:
        spec = json.loads((root / "model/rig_spec.json").read_text(encoding="utf-8"))
        params = json.loads((root / "model/parameters.json").read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        print(f"ERROR: {exc}"); return 1
    errors = validate_rig_spec(spec, params)
    for error in errors: print(f"ERROR: {error}")
    if errors: print("Result: FAIL"); return 1
    print(f"Rig design valid: {len(spec['meshGroups'])} mesh groups, {len(spec['deformerOrder'])} deformer-order entries, {len(spec['physicsGroups'])} physics groups.")
    print("Note: validates design references only; no PSD/Cubism project is inspected.")
    return 0

if __name__ == "__main__": raise SystemExit(main())
