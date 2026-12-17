import * as THREE from 'three';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { assetUrl } from '../../core/assetBase';
import { FLOOR_GAP_W, worldWidthPx } from '../../level/coordinates';
import { CREATORS_PLAYGROUND } from '../../level/creatorsPlayground';
import { createContactShadowTexture } from '../player';
import { createStarGlintTexture } from '../particles';
import {
  loadSharedHeroPropsAtlas,
  clearSharedHeroPropsAtlasCache,
  type HeroPropsAtlasPair,
} from '../../render/worldBuilder';

import {
  createBraidedRopeTexture,
  enableShadowsAndSkinSafety,
  bindMixer,
  buildRailsData,
  spawnBridges,
  impulseBridge,
  syncBridgePassThrough,
  syncFloatPassThrough,
  shatterBridgeAt,
  resetBridgesInPlace,
  updateBridges,
  spawnFloatPlatforms,
  resetFloatPlatformsInPlace,
  updateFloatPlatforms,
  interpolatePlatforms,
  spawnBouncepads,
  triggerBouncepad,
  updateBouncepads,
  spawnCheckpoints,
  updateCheckpoints,
  checkCheckpoints,
} from './platforms';
import {
  collectStarRects,
  spawnCoins,
  syncCoinInstances,
  spawnHealthStars,
  spawnLastStar,
  updateCollectiblesVisuals,
  checkCollectibleCollisions,
} from './collectibles';
import {
  spawnWonderCoins,
  spawnWonderBuds,
  spawnWonderFlower,
  spawnWonderSeed,
  spawnWhimsyLightRibbons,
  syncWhimsyLightRibbonsVisibility,
  spawnSecretStashes,
  updateWonderEntities,
  updateSecretStashes,
  checkWonderCollisions,
  resetWonderInPlace,
  handleGroundPoundShockwave,
} from './wonder';
import {
  spawnSpiders,
  updateSpiders,
  spawnJumpingSpiders,
  updateJumpingSpiders,
  spawnBirds,
  updateBirds,
  spawnFish,
  updateFish,
  resetEnemiesInPlace,
  testEnemyCollisions,
  interpolateEnemies,
} from './enemies';
import {
  spawnSpikeRows,
  spawnSpikePlatforms,
  spawnSpikeBlocks,
  updateSpikeBlocks,
  spawnAxeTraps,
  updateAxeTraps,
  spawnCircularSaws,
  updateCircularSaws,
  spawnFlames,
  updateFlames,
  resetHazardsInPlace,
  testHazardDamage,
  interpolateHazards,
} from './hazards';
import {
  stageConceptShowcase,
  stageStartShot,
  stageScreen2Shot,
  setupAnimStripActors,
  stageBridgeActionShot,
} from './staging';

const NO_SHADOW_ASSETS = new Set([
  'coin',
  'star',
  'last_star',
  'wonder_coin',
  'wonder_flower',
  'wonder_seed',
  'wonder_bud',
  'bouncepad',
  'spider',
  'jumping_spider',
  'bird',
  'faster_bird',
  'fish',
  'faster_fish',
]);

// Non-skinned bob/spin collectibles driven procedurally in zero-alloc TS (cuts 11 idle AnimationMixers!)
const PROCEDURAL_NO_MIXER_ASSETS = new Set([
  'star',
  'last_star',
  'wonder_coin',
  'wonder_bud',
  'wonder_flower',
  'wonder_seed',
]);

// Rigged props whose mixer only needs stepping during active triggers (sleeps when idle!)
const SLEEPING_MIXER_ASSETS = new Set(['bouncepad']);

export const DEFAULT_ENTITY_CULL_HALF_WIDTH = 14.0;

/**
 * Modular dynamic 3D entity runtime for Super Mango Whimsy stages:
 * bridges, float platforms, bouncepads, interactive checkpoints, coins, stars,
 * stompable enemies with telegraphs, hazards, and deterministic QA staging.
 */
