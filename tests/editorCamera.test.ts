import { afterEach, describe, expect, test } from 'bun:test';
import {
  BASE_CAM_OFFSET_Y,
  BASE_CAM_OFFSET_Z,
  BASE_TARGET_Y,
  LIVE_CAM_YAW_DEG,
} from '../src/core/cameraRig';
import { cloneWorld1Phase } from '../src/editor/catalog';
import {
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
  renderShareCardPngBlob,
  selectShareCardBackdropLabel,
} from '../src/editor/shareCard';
import { computeCourseAnalytics } from '../src/editor/state';
import {
  CAMERA_PRESETS,
  CAMERA_PRESET_MAP,
  StudioViewport3D,
  computeStageBestClearKey,
  getCameraPresetSpec,
  mergeBestClearTime,
  type CameraPresetId,
} from '../src/editor/viewport3d';

const ORIG_GLOBALS = {
  document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
  window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
  ResizeObserver: Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver'),
  requestAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame'),
  cancelAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, 'cancelAnimationFrame'),
  Image: Object.getOwnPropertyDescriptor(globalThis, 'Image'),
};

function restoreGlobals(): void {
  for (const [key, desc] of Object.entries(ORIG_GLOBALS)) {
    if (desc) {
      Object.defineProperty(globalThis, key, desc);
    } else {
      delete (globalThis as Record<string, unknown>)[key];
    }
  }
}

afterEach(() => {
  restoreGlobals();
});

interface MockDrawLog {
  drawnImages: unknown[];
  drawImageArgs: number[][];
  drawnTexts: string[];
  createdCanvases: Array<{ width: number; height: number }>;
}

function installHeadlessDom(opts: {
  with2dCanvas?: boolean;
  imageMode?: 'always_ok' | 'fail_diorama' | 'always_fail';
} = {}): {
  container: HTMLElement;
  logs: MockDrawLog;
} {
  const logs: MockDrawLog = {
    drawnImages: [],
    drawImageArgs: [],
    drawnTexts: [],
    createdCanvases: [],
  };

  const makeMock2dContext = () => {
    const noop = () => {};
    return {
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
      fillStyle: '#000',
      strokeStyle: '#000',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      shadowColor: 'transparent',
      shadowBlur: 0,
      save: noop,
      restore: noop,
      clip: noop,
      beginPath: noop,
      closePath: noop,
      moveTo: noop,
      lineTo: noop,
      arc: noop,
      arcTo: noop,
      quadraticCurveTo: noop,
      fillRect: noop,
      strokeRect: noop,
      fill: noop,
      stroke: noop,
      fillText: (text: string) => {
        logs.drawnTexts.push(String(text));
      },
      measureText: (text: string) => ({ width: String(text).length * 7 }),
      createLinearGradient: () => ({ addColorStop: noop }),
      createRadialGradient: () => ({ addColorStop: noop }),
      drawImage: (img: unknown, ...nums: number[]) => {
        logs.drawnImages.push(img);
        logs.drawImageArgs.push(nums);
      },
    };
  };

  const makeElement = (tag: string) => {
    const children: unknown[] = [];
    const listeners = new Map<string, Set<(e: Event) => void>>();
    const el: Record<string, unknown> = {
      tagName: tag.toUpperCase(),
      className: '',
      tabIndex: 0,
      width: 0,
      height: 0,
      style: {} as Record<string, string>,
      parentElement: null as unknown,
      children,
      isContentEditable: false,
      getContext: (kind: string) => {
        if (opts.with2dCanvas && kind === '2d') {
          return makeMock2dContext();
        }
        return null;
      },
      toBlob: (cb: (b: Blob | null) => void) => {
        cb(new Blob(['png'], { type: 'image/png' }));
      },
      toDataURL: () => 'data:image/png;base64,MOCK',
      getBoundingClientRect: () => ({ width: 800, height: 500, left: 0, top: 0, right: 800, bottom: 500 }),
      appendChild(child: Record<string, unknown>) {
        child.parentElement = el;
        children.push(child);
        return child;
      },
      removeChild(child: Record<string, unknown>) {
        const idx = children.indexOf(child);
        if (idx >= 0) children.splice(idx, 1);
        child.parentElement = null;
        return child;
      },
      focus: () => {},
      blur: () => {},
      setPointerCapture: () => {},
      hasPointerCapture: () => false,
      releasePointerCapture: () => {},
      addEventListener(type: string, fn: (e: Event) => void) {
        let set = listeners.get(type);
        if (!set) {
          set = new Set();
          listeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener(type: string, fn: (e: Event) => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    if (tag.toLowerCase() === 'canvas') {
      logs.createdCanvases.push(el as unknown as { width: number; height: number });
    }
    return el;
  };

  const windowListeners = new Map<string, Set<(e: Event) => void>>();
  const mockDoc = {
    activeElement: null,
    createElement: (tag: string) => makeElement(tag),
  };
  const mockWin = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    addEventListener(type: string, fn: (e: Event) => void) {
      let set = windowListeners.get(type);
      if (!set) {
        set = new Set();
        windowListeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: (e: Event) => void) {
      windowListeners.get(type)?.delete(fn);
    },
  };

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    writable: true,
    value: mockDoc,
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: mockWin,
  });
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: undefined,
  });
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: () => 1,
  });
  Object.defineProperty(globalThis, 'cancelAnimationFrame', {
    configurable: true,
    writable: true,
    value: () => {},
  });

  if (opts.imageMode) {
    class MockImage {
      crossOrigin = '';
      naturalWidth = 0;
      naturalHeight = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';

      get src(): string {
        return this._src;
      }

      set src(val: string) {
        this._src = val;
        queueMicrotask(() => {
          const isDiorama = val.includes('diorama');
          const shouldFail =
            opts.imageMode === 'always_fail' || (opts.imageMode === 'fail_diorama' && isDiorama);
          if (shouldFail) {
            this.naturalWidth = 0;
            this.naturalHeight = 0;
            this.onerror?.();
          } else {
            this.naturalWidth = 788;
            this.naturalHeight = 440;
            this.onload?.();
          }
        });
      }
    }
    Object.defineProperty(globalThis, 'Image', {
      configurable: true,
      writable: true,
      value: MockImage,
    });
  }

  return {
    container: makeElement('div') as unknown as HTMLElement,
    logs,
  };
}

