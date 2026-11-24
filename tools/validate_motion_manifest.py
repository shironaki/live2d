#!/usr/bin/env python3
"""Validate renderer-neutral motion clips against Ai's parameter manifest."""
from __future__ import annotations
import json
import math
from pathlib import Path, PurePosixPath
from typing import Any

EASINGS = {"linear", "smoothstep", "hold"}


def _finite(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def validate_motion_manifest(root: Path) -> list[str]:
    errors: list[str] = []
    params_path = root / "model/parameters.json"
    manifest_path = root / "model/motions.json"
    try:
        params = json.loads(params_path.read_text(encoding="utf-8"))
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, json.JSONDecodeError) as exc:
        return [f"Cannot read motion validation inputs: {exc}"]

    definitions: dict[str, tuple[float, float]] = {}
    raw_params = params.get("parameters") if isinstance(params, dict) else None
    if not isinstance(raw_params, list):
        return ["model/parameters.json must contain a parameters array"]
    for index, item in enumerate(raw_params):
        if not isinstance(item, dict):
            errors.append(f"Parameter #{index + 1} must be an object")
            continue
        param_id = item.get("id")
        low, default, high = item.get("min"), item.get("default"), item.get("max")
        if not isinstance(param_id, str) or not param_id.strip():
            errors.append(f"Parameter #{index + 1} has an invalid id")
            continue
        if param_id in definitions:
            errors.append(f"Duplicate parameter ID: {param_id}")
            continue
        if not all(_finite(v) for v in (low, default, high)) or not low <= default <= high:
            errors.append(f"Invalid range/default for parameter {param_id}")
            continue
        definitions[param_id] = (low, high)

    entries = manifest.get("clips") if isinstance(manifest, dict) else None
    if not isinstance(entries, list) or not entries:
        return errors + ["model/motions.json must contain a non-empty clips array"]

    seen_ids: set[str] = set()
    seen_files: set[str] = set()
    for index, entry in enumerate(entries):
        label = f"motion #{index + 1}"
        if not isinstance(entry, dict):
            errors.append(f"{label} must be an object")
            continue
        clip_id, relative = entry.get("id"), entry.get("file")
        if not isinstance(clip_id, str) or not clip_id.strip():
            errors.append(f"{label} has an invalid id")
            continue
        if clip_id in seen_ids:
            errors.append(f"Duplicate motion id: {clip_id}")
        seen_ids.add(clip_id)
        if (not isinstance(relative, str) or not relative.strip() or
                "\\" in relative or PurePosixPath(relative).is_absolute() or
                ".." in PurePosixPath(relative).parts or not relative.endswith(".json")):
            errors.append(f"{label} has an unsafe relative JSON file path")
            continue
        if relative in seen_files:
            errors.append(f"Duplicate motion file: {relative}")
        seen_files.add(relative)
        clip_path = root / "model" / relative
        try:
            clip = json.loads(clip_path.read_text(encoding="utf-8"))
        except (OSError, UnicodeError, json.JSONDecodeError) as exc:
            errors.append(f"Cannot read {relative}: {exc}")
            continue
        if not isinstance(clip, dict):
            errors.append(f"{relative} must contain an object")
            continue
        if clip.get("id") != clip_id:
            errors.append(f"{relative}: clip id does not match manifest id {clip_id}")
        duration = clip.get("durationMs")
        if not _finite(duration) or duration <= 0:
            errors.append(f"{relative}: durationMs must be positive and finite")
            continue
        if not isinstance(clip.get("loop"), bool):
            errors.append(f"{relative}: loop must be boolean")
        entry_kind = entry.get("kind")
        if entry_kind is not None:
            if entry_kind not in {"loop", "one-shot"}:
                errors.append(f"{label} kind must be 'loop' or 'one-shot'")
            elif isinstance(clip.get("loop"), bool) and (entry_kind == "loop") != clip["loop"]:
                errors.append(f"{relative}: loop={clip['loop']} conflicts with manifest kind={entry_kind!r}")
        priority = clip.get("priority")
        if priority is not None and (not _finite(priority) or priority < 0):
            errors.append(f"{relative}: priority must be finite and non-negative")
        for fade in ("fadeInMs", "fadeOutMs"):
            value = clip.get(fade, 0)
            if not _finite(value) or value < 0:
                errors.append(f"{relative}: {fade} must be finite and non-negative")
        tracks = clip.get("tracks")
        if not isinstance(tracks, list) or not tracks:
            errors.append(f"{relative}: tracks must be a non-empty array")
            continue
        seen_tracks: set[str] = set()
        for track_index, track in enumerate(tracks):
            track_label = f"{relative}: track #{track_index + 1}"
            if not isinstance(track, dict):
                errors.append(f"{track_label} must be an object")
                continue
            param_id = track.get("parameter")
            if not isinstance(param_id, str) or param_id not in definitions:
                errors.append(f"{track_label} references unknown parameter {param_id!r}")
                continue
            if param_id in seen_tracks:
                errors.append(f"{relative}: duplicate track for {param_id}")
            seen_tracks.add(param_id)
            keyframes = track.get("keyframes")
            if not isinstance(keyframes, list) or len(keyframes) < 2:
                errors.append(f"{track_label} needs at least two keyframes")
                continue
            previous_time = -math.inf
            for frame_index, frame in enumerate(keyframes):
                frame_label = f"{track_label} keyframe #{frame_index + 1}"
                if not isinstance(frame, dict):
                    errors.append(f"{frame_label} must be an object")
                    continue
                time_ms, value = frame.get("timeMs"), frame.get("value")
                if not _finite(time_ms) or not _finite(value):
                    errors.append(f"{frame_label} needs finite timeMs and value")
                    continue
                if time_ms <= previous_time or time_ms < 0 or time_ms > duration:
                    errors.append(f"{frame_label} time must strictly increase within clip duration")
                low, high = definitions[param_id]
                if value < low or value > high:
                    errors.append(f"{frame_label} value {value} is outside {param_id} range [{low}, {high}]")
                easing = frame.get("easing")
                if easing is not None and (not isinstance(easing, str) or easing not in EASINGS):
                    errors.append(f"{frame_label} has unsupported easing {easing!r}")
                previous_time = time_ms
            if not isinstance(keyframes[0], dict) or keyframes[0].get("timeMs") != 0:
                errors.append(f"{track_label} must start at 0ms")
            if not isinstance(keyframes[-1], dict) or keyframes[-1].get("timeMs") != duration:
                errors.append(f"{track_label} must end at durationMs")
    return errors


def main() -> int:
    root = Path(__file__).resolve().parents[1]
    errors = validate_motion_manifest(root)
    if errors:
        print("Motion manifest validation: FAIL")
        for error in errors:
            print(f"ERROR: {error}")
        return 1
    print("Motion manifest validation: PASS")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