export class SandboxEntities {
  scene: THREE.Scene;
  physics: any;
  particles: any;
  audio: any;
  callbacks: Record<string, any>;
  group: THREE.Group;
  _assets: Record<string, any>;
  _loadedClips: Record<string, string[]>;
  _ropeTex: THREE.CanvasTexture;
  _glintTex: THREE.CanvasTexture;
  _floatTopMaps: Record<string, THREE.Texture>;
  _heroPropsAtlas: HeroPropsAtlasPair;
  _texLoaderRef: THREE.TextureLoader | null;
  _shadowTex: THREE.CanvasTexture;
  _shadowGeo: THREE.CircleGeometry;
  _shadowMat: THREE.MeshBasicMaterial;
  _levelCache: any;
  _worldW: number;
  _coinScore: number;
  _floorGaps: number[];
  _rails: any[];
  _bridges: any[];
  _floatPlatforms: any[];
  _bouncepads: any[];
  _checkpoints: any[];
  _activeCheckpoint: any;
  _coins: any[];
  _coinInstancedMeshes: Array<{ mesh: THREE.InstancedMesh; localMat: THREE.Matrix4; disposeGeoMat?: boolean }>;
  _healthStars: any[];
  _lastStar: any;
  _wonderCoins: any[];
  _wonderBuds: any[];
  _wonderFlower: any;
  _wonderSeed: any;
  _whimsyRibbons: {
    mesh: THREE.Mesh;
    geo: THREE.BufferGeometry;
    mat: THREE.ShaderMaterial;
    opacity: number;
    centerX3: number;
    halfSpanX3: number;
  } | null;
  _secretStashes: any[];
  _secretStashInst: { mesh: THREE.InstancedMesh; geo: THREE.BufferGeometry; mat: THREE.Material } | null;
  _fishHaloGeo: THREE.BufferGeometry | null;
  _fishHaloMat: THREE.MeshBasicMaterial | null;
  _levelDisposables: Array<{ dispose?: () => void }>;
  _enemyClayMatCache: Map<string, THREE.Material>;
  _jspiderCrestGeo: THREE.BufferGeometry | null;
  _jspiderCrestMat: THREE.Material | null;
  _jspiderGlintGeo: THREE.BufferGeometry | null;
  _jspiderGlintMat: THREE.Material | null;
  _birdWispGeo: THREE.BufferGeometry | null;
  _birdWispMat: THREE.Material | null;
  _fishFinGlowGeo: THREE.BufferGeometry | null;
  _fishFinGlowMat: THREE.Material | null;
  _wcAuraGeo: THREE.BufferGeometry | null;
  _wcAuraMat: THREE.Material | null;
  _budCrownPetalGeo: THREE.BufferGeometry | null;
  _budPollenPadGeo: THREE.BufferGeometry | null;
  _flameCoronaTex: THREE.Texture | null;
  _wonderActive: boolean;
  _wonderSeedCollected: boolean;
  _spiders: any[];
  _jumpingSpiders: any[];
  _birds: any[];
  _fasterBirds: any[];
  _fish: any[];
  _fasterFish: any[];
  _fishUsedGaps: Set<number>;
  _spikeRows: any[];
  _spikePlatforms: any[];
  _spikeBlocks: any[];
  _axeTraps: any[];
  _circularSaws: any[];
  _flames: any[];
  _mixers: THREE.AnimationMixer[];
  _mixerEntries: Array<{ mixer: THREE.AnimationMixer; node: THREE.Object3D }>;
  _cullingEnabled: boolean;
  _time: number;
  _rngState: number;
  _coinStreak: number;
  _coinStreakTimer: number;
  _stompCombo: number;
  _camFocusX: number;
  _cullHalfWidth: number;

  constructor(scene: THREE.Scene, { physics = null, particles = null, audio = null, callbacks = {} }: any = {}) {
    this.scene = scene;
    this.physics = physics;
    this.particles = particles;
    this.audio = audio;
    this.callbacks = callbacks;

    this.group = new THREE.Group();
    this.group.name = 'SandboxEntitiesGroup';
    scene.add(this.group);

    this._assets = {};
    this._loadedClips = {};
    this._ropeTex = createBraidedRopeTexture();
    this._glintTex =
      typeof document !== 'undefined'
        ? createStarGlintTexture()
        : (new THREE.DataTexture(new Uint8Array([255, 250, 214, 255]), 1, 1) as unknown as THREE.CanvasTexture);
    this._floatTopMaps = {};
    this._heroPropsAtlas = { albedo: null, normal: null };
    this._texLoaderRef = null;

    this._shadowTex = createContactShadowTexture();
    this._shadowGeo = new THREE.CircleGeometry(0.40, 24);
    this._shadowGeo.rotateX(-Math.PI / 2);
    this._shadowMat = new THREE.MeshBasicMaterial({
      map: this._shadowTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    });

    this._levelCache = null;
    this._worldW = 1600;
    this._coinScore = 100;
    this._floorGaps = [];
    this._rails = [];

    this._bridges = [];
    this._floatPlatforms = [];
    this._bouncepads = [];
    this._checkpoints = [];
    this._activeCheckpoint = null;
    this._coins = [];
    this._coinInstancedMeshes = [];
    this._healthStars = [];
    this._lastStar = null;
    if (this._secretStashInst) {
      this._secretStashInst.geo.dispose();
      this._secretStashInst.mat.dispose();
      this._secretStashInst.mesh.dispose();
      this._secretStashInst = null;
    }
    this._secretStashes = [];
    this._wonderCoins = [];
    this._wonderBuds = [];
    this._wonderFlower = null;
    this._wonderSeed = null;
    this._whimsyRibbons = null;
    this._secretStashes = [];
    this._secretStashInst = null;
    this._fishHaloGeo = null;
    this._fishHaloMat = null;
    this._levelDisposables = [];
    this._enemyClayMatCache = new Map();
    this._jspiderCrestGeo = null;
    this._jspiderCrestMat = null;
    this._jspiderGlintGeo = null;
    this._jspiderGlintMat = null;
    this._birdWispGeo = null;
    this._birdWispMat = null;
    this._fishFinGlowGeo = null;
    this._fishFinGlowMat = null;
    this._wcAuraGeo = null;
    this._wcAuraMat = null;
    this._budCrownPetalGeo = null;
    this._budPollenPadGeo = null;
    this._flameCoronaTex = null;
    this._wonderActive = false;
    this._wonderSeedCollected = false;

    this._spiders = [];
    this._jumpingSpiders = [];
    this._birds = [];
    this._fasterBirds = [];
    this._fish = [];
    this._fasterFish = [];
    this._fishUsedGaps = new Set<number>();

    this._spikeRows = [];
    this._spikePlatforms = [];
    this._spikeBlocks = [];
    this._axeTraps = [];
    this._circularSaws = [];
    this._flames = [];

    this._mixers = [];
    this._mixerEntries = [];
    this._cullingEnabled = true;
    this._time = 0;
    this._rngState = 9001337;
    this._coinStreak = 0;
    this._coinStreakTimer = 0;
    this._stompCombo = 0;
    this._camFocusX = 4.35;
    this._cullHalfWidth = DEFAULT_ENTITY_CULL_HALF_WIDTH;
  }

