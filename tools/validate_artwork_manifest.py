#!/usr/bin/env python3
"""Validate the machine-readable Live2D artwork layer specification.

This checks the production plan, not image pixels or PSD editability.
"""
from __future__ import annotations

import fnmatch
import json
from pathlib import Path
from typing import Any


def validate_manifest(data: Any) -> list[str]:
    errors: list[str] = []
    if not isinstance(data, dict):
        return ["Manifest root must be an object"]
    if data.get("schemaVersion") != 1:
        errors.append("schemaVersion must be 1")
    if data.get("character") != "Ai":
        errors.append("character must be Ai")
    if data.get("status") != "SPECIFICATION_ONLY_NOT_PRODUCTION_ART":
        errors.append("status must explicitly identify this as a specification, not production artwork")

    canvas = data.get("canvas")
    if not isinstance(canvas, dict):
        errors.append("canvas must be an object")
    else:
        for key in ("width", "height", "bitDepth"):
            if not isinstance(canvas.get(key), int) or isinstance(canvas.get(key), bool) or canvas[key] <= 0:
                errors.append(f"canvas.{key} must be a positive integer")
        if canvas.get("colorMode") != "RGB":
            errors.append("canvas.colorMode must be RGB")
        if canvas.get("background") != "transparent":
            errors.append("canvas.background must be transparent")

    groups = data.get("groups")
    if not isinstance(groups, list) or not groups:
        errors.append("groups must be a non-empty array")
        groups = []

    group_ids: set[str] = set()
    layer_ids: set[str] = set()
    all_layers: list[str] = []
    for index, group in enumerate(groups):
        if not isinstance(group, dict):
            errors.append(f"group #{index + 1} must be an object")
            continue
        group_id = group.get("id")
        if not isinstance(group_id, str) or not group_id.strip():
            errors.append(f"group #{index + 1} has an invalid id")
        elif group_id in group_ids:
            errors.append(f"duplicate group id: {group_id}")
        else:
            group_ids.add(group_id)
        if not isinstance(group.get("required"), bool) or not isinstance(group.get("export"), bool):
            errors.append(f"group {group_id!r} must define boolean required/export")
        if not isinstance(group.get("purpose"), str) or not group["purpose"].strip():
            errors.append(f"group {group_id!r} has no purpose")
        layers = group.get("layers")
        if not isinstance(layers, list) or (group.get("required") and not layers):
            errors.append(f"required group {group_id!r} must contain layers")
            continue
        for layer_index, layer in enumerate(layers):
            if not isinstance(layer, dict):
                errors.append(f"group {group_id!r} layer #{layer_index + 1} must be an object")
                continue
            layer_id = layer.get("id")
            if not isinstance(layer_id, str) or not layer_id.strip():
                errors.append(f"group {group_id!r} contains a layer with invalid id")
                continue
            if layer_id in layer_ids:
                errors.append(f"duplicate layer id: {layer_id}")
            else:
                layer_ids.add(layer_id)
                all_layers.append(layer_id)
            for flag in ("required", "deformable", "hiddenCoverageRequired"):
                if not isinstance(layer.get(flag), bool):
                    errors.append(f"layer {layer_id!r} must define boolean {flag}")
            if layer.get("deformable") and not layer.get("hiddenCoverageRequired"):
                errors.append(f"deformable layer {layer_id!r} must require hidden overlap coverage")

    coverage = data.get("requiredHiddenCoverage")
    if not isinstance(coverage, list) or not coverage:
        errors.append("requiredHiddenCoverage must be a non-empty array")
    else:
        for index, item in enumerate(coverage):
            if not isinstance(item, dict) or not isinstance(item.get("under"), list):
                errors.append(f"hidden coverage rule #{index + 1} is malformed")
                continue
            for pattern in item["under"]:
                if not isinstance(pattern, str) or not any(fnmatch.fnmatchcase(layer, pattern) for layer in all_layers):
                    errors.append(f"hidden coverage pattern matches no declared layer: {pattern!r}")

    gates = data.get("approvalGates")
    lower_group = next(
        (group for group in groups if isinstance(group, dict) and group.get("id") == "10_LowerBody"),
        None,
    )
    if not isinstance(gates, dict):
        errors.append("approvalGates must be an object")
    else:
        lower_state = gates.get("lowerBodyExtension")
        if lower_state == "REQUIRES_USER_APPROVAL":
            if not isinstance(lower_group, dict) or lower_group.get("approvalRequired") is not True:
                errors.append("10_LowerBody must set approvalRequired=true while lowerBodyExtension requires approval")
        elif lower_state == "APPROVED_AS_WORKING_CONCEPT_PRODUCTION_ART_PENDING":
            if not isinstance(lower_group, dict) or lower_group.get("approvalRequired") is not False:
                errors.append("10_LowerBody must set approvalRequired=false for accepted working concept")
            if not isinstance(lower_group, dict) or lower_group.get("visualReviewRequired") is not True:
                errors.append("10_LowerBody must keep visualReviewRequired=true until final PSD review")
        else:
            errors.append(
                "approvalGates.lowerBodyExtension must be REQUIRES_USER_APPROVAL or "
                "APPROVED_AS_WORKING_CONCEPT_PRODUCTION_ART_PENDING"
            )
        acceptance_doc = gates.get("artworkAcceptance")
        if (
            not isinstance(acceptance_doc, str)
            or not acceptance_doc.endswith(".md")
            or Path(acceptance_doc).is_absolute()
            or ".." in Path(acceptance_doc).parts
        ):
            errors.append("approvalGates.artworkAcceptance must be a safe relative .md path")
    return errors


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    manifest_path = root / "artwork/layer_manifest.json"
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        print(f"ERROR: cannot read artwork/layer_manifest.json: {exc}")
        return 1

    errors = validate_manifest(data)
    for error in errors:
        print(f"ERROR: {error}")
    if errors:
        print("Result: FAIL — fix the layer specification.")
        return 1

    print(f"Layer specification valid: {len(data['groups'])} groups, "
          f"{sum(len(group['layers']) for group in data['groups'])} declared layers.")
    for rel in (data.get("sourceArtwork"), data.get("referenceArtwork")):
        if isinstance(rel, str) and not (root / rel).is_file():
            print(f"PENDING: {rel}")
    print("Note: this validates manifest structure only, not PSD pixels, layer contents, or Cubism import.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
