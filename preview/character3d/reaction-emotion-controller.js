/**
 * ReactionEmotionController — Multi-Channel Facial Expressions, Tactile State Reactions,
 * Saccadic Gaze, Leg Weight-Shift & Autonomous Living Micro-Habits for Аи (`Ai`) v11.0.
 *
 * Ensures Аи behaves like a living, breathing presence rather than a looping mannequin:
 *   - Smoothly damped expression blending (`neutral`, `happy`, `shy`, `sad`, `angry`,
 *     `surprised`, `relaxed`, `playful`, `attentive`) + temporary reactive overrides
 *   - Stochastic single/double eye-blinking & micro-saccades around the gaze target
 *   - Non-periodic (golden-ratio incommensurate) subtle weight transfer between legs &
 *     shoulder relaxation during standing idle
 *   - Collision-safe autonomous & tactile self-adjustments (`fix_hair`, `fix_choker`,
 *     `fix_sleeve`, `fix_skirt`, `touch_cheek`, `handshake`) that cleanly auto-release!
 */

import * as THREE from "../vendor/three.module.min.js";

export const EMOTION_PROFILES_3D = {
  neutral: { happy: 0.06, angry: 0, sad: 0, relaxed: 0.14, surprised: 0 },
  happy: { happy: 0.88, angry: 0, sad: 0, relaxed: 0.16, surprised: 0 },
  shy: { happy: 0.30, angry: 0.08, sad: 0.24, relaxed: 0.32, surprised: 0.10 },
  sad: { happy: 0, angry: 0, sad: 0.86, relaxed: 0, surprised: 0 },
  angry: { happy: 0, angry: 0.85, sad: 0, relaxed: 0, surprised: 0 },
  surprised: { happy: 0.05, angry: 0, sad: 0, relaxed: 0, surprised: 0.92 },
  relaxed: { happy: 0.22, angry: 0, sad: 0, relaxed: 0.82, surprised: 0 },
  attentive: { happy: 0.18, angry: 0, sad: 0, relaxed: 0.10, surprised: 0.22 },
  playful: { happy: 0.65, angry: 0, sad: 0, relaxed: 0.28, surprised: 0.14 },
};

const AI_LINES_RU = {
  caress_hair: [
    { t: "Мм… продолжай гладить по голове, мне так спокойно рядом с тобой ♡" },
    { t: "Осторожнее с чёлкой~ хотя ладно, у тебя очень тёплая ладонь…" },
    { t: "Хех, причёску растреплешь… но мне нравится ♡" },
  ],
  caress_cheek: [
    { t: "Твоя рука такая тёплая… не смотри так пристально, смущаешь ♡" },
    { t: "Мм~ если будешь так нежно гладить по щеке, я совсем растаю…" },
  ],
  poke_face: [
    { t: "Эй! Зачем тыкаешь в щёчку? Кусну ведь~" },
    { t: "Моргнула от неожиданности! Ну и шуточки у тебя~" },
  ],
  poke_shy: [
    { t: "Э-эй!.. Полегче, там вообще-то чувствительно! 😳" },
    { t: "Ну ты даёшь… сердце аж подпрыгнуло…" },
  ],
  tickle_belly: [
    { t: "Ахах, стой-стой, на животике щекотно же!!" },
    { t: "Эй, не щекочи талию — щекотно же!! ♡" },
  ],
  poke_shoulder: [
    { t: "М? Хотел позвать или просто любуешься моими плечами?~" },
    { t: "Косуха специально спущена с плеч — красиво же, правда? ♡", needs: ["jacket"] },
  ],
  touch_skirt: [
    { t: "Осторожнее с цепочкой-сердечком и складками юбки~ 😳", needs: ["skirt"] },
    { t: "Эй, юбка короткая, не балуйся слишком сильно!", needs: ["skirt"] },
    { t: "Осторожно там с бёдрами~ 😳" },
  ],
  touch_choker: [
    { t: "Нравится мой кожаный чокер с колечком? Моя любимая деталь ♡", needs: ["choker"] },
    { t: "Не тяни за колечко чокера~ а то подойду ещё ближе…", needs: ["choker"] },
    { t: "Гладь по шее нежнее~ ♡" },
  ],
  touch_sleeve: [
    { t: "Настоящая плотная кожа — обожаю эту косуху~", needs: ["jacket"] },
    { t: "Поправляешь мне рукав? Какая забота ♡" },
  ],
  touch_legs: [
    { t: "Гартер на правом бедре держит чулки идеально, правда?~", needs: ["stockings"] },
    { t: "Осторожнее с капроном чулок, он тонкий ♡", needs: ["stockings"] },
    { t: "Осторожнее с ножками~ ♡" },
  ],
  touch_boots: [
    { t: "Тяжёлые лакированные берцы на платформе — в моём стиле!", needs: ["boots"] },
    { t: "Шесть серебряных пряжек застёгивать долго, зато как смотрятся~", needs: ["boots"] },
    { t: "Стопы щекотать не буду, обещаю~ ♡" },
  ],
  touch_hand: [
    { t: "Хочешь подержаться за руку?.. Держи крепче ♡" },
    { t: "Переплести пальцы с тобой — лучшая идея за сегодня ♡" },
  ],
  caress_warm: [
    { t: "Мм… так приятно, когда ты рядом и прикасаешься нежно ♡" },
    { t: "Тёплое прикосновение… не убирай руку~" },
  ],
};