  setCullHalfWidth(halfWidth: number) {
    if (typeof halfWidth === 'number' && Number.isFinite(halfWidth)) {
      this._cullHalfWidth = Math.max(DEFAULT_ENTITY_CULL_HALF_WIDTH, Math.min(40.0, halfWidth));
    }
  }

  getCullHalfWidth(): number {
    return this._cullHalfWidth;
  }

  _audioPan(x3) {
    return Math.max(-0.88, Math.min(0.88, (x3 - this._camFocusX) / 5.2));
  }

  _isNearCamera(x3, maxDist = 6.8) {
    return Math.abs(x3 - this._camFocusX) <= maxDist;
  }

  _isNearVisual(x3: number, minDist = 12.0): boolean {
    return Math.abs(x3 - this._camFocusX) <= Math.max(minDist, this._cullHalfWidth);
  }

  _rand() {
    this._rngState = (this._rngState * 1664525 + 1013904223) >>> 0;
    return this._rngState / 4294967296;
  }

  _randRange(min, max) {
    return min + (max - min) * this._rand();
  }

  _findGap(cx) {
    for (let i = 0; i < this._floorGaps.length; i++) {
      const gx = this._floorGaps[i];
      if (cx >= gx && cx < gx + FLOOR_GAP_W) return i;
    }
    return -1;
  }

  getFloatPlatforms() {
    return this._floatPlatforms;
  }

  getBridges() {
    return this._bridges;
  }

  getBouncepads() {
    return this._bouncepads;
  }

  getSpikePlatforms() {
    return this._spikePlatforms;
  }

  getCheckpoints() {
    return this._checkpoints;
  }

  getActiveCheckpointSpawn() {
    return this._activeCheckpoint;
  }

  resetStompCombo() {
    this._stompCombo = 0;
  }

  getTotalCoins() {
    return this._coins.length;
  }

  getCollectedCoinsCount() {
    let n = 0;
    for (let i = 0; i < this._coins.length; i++) {
      if (!this._coins[i].active) n++;
    }
    return n;
  }

  getTotalWonderCoins() {
    return this._wonderCoins.length;
  }

  getCollectedWonderCoinsCount() {
    let n = 0;
    for (let i = 0; i < this._wonderCoins.length; i++) {
      if (!this._wonderCoins[i].active) n++;
    }
    return n;
  }

  isWonderActive() {
    return this._wonderActive;
  }

  hasWonderSeed() {
    return this._wonderSeedCollected;
  }

  setWonderActive(active: boolean) {
    this._wonderActive = Boolean(active);
    syncWhimsyLightRibbonsVisibility(this);
  }

  getSummary() {
    return {
      bridges: this._bridges.length,
      floatPlatforms: this._floatPlatforms.length,
      bouncepads: this._bouncepads.length,
      checkpoints: this._checkpoints.length,
      coins: this._coins.length,
      wonderCoins: this._wonderCoins.length,
      wonderBuds: this._wonderBuds.length,
      secretStashes: this._secretStashes.length,
      hasWonderFlower: Boolean(this._wonderFlower),
      hasWonderSeed: Boolean(this._wonderSeed),
      healthStars: this._healthStars.length,
      hasLastStar: Boolean(this._lastStar),
      spiders: this._spiders.length,
      jumpingSpiders: this._jumpingSpiders.length,
      birds: this._birds.length + this._fasterBirds.length,
      fish: this._fish.length + this._fasterFish.length,
      axeTraps: this._axeTraps.length,
      circularSaws: this._circularSaws.length,
      spikeBlocks: this._spikeBlocks.length,
      flames: this._flames.length,
      mixers: this._mixers.length,
      clips: { ...this._loadedClips },
    };
  }

