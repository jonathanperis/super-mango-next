import * as THREE from 'three';
import { GAME_W, TILE_SIZE } from '../level/coordinates';

export const BASE_CAM_OFFSET_Y = 3.20;
export const BASE_CAM_OFFSET_Z = 13.0;
export const BASE_TARGET_Y = 2.40;
export const DESKTOP_FOV = 28;
export const LIVE_CAM_YAW_DEG = 3.0;
export const LIVE_CAM_YAW_VX_DEG = 1.2;
export const CONCEPT_CAM_YAW_DEG = 4.5;
export const DEFAULT_ACTOR_FOCUS_Z = 0.52;

const DEFAULT_CAM_LOOKAHEAD_VX_FACTOR = 0.36;
const DEFAULT_CAM_LOOKAHEAD_MAX = 92.0;
const CAM_LOOKAHEAD_DEADZONE_VX = 38.0;
const CAM_RUN_COMMIT_DELAY = 0.14;
const CAM_RUN_COMMIT_RAMP = 0.34;
const CAM_SMOOTHING = 8.0;

export interface CameraLookaheadOverrides {
  cam_lookahead_vx_factor?: number;
  cam_lookahead_max?: number;
}

export interface CameraImpulseOptions {
  dipVel?: number;
  punchZ?: number;
  fovPunch?: number;
  shake?: number;
}

export interface CameraPlayerRef {
  vx: number;
  vy: number;
  onGround: boolean;
  onVine: boolean;
  getCenterX(): number;
  getFeetY(): number;
  getCenter3D(): { x: number; y: number; z: number };
  getFeet3D(): { x: number; y: number; z: number };
}

