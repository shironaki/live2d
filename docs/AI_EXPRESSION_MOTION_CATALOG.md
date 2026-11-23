# Ai — expression and motion catalogue

Status: behavioural design catalogue. Existing renderer-neutral expression and motion JSON files remain the executable templates; this document defines the intended performance and review criteria. It does not claim exported Cubism `.exp3.json` or `.motion3.json` assets.

## Expressions

| Expression | Eyes | Brows | Mouth | Accent / intent |
|---|---|---|---|---|
| Neutral | relaxed, attentive | level | closed neutral | default resting face |
| Smile | gently narrowed | relaxed | soft positive curve | warm, restrained |
| Shy | gaze slightly down | inner brows raised | small closed smile | optional cheek blush |
| Curious | gaze toward focus | one/both raised | small parted | slight head tilt |
| Laugh | crescent eyes | lifted | open smile | subtle shoulder bounce |
| Surprised | wide | raised | small O | brief, not held |
| Sad | softened/downcast | inner brows raised | downturned | slower blink |
| Angry | narrowed | lowered/inward | firm frown | controlled, not exaggerated |

Supplementary parameter templates retained in `model/expressions.json`:
- `happy` — bright cheerful eyes and open smile (`expressions/happy.exp3.json`).
- `annoyed` — milder restrained frown (`expressions/annoyed.exp3.json`).
- `sleepy` — half-lidded relaxed eyes (`expressions/sleepy.exp3.json`).

Expressions are mutually cross-faded, not stacked as independent absolute poses. Blink and gaze remain live controls. A temporary expression (`setExpression(name, { holdMs })`) automatically cross-fades back to the selected base expression after its hold duration.

## Motion clips

| Clip | Type | Suggested duration | Performance |
|---|---|---:|---|
| idle | loop | 4–7 s | breathing, tiny head drift, hair settles |
| blink | one-shot | 180–260 ms | close, brief hold, reopen; randomised interval in host |
| curious | one-shot | 1.0–1.5 s | head tilt, gaze shift, slight brow raise, settle |
| greeting | one-shot | 1.5–2.2 s | small head nod and hand wave if hand art is rigged |
| laugh | one-shot | 1.6–2.5 s | smile, mouth open, brief shoulder movement |
| farewell | one-shot | 1.4–2.0 s | soft smile, small wave/nod, return to idle |

## Playback and blending rules

- Idle loops only while no higher-priority one-shot is active.
- Blink may interrupt idle but must not interrupt a deliberate closed-eye expression.
- One-shot clips have a clear return-to-neutral tail; no abrupt parameter snap.
- Head/torso motion amplitudes stay within the ranges in `model/parameters.json`.
- Physics is applied after authored pose composition and is clamped to safe parameter ranges.
- A motion requiring a hand wave must be marked unavailable until the hand meshes and arm deformers exist.
- Audio lip-sync controls mouth opening; expression controls mouth form. Avoid two systems writing the same parameter without a defined blend policy.

## Review checklist

- Does the expression read clearly at chat-avatar size and full model size?
- Does it preserve Ai's recognisable red eyes, long black hair with crimson accents, choker and outfit?
- Are both eyes symmetrical where intended, while allowing deliberate asymmetry?
- Does each motion settle without a visible jump?
- Are all keyframes inside parameter bounds and timelines monotonic?

## Source of truth

The canonical manifests are `model/expressions.json`, `model/expressions/*.exp3.json`, `model/motions.json`, and `model/motions/*.json`. The `.exp3.json` filenames in this repository currently contain parameter templates, not Cubism Editor exports.