  async loadAssets(gltfLoader, texLoader, level = null) {
    const targetLevel = level || this._levelCache || CREATORS_PLAYGROUND;
    const hasItems = (arr: unknown) => Array.isArray(arr) && arr.length > 0;
    const fullManifest: Record<string, string> = {
      spider: assetUrl('models/characters/spider.glb'),
      jumping_spider: assetUrl('models/characters/jumping_spider.glb'),
      bird: assetUrl('models/characters/bird.glb'),
      faster_bird: assetUrl('models/characters/faster_bird.glb'),
      fish: assetUrl('models/characters/fish.glb'),
      faster_fish: assetUrl('models/characters/faster_fish.glb'),
      coin: assetUrl('models/characters/coin.glb'),
      star: assetUrl('models/characters/star.glb'),
      last_star: assetUrl('models/characters/last_star.glb'),
      wonder_flower: assetUrl('models/characters/wonder_flower.glb'),
      wonder_seed: assetUrl('models/characters/wonder_seed.glb'),
      wonder_coin: assetUrl('models/characters/wonder_coin.glb'),
      wonder_bud: assetUrl('models/characters/wonder_bud.glb'),
      bridge_plank: assetUrl('models/world/bridge_plank.glb'),
      bridge_post: assetUrl('models/world/bridge_post.glb'),
      float_platform: assetUrl('models/world/float_platform.glb'),
      bouncepad: assetUrl('models/world/bouncepad.glb'),
      checkpoint_flag: assetUrl('models/world/checkpoint_flag.glb'),
      spike: assetUrl('models/world/spike.glb'),
      spike_block: assetUrl('models/world/spike_block.glb'),
      circular_saw: assetUrl('models/world/circular_saw.glb'),
      axe_trap: assetUrl('models/world/axe_trap.glb'),
      flame: assetUrl('models/world/flame.glb'),
    };
    const needed: Record<string, boolean> = {
      spider: hasItems(targetLevel?.spiders),
      jumping_spider: hasItems(targetLevel?.jumping_spiders),
      bird: hasItems(targetLevel?.birds),
      faster_bird: hasItems(targetLevel?.faster_birds),
      fish: hasItems(targetLevel?.fish),
      faster_fish: hasItems(targetLevel?.faster_fish),
      coin: hasItems(targetLevel?.coins),
      star:
        hasItems(targetLevel?.star_yellows) ||
        hasItems(targetLevel?.star_greens) ||
        hasItems(targetLevel?.star_reds),
      last_star: Boolean(targetLevel?.last_star),
      wonder_flower: Boolean(targetLevel?.wonder_flower),
      wonder_seed: Boolean(targetLevel?.wonder_seed),
      wonder_coin: hasItems(targetLevel?.wonder_coins),
      wonder_bud: hasItems(targetLevel?.wonder_buds),
      bridge_plank: hasItems(targetLevel?.bridges),
      bridge_post: hasItems(targetLevel?.bridges),
      float_platform: hasItems(targetLevel?.float_platforms),
      bouncepad:
        hasItems(targetLevel?.bouncepads_small) ||
        hasItems(targetLevel?.bouncepads_medium) ||
        hasItems(targetLevel?.bouncepads_high),
      checkpoint_flag:
        hasItems(targetLevel?.checkpoints) || Number(targetLevel?.screen_count ?? 4) >= 4,
      spike: hasItems(targetLevel?.spike_rows) || hasItems(targetLevel?.spike_platforms),
      spike_block: hasItems(targetLevel?.spike_blocks),
      circular_saw: hasItems(targetLevel?.circular_saws),
      axe_trap: hasItems(targetLevel?.axe_traps),
      flame: hasItems(targetLevel?.blue_flames) || hasItems(targetLevel?.fire_flames),
    };

    const entries = Object.entries(fullManifest).filter(([key]) => needed[key] !== false && !this._assets[key]);
    const results = await Promise.allSettled(
      entries.map(([key, url]) => gltfLoader.loadAsync(url).then((gltf) => [key, gltf]))
    );

    for (let i = 0; i < results.length; i++) {
      const res = results[i];
      const [key] = entries[i];
      if (res.status === 'fulfilled') {
        const [, gltf] = res.value;
        this._assets[key] = gltf;
        this._loadedClips[key] = (gltf.animations || []).map((c) => c.name);
      } else {
        this._assets[key] = null;
      }
    }

    if (texLoader && (needed.float_platform || needed.bridge_plank || needed.bridge_post)) {
      this._texLoaderRef = texLoader;
      // Reuse Stage 4A shared hero_props_atlas{,_normal}.webp (0 duplicate fetches, drops 81.8 KB float_stone_top*.webp!)
      this._heroPropsAtlas = await loadSharedHeroPropsAtlas(texLoader);
    }
  }

  _instantiateAsset(key, fallbackFactory) {
    const gltf = this._assets[key];
    if (gltf && gltf.scene) {
      let hasSkinned = false;
      gltf.scene.traverse((o) => {
        if (o.isSkinnedMesh) hasSkinned = true;
      });
      const cloned = hasSkinned ? SkeletonUtils.clone(gltf.scene) : gltf.scene.clone(true);
      enableShadowsAndSkinSafety(cloned);
      if (NO_SHADOW_ASSETS.has(key)) {
        cloned.traverse((o: any) => {
          if (o.isMesh || o.isSkinnedMesh) o.castShadow = false;
        });
      }
      if (PROCEDURAL_NO_MIXER_ASSETS.has(key)) {
        return { node: cloned, mixer: null, actions: {}, clipNames: [], isFallback: false };
      }
      const { mixer, actions, clipNames } = bindMixer(cloned, gltf.animations);
      if (mixer && !SLEEPING_MIXER_ASSETS.has(key)) {
        this._mixers.push(mixer);
        this._mixerEntries.push({ mixer, node: cloned });
      }
      return { node: cloned, mixer, actions, clipNames, isFallback: false };
    }
    const fallback = fallbackFactory ? fallbackFactory() : new THREE.Group();
    enableShadowsAndSkinSafety(fallback);
    if (NO_SHADOW_ASSETS.has(key)) {
      fallback.traverse((o: any) => {
        if (o.isMesh || o.isSkinnedMesh) o.castShadow = false;
      });
    }
    return { node: fallback, mixer: null, actions: {}, clipNames: [], isFallback: true };
  }