let _lineCursor = 0;
function pickLine(key, equipped = null) {
  // Outfit-aware: lines tagged `needs: [slot…]` are only used when every required slot is equipped.
  const slots = equipped instanceof Set ? equipped : new Set(equipped || []);
  const raw = AI_LINES_RU[key] || AI_LINES_RU.caress_warm;
  const arr = raw.filter((entry) => !entry.needs || entry.needs.every((slot) => slots.has(slot)));
  const pool = arr.length > 0 ? arr : AI_LINES_RU.caress_warm;
  const line = pool[_lineCursor % pool.length];
  _lineCursor += 1;
  return line.t;
}

const AUTONOMOUS_HABITS = ["fix_hair", "fix_choker", "fix_skirt", "hands_on_waist"];

export class ReactionEmotionController {
  constructor({ vrm, ikSolver, animController, lookAtTarget, getEquippedItems }) {
    this.vrm = vrm;
    this.ikSolver = ikSolver;
    this.anim = animController;
    this.lookAtTarget = lookAtTarget;
    this.getEquippedItems = typeof getEquippedItems === "function" ? getEquippedItems : null;

    // Base user-selected emotion + decaying reactive emotion overlay
    this.baseEmotion = "neutral";
    this.reactiveEmotion = null;
    this.reactiveTimer = 0;
    this.reactiveWeight = 0;

    // Smoothed expression channel weights
    this._currentExp = { happy: 0.06, angry: 0, sad: 0, relaxed: 0.14, surprised: 0 };

    // Natural eye-blinking state (supports occasional natural double-blink!)
    this._blinkTimer = 2.6;
    this._blinkPhase = -1;
    this._pendingDoubleBlink = false;

    // Saccadic gaze micro-offsets
    this._saccadeOffset = new THREE.Vector2(0, 0);
    this._saccadeGoal = new THREE.Vector2(0, 0);
    this._saccadeTimer = 1.8;

    // Temporary contact-pose gesture timer (for reactive & autonomous habits)
    this._tempPoseId = null;
    this._tempPoseTimer = 0;

    // Autonomous idle micro-habit scheduler
    this._idleCalmTimer = 0;
    this._nextHabitThreshold = 17.5;
    this._habitCursor = 0;

    // Non-periodic autonomous posture clock
    this._lifeClock = 0;
  }

  _equippedSlots() {
    try {
      return this.getEquippedItems ? this.getEquippedItems() : new Set();
    } catch {
      return new Set();
    }
  }

  setBaseEmotion(emotionId) {
    this.baseEmotion = emotionId in EMOTION_PROFILES_3D ? emotionId : "neutral";
    this.reactiveTimer = 0;
  }

  triggerReactiveEmotion(emotionId, durationSec = 2.4) {
    if (!(emotionId in EMOTION_PROFILES_3D)) return;
    this.reactiveEmotion = emotionId;
    this.reactiveTimer = durationSec;
    this.reactiveWeight = 1.0;
  }

  triggerTemporaryContactPose(poseId, durationSec = 2.1) {
    if (!this.ikSolver) return;
    // Never clobber an explicit user-locked contact pose!
    if (this.ikSolver.activeContactPose && !this._tempPoseId) return;
    this._tempPoseId = poseId;
    this._tempPoseTimer = durationSec;
    this.ikSolver.setContactPose(poseId);
  }

  notifyAnticipation(zoneId, proximity01) {
    // Subtle attentive perk when hand approaches face/hair/hand!
    if (this.reactiveTimer <= 0.2 && proximity01 > 0.4) {
      this.triggerReactiveEmotion("attentive", 0.65);
    }
  }

  notifyTouchStart(zoneId) {
    this._idleCalmTimer = 0;
    if (zoneId.startsWith("cheek") || zoneId.startsWith("hair")) {
      this.triggerReactiveEmotion("relaxed", 1.2);
    }
  }

