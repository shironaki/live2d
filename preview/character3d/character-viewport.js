import * as THREE from "../vendor/three.module.min.js";
import { OrbitControls } from "../vendor/OrbitControls.js";
import {
  createCharacterSkeleton,
  SoftBodyRigPhysics,
  createSkeletonVisualizer,
} from "./skeleton-rig.js";
import { DynamicFaceTexture } from "./face-texture.js";
import { createCharacterAnatomy } from "./anatomy-meshes.js";
import { Wardrobe3DManager } from "./wardrobe-3d.js";
import { CharacterMotion3DController } from "./motion-3d.js";

/**
 * Primary 360° WebGL 3D Character Studio Viewport (`Three.js` + `OrbitControls` + 59-Bone Rig).
 *
 * Supports:
 *   - All-around 360° mouse/touch orbit + 10 instant camera presets (`Спереди`, `Слева`, `Справа`,
 *     `Сзади`, `Сверху`, `Снизу`, `3/4`, `Портрет`, `Лицо`, `Авто-облёт 360°`)
 *   - 3 visual inspection modes: `character` (Full 3D), `skeleton` (X-Ray 59-Bone Copy), `anatomy` (Base Sculpture)
 *   - Raycast 3D touch zones + soft-body bust/hair/skirt physics + 3D cloth grab, stretch & tearing
 */

export const CAMERA_3D_PRESETS = {
  front: { pos: [0, 0.94, 2.92], target: [0, 0.87, 0], fov: 36, label: "Спереди" },
  three_quarter: { pos: [1.46, 0.98, 2.48], target: [0, 0.87, 0], fov: 36, label: "3/4 Ракурс" },
  left: { pos: [-2.88, 0.93, 0.04], target: [0, 0.87, 0], fov: 36, label: "Слева" },
  right: { pos: [2.88, 0.93, 0.04], target: [0, 0.87, 0], fov: 36, label: "Справа" },
  back: { pos: [0, 0.94, -2.92], target: [0, 0.87, 0], fov: 36, label: "Сзади" },
  top: { pos: [0, 3.08, 0.34], target: [0, 0.92, 0], fov: 38, label: "Сверху" },
  bottom: { pos: [0, -0.68, 0.78], target: [0, 0.84, 0], fov: 40, label: "Снизу" },
  bust: { pos: [0.12, 1.28, 1.24], target: [0, 1.23, 0], fov: 34, label: "Портрет" },
  face: { pos: [0, 1.50, 0.68], target: [0, 1.49, 0], fov: 32, label: "Лицо / Кисти" },
};

/**
 * Assemble the pure 3D character rig + meshes + wardrobe (reusable in both WebGL and headless Node QA!).
 */
export function buildCharacter3DSceneGraph(options = {}) {
  const root = new THREE.Group();
  root.name = "AiCharacter3DRoot";

  const rig = createCharacterSkeleton();
  root.add(rig.rootBone);

  const faceTexture = new DynamicFaceTexture({
    size: 1024,
    canvas: options.faceCanvas || null,
  });

  const anatomy = createCharacterAnatomy(rig, faceTexture);
  root.add(anatomy.group);

  const wardrobe = new Wardrobe3DManager(rig, {
    createCanvas: options.createCanvas || null,
  });
  root.add(wardrobe.group);

  const skeletonHelper = createSkeletonVisualizer(rig);
  skeletonHelper.visible = false;
  root.add(skeletonHelper);

  const motion = new CharacterMotion3DController(rig);
  const physics = new SoftBodyRigPhysics(rig);

  // Initialize into natural standing pose immediately
  motion.update(0.016, {});
  physics.step(0.016, {});

  return {
    root,
    rig,
    faceTexture,
    anatomy,
    wardrobe,
    skeletonHelper,
    motion,
    physics,
  };
}

export class Character3DViewport {
  constructor(container, callbacks = {}) {
    this.container = container;
    this.callbacks = callbacks;

    this.scene = new THREE.Scene();

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 30);
    this.camera.position.set(...CAMERA_3D_PRESETS.front.pos);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.className = "webgl-character-canvas";
    this.container.appendChild(this.renderer.domElement);

    // 360° All-Around OrbitControls (allows full top 0° and bottom 180° inspection!)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.rotateSpeed = 0.85;
    this.controls.zoomSpeed = 0.95;
    this.controls.panSpeed = 0.75;
    this.controls.minDistance = 0.42;
    this.controls.maxDistance = 5.5;
    this.controls.minPolarAngle = 0.02;            // Full top-down `Сверху`!
    this.controls.maxPolarAngle = Math.PI - 0.02;  // Full bottom-up `Снизу`!
    this.controls.target.set(...CAMERA_3D_PRESETS.front.target);
    this.controls.autoRotate = false;
    this.controls.autoRotateSpeed = 2.2;
    this.controls.update();