  buildLevel(level, { keepCollectedCoins = false, keepCheckpoints = false } = {}) {
    const collectedCoinIdx = new Set();
    const collectedWonderIds = new Set<number>();
    const prevWonderSeed = keepCollectedCoins ? this._wonderSeedCollected : false;
    if (keepCollectedCoins) {
      for (let i = 0; i < this._coins.length; i++) {
        if (!this._coins[i].active) collectedCoinIdx.add(i);
      }
      for (let i = 0; i < this._wonderCoins.length; i++) {
        if (!this._wonderCoins[i].active) collectedWonderIds.add(this._wonderCoins[i].id);
      }
    }
    const activatedCps = new Set();
    const prevActiveCp = keepCheckpoints ? this._activeCheckpoint : null;
    if (keepCheckpoints) {
      for (let i = 0; i < this._checkpoints.length; i++) {
        if (this._checkpoints[i].activated) activatedCps.add(i);
      }
    }

    this._clearEntities();
    this._levelCache = level;
    this._activeCheckpoint = prevActiveCp;
    this._wonderSeedCollected = prevWonderSeed;
    this._wonderActive = false;
    this._time = 0;
    this._rngState = 9001337;
    this._coinStreak = 0;
    this._coinStreakTimer = 0;
    this._stompCombo = 0;

    this._worldW = worldWidthPx(level);
    this._coinScore = Number(level?.coin_score ?? 100) || 100;
    this._floorGaps = (level?.floor_gaps || []).map((g) => Number(g));

    this._rails = buildRailsData(level?.rails || []);
    spawnBridges(this, level?.bridges || []);
    spawnFloatPlatforms(this, level?.float_platforms || []);
    spawnBouncepads(this, level);
    spawnCheckpoints(this, level, activatedCps);
    spawnCoins(this, level?.coins || [], collectedCoinIdx, collectStarRects(level));
    spawnHealthStars(this, level);
    spawnLastStar(this, level?.last_star || null);
    spawnWonderCoins(this, level?.wonder_coins || [], collectedWonderIds);
    spawnWonderBuds(this, level?.wonder_buds || []);
    spawnWonderFlower(this, level?.wonder_flower || null);
    spawnWonderSeed(this, level?.wonder_seed || null);
    if (
      level?.wonder_flower ||
      (level?.float_platforms || []).some((fp: any) => String(fp.mode || '').toUpperCase() === 'WONDER_WAVE')
    ) {
      spawnWhimsyLightRibbons(this);
    }
    spawnSecretStashes(this, level?.secret_stashes || []);
    spawnSpiders(this, level?.spiders || []);
    spawnJumpingSpiders(this, level?.jumping_spiders || []);
    spawnBirds(this, level?.birds || [], false);
    spawnBirds(this, level?.faster_birds || [], true);
    this._fishUsedGaps.clear();
    spawnFish(this, level?.fish || [], false);
    spawnFish(this, level?.faster_fish || [], true);
    spawnSpikeRows(this, level?.spike_rows || []);
    spawnSpikePlatforms(this, level?.spike_platforms || []);
    spawnSpikeBlocks(this, level?.spike_blocks || []);
    spawnAxeTraps(this, level?.axe_traps || []);
    spawnCircularSaws(this, level?.circular_saws || []);
    spawnFlames(this, level?.blue_flames || [], false);
    spawnFlames(this, level?.fire_flames || [], true);
  }

  /**
   * Fast zero-rebuild in-place respawn: restores bridges, crumble platforms, enemies & hazards
   * while preserving collected coins & raised checkpoints (0 scene re-allocations!).
   */
  resetToCheckpoint() {
    this._stompCombo = 0;
    resetWonderInPlace(this);
    resetBridgesInPlace(this);
    resetFloatPlatformsInPlace(this);
    resetEnemiesInPlace(this);
    resetHazardsInPlace(this);
  }

  resetForNewLife() {
    this.resetToCheckpoint();
  }

  resetFull() {
    this._activeCheckpoint = null;
    if (this._levelCache) {
      this.buildLevel(this._levelCache, { keepCollectedCoins: false, keepCheckpoints: false });
    }
  }

  /** Dispose all spawned scene nodes & physics colliders while keeping cached GLB prototypes intact for phase switching. */
  clearLevel() {
    this._activeCheckpoint = null;
    this._wonderSeedCollected = false;
    this._wonderActive = false;
    this._clearEntities();
  }

  _disposeClonedMaterials(root: THREE.Object3D | null | undefined) {
    if (!root) return;
    root.traverse((obj: any) => {
      if (!obj.isMesh && !obj.isSkinnedMesh) return;
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (let i = 0; i < mats.length; i++) mats[i]?.dispose?.();
    });
  }