describe('3D Camera Presets, Snapshot Capture, Clear Time Tracker & 3D Share Card', () => {
  test('defines 4 finite CAMERA_PRESETS with valid geometry relationships and lookup helpers', () => {
    expect(CAMERA_PRESETS.length).toBe(4);
    expect(CAMERA_PRESETS.map((p) => p.id)).toEqual(['gameplay', 'hero_angle', 'closeup', 'wide']);

    const seenLabels = new Set<string>();
    for (const preset of CAMERA_PRESETS) {
      expect(CAMERA_PRESET_MAP[preset.id]).toEqual(preset);
      expect(getCameraPresetSpec(preset.id)).toEqual(preset);
      expect(Number.isFinite(preset.targetY)).toBe(true);
      expect(Number.isFinite(preset.offsetY)).toBe(true);
      expect(Number.isFinite(preset.offsetZ)).toBe(true);
      expect(Number.isFinite(preset.yawDeg)).toBe(true);
      expect(Number.isFinite(preset.zoomMul)).toBe(true);
      expect(preset.targetY).toBeGreaterThan(0);
      expect(preset.offsetY).toBeGreaterThan(0);
      expect(preset.offsetZ).toBeGreaterThan(0);
      expect(preset.zoomMul).toBeGreaterThan(0);
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(/^[\x20-\x7E]+$/.test(preset.label)).toBe(true);
      expect(/^[\x20-\x7E]+$/.test(preset.description)).toBe(true);
      seenLabels.add(preset.label);
    }
    expect(seenLabels.size).toBe(4);

    const gameplay = CAMERA_PRESET_MAP.gameplay;
    const heroAngle = CAMERA_PRESET_MAP.hero_angle;
    const closeup = CAMERA_PRESET_MAP.closeup;
    const wide = CAMERA_PRESET_MAP.wide;

    expect(gameplay.targetY).toBe(BASE_TARGET_Y);
    expect(gameplay.offsetY).toBe(BASE_CAM_OFFSET_Y);
    expect(gameplay.offsetZ).toBe(BASE_CAM_OFFSET_Z);
    expect(gameplay.yawDeg).toBe(LIVE_CAM_YAW_DEG);
    expect(gameplay.zoomMul).toBe(1.0);

    expect(heroAngle.yawDeg).toBeGreaterThan(gameplay.yawDeg);
    expect(wide.offsetZ).toBeGreaterThan(gameplay.offsetZ);
    expect(wide.offsetY).toBeGreaterThan(gameplay.offsetY);
    expect(closeup.offsetZ).toBeLessThan(gameplay.offsetZ);
    expect(closeup.offsetY).toBeLessThan(gameplay.offsetY);

    // Unknown/null preset lookup falls back safely to gameplay
    expect(getCameraPresetSpec(null)).toEqual(gameplay);
    expect(getCameraPresetSpec(undefined)).toEqual(gameplay);
    expect(getCameraPresetSpec('nonexistent_preset')).toEqual(gameplay);
  });

  test('selectShareCardBackdropLabel returns clean ASCII labels for 3D and 2D shots', () => {
    const label3d = selectShareCardBackdropLabel(true);
    const label2d = selectShareCardBackdropLabel(false);

    expect(label3d).toBe('LIVE 3D DIORAMA');
    expect(label2d).toBe('BLUEPRINT MAP');
    expect(/^[\x20-\x7E]+$/.test(label3d)).toBe(true);
    expect(/^[\x20-\x7E]+$/.test(label2d)).toBe(true);
  });

  test('StudioViewport3D behaves safely headless when WebGL2 is unavailable', async () => {
    const { container } = installHeadlessDom();
    const statuses: string[] = [];

    const viewport = new StudioViewport3D(container, null, {
      onStatusChange: (status) => statuses.push(status),
    });

    await viewport.whenReady();

    expect(viewport.isReady()).toBe(false);
    expect(statuses).toContain('error');
    expect(viewport.captureSnapshotDataUrl()).toBeNull();
    expect(viewport.captureSnapshotDataUrl(788, 240)).toBeNull();

    expect(viewport.getCameraPreset()).toBe('gameplay');
    expect(viewport.getStats().cameraPreset).toBe('gameplay');
    expect(viewport.getBestClearTimeSec()).toBeNull();
    expect(viewport.getStats().bestClearTimeSec).toBeNull();

    const order: CameraPresetId[] = ['hero_angle', 'closeup', 'wide', 'gameplay'];
    for (const presetId of order) {
      viewport.setCameraPreset(presetId);
      expect(viewport.getCameraPreset()).toBe(presetId);
      expect(viewport.getStats().cameraPreset).toBe(presetId);
    }

    // Invalid runtime preset should be ignored cleanly without throwing
    viewport.setCameraPreset('invalid_preset' as CameraPresetId);
    expect(viewport.getCameraPreset()).toBe('gameplay');

    const phase1 = cloneWorld1Phase('1-1');
    viewport.syncLevel(phase1);
    expect(viewport.getBestClearTimeSec()).toBeNull();
    viewport.resetBestClearTime();
    viewport.resetBestClearTime(true);

    viewport.dispose();
    expect(viewport.captureSnapshotDataUrl()).toBeNull();
  });

  test('mergeBestClearTime and computeStageBestClearKey track fastest stage times accurately', () => {
    expect(mergeBestClearTime(null, 24.5)).toBe(24.5);
    expect(mergeBestClearTime(24.5, 29.0)).toBe(24.5);
    expect(mergeBestClearTime(24.5, 19.25)).toBe(19.25);
    expect(mergeBestClearTime(19.25, Number.NaN)).toBe(19.25);
    expect(mergeBestClearTime(19.25, -3)).toBe(19.25);
    expect(mergeBestClearTime(null, -1)).toBeNull();

    const stageA = cloneWorld1Phase('1-1');
    const stageARenamed = {
      ...cloneWorld1Phase('1-1'),
      name: 'Sunpetal Remix',
      defaultLighting: 'golden_hour' as const,
      creatorSeal: 'seal-abc',
      creatorName: 'Mango',
    };
    const stageAEdited = cloneWorld1Phase('1-1');
    stageAEdited.coins.push({ x: 320, y: 120 });
    const stageB = cloneWorld1Phase('1-2');

    expect(computeStageBestClearKey(stageA)).toBe(computeStageBestClearKey(stageARenamed));
    expect(computeStageBestClearKey(stageA)).not.toBe(computeStageBestClearKey(stageAEdited));
    expect(computeStageBestClearKey(stageA)).not.toBe(computeStageBestClearKey(stageB));
  });

  test('renderShareCardPngBlob supports 3D dioramaImage, dioramaUrl, 2D fallback, and shotMode', async () => {
    const level = cloneWorld1Phase('1-1');
    const analytics = computeCourseAnalytics(level);

    // 1. Direct dioramaImage (e.g. HTMLCanvasElement) draws LIVE 3D DIORAMA pill
    {
      const { logs } = installHeadlessDom({ with2dCanvas: true, imageMode: 'always_ok' });
      const mockCanvas = { width: 788, height: 440 } as unknown as HTMLCanvasElement;
      const blob = await renderShareCardPngBlob({
        level,
        analytics,
        dioramaImage: mockCanvas,
        thumbUrl: 'https://example.test/thumb2d.png',
        logoUrl: 'https://example.test/logo.webp',
      });
      expect(blob.size).toBeGreaterThan(0);
      expect(logs.createdCanvases[0]?.width).toBe(SHARE_CARD_WIDTH);
      expect(logs.createdCanvases[0]?.height).toBe(SHARE_CARD_HEIGHT);
      expect(logs.drawnImages).toContain(mockCanvas);
      expect(logs.drawnTexts).toContain('LIVE 3D DIORAMA');
    }

    // 2. dioramaUrl loads 3D shot when dioramaImage is null
    {
      const { logs } = installHeadlessDom({ with2dCanvas: true, imageMode: 'always_ok' });
      await renderShareCardPngBlob({
        level,
        analytics,
        dioramaImage: null,
        dioramaUrl: 'https://example.test/diorama3d.png',
        thumbUrl: 'https://example.test/thumb2d.png',
        logoUrl: 'https://example.test/logo.webp',
      });
      expect(logs.drawnTexts).toContain('LIVE 3D DIORAMA');
      expect(
        logs.drawnImages.some((img) => (img as { src?: string }).src === 'https://example.test/diorama3d.png'),
      ).toBe(true);
    }

    // 3. Failed dioramaUrl falls back cleanly to 2D blueprint thumbUrl with BLUEPRINT MAP pill
    {
      const { logs } = installHeadlessDom({ with2dCanvas: true, imageMode: 'fail_diorama' });
      await renderShareCardPngBlob({
        level,
        analytics,
        dioramaUrl: 'https://example.test/diorama-broken.png',
        thumbUrl: 'https://example.test/thumb2d.png',
        logoUrl: 'https://example.test/logo.webp',
      });
      expect(logs.drawnTexts).toContain('BLUEPRINT MAP');
      expect(
        logs.drawnImages.some((img) => (img as { src?: string }).src === 'https://example.test/thumb2d.png'),
      ).toBe(true);
    }

    // 4. shotMode === '2d' forces 2D blueprint even when dioramaImage is supplied
    {
      const { logs } = installHeadlessDom({ with2dCanvas: true, imageMode: 'always_ok' });
      const mockCanvas = { width: 788, height: 440 } as unknown as HTMLCanvasElement;
      await renderShareCardPngBlob({
        level,
        analytics,
        dioramaImage: mockCanvas,
        thumbUrl: 'https://example.test/thumb2d.png',
        shotMode: '2d',
        logoUrl: 'https://example.test/logo.webp',
      });
      expect(logs.drawnImages).not.toContain(mockCanvas);
      expect(logs.drawnTexts).toContain('BLUEPRINT MAP');
    }

    // 5. Neither 3D nor 2D image available falls back to silhouette blueprint cleanly
    {
      const { logs } = installHeadlessDom({ with2dCanvas: true, imageMode: 'always_fail' });
      await renderShareCardPngBlob({
        level,
        analytics,
        dioramaUrl: null,
        thumbUrl: undefined,
        logoUrl: 'https://example.test/logo.webp',
      });
      expect(logs.drawnTexts).toContain('COURSE BLUEPRINT SILHOUETTE');
    }
  });

  test('StudioViewport3D smoothly damps camera presets, tracks best clear time per stage, and captures synchronized snapshots', async () => {
    const { container, logs } = installHeadlessDom({ with2dCanvas: true });
    const viewport = new StudioViewport3D(container, null, {});
    await viewport.whenReady();

    // Verify per-stage best clear time tracking via StudioViewport3D API
    const stage1 = cloneWorld1Phase('1-1');
    const stage2 = cloneWorld1Phase('1-2');
    viewport.syncLevel(stage1);
    const vpInternal = viewport as unknown as {
      _isReady: boolean;
      _viewportW: number;
      _viewportH: number;
      _canvas: HTMLCanvasElement & { width: number; height: number };
      _diorama: unknown;
      _composer: { render: () => void; setSize: () => void } | null;
      _world: { setViewportAspect?: () => void; dispose: () => void } | null;
      _cameraRig: {
        applyPose: (tx: number, ty: number, oy: number, oz: number, yaw: number) => void;
        applyViewportAspect: () => void;
      } | null;
      _presetCurrentOffsetY: number;
      _presetCurrentOffsetZ: number;
      _presetCurrentTargetY: number;
      _presetCurrentYawDeg: number;
      _tickPreview: (dt: number) => void;
      _recordBestClearTime: (t: number) => number | null;
    };

    expect(vpInternal._recordBestClearTime(32.4)).toBe(32.4);
    expect(viewport.getBestClearTimeSec()).toBe(32.4);
    expect(viewport.getStats().bestClearTimeSec).toBe(32.4);
    expect(vpInternal._recordBestClearTime(28.1)).toBe(28.1);
    expect(vpInternal._recordBestClearTime(35.0)).toBe(28.1);
    expect(viewport.getBestClearTimeSec()).toBe(28.1);

    // Switching to another stage isolates best clear time
    viewport.syncLevel(stage2);
    expect(viewport.getBestClearTimeSec()).toBeNull();
    expect(vpInternal._recordBestClearTime(41.2)).toBe(41.2);
    expect(viewport.getBestClearTimeSec(stage1)).toBe(28.1);
    expect(viewport.getBestClearTimeSec(stage2)).toBe(41.2);

    viewport.resetBestClearTime(false);
    expect(viewport.getBestClearTimeSec()).toBeNull();
    expect(viewport.getBestClearTimeSec(stage1)).toBe(28.1);
    viewport.resetBestClearTime(true);
    expect(viewport.getBestClearTimeSec(stage1)).toBeNull();

    // Verify smooth preset damping & synchronous captureSnapshotDataUrl
    const events: string[] = [];
    let lastPose: number[] = [];
    vpInternal._isReady = true;
    vpInternal._viewportW = 1280;
    vpInternal._viewportH = 720;
    vpInternal._canvas.width = 1280;
    vpInternal._canvas.height = 720;
    vpInternal._diorama = {
      renderer: {
        getContext: () => ({ isContextLost: () => false }),
        renderLists: { dispose: () => {} },
      },
      scene: { environment: null, children: [] },
      sunLight: { shadow: {} },
      resize: () => {},
      dispose: () => {},
    };
    vpInternal._composer = {
      render: () => events.push('composer.render'),
      setSize: () => {},
      dispose: () => {},
    };
    vpInternal._world = { setViewportAspect: () => {}, dispose: () => {} };
    vpInternal._cameraRig = {
      applyViewportAspect: () => {},
      applyPose: (...args: number[]) => {
        lastPose = args;
        events.push('applyPose');
      },
    };

    viewport.setCameraPreset('hero_angle');
    // Immediately after switching while visible & ready, current pose starts from gameplay and damps toward hero_angle
    expect(vpInternal._presetCurrentYawDeg).toBe(LIVE_CAM_YAW_DEG);
    for (let i = 0; i < 60; i++) {
      vpInternal._tickPreview(1 / 60);
    }
    expect(vpInternal._presetCurrentOffsetY).toBeCloseTo(CAMERA_PRESET_MAP.hero_angle.offsetY, 2);
    expect(vpInternal._presetCurrentOffsetZ).toBeCloseTo(CAMERA_PRESET_MAP.hero_angle.offsetZ, 2);
    expect(vpInternal._presetCurrentTargetY).toBeCloseTo(CAMERA_PRESET_MAP.hero_angle.targetY, 2);
    expect(vpInternal._presetCurrentYawDeg).toBeCloseTo(CAMERA_PRESET_MAP.hero_angle.yawDeg, 1);

    // Synchronous snapshot forces pose + composer.render() BEFORE offscreen center-crop drawImage
    viewport.setCameraPreset('wide');
    events.length = 0;
    const dataUrl = viewport.captureSnapshotDataUrl(788, 240);
    expect(dataUrl).toBe('data:image/png;base64,MOCK');
    expect(events).toEqual(['applyPose', 'composer.render']);
    expect(lastPose[1]).toBe(CAMERA_PRESET_MAP.wide.targetY);
    expect(lastPose[2]).toBe(CAMERA_PRESET_MAP.wide.offsetY);
    expect(lastPose[3]).toBe(CAMERA_PRESET_MAP.wide.offsetZ);
    expect(lastPose[4]).toBe(CAMERA_PRESET_MAP.wide.yawDeg);
    // 1280x720 (1.778) cropped cleanly to 788x240 (3.283) -> full width 1280, cropped height ~390, centered sy > 0
    const cropArgs = logs.drawImageArgs.at(-1)!;
    expect(cropArgs[0]).toBe(0);
    expect(cropArgs[1]).toBeGreaterThan(150);
    expect(cropArgs[2]).toBe(1280);
    expect(cropArgs[3]).toBeCloseTo(1280 / (788 / 240), 1);
    expect(cropArgs[6]).toBe(788);
    expect(cropArgs[7]).toBe(240);

    viewport.dispose();
  });
});