  sustainCaress(kind, duration) {
    this._idleCalmTimer = 0;
    if (kind === "hair" || kind === "cheek") {
      this.triggerReactiveEmotion(duration > 0.8 ? "happy" : "relaxed", 1.4);
    } else if (kind === "shoulder") {
      this.triggerReactiveEmotion("relaxed", 1.2);
    } else if (kind === "shy") {
      this.triggerReactiveEmotion("shy", 1.6);
    }
  }

  triggerTactileEvent(eventId, meta = {}) {
    this._idleCalmTimer = 0;
    // Force an immediate natural blink on startled pokes!
    if (eventId.startsWith("poke_")) {
      this._blinkPhase = 0;
    }

    switch (eventId) {
      case "poke_face":
        this.triggerReactiveEmotion("surprised", 1.8);
        return { emotion: "surprised", captionRu: pickLine("poke_face", this._equippedSlots()) };

      case "poke_shy":
        this.triggerReactiveEmotion("shy", 2.8);
        this.anim?.crossFadeToClip("shy", { loop: false, fadeSec: 0.24 });
        return { emotion: "shy", captionRu: pickLine("poke_shy", this._equippedSlots()) };

      case "tickle_belly":
        this.triggerReactiveEmotion("playful", 2.5);
        this.triggerTemporaryContactPose("hands_on_belly", 2.0);
        return { emotion: "playful", pose: "hands_on_belly", captionRu: pickLine("tickle_belly", this._equippedSlots()) };

      case "poke_shoulder":
        this.triggerReactiveEmotion("attentive", 1.8);
        return { emotion: "attentive", captionRu: pickLine("poke_shoulder", this._equippedSlots()) };

      case "poke_surprise":
        this.triggerReactiveEmotion("surprised", 2.0);
        return { emotion: "surprised", captionRu: pickLine("poke_face", this._equippedSlots()) };

      case "touch_skirt":
        this.triggerReactiveEmotion("shy", 2.6);
        this.triggerTemporaryContactPose("fix_skirt", 2.2);
        return { emotion: "shy", pose: "fix_skirt", captionRu: pickLine("touch_skirt", this._equippedSlots()) };

      case "touch_choker":
        this.triggerReactiveEmotion("playful", 2.2);
        this.triggerTemporaryContactPose("fix_choker", 2.0);
        return { emotion: "playful", pose: "fix_choker", captionRu: pickLine("touch_choker", this._equippedSlots()) };

      case "touch_sleeve":
        this.triggerReactiveEmotion("attentive", 2.0);
        this.triggerTemporaryContactPose("fix_sleeve", 2.1);
        return { emotion: "attentive", pose: "fix_sleeve", captionRu: pickLine("touch_sleeve", this._equippedSlots()) };

      case "touch_legs":
        this.triggerReactiveEmotion("playful", 2.2);
        return { emotion: "playful", captionRu: pickLine("touch_legs", this._equippedSlots()) };

      case "touch_boots":
        this.triggerReactiveEmotion("playful", 2.0);
        return { emotion: "playful", captionRu: pickLine("touch_boots", this._equippedSlots()) };

      case "touch_hand":
      case "hold_hand":
        this.triggerReactiveEmotion("happy", 2.6);
        this.triggerTemporaryContactPose("handshake", 2.4);
        return { emotion: "happy", pose: "handshake", captionRu: pickLine("touch_hand", this._equippedSlots()) };

      case "caress_hair_done":
        this.triggerReactiveEmotion("happy", 2.8);
        this.triggerTemporaryContactPose("fix_hair", 1.9);
        return { emotion: "happy", pose: "fix_hair", captionRu: pickLine("caress_hair", this._equippedSlots()) };

      case "caress_cheek_done":
        this.triggerReactiveEmotion("happy", 2.8);
        this.triggerTemporaryContactPose("touch_cheek", 1.9);
        return { emotion: "happy", pose: "touch_cheek", captionRu: pickLine("caress_cheek", this._equippedSlots()) };

      default:
        this.triggerReactiveEmotion("happy", 2.2);
        return { emotion: "happy", captionRu: pickLine("caress_warm", this._equippedSlots()) };
    }
  }