  _clearEntities() {
    for (const b of this._bridges) {
      for (const br of b.bricks || []) {
        br.debrisBody?.dispose?.();
        if (br.colliderId) this.physics?.setColliderEnabled?.(br.colliderId, false);
      }
      for (const d of b.disposables || []) d?.dispose?.();
    }
    for (const ci of this._coinInstancedMeshes || []) {
      if (ci.disposeGeoMat) {
        ci.mesh.geometry?.dispose?.();
        if (Array.isArray(ci.mesh.material)) ci.mesh.material.forEach((m) => m?.dispose?.());
        else (ci.mesh.material as any)?.dispose?.();
      }
      ci.mesh?.dispose?.();
    }
    this._coinInstancedMeshes = [];
    for (const fp of this._floatPlatforms) {
      fp.debrisBody?.dispose?.();
      if (fp.colliderId) this.physics?.setColliderEnabled?.(fp.colliderId, false);
      if (fp.mode === 'WONDER_WAVE') this._disposeClonedMaterials(fp.node);
      for (const d of fp.disposables || []) d?.dispose?.();
    }
    for (const st of this._healthStars) this._disposeClonedMaterials(st.node);
    if (this._lastStar) this._disposeClonedMaterials(this._lastStar.node);
    for (const wb of this._wonderBuds) {
      if (wb.colliderId) this.physics?.setColliderEnabled?.(wb.colliderId, false);
      this._disposeClonedMaterials(wb.node);
    }
    if (this._wonderFlower) this._disposeClonedMaterials(this._wonderFlower.node);
    if (this._wonderSeed) {
      this._disposeClonedMaterials(this._wonderSeed.node);
      this._wonderSeed.haloGeo?.dispose?.();
      this._wonderSeed.haloMat?.dispose?.();
    }
    if (this._whimsyRibbons) {
      this._whimsyRibbons.geo.dispose();
      this._whimsyRibbons.mat.dispose();
      this._whimsyRibbons = null;
    }
    for (const bp of this._bouncepads) {
      bp.mixer?.stopAllAction?.();
      this._disposeClonedMaterials(bp.node);
    }
    for (const cp of this._checkpoints) this._disposeClonedMaterials(cp.node);
    for (const fl of this._flames) this._disposeClonedMaterials(fl.node);
    for (const m of this._mixers) m.stopAllAction();
    this._mixers = [];
    this._mixerEntries = [];

    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    this._rails = [];
    this._bridges = [];
    this._floatPlatforms = [];
    this._bouncepads = [];
    this._checkpoints = [];
    this._coins = [];
    this._coinInstancedMeshes = [];
    this._healthStars = [];
    if (this._lastStar?.haloStars) {
      for (const h of this._lastStar.haloStars) h.mat?.dispose();
    }
    if (this._lastStar?.sunburstGeo) this._lastStar.sunburstGeo.dispose();
    if (this._lastStar?.sunburstMat) this._lastStar.sunburstMat.dispose();
    this._lastStar = null;
    if (this._secretStashInst) {
      this._secretStashInst.geo.dispose();
      this._secretStashInst.mat.dispose();
      this._secretStashInst.mesh.dispose();
      this._secretStashInst = null;
    }
    this._secretStashes = [];
    this._wonderCoins = [];
    this._wonderBuds = [];
    this._wonderFlower = null;
    this._wonderSeed = null;
    this._whimsyRibbons = null;
    this._secretStashes = [];
    this._secretStashInst = null;
    this._fishHaloGeo?.dispose?.();
    this._fishHaloMat?.dispose?.();
    this._fishHaloGeo = null;
    this._fishHaloMat = null;
    if (this._levelDisposables) {
      for (let i = 0; i < this._levelDisposables.length; i++) {
        this._levelDisposables[i]?.dispose?.();
      }
      this._levelDisposables.length = 0;
    }
    this._enemyClayMatCache?.clear?.();
    this._jspiderCrestGeo = null;
    this._jspiderCrestMat = null;
    this._jspiderGlintGeo = null;
    this._jspiderGlintMat = null;
    this._birdWispGeo = null;
    this._birdWispMat = null;
    this._fishFinGlowGeo = null;
    this._fishFinGlowMat = null;
    this._wcAuraGeo = null;
    this._wcAuraMat = null;
    this._budCrownPetalGeo = null;
    this._budPollenPadGeo = null;
    this._flameCoronaTex = null;
    this._wonderActive = false;
    this._spiders = [];
    this._jumpingSpiders = [];
    this._birds = [];
    this._fasterBirds = [];
    this._fish = [];
    this._fasterFish = [];
    this._fishUsedGaps.clear();
    this._spikeRows = [];
    this._spikePlatforms = [];
    this._spikeBlocks = [];
    this._axeTraps = [];
    this._circularSaws = [];
    this._flames = [];
  }

  impulseBridge(bridgeIdx, brickIdx, strength = 1.0, emitWood = true) {
    impulseBridge(this, bridgeIdx, brickIdx, strength, emitWood);
  }

  syncBridgePassThrough(playerFeetY: number, playerVy: number) {
    syncBridgePassThrough(this, playerFeetY, playerVy);
  }

  syncFloatPassThrough(playerFeetY: number, playerVy: number) {
    syncFloatPassThrough(this, playerFeetY, playerVy);
  }

  shatterBridgeAt(bridgeIdx, wxCenter) {
    return shatterBridgeAt(this, bridgeIdx, wxCenter);
  }

  triggerBouncepad(padIndex) {
    triggerBouncepad(this, padIndex);
  }

  setCullingEnabled(enabled: boolean) {
    this._cullingEnabled = Boolean(enabled);
    if (!this._cullingEnabled) {
      for (let i = 0; i < this._coins.length; i++) {
        const c = this._coins[i];
        if (c.active) c.node.visible = true;
      }
      syncCoinInstances(this);
    }
  }

