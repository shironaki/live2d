# Runtime input contract

This document defines a renderer-neutral input boundary. It does not implement a renderer and does not claim that the character rig exists yet.

## Adapter responsibilities
1. Normalize incoming tracking/audio values to the ranges in `model/input_contract.json`.
2. Clamp values before passing them to Cubism parameters.
3. Smooth tracking values to avoid jitter; use the per-channel time constants in the contract as starting points.
4. Calibrate axis signs on the target device. Camera coordinate conventions differ between SDKs.
5. Return missing tracking channels to neutral rather than freezing the last extreme value.
6. Keep emotion selection separate from continuous tracking and speech mouth-open input.

## Expression versus tracking priority
Expression files currently use Overwrite blending. The runtime should apply the selected expression as a discrete layer, then apply live tracking/audio inputs in the host's intended priority order. Confirm the chosen Cubism runtime's blending behavior before finalizing the adapter. Do not assume a template's values are visually correct until tested against the actual rig.

## Speech
The current mouth mapping is amplitude-driven and opens `ParamMouthOpenY`. Natural speech animation requires mouth-shape/viseme artwork and a phoneme or viseme stream. Do not describe amplitude-only mouth movement as full lip sync.

## Physics
Hair and jacket physics drivers are listed as parameter outputs, not direct motion definitions. Tune them only after meshes, deformers, and physics groups exist in Cubism. Use damping and output clamps to prevent jitter and clipping.

## Missing-input behavior
- No face tracking: ease head, body, and gaze to neutral.
- No speech signal: set mouth-open to zero.
- No expression event: use the rig's neutral state.
- Runtime error: retain a static fallback portrait rather than crashing the host application.