  update(dt, { pointerNdc, isSpeaking, locomotionMode, manualPossessionActive } = {}) {
    this._lifeClock += dt;
    const exp = this.vrm?.expressionManager;

    // 1. Decay reactive emotion smoothly back to baseEmotion
    if (this.reactiveTimer > 0) {
      this.reactiveTimer -= dt;
      if (this.reactiveTimer <= 0) {
        this.reactiveWeight = Math.max(0, this.reactiveWeight - dt * 1.8);
      }
    } else if (this.reactiveWeight > 0) {
      this.reactiveWeight = Math.max(0, this.reactiveWeight - dt * 1.8);
    }

    const baseP = EMOTION_PROFILES_3D[this.baseEmotion] || EMOTION_PROFILES_3D.neutral;
    const reactP =
      this.reactiveEmotion && this.reactiveWeight > 0.001
        ? EMOTION_PROFILES_3D[this.reactiveEmotion] || baseP
        : baseP;

    const smoothK = 1 - Math.exp(-9.5 * dt);
    for (const ch of ["happy", "angry", "sad", "relaxed", "surprised"]) {
      const goal = THREE.MathUtils.lerp(baseP[ch] || 0, reactP[ch] || 0, this.reactiveWeight);
      this._currentExp[ch] = THREE.MathUtils.lerp(this._currentExp[ch], goal, smoothK);
      if (exp) exp.setValue(ch, this._currentExp[ch]);
    }

    // 2. Stochastic Natural Eye-Blinking (with 22% chance of double-blink, suppressed during deep happy/relaxed eye-smile)
    if (exp) {
      const eyeSmile = this._currentExp.happy > 0.72 || this._currentExp.relaxed > 0.75;
      this._blinkTimer -= dt;
      if (this._blinkTimer <= 0 && this._blinkPhase < 0) {
        this._blinkPhase = 0;
        this._pendingDoubleBlink = !this._pendingDoubleBlink && Math.random() < 0.22;
      }
      if (this._blinkPhase >= 0) {
        this._blinkPhase += dt / 0.14;
        if (this._blinkPhase >= 1) {
          this._blinkPhase = -1;
          exp.setValue("blink", 0);
          this._blinkTimer = this._pendingDoubleBlink ? 0.11 : 2.3 + Math.random() * 3.4;
          if (this._pendingDoubleBlink) this._pendingDoubleBlink = false;
        } else {
          const bVal = eyeSmile ? 0.25 : Math.sin(this._blinkPhase * Math.PI);
          exp.setValue("blink", bVal);
        }
      }
    }

    // 3. Saccadic Gaze + Smooth LookAt Convergence
    this._saccadeTimer -= dt;
    if (this._saccadeTimer <= 0) {
      this._saccadeTimer = 0.9 + Math.random() * 2.2;
      const amp = isSpeaking ? 0.025 : 0.055;
      this._saccadeGoal.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp * 0.7);
    }
    this._saccadeOffset.lerp(this._saccadeGoal, 1 - Math.exp(-14 * dt));

    if (this.lookAtTarget) {
      const gx = (pointerNdc?.x || 0) * 0.72 + this._saccadeOffset.x;
      const gy = 1.40 + (pointerNdc?.y || 0) * 0.42 + this._saccadeOffset.y;
      const goalLook = new THREE.Vector3(gx, gy, 1.85);
      this.lookAtTarget.position.lerp(goalLook, 1 - Math.exp(-8.5 * dt));
    }

    // 4. Release temporary contact pose cleanly when timer expires
    if (this._tempPoseId) {
      this._tempPoseTimer -= dt;
      if (this._tempPoseTimer <= 0) {
        if (this.ikSolver?.activeContactPose === this._tempPoseId) {
          this.ikSolver.setContactPose(null);
        }
        this._tempPoseId = null;
      }
    }

    // 5. Non-periodic Autonomous Living Weight-Shift & Subtle Self-Grooming Micro-Habits during calm Idle!
    const isCalmStandingIdle =
      (locomotionMode === "idle" || !locomotionMode) &&
      !manualPossessionActive &&
      !this.ikSolver?.activeContactPose &&
      this.anim?.currentClipId === "idle";

    if (isCalmStandingIdle && this.ikSolver) {
      // Golden-ratio incommensurate weight shift between left & right legs (`+-1.1cm` X) so it never loops mechanically!
      const t = this._lifeClock;
      const swayX = 0.0075 * Math.sin(t * 0.43) + 0.0045 * Math.sin(t * 0.71 + 1.1);
      this.ikSolver.hipsOffset.x = THREE.MathUtils.lerp(this.ikSolver.hipsOffset.x, swayX, 1 - Math.exp(-3 * dt));

      this._idleCalmTimer += dt;
      if (this._idleCalmTimer >= this._nextHabitThreshold) {
        this._idleCalmTimer = 0;
        this._nextHabitThreshold = 18.0 + Math.random() * 11.0;
        const habit = AUTONOMOUS_HABITS[this._habitCursor % AUTONOMOUS_HABITS.length];
        this._habitCursor += 1;
        this.triggerTemporaryContactPose(habit, 2.0);
      }
    }
  }
}