  _applyOffscreenCulling(camX: number, maxDist = this._cullHalfWidth) {
    const cull = this._cullingEnabled;
    let coinVisChanged = false;
    for (let i = 0; i < this._coins.length; i++) {
      const c = this._coins[i];
      if (c.active) {
        const nextVis = !cull || Math.abs(c.basePos.x - camX) <= maxDist;
        if (c.node.visible !== nextVis) {
          c.node.visible = nextVis;
          coinVisChanged = true;
        }
      }
    }
    if (coinVisChanged) {
      syncCoinInstances(this);
    }
    for (let i = 0; i < this._healthStars.length; i++) {
      const st = this._healthStars[i];
      if (st.active) st.node.visible = !cull || Math.abs(st.basePos.x - camX) <= maxDist;
    }
    if (this._lastStar && this._lastStar.active) {
      const vis = !cull || Math.abs(this._lastStar.basePos.x - camX) <= maxDist;
      this._lastStar.node.visible = vis;
      if (this._lastStar.haloGroup) this._lastStar.haloGroup.visible = vis;
    }
    for (let i = 0; i < this._wonderCoins.length; i++) {
      const wc = this._wonderCoins[i];
      if (wc.active) {
        const vis = !cull || Math.abs(wc.basePos.x - camX) <= maxDist;
        wc.node.visible = vis;
        if (wc.auraGroup) wc.auraGroup.visible = vis;
      }
    }
    for (let i = 0; i < this._wonderBuds.length; i++) {
      const bud = this._wonderBuds[i];
      bud.node.visible = !bud.vanished && (!cull || Math.abs(bud.basePos.x - camX) <= maxDist);
    }
    if (this._wonderFlower) {
      const wfVis = !cull || Math.abs(this._wonderFlower.basePos.x - camX) <= maxDist;
      if (this._wonderFlower.plinthNode) this._wonderFlower.plinthNode.visible = wfVis;
      if (this._wonderFlower.active) {
        this._wonderFlower.node.visible = wfVis;
        if (this._wonderFlower.sunburstGroup) this._wonderFlower.sunburstGroup.visible = wfVis;
      }
    }
    if (this._wonderSeed && this._wonderSeed.active) {
      this._wonderSeed.node.visible = !cull || Math.abs(this._wonderSeed.basePos.x - camX) <= maxDist;
    }
    if (this._whimsyRibbons) {
      this._whimsyRibbons.mesh.visible =
        Boolean(this._wonderActive) &&
        (!cull || Math.abs(this._whimsyRibbons.centerX3 - camX) <= this._whimsyRibbons.halfSpanX3 + maxDist + 1.0);
    }
    for (let i = 0; i < this._spiders.length; i++) {
      const s = this._spiders[i];
      if (!s.alive) continue;
      const vis = !cull || Math.abs(s.currPos3.x - camX) <= maxDist;
      s.node.visible = vis;
      if (s.shadow) s.shadow.visible = vis;
    }
    for (let i = 0; i < this._jumpingSpiders.length; i++) {
      const js = this._jumpingSpiders[i];
      if (!js.alive) continue;
      const vis = !cull || Math.abs(js.currPos3.x - camX) <= maxDist;
      js.node.visible = vis;
      if (js.shadow) js.shadow.visible = vis;
    }
    for (let i = 0; i < this._birds.length; i++) {
      const b = this._birds[i];
      if (b.alive) b.node.visible = !cull || Math.abs(b.currPos3.x - camX) <= maxDist;
    }
    for (let i = 0; i < this._fasterBirds.length; i++) {
      const b = this._fasterBirds[i];
      if (b.alive) b.node.visible = !cull || Math.abs(b.currPos3.x - camX) <= maxDist;
    }
    for (let i = 0; i < this._fish.length; i++) {
      const f = this._fish[i];
      f.node.visible = !f.submerged && (!cull || Math.abs(f.currPos3.x - camX) <= maxDist);
    }
    for (let i = 0; i < this._fasterFish.length; i++) {
      const f = this._fasterFish[i];
      f.node.visible = !f.submerged && (!cull || Math.abs(f.currPos3.x - camX) <= maxDist);
    }
    for (let i = 0; i < this._axeTraps.length; i++) {
      const a = this._axeTraps[i];
      if (a.active) a.node.visible = !cull || Math.abs(a.node.position.x - camX) <= maxDist;
    }
    for (let i = 0; i < this._circularSaws.length; i++) {
      const s = this._circularSaws[i];
      if (s.active) s.node.visible = !cull || Math.abs(s.currPos3.x - camX) <= maxDist;
    }
    for (let i = 0; i < this._spikeBlocks.length; i++) {
      const sb = this._spikeBlocks[i];
      if (sb.active) sb.node.visible = !cull || Math.abs(sb.currPos3.x - camX) <= maxDist;
    }
    for (let i = 0; i < this._bouncepads.length; i++) {
      const bp = this._bouncepads[i];
      bp.node.visible = !cull || Math.abs(bp.node.position.x - camX) <= maxDist;
    }
    for (let i = 0; i < this._checkpoints.length; i++) {
      const cp = this._checkpoints[i];
      cp.node.visible = !cull || Math.abs(cp.pos3.x - camX) <= maxDist;
    }
    for (let i = 0; i < this._bridges.length; i++) {
      const b = this._bridges[i];
      const halfSpan = (b.brickCount * 8) / 48;
      const midX = b.x / 48 + halfSpan;
      b.root.visible = !cull || Math.abs(midX - camX) <= maxDist + Math.max(0.8, halfSpan + 0.4);
    }
    for (let i = 0; i < this._floatPlatforms.length; i++) {
      const fp = this._floatPlatforms[i];
      if (!fp.active) continue;
      const halfSpan = (fp.w * 0.5) / 48;
      const midX = (fp.x + fp.w * 0.5) / 48;
      fp.node.visible = !cull || Math.abs(midX - camX) <= maxDist + Math.max(0.8, halfSpan + 0.4);
    }
  }