export interface CameraRigDeps {
  camera: THREE.PerspectiveCamera;
  worldWidthPx: number;
  goalStarPos?: { x: number; y: number } | null;
  focusZ?: number;
  lookaheadOverrides?: CameraLookaheadOverrides | null;
  updateShadowFocus: (x: number, y: number) => void;
  setFocusDistance: (dist: number) => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export class CameraRig {
  readonly camTarget = new THREE.Vector3(4.35, BASE_TARGET_Y, 0);
  readonly camPos = new THREE.Vector3(4.35, BASE_TARGET_Y + BASE_CAM_OFFSET_Y, BASE_CAM_OFFSET_Z);
  readonly interpTarget = new THREE.Vector3(4.35, BASE_TARGET_Y, 0);

  private readonly _prevCamPos = this.camPos.clone();
  private readonly _currCamPos = this.camPos.clone();
  private readonly _prevCamTarget = this.camTarget.clone();
  private readonly _currCamTarget = this.camTarget.clone();

  private readonly _camera: THREE.PerspectiveCamera;
  private readonly _updateShadowFocus: (x: number, y: number) => void;
  private readonly _setFocusDistance: (dist: number) => void;

  private _worldWidthPx: number;
  private _goalStarPos: { x: number; y: number } | null;

  camPx = 0;
  private _camLookaheadPx = 0;
  private _camRunCommitDir = 0;
  private _camRunCommitTime = 0;
  private _camVertAnchorY = 1.35;
  private _camVerticalLeadY = 0;
  private _camYawRad = THREE.MathUtils.degToRad(LIVE_CAM_YAW_DEG);

  private _baseFov = DESKTOP_FOV;
  private _aspect = 16 / 9;
  private _mobileDistScale = 1.0;
  private _portraitFactor = 0;
  private _portraitLookDir = 1;
  private _focusZ = DEFAULT_ACTOR_FOCUS_Z;
  private _lookaheadVxFactor = DEFAULT_CAM_LOOKAHEAD_VX_FACTOR;
  private _lookaheadMax = DEFAULT_CAM_LOOKAHEAD_MAX;

  private readonly _fx = {
    dipY: 0,
    dipVel: 0,
    punchZ: 0,
    kineticZ: 0,
    fovPunch: 0,
    fovPunchVel: 0,
    fovDirty: false,
    shake: 0,
    shakePhase: 0,
  };

  constructor(deps: CameraRigDeps) {
    this._camera = deps.camera;
    this._worldWidthPx = deps.worldWidthPx;
    this._goalStarPos = deps.goalStarPos ?? null;
    if (typeof deps.focusZ === 'number' && Number.isFinite(deps.focusZ)) {
      this._focusZ = deps.focusZ;
    }
    this._applyLookaheadOverrides(deps.lookaheadOverrides);
    this._updateShadowFocus = deps.updateShadowFocus;
    this._setFocusDistance = deps.setFocusDistance;
  }

  private _applyLookaheadOverrides(overrides?: CameraLookaheadOverrides | null): void {
    const vxFac = Number(overrides?.cam_lookahead_vx_factor);
    const maxPx = Number(overrides?.cam_lookahead_max);
    this._lookaheadVxFactor =
      Number.isFinite(vxFac) && vxFac >= 0 ? vxFac : DEFAULT_CAM_LOOKAHEAD_VX_FACTOR;
    this._lookaheadMax =
      Number.isFinite(maxPx) && maxPx >= 0 ? maxPx : DEFAULT_CAM_LOOKAHEAD_MAX;
  }

  setWorldBounds(
    worldWidthPx: number,
    goalStarPos?: { x: number; y: number } | null,
    lookaheadOverrides?: CameraLookaheadOverrides | null
  ): void {
    this._worldWidthPx = worldWidthPx;
    this._goalStarPos = goalStarPos ?? null;
    if (lookaheadOverrides !== undefined) {
      this._applyLookaheadOverrides(lookaheadOverrides);
    }
  }

  private _computeFocusDistance(pos: THREE.Vector3, target: THREE.Vector3): number {
    const dist = pos.distanceTo(target);
    if (dist <= 0.001) return dist;
    return Math.max(0.5, dist - (this._focusZ * (pos.z - target.z)) / dist);
  }

  getFocusDistance(): number {
    return this._computeFocusDistance(this.camPos, this.camTarget);
  }

  resetEffects(): void {
    this._fx.dipY = 0;
    this._fx.dipVel = 0;
    this._fx.punchZ = 0;
    this._fx.kineticZ = 0;
    this._fx.fovPunch = 0;
    this._fx.fovPunchVel = 0;
    this._fx.fovDirty = true;
    this._fx.shake = 0;
    this._fx.shakePhase = 0;
  }

  addImpulse(opts: CameraImpulseOptions, reducedShake: boolean): void {
    const motionScale = reducedShake ? 0.55 : 1.0;
    if (opts.dipVel) {
      this._fx.dipVel = clamp(this._fx.dipVel + opts.dipVel * motionScale, -1.6, 1.4);
    }
    if (opts.punchZ) {
      this._fx.punchZ = clamp(this._fx.punchZ + opts.punchZ * motionScale, -0.35, 0.72);
    }
    if (opts.fovPunch) {
      this._fx.fovPunch = clamp(this._fx.fovPunch + opts.fovPunch * motionScale, -0.6, 1.65);
      this._fx.fovDirty = true;
    }
    if (opts.shake) {
      const scaledShake = reducedShake ? opts.shake * 0.25 : opts.shake;
      this._fx.shake = Math.max(this._fx.shake, scaledShake);
    }
  }

  setShake(amount: number, reducedShake: boolean): void {
    this._fx.shake = reducedShake ? Math.min(amount, 0.06) : amount;
  }

  applyViewportAspect(aspect: number): void {
    const safeAspect = Number.isFinite(aspect) && aspect > 0 ? Math.max(0.2, aspect) : 16 / 9;
    this._aspect = safeAspect;
    if (safeAspect < 1.0) {
      const t = clamp((1.0 - safeAspect) / 0.52, 0, 1);
      this._baseFov = DESKTOP_FOV + t * 7.0;
      this._mobileDistScale = 1.0 + t * 0.58;
      this._portraitFactor = t;
    } else if (safeAspect < 1.15) {
      const tNear = clamp((1.15 - safeAspect) / 0.15, 0, 1);
      this._baseFov = DESKTOP_FOV;
      this._mobileDistScale = 1.0 + tNear * 0.08;
      this._portraitFactor = 0;
    } else {
      this._baseFov = DESKTOP_FOV;
      this._mobileDistScale = 1.0;
      this._portraitFactor = 0;
    }
    this._camera.fov = this._baseFov + this._fx.fovPunch;
    this._camera.aspect = safeAspect;
    this._camera.updateProjectionMatrix();
  }

  applyPose(targetX: number, targetY: number, offsetY: number, offsetZ: number, yawDeg = 0): void {
    const yaw = THREE.MathUtils.degToRad(yawDeg);
    const scaledZ = offsetZ * this._mobileDistScale;
    const scaledY = offsetY * this._mobileDistScale;
    this.camTarget.set(targetX, targetY, 0);
    this.camPos.set(
      targetX + Math.sin(yaw) * scaledZ,
      targetY + scaledY,
      Math.cos(yaw) * scaledZ,
    );
    this._prevCamPos.copy(this.camPos);
    this._currCamPos.copy(this.camPos);
    this._prevCamTarget.copy(this.camTarget);
    this._currCamTarget.copy(this.camTarget);
    this.interpTarget.copy(this.camTarget);
    this._camera.position.copy(this.camPos);
    this._camera.lookAt(this.camTarget);
    this._updateShadowFocus(targetX, 2.0);
    this._setFocusDistance(this._computeFocusDistance(this.camPos, this.camTarget));
  }

  snapToPlayer(player: CameraPlayerRef): void {
    this._camLookaheadPx = 0;
    this._camRunCommitDir = 0;
    this._camRunCommitTime = 0;
    this._portraitLookDir = player.vx < -CAM_LOOKAHEAD_DEADZONE_VX ? -1 : 1;
    this._camVertAnchorY = 1.35;
    this._camVerticalLeadY = 0;
    this.camPx = this._computeFollowTargetPx(player, 0);
    const tx = (this.camPx + GAME_W * 0.5) / TILE_SIZE;
    const portraitTargetOffsetY = this._portraitFactor * 1.1;
    this._camYawRad = THREE.MathUtils.degToRad(LIVE_CAM_YAW_DEG);
    this.applyPose(
      tx,
      BASE_TARGET_Y + portraitTargetOffsetY,
      BASE_CAM_OFFSET_Y,
      BASE_CAM_OFFSET_Z,
      LIVE_CAM_YAW_DEG,
    );
  }

  step(
    dt: number,
    elapsed: number,
    phase: 'playing' | 'clear' | 'gameover',
    clearTime: number,
    player: CameraPlayerRef,
    reducedShake: boolean,
    wonderActive = false,
  ): void {
    const fx = this._fx;
    const dipAccel = -95 * fx.dipY - 14 * fx.dipVel;
    fx.dipVel += dipAccel * dt;
    fx.dipY = clamp(fx.dipY + fx.dipVel * dt, -0.22, 0.22);
    fx.punchZ *= Math.max(0, 1 - 6.5 * dt);

    if (fx.fovDirty || Math.abs(fx.fovPunch) > 0.005 || Math.abs(fx.fovPunchVel) > 0.01) {
      const fovAccel = -68 * fx.fovPunch - 12 * fx.fovPunchVel;
      fx.fovPunchVel += fovAccel * dt;
      fx.fovPunch = clamp(fx.fovPunch + fx.fovPunchVel * dt, -0.6, 1.8);
      if (Math.abs(fx.fovPunch) < 0.005 && Math.abs(fx.fovPunchVel) < 0.01) {
        fx.fovPunch = 0;
        fx.fovPunchVel = 0;
        fx.fovDirty = false;
      }
      this._camera.fov = this._baseFov + fx.fovPunch;
      this._camera.updateProjectionMatrix();
    }

    if (fx.shake > 0) {
      fx.shake = Math.max(0, fx.shake - dt * 0.92);
      fx.shakePhase += dt * 62;
    }
    const shakeMul = reducedShake ? 0.25 : 1.0;
    const shakeX = fx.shake > 0 ? Math.sin(fx.shakePhase * 1.15) * fx.shake * 0.42 * shakeMul : 0;
    const shakeY = fx.shake > 0 ? Math.cos(fx.shakePhase * 1.45) * fx.shake * 0.34 * shakeMul : 0;

    this._prevCamPos.copy(this._currCamPos);
    this._prevCamTarget.copy(this._currCamTarget);

    if (phase === 'clear') {
      const hero3 = player.getCenter3D();
      const desiredOffsetZ = 9.4 * this._mobileDistScale;
      const desiredOffsetY = 2.05 * this._mobileDistScale;
      const alpha = 1 - Math.exp(-3.0 * dt);
      this.camTarget.x += (hero3.x - this.camTarget.x) * alpha;
      this.camTarget.y += (Math.max(2.1, hero3.y) + this._portraitFactor * 0.55 - this.camTarget.y) * alpha;
      const orbitYaw = THREE.MathUtils.degToRad(CONCEPT_CAM_YAW_DEG + Math.sin(clearTime * 0.65) * 9.5);
      this._camYawRad += (orbitYaw - this._camYawRad) * alpha;
      this.camPos.x = this.camTarget.x + Math.sin(this._camYawRad) * desiredOffsetZ;
      this.camPos.y += (this.camTarget.y + desiredOffsetY - this.camPos.y) * alpha;
      this.camPos.z += (Math.cos(this._camYawRad) * desiredOffsetZ - this.camPos.z) * alpha;
      this._currCamPos.copy(this.camPos);
      this._currCamTarget.copy(this.camTarget);
      return;
    }

    // Smooth exponential horizontal lookahead & follow damping (zero sudden direction snaps)
    const targetCamPx = this._computeFollowTargetPx(player, dt);
    const gap = targetCamPx - this.camPx;
    const followAlphaX = 1 - Math.exp(-CAM_SMOOTHING * dt);
    this.camPx = Math.abs(gap) < 0.25 ? targetCamPx : this.camPx + gap * followAlphaX;

    const targetX3 = (this.camPx + GAME_W * 0.5) / TILE_SIZE;
    const playerY3 = player.getFeet3D().y;
    const vertDeadzone = player.onVine ? 0.12 : 0.28;
    const dyAnchor = playerY3 - this._camVertAnchorY;
    const risingHigh = !player.onGround && (player.vy < -180 || playerY3 > 2.35);
    if (Math.abs(dyAnchor) > vertDeadzone) {
      const pullTarget = playerY3 - Math.sign(dyAnchor) * vertDeadzone;
      const anchorRate = player.onVine ? 5.2 : player.onGround ? 5.6 : risingHigh ? 4.4 : 2.8;
      this._camVertAnchorY += (pullTarget - this._camVertAnchorY) * (1 - Math.exp(-anchorRate * dt));
    } else if (player.onGround && Math.abs(playerY3 - 1.35) < 0.35) {
      this._camVertAnchorY += (1.35 - this._camVertAnchorY) * (1 - Math.exp(-2.8 * dt));
    }

    let desiredVertLead = 0;
    if (player.onVine) {
      desiredVertLead = 0.18;
    } else if (!player.onGround && player.vy < -150) {
      desiredVertLead = clamp((-player.vy - 150) / 360, 0, 1) * 0.48;
    } else if (!player.onGround && player.vy > 130 && playerY3 > 2.2) {
      desiredVertLead = -clamp((player.vy - 130) / 360, 0, 1) * 0.16;
    }
    this._camVerticalLeadY += (desiredVertLead - this._camVerticalLeadY) * (1 - Math.exp(-4.2 * dt));

    const climbWeight = player.onVine ? 0.58 : playerY3 > 2.25 ? 0.44 : 0.25;
    const swayScale = reducedShake ? 0.35 : 1.0;
    const wonderSwayY = wonderActive ? Math.sin(elapsed * 1.45) * 0.04 * swayScale : 0;
    const wonderSwayYawDeg = wonderActive ? Math.sin(elapsed * 0.9) * 0.9 * swayScale : 0;
    const portraitTargetOffsetY = this._portraitFactor * 1.1;
    const desiredTargetY =
      BASE_TARGET_Y +
      portraitTargetOffsetY +
      clamp((this._camVertAnchorY - 1.35) * climbWeight + this._camVerticalLeadY, -0.14, 1.8) +
      Math.sin(elapsed * 1.1) * 0.012 +
      wonderSwayY;

    const alphaY = 1 - Math.exp(-4.8 * dt);
    this.camTarget.x = targetX3 + shakeX;
    this.camTarget.y += (desiredTargetY - this.camTarget.y) * alphaY;

    const liveYaw = THREE.MathUtils.degToRad(
      LIVE_CAM_YAW_DEG +
        clamp(player.vx / 250, -1, 1) * LIVE_CAM_YAW_VX_DEG +
        wonderSwayYawDeg,
    );
    this._camYawRad += (liveYaw - this._camYawRad) * (1 - Math.exp(-3.0 * dt));

    // Kinetic camera framing: gentle sprint / high-route / Whimsy pull-back & Goal Star zoom-in
    const sprintPull = clamp((Math.abs(player.vx) - 165) / 85, 0, 1) * 0.55;
    const highClimbPull = player.onVine ? clamp((playerY3 - 2.2) / 2.4, 0, 1) * 0.62 : 0;
    const highAirPull = !player.onGround ? clamp((playerY3 - 2.35) / 2.2, 0, 1) * 0.72 : 0;
    const wonderPull = wonderActive ? 0.44 : 0;
    let desiredKineticZ = Math.max(sprintPull, highClimbPull, highAirPull) + wonderPull;
    if (this._goalStarPos) {
      const distGoalPx = Math.hypot(
        player.getCenterX() - (this._goalStarPos.x + 12),
        player.getFeetY() - (this._goalStarPos.y + 12),
      );
      if (distGoalPx < 190) {
        desiredKineticZ -= 0.45 * clamp(1 - distGoalPx / 190, 0, 1);
      }
    }
    fx.kineticZ += (desiredKineticZ - fx.kineticZ) * (1 - Math.exp(-3.4 * dt));

    const effOffsetZ = (BASE_CAM_OFFSET_Z + fx.punchZ + fx.kineticZ) * this._mobileDistScale;
    const effOffsetY = BASE_CAM_OFFSET_Y * this._mobileDistScale + fx.dipY;
    this.camPos.x = targetX3 + Math.sin(this._camYawRad) * effOffsetZ + shakeX;
    this.camPos.y += (this.camTarget.y + effOffsetY - this.camPos.y) * (1 - Math.exp(-7.2 * dt));
    this.camPos.y += shakeY * 0.35;
    this.camPos.z += (Math.cos(this._camYawRad) * effOffsetZ - this.camPos.z) * (1 - Math.exp(-6.2 * dt));
    this._currCamPos.copy(this.camPos);
    this._currCamTarget.set(this.camTarget.x, this.camTarget.y + fx.dipY * 0.5 + shakeY * 0.5, 0);
  }

  applyRenderAlpha(alpha: number): void {
    this._camera.position.lerpVectors(this._prevCamPos, this._currCamPos, alpha);
    this.interpTarget.lerpVectors(this._prevCamTarget, this._currCamTarget, alpha);
    this._camera.lookAt(this.interpTarget);
    this._updateShadowFocus(this.interpTarget.x, 2.0);
    this._setFocusDistance(this._computeFocusDistance(this._camera.position, this.interpTarget));
  }

  private _getVisibleHalfWidthPx(): number {
    const dz = Math.max(2.0, BASE_CAM_OFFSET_Z * this._mobileDistScale - this._focusZ);
    const halfH = dz * Math.tan(THREE.MathUtils.degToRad(this._baseFov * 0.5));
    return halfH * this._aspect * TILE_SIZE;
  }

  private _computeFollowTargetPx(player: CameraPlayerRef, dt: number): number {
    const pcx = player.getCenterX();
    const visibleHalfW = this._getVisibleHalfWidthPx();
    const minTargetX =
      visibleHalfW < GAME_W * 0.5
        ? visibleHalfW
        : Math.max(GAME_W * 0.5, visibleHalfW - 88);
    const maxTargetX = Math.max(minTargetX, this._worldWidthPx - minTargetX);
    const portraitBias = this._portraitFactor * 26.0 * this._portraitLookDir;

    if (dt <= 0) {
      this._camLookaheadPx =
        clamp(player.vx * 0.24, -this._lookaheadMax, this._lookaheadMax) + portraitBias;
      const clampedTarget = clamp(pcx + this._camLookaheadPx, minTargetX, maxTargetX);
      return clampedTarget - GAME_W * 0.5;
    }

    const dir = Math.abs(player.vx) > CAM_LOOKAHEAD_DEADZONE_VX ? Math.sign(player.vx) : 0;
    if (dir !== 0) {
      this._portraitLookDir = dir;
      if (dir === this._camRunCommitDir) {
        this._camRunCommitTime = Math.min(1.0, this._camRunCommitTime + dt);
      } else {
        this._camRunCommitDir = dir;
        this._camRunCommitTime = 0;
      }
    } else {
      this._camRunCommitTime = Math.max(0, this._camRunCommitTime - dt * 2.4);
      if (this._camRunCommitTime <= 0.01) this._camRunCommitDir = 0;
    }

    const rawT = clamp((this._camRunCommitTime - CAM_RUN_COMMIT_DELAY) / CAM_RUN_COMMIT_RAMP, 0, 1);
    const commitEase = rawT * rawT * (3 - 2 * rawT);
    const commitScale = 0.16 + 0.84 * commitEase;
    const desiredLookahead =
      (dir !== 0
        ? clamp(player.vx * this._lookaheadVxFactor, -this._lookaheadMax, this._lookaheadMax) *
          commitScale
        : 0) + portraitBias;

    const advancingSameSide =
      dir !== 0 && Math.sign(desiredLookahead) === Math.sign(this._camLookaheadPx || desiredLookahead);
    const lookRate = advancingSameSide ? 3.8 : 2.5;
    this._camLookaheadPx += (desiredLookahead - this._camLookaheadPx) * (1 - Math.exp(-lookRate * dt));
    const clampedTarget = clamp(pcx + this._camLookaheadPx, minTargetX, maxTargetX);
    return clampedTarget - GAME_W * 0.5;
  }
}