    this._setupStudioLightingAndPedestal();

    // Build Ai 3D Character Graph
    this.char = buildCharacter3DSceneGraph();
    this.scene.add(this.char.root);

    // Camera transition state
    this.camTransition = null;
    this.activeCameraPreset = "front";
    this.viewMode = "character"; // "character" | "skeleton" | "anatomy"
    this.interactionTool = "touch"; // "touch" | "tear"
    this.savedWardrobeBeforeAnatomy = null;

    // Raycasting & 3D Cloth Grab state
    this.raycaster = new THREE.Raycaster();
    this.pointerNDC = new THREE.Vector2();
    this.pointerDownPos = null;
    this.clothGrab = null;

    this._bindPointerEvents();
    this.resize();
  }

  _setupStudioLightingAndPedestal() {
    // Warm anime hemisphere fill + crisp key light + crimson/cool rim accents for sculptural 3D depth!
    const hemi = new THREE.HemisphereLight(0xfff5f7, 0x3b2838, 1.35);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff8f4, 1.45);
    keyLight.position.set(1.6, 2.5, 2.8);
    this.scene.add(keyLight);

    const rimBackLeft = new THREE.DirectionalLight(0xff5c8a, 0.65);
    rimBackLeft.position.set(-2.2, 1.9, -2.0);
    this.scene.add(rimBackLeft);

    const rimBackRight = new THREE.DirectionalLight(0x7dd3fc, 0.50);
    rimBackRight.position.set(2.2, 1.7, -2.2);
    this.scene.add(rimBackRight);

    const bottomBounce = new THREE.DirectionalLight(0xfbe7df, 0.38);
    bottomBounce.position.set(0, -2.0, 1.0);
    this.scene.add(bottomBounce);

    // Translucent Studio Turntable Ring (never blocks bottom view `Снизу`!)
    const pedestalGroup = new THREE.Group();
    pedestalGroup.name = "StudioPedestal";

    const outerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.485, 72),
      new THREE.MeshBasicMaterial({
        color: 0xe11d48,
        transparent: true,
        opacity: 0.45,
        side: THREE.DoubleSide,
      })
    );
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.001;
    pedestalGroup.add(outerRing);

    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(0.24, 0.248, 64),
      new THREE.MeshBasicMaterial({
        color: 0x94a3b8,
        transparent: true,
        opacity: 0.25,
        side: THREE.DoubleSide,
      })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.001;
    pedestalGroup.add(innerRing);

    // Top-side-only subtle contact shadow disc (invisible from below `Снизу` because FrontSide faces +Y!)
    const shadowDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.46, 64),
      new THREE.MeshBasicMaterial({
        color: 0x09060d,
        transparent: true,
        opacity: 0.34,
        side: THREE.FrontSide,
        depthWrite: false,
      })
    );
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = 0.0005;
    pedestalGroup.add(shadowDisc);

    this.scene.add(pedestalGroup);
  }

  resize() {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(320, rect.width || 800);
    const h = Math.max(320, rect.height || 700);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  setCameraPreset(presetId, instant = false) {
    if (presetId === "turntable") {
      this.controls.autoRotate = !this.controls.autoRotate;
      return this.controls.autoRotate;
    }
    const p = CAMERA_3D_PRESETS[presetId];
    if (!p) return false;
    this.activeCameraPreset = presetId;

    if (instant) {
      this.camera.position.set(...p.pos);
      this.camera.fov = p.fov;
      this.camera.updateProjectionMatrix();
      this.controls.target.set(...p.target);
      this.controls.update();
      this.camTransition = null;
      return true;
    }

    this.camTransition = {
      elapsed: 0,
      duration: 0.48,
      fromPos: this.camera.position.clone(),
      toPos: new THREE.Vector3(...p.pos),
      fromTarget: this.controls.target.clone(),
      toTarget: new THREE.Vector3(...p.target),
      fromFov: this.camera.fov,
      toFov: p.fov,
    };
    return true;
  }

  setAutoRotate(enabled) {
    this.controls.autoRotate = Boolean(enabled);
  }

  setViewMode(mode, currentWardrobeEquipped = null) {
    this.viewMode = mode;
    if (mode === "skeleton") {
      this.char.anatomy.setXRayMode(true);
      this.char.wardrobe.setXRayMode(true);
      this.char.skeletonHelper.visible = true;
    } else if (mode === "anatomy") {
      this.char.anatomy.setXRayMode(false);
      this.char.wardrobe.setXRayMode(false);
      this.char.skeletonHelper.visible = false;
      // Show sculpted base anatomy in minimal classic lingerie so full proportions/back/legs/arms are clear!
      this.char.wardrobe.applyEquipped({
        underwear: (currentWardrobeEquipped && currentWardrobeEquipped.underwear) || "classic_black",
        top: "none",
        bottom: "none",
        outerwear: "none",
        legwear: "none",
        footwear: "none",
        choker: "ring_choker",
        hairStyle: (currentWardrobeEquipped && currentWardrobeEquipped.hairStyle) || "short_bob",
      });
    } else {
      this.char.anatomy.setXRayMode(false);
      this.char.wardrobe.setXRayMode(false);
      this.char.skeletonHelper.visible = false;
      if (currentWardrobeEquipped) {
        this.char.wardrobe.applyEquipped(currentWardrobeEquipped);
      }
    }
  }

  syncWardrobe(equipped) {
    if (this.viewMode === "anatomy") return;
    this.char.wardrobe.applyEquipped(equipped);
  }

  setInteractionTool(tool) {
    this.interactionTool = tool === "tear" ? "tear" : "touch";
    this.renderer.domElement.style.cursor = this.interactionTool === "tear" ? "crosshair" : "grab";
  }

  _updateNDC(clientX, clientY) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointerNDC.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.pointerNDC.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    return rect;
  }

  _bindPointerEvents() {
    const dom = this.renderer.domElement;

    dom.addEventListener("pointerdown", (e) => {
      this._updateNDC(e.clientX, e.clientY);
      this.pointerDownPos = { x: e.clientX, y: e.clientY, button: e.button };

      if (this.interactionTool === "tear" && e.button === 0) {
        this.raycaster.setFromCamera(this.pointerNDC, this.camera);
        const tearMeshes = this.char.wardrobe.getTearableMeshes();
        const hits = this.raycaster.intersectObjects(tearMeshes, false);
        if (hits.length > 0) {
          const h = hits[0];
          const localPt = h.object.worldToLocal(h.point.clone());
          this.controls.enabled = false; // Lock camera orbit while stretching/tearing 3D fabric!
          this.clothGrab = {
            mesh: h.object,
            uv: h.uv ? h.uv.clone() : null,
            localPoint: localPt,
            worldStart: h.point.clone(),
            startClientX: e.clientX,
            startClientY: e.clientY,
            lastTearDist: 0,
          };
          dom.setPointerCapture(e.pointerId);
        }
      }
    });

    dom.addEventListener("pointermove", (e) => {
      const rect = this._updateNDC(e.clientX, e.clientY);

      // Update 3D Eye/Head Gaze tracking relative to projected 3D Head position!
      const headWorld = new THREE.Vector3();
      this.char.rig.boneMap.Head.getWorldPosition(headWorld);
      headWorld.y += 0.06;
      const headProj = headWorld.project(this.camera);
      if (this.callbacks.onHoverGaze) {
        const gx = THREE.MathUtils.clamp((this.pointerNDC.x - headProj.x) * 1.4, -1, 1);
        const gy = THREE.MathUtils.clamp((this.pointerNDC.y - headProj.y) * 1.6, -1, 1);
        this.callbacks.onHoverGaze(gx, gy);
      }

      if (this.clothGrab) {
        const dxPx = e.clientX - this.clothGrab.startClientX;
        const dyPx = e.clientY - this.clothGrab.startClientY;
        const distPx = Math.hypot(dxPx, dyPx);

        // Map screen drag into camera-plane 3D world displacement!
        const camRight = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
        const camUp = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1).normalize();
        const camFwd = new THREE.Vector3();
        this.camera.getWorldDirection(camFwd);

        const scale = 0.00065 * this.camera.position.distanceTo(this.clothGrab.worldStart);
        const worldDelta = new THREE.Vector3()
          .addScaledVector(camRight, dxPx * scale)
          .addScaledVector(camUp, -dyPx * scale)
          .addScaledVector(camFwd, -0.015); // pull slightly outward toward camera!

        this.char.wardrobe.stretchGarmentAt(this.clothGrab.mesh, this.clothGrab.localPoint, worldDelta);

        // Progressive tearing every 26 px of pull tension!
        if (distPx - this.clothGrab.lastTearDist >= 26) {
          this.clothGrab.lastTearDist = distPx;
          // Re-raycast to track moving UV tear line if still over garment
          this.raycaster.setFromCamera(this.pointerNDC, this.camera);
          const nextHits = this.raycaster.intersectObject(this.clothGrab.mesh, false);
          const uvHit = nextHits.length > 0 && nextHits[0].uv ? nextHits[0].uv : this.clothGrab.uv;
          const localHit =
            nextHits.length > 0
              ? this.clothGrab.mesh.worldToLocal(nextHits[0].point.clone())
              : this.clothGrab.localPoint;

          const res = this.char.wardrobe.tearGarmentAt(
            this.clothGrab.mesh,
            uvHit,
            localHit,
            { x: dxPx, y: dyPx },
            Math.min(1.6, 0.7 + distPx / 90)
          );
          this.char.physics.impulseBust((dxPx > 0 ? 1 : -1) * 0.05, 0.14, 0.09);
          if (res.torn && this.callbacks.onClothTear) {
            this.callbacks.onClothTear(res, this.char.wardrobe.getDamageSummary());
          }
        }
      }
    });

    const finishPointer = (e) => {
      if (this.clothGrab) {
        // Also allow quick click-snip tear if user clicked cleanly on a garment in tear mode!
        const dxPx = e.clientX - this.clothGrab.startClientX;
        const dyPx = e.clientY - this.clothGrab.startClientY;
        if (Math.hypot(dxPx, dyPx) < 12 && this.clothGrab.lastTearDist === 0) {
          const res = this.char.wardrobe.tearGarmentAt(
            this.clothGrab.mesh,
            this.clothGrab.uv,
            this.clothGrab.localPoint,
            { x: 1, y: 0 },
            0.85
          );
          this.char.physics.impulseBust(0, 0.10, 0.07);
          if (res.torn && this.callbacks.onClothTear) {
            this.callbacks.onClothTear(res, this.char.wardrobe.getDamageSummary());
          }
        }
        this.char.wardrobe.releaseStretch(this.clothGrab.mesh);
        this.clothGrab = null;
        this.controls.enabled = true;
        this.pointerDownPos = null;
        return;
      }

      if (this.pointerDownPos && e.button === 0) {
        const moveDist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
        if (moveDist < 7) {
          this._handleTapInteraction(e.clientX, e.clientY);
        }
      }
      this.pointerDownPos = null;
    };

    dom.addEventListener("pointerup", finishPointer);
    dom.addEventListener("pointercancel", finishPointer);
  }

  _handleTapInteraction(clientX, clientY) {
    this._updateNDC(clientX, clientY);
    this.raycaster.setFromCamera(this.pointerNDC, this.camera);

    const targets = [...this.char.anatomy.bodyMeshes, ...this.char.wardrobe.getTearableMeshes()];
    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return;

    const pt = hits[0].point;
    let zone = "torso";
    if (pt.y >= 1.43) {
      zone = "head";
      this.char.physics.impulseHair(0.95);
    } else if (Math.abs(pt.x) >= 0.20 && pt.y > 0.72) {
      zone = "hand";
    } else if (pt.y >= 1.14 && pt.y < 1.31 && pt.z > 0.03) {
      zone = "bust";
      this.char.physics.impulseBust(0, 0.22, 0.14);
    } else if (pt.y >= 1.29) {
      zone = "shoulder";
      this.char.physics.impulseBust(0, 0.08, 0.05);
    } else if (pt.y < 0.85) {
      zone = "legs";
    } else {
      zone = "torso";
      this.char.physics.impulseBust(0, 0.10, 0.06);
    }

    if (this.callbacks.onTapZone) {
      this.callbacks.onTapZone(zone, pt);
    }
  }

  /**
   * Advance 3D character animation, physics, face texture, camera preset tween, and WebGL render.
   */
  renderFrame(dt, runtimeParams = {}) {
    // 1. Camera smooth preset transition
    if (this.camTransition) {
      const tr = this.camTransition;
      tr.elapsed += dt;
      const u = Math.min(1, tr.elapsed / tr.duration);
      const ease = 1 - Math.pow(1 - u, 3);
      this.camera.position.lerpVectors(tr.fromPos, tr.toPos, ease);
      this.controls.target.lerpVectors(tr.fromTarget, tr.toTarget, ease);
      this.camera.fov = THREE.MathUtils.lerp(tr.fromFov, tr.toFov, ease);
      this.camera.updateProjectionMatrix();
      if (u >= 1) this.camTransition = null;
    }

    this.controls.update();

    // 2. Skeletal Motion + Soft-Body Bust/Hair/Skirt Physics + Dynamic Crimson Face Texture
    this.char.motion.update(dt, runtimeParams);
    this.char.physics.step(dt, {
      physicsBustX: runtimeParams.ParamBustX || runtimeParams.ParamPhysicsBustX || 0,
      physicsBustY: runtimeParams.ParamBustY || runtimeParams.ParamPhysicsBustY || 0,
    });
    this.char.faceTexture.update(runtimeParams);

    if (this.char.skeletonHelper.visible && this.char.skeletonHelper.userData.update) {
      this.char.skeletonHelper.userData.update();
    }

    this.renderer.render(this.scene, this.camera);
  }
}
