/**
 * AudioLipsyncController — Honest 3-Band Acoustic Envelope Viseme Driver &
 * Conversational Presence State Machine for Аи (`Ai`) v11.0.
 *
 * Transparency contract (Section 8.2 & Section 14):
 *   - Operates strictly on real acoustic signal observables (RMS loudness, derivative/onset,
 *     low/mid/high spectral band energy when an `AnalyserNode` is attached, plus pause &
 *     absence/return timing) — NEVER fakes semantic speech comprehension!
 *   - Drives 5 VRM vowel blendshapes (`aa`, `ih`, `ou`, `ee`, `oh`), speech-onset attention,
 *     sudden loud-peak startle, phrase-end nod/smile, and long-absence / user-return warmth.
 */

import * as THREE from "../vendor/three.module.min.js";

export class AudioLipsyncController {
  constructor({ vrm, reactionController, ikSolver }) {
    this.vrm = vrm;
    this.reactions = reactionController;
    this.ikSolver = ikSolver;

    this.analyser = null;
    this._freqBins = null;

    // External scalar fallback (`setMouthOpen(0..1)`) when Studio audio engine feeds amplitude directly
    this.externalMouthLevel = 0;

    // Smoothed viseme weights
    this.visemes = { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 };

    // Conversational acoustic state machine
    this.voiceState = "quiet"; // 'quiet' | 'speaking' | 'pause' | 'long_silence'
    this._prevLevel = 0;
    this._speakingDuration = 0;
    this._silenceDuration = 0;
    this._loudCooldown = 0;
    this._time = 0;
  }

  attachAnalyserNode(analyserNode) {
    this.analyser = analyserNode || null;
    if (this.analyser) {
      this._freqBins = new Uint8Array(this.analyser.frequencyBinCount);
    } else {
      this._freqBins = null;
    }
  }

  setMouthOpen(level01) {
    this.externalMouthLevel = THREE.MathUtils.clamp(Number(level01) || 0, 0, 1);
  }

  notifyUserPresence() {
    if (this.voiceState === "long_silence" && this._silenceDuration > 22) {
      // Warm welcome-back perk when user returns after long quiet!
      this.reactions?.triggerReactiveEmotion("happy", 2.2);
    }
    this._silenceDuration = 0;
    if (this.voiceState === "long_silence") {
      this.voiceState = "quiet";
    }
  }

  update(dt) {
    this._time += dt;
    if (this._loudCooldown > 0) this._loudCooldown -= dt;

    let level = this.externalMouthLevel;
    let lowE = level * 0.65;
    let midE = level * 0.50;
    let highE = level * 0.30;

    // If a live WebAudio `AnalyserNode` is attached, extract real 3-band spectral energy!
    if (this.analyser && this._freqBins) {
      this.analyser.getByteFrequencyData(this._freqBins);
      const n = this._freqBins.length;
      const bandAvg = (i0, i1) => {
        const a = Math.max(0, Math.min(n - 1, i0));
        const b = Math.max(a + 1, Math.min(n, i1));
        let sum = 0;
        for (let i = a; i < b; i++) sum += this._freqBins[i];
        return sum / ((b - a) * 255);
      };
      lowE = bandAvg(2, Math.max(4, Math.floor(n * 0.06)));
      midE = bandAvg(Math.floor(n * 0.06), Math.max(8, Math.floor(n * 0.22)));
      highE = bandAvg(Math.floor(n * 0.22), Math.max(12, Math.floor(n * 0.48)));
      const specLevel = THREE.MathUtils.clamp((lowE * 0.5 + midE * 0.38 + highE * 0.12) * 2.1, 0, 1);
      level = Math.max(level, specLevel);
    }

    const onsetRate = dt > 1e-4 ? (level - this._prevLevel) / dt : 0;
    this._prevLevel = level;

    const isVocal = level > 0.055;

    // 1. Acoustic State Machine (`quiet` <-> `speaking` <-> `pause` <-> `long_silence`)
    if (isVocal) {
      if (this.voiceState === "long_silence") {
        // User returned with voice after extended silence!
        this.reactions?.triggerReactiveEmotion("happy", 2.4);
      } else if (this.voiceState !== "speaking" && this._silenceDuration > 0.8) {
        // Speech onset -> attentive focus!
        this.reactions?.triggerReactiveEmotion("attentive", 1.1);
      }

      // Sudden loud peak (laugh / clap / shout spike) -> startled blink & micro-recoil!
      if (level > 0.76 && onsetRate > 4.5 && this._loudCooldown <= 0) {
        this._loudCooldown = 2.0;
        this.reactions?.triggerReactiveEmotion("surprised", 1.2);
        this.ikSolver?.applyTouchRecoil("head", new THREE.Vector3(0, 0.08, -0.35), 0.45);
      }

      this.voiceState = "speaking";
      this._speakingDuration += dt;
      this._silenceDuration = 0;
    } else {
      if (this.voiceState === "speaking" && this._speakingDuration > 0.55) {
        this.voiceState = "pause";
        // Gentle acknowledging smile + soft head nod at end of spoken phrase!
        this.reactions?.triggerReactiveEmotion("relaxed", 1.6);
        this.ikSolver?.addCaressLean(0, -0.10);
      }
      this._speakingDuration = 0;
      this._silenceDuration += dt;

      if (this._silenceDuration > 25.0 && this.voiceState !== "long_silence") {
        this.voiceState = "long_silence";
        this.reactions?.triggerReactiveEmotion("relaxed", 3.5);
      } else if (this._silenceDuration > 1.2 && this.voiceState === "pause") {
        this.voiceState = "quiet";
      }
    }

    // 2. Band-Weighted Natural 5-Vowel Viseme Blending (`aa`, `ih`, `ou`, `ee`, `oh`)
    let goalAa = 0;
    let goalOh = 0;
    let goalEe = 0;
    let goalIh = 0;
    let goalOu = 0;

    if (isVocal) {
      const mod = 0.5 + 0.5 * Math.sin(this._time * 13.5);
      goalAa = THREE.MathUtils.clamp(lowE * 1.15 * (0.65 + 0.35 * mod), 0, 0.92);
      goalOh = THREE.MathUtils.clamp(lowE * 0.55 * (1 - mod), 0, 0.52);
      goalEe = THREE.MathUtils.clamp(midE * 0.68 * mod, 0, 0.55);
      goalIh = THREE.MathUtils.clamp(highE * 0.72, 0, 0.45);
      goalOu = THREE.MathUtils.clamp(lowE * 0.32 * (0.5 + 0.5 * Math.cos(this._time * 9.2)), 0, 0.38);
    }

    const k = 1 - Math.exp((isVocal ? -22 : -16) * dt);
    const exp = this.vrm?.expressionManager;
    for (const [key, goal] of [
      ["aa", goalAa],
      ["oh", goalOh],
      ["ee", goalEe],
      ["ih", goalIh],
      ["ou", goalOu],
    ]) {
      this.visemes[key] = THREE.MathUtils.lerp(this.visemes[key], goal, k);
      if (exp) exp.setValue(key, this.visemes[key]);
    }

    return isVocal;
  }
}