  step(dt, player, playerHearts, camRevealX, camFocusX = null, cullHalfWidth?: number) {
    this._time += dt;
    if (Number.isFinite(camFocusX)) {
      this._camFocusX = camFocusX;
    }
    if (typeof cullHalfWidth === 'number' && Number.isFinite(cullHalfWidth)) {
      this.setCullHalfWidth(cullHalfWidth);
    }
    if (this._coinStreakTimer > 0) {
      this._coinStreakTimer = Math.max(0, this._coinStreakTimer - dt);
      if (this._coinStreakTimer === 0) this._coinStreak = 0;
    }
    if (player && player.onGround) {
      this._stompCombo = 0;
    }

    updateSpiders(this, dt);
    updateJumpingSpiders(this, dt, player);
    updateBirds(this, this._birds, false, dt);
    updateBirds(this, this._fasterBirds, true, dt);
    updateFish(this, this._fish, false, dt);
    updateFish(this, this._fasterFish, true, dt);

    if (this._spikeBlocks.length) updateSpikeBlocks(this, dt, camRevealX);
    updateFloatPlatforms(this, dt, player);
    updateBridges(this, dt, player);
    if (this._axeTraps.length) updateAxeTraps(this, dt);
    if (this._circularSaws.length) updateCircularSaws(this, dt);
    if (this._flames.length) updateFlames(this, dt);
    updateBouncepads(this, dt, player);
    updateCheckpoints(this, dt);
    updateCollectiblesVisuals(this, dt);
    updateWonderEntities(this, dt, player);
    updateSecretStashes(this, dt, player);

    this._applyOffscreenCulling(this._camFocusX, this._cullHalfWidth);

    // Only step AnimationMixers for visible near-camera entities (~65% CPU skinning savings!)
    for (let i = 0; i < this._mixerEntries.length; i++) {
      const entry = this._mixerEntries[i];
      if (!this._cullingEnabled || entry.node.visible) {
        entry.mixer.update(dt);
      }
    }

    if (player && !player._heroPoseOverride && !player.isDrowning) {
      const phit = player.getHitbox();
      checkCheckpoints(this, player);
      if (!testEnemyCollisions(this, player, phit)) {
        if (player.hurtTimer <= 0) {
          testHazardDamage(this, phit);
        }
      }
      checkCollectibleCollisions(this, phit, playerHearts);
      checkWonderCollisions(this, player, phit);
    }
  }

  applyRenderAlpha(alpha) {
    const a = Math.max(0, Math.min(1, alpha));
    interpolateEnemies(this, a);
    interpolateHazards(this, a);
    interpolatePlatforms(this, a);
  }

  handleGroundPoundShockwave(cx: number, cy: number, radiusPx = 76): number {
    return handleGroundPoundShockwave(this, cx, cy, radiusPx);
  }

  getSecretStashes() {
    return this._secretStashes;
  }

  advanceVisualsOnly(dt) {
    this._time += dt;
    updateCollectiblesVisuals(this, dt);
    updateWonderEntities(this, dt);
    for (let i = 0; i < this._mixerEntries.length; i++) {
      const entry = this._mixerEntries[i];
      if (entry.node.visible) {
        entry.mixer.update(dt);
      }
    }
  }

  stageConceptShowcase() {
    stageConceptShowcase(this);
  }

  stageStartShot() {
    stageStartShot(this);
  }

  stageScreen2Shot() {
    stageScreen2Shot(this);
  }

  setupAnimStripActors() {
    setupAnimStripActors(this);
  }

  stageBridgeActionShot() {
    stageBridgeActionShot(this);
  }

  dispose() {
    this._clearEntities();
    const disposedAssets = new Set<unknown>();
    for (const gltf of Object.values(this._assets)) {
      if (!gltf?.scene) continue;
      gltf.scene.traverse((obj: any) => {
        if (!obj.isMesh && !obj.isSkinnedMesh) return;
        if (obj.geometry && !disposedAssets.has(obj.geometry)) {
          disposedAssets.add(obj.geometry);
          obj.geometry.dispose?.();
        }
        const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
        for (let i = 0; i < mats.length; i++) {
          if (mats[i] && !disposedAssets.has(mats[i])) {
            disposedAssets.add(mats[i]);
            mats[i].dispose?.();
          }
        }
      });
    }
    this._assets = {};
    this._ropeTex.dispose();
    this._glintTex.dispose();
    this._shadowGeo.dispose();
    this._shadowMat.dispose();
    if (this._fishHaloGeo) {
      this._fishHaloGeo.dispose();
      this._fishHaloGeo = null;
    }
    if (this._fishHaloMat) {
      this._fishHaloMat.dispose();
      this._fishHaloMat = null;
    }
    this._shadowTex.dispose();
    for (const tex of Object.values(this._floatTopMaps)) {
      tex?.dispose?.();
    }
    this._floatTopMaps = {};
    clearSharedHeroPropsAtlasCache(this._texLoaderRef);
    this._heroPropsAtlas.albedo?.dispose?.();
    this._heroPropsAtlas.normal?.dispose?.();
    this._heroPropsAtlas = { albedo: null, normal: null };
    this._texLoaderRef = null;
    this.group.parent?.remove(this.group);
  }
}

export default SandboxEntities;
