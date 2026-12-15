#!/usr/bin/env bun
/**
 * Super Mango Whimsy — Pure-Bun Chrome Metal WebGL2 E2E,
 * Performance Scorecard, Mobile Responsive & Live Production QA Gate.
 *
 * Usage:
 *   bun run test:e2e                                  # local typecheck + bun test + build + E2E
 *   bun run test:perf                                 # adds 1080p & Retina 4K GPU profiling
 *   bun scripts/verify-e2e.mjs --screenshots <dir>    # local E2E + deterministic visual captures
 *   bun scripts/verify-e2e.mjs --url <https://...> [--screenshots <dir>] [--perf]
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

// Parse CLI args
const argv = process.argv.slice(2);
const flagSet = new Set(argv);
const runPerfExtended = flagSet.has('--perf');
const skipBuild = flagSet.has('--no-build');
const skipUnit = flagSet.has('--no-unit');
const shotIdx = argv.indexOf('--screenshots');
const SCREENSHOT_DIR = shotIdx >= 0 && argv[shotIdx + 1] ? path.resolve(argv[shotIdx + 1]) : null;
const urlIdx = argv.indexOf('--url');
const LIVE_URL_RAW = urlIdx >= 0 && argv[urlIdx + 1] ? argv[urlIdx + 1].trim() : null;
const LIVE_URL = LIVE_URL_RAW ? (LIVE_URL_RAW.endsWith('/') ? LIVE_URL_RAW : `${LIVE_URL_RAW}/`) : null;
const portIdx = argv.indexOf('--port');
const PORT = portIdx >= 0 && argv[portIdx + 1] ? Number(argv[portIdx + 1]) : 4187;
const CDP_PORT = PORT + 5040;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
const ANGLE_BACKEND =
  process.env.E2E_ANGLE_BACKEND ||
  (process.platform === 'darwin' ? 'metal' : process.platform === 'linux' ? 'swiftshader' : 'd3d11');
const IS_SOFTWARE_GL = ANGLE_BACKEND === 'swiftshader';
const DEFAULT_CDP_TIMEOUT_MS = IS_SOFTWARE_GL ? 240000 : 20000;
if (!CHROME) {
  console.error('ERROR: Could not find Chrome/Chromium binary. Set CHROME_PATH.');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForHttp(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {}
    await sleep(150);
  }
  throw new Error(`Timeout waiting for ${url}`);
}

function dirStats(rootDir) {
  const byExt = {};
  let totalBytes = 0;
  let totalFiles = 0;
  function walk(dir) {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.isFile()) {
        const sz = fs.statSync(full).size;
        const ext = (path.extname(ent.name).replace('.', '') || 'other').toLowerCase();
        if (!byExt[ext]) byExt[ext] = { count: 0, bytes: 0 };
        byExt[ext].count++;
        byExt[ext].bytes += sz;
        totalBytes += sz;
        totalFiles++;
      }
    }
  }
  walk(rootDir);
  return { totalFiles, totalBytes, byExt };
}

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.id = 1;
    this.closed = false;
    this.pending = new Map();
    this.listeners = new Map();

    const failAll = (reason) => {
      if (this.closed) return;
      this.closed = true;
      const err = new Error(reason);
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(err);
      }
      this.pending.clear();
    };

    ws.addEventListener('close', (ev) => {
      failAll(`CDP WebSocket closed (code=${ev?.code ?? 'unknown'})`);
    });
    ws.addEventListener('error', (ev) => {
      failAll(`CDP WebSocket error: ${ev?.message || 'connection failed'}`);
    });
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(ev.data.toString());
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (p) {
          clearTimeout(p.timer);
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        }
      } else if (msg.method) {
        const arr = this.listeners.get(msg.method) || [];
        for (const fn of arr) fn(msg.params);
      }
    });
  }
  send(method, params = {}, timeoutMs = DEFAULT_CDP_TIMEOUT_MS) {
    if (this.closed || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP WebSocket not open for ${method}`));
    }
    const id = this.id++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) {
          reject(new Error(`CDP timeout after ${timeoutMs}ms waiting for ${method}`));
        }
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }
  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }
  close() {
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new Error('CDP client closed'));
    }
    this.pending.clear();
    try {
      this.ws.close();
    } catch {}
  }
}

async function connectCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  return new CdpClient(ws);
}

async function evalJson(cdp, expr) {
  const res = await cdp.send('Runtime.evaluate', {
    expression: `JSON.stringify(${expr})`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (res?.exceptionDetails) {
    throw new Error(`Eval error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
  }
  return res?.result?.value ? JSON.parse(res.result.value) : null;
}

// Read-only WebGL2 + RAF instrumentation injected before page scripts
const INSTRUMENT_SCRIPT = `
(() => {
  const IS_SOFTWARE_GL = ${JSON.stringify(IS_SOFTWARE_GL)};
  const stats = {
    bootStart: performance.now(),
    readyAt: null,
    firstFrameCpuMs: null,
    programsCreated: 0, programsDeleted: 0,
    texturesCreated: 0, texturesDeleted: 0,
    buffersCreated: 0, buffersDeleted: 0,
    vaosCreated: 0, vaosDeleted: 0,
    fbosCreated: 0, fbosDeleted: 0,
    shaderCompiles: 0,
    glRef: null,
    capturing: false,
    curFrame: null,
    frames: [],
  };

  function newBucket() {
    return {
      calls: 0, instancedCalls: 0, tris: 0,
      shadowCalls: 0, shadowTris: 0,
      sceneAndGtaoCalls: 0, sceneAndGtaoTris: 0,
      postQuadCalls: 0, programSwitches: 0, fboSwitches: 0,
      rafStart: 0, rafCpuMs: 0, rafDeltaMs: 0,
    };
  }
  function countTris(mode, count, instances = 1) {
    if (mode === 4) return Math.floor(count / 3) * instances;
    if (mode === 5 || mode === 6) return Math.max(0, count - 2) * instances;
    return 0;
  }

  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, attrs) {
    const ctx = origGetContext.call(this, type, attrs);
    if (ctx && this.id === 'game-canvas' && (type === 'webgl2' || type === 'webgl') && !ctx.__profiled) {
      ctx.__profiled = true;
      stats.glRef = ctx;
      stats.contextAttrs = ctx.getContextAttributes();
      const dbg = ctx.getExtension('WEBGL_debug_renderer_info');
      stats.unmaskedRenderer = dbg ? ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER);

      let curVpW = 0, curVpH = 0;
      const origVp = ctx.viewport.bind(ctx);
      ctx.viewport = function(x, y, w, h) { curVpW = w; curVpH = h; return origVp(x, y, w, h); };

      const wrapCount = (fn, key) => {
        const orig = ctx[fn]?.bind(ctx);
        if (!orig) return;
        ctx[fn] = function(...a) { stats[key]++; return orig(...a); };
      };
      wrapCount('createProgram', 'programsCreated');
      wrapCount('deleteProgram', 'programsDeleted');
      wrapCount('createTexture', 'texturesCreated');
      wrapCount('deleteTexture', 'texturesDeleted');
      wrapCount('createBuffer', 'buffersCreated');
      wrapCount('deleteBuffer', 'buffersDeleted');
      wrapCount('createVertexArray', 'vaosCreated');
      wrapCount('deleteVertexArray', 'vaosDeleted');
      wrapCount('createFramebuffer', 'fbosCreated');
      wrapCount('deleteFramebuffer', 'fbosDeleted');
      wrapCount('compileShader', 'shaderCompiles');

      let lastProg = null;
      const origUseProg = ctx.useProgram.bind(ctx);
      ctx.useProgram = function(p) {
        if (stats.capturing && stats.curFrame && p !== lastProg) {
          stats.curFrame.programSwitches++;
          lastProg = p;
        }
        return origUseProg(p);
      };
      const origBindFbo = ctx.bindFramebuffer.bind(ctx);
      ctx.bindFramebuffer = function(t, fb) {
        if (stats.capturing && stats.curFrame) stats.curFrame.fboSwitches++;
        return origBindFbo(t, fb);
      };

      function rec(mode, count, instances, isInst) {
        if (!stats.capturing || !stats.curFrame) return;
        const f = stats.curFrame;
        const t = countTris(mode, count, instances);
        f.calls++;
        if (isInst) f.instancedCalls++;
        f.tris += t;
        if (curVpW === curVpH && (curVpW === 1024 || curVpW === 2048 || curVpW === 4096)) {
          f.shadowCalls++;
          f.shadowTris += t;
        } else if (t <= 2 && !isInst) {
          f.postQuadCalls++;
        } else {
          f.sceneAndGtaoCalls++;
          f.sceneAndGtaoTris += t;
        }
      }

      const origDE = ctx.drawElements.bind(ctx);
      ctx.drawElements = function(m, c, ty, o) { rec(m, c, 1, false); return origDE(m, c, ty, o); };
      const origDA = ctx.drawArrays.bind(ctx);
      ctx.drawArrays = function(m, first, c) { rec(m, c, 1, false); return origDA(m, first, c); };
      if (ctx.drawElementsInstanced) {
        const origDEI = ctx.drawElementsInstanced.bind(ctx);
        ctx.drawElementsInstanced = function(m, c, ty, o, inst) { rec(m, c, inst, true); return origDEI(m, c, ty, o, inst); };
      }
      if (ctx.drawArraysInstanced) {
        const origDAI = ctx.drawArraysInstanced.bind(ctx);
        ctx.drawArraysInstanced = function(m, first, c, inst) { rec(m, first, c, inst); return origDAI(m, first, c, inst); };
      }
    }
    return ctx;
  };

  let lastRaf = 0;
  let pendingFence = null;
  let pendingFenceGl = null;
  const clearPendingFence = () => {
    if (pendingFence && pendingFenceGl) {
      try {
        if (!pendingFenceGl.isContextLost()) pendingFenceGl.deleteSync(pendingFence);
      } catch {}
    }
    pendingFence = null;
    pendingFenceGl = null;
  };
  const markSoftwareGlFrameEnd = () => {
    const gl = stats.glRef;
    if (!IS_SOFTWARE_GL || !window.__SANDBOX_READY__ || !gl || gl.isContextLost()) return;
    clearPendingFence();
    try {
      pendingFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      pendingFenceGl = gl;
      gl.flush();
    } catch {
      pendingFence = null;
      pendingFenceGl = null;
    }
  };
  const origRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = function(cb) {
    const runFrame = (ts) => {
      const t0 = performance.now();
      if (window.__SANDBOX_READY__ && stats.readyAt === null) {
        stats.readyAt = t0 - stats.bootStart;
      }
      if (stats.capturing) {
        const b = newBucket();
        b.rafStart = t0;
        b.rafDeltaMs = lastRaf > 0 ? (t0 - lastRaf) : 0;
        lastRaf = t0;
        stats.curFrame = b;
        cb(ts);
        markSoftwareGlFrameEnd();
        b.rafCpuMs = performance.now() - t0;
        stats.frames.push(b);
        stats.curFrame = null;
      } else {
        lastRaf = t0;
        cb(ts);
        markSoftwareGlFrameEnd();
        const dt = performance.now() - t0;
        if (window.__SANDBOX_READY__ && stats.firstFrameCpuMs === null) {
          stats.firstFrameCpuMs = +dt.toFixed(2);
        }
      }
    };
    if (IS_SOFTWARE_GL && window.__SANDBOX_READY__) {
      const startedWait = performance.now();
      const waitFence = () => {
        if (
          !pendingFence ||
          !pendingFenceGl ||
          pendingFenceGl.isContextLost() ||
          performance.now() - startedWait > 5000
        ) {
          clearPendingFence();
          origRaf(runFrame);
          return;
        }
        let signaled = false;
        try {
          signaled = pendingFenceGl.getSyncParameter(pendingFence, pendingFenceGl.SYNC_STATUS) === pendingFenceGl.SIGNALED;
        } catch {
          signaled = true;
        }
        if (signaled) {
          clearPendingFence();
          origRaf(runFrame);
        } else {
          window.setTimeout(waitFence, 16);
        }
      };
      return window.setTimeout(waitFence, 20);
    }
    return origRaf(runFrame);
  };

  window.__E2E_PERF__ = {
    stats,
    start() { stats.frames = []; lastRaf = 0; stats.capturing = true; },
    stop() {
      stats.capturing = false;
      const frames = stats.frames.filter((f) => f.calls > 0);
      const deltas = frames.slice(1).map((f) => f.rafDeltaMs).filter((d) => d > 0).sort((a, b) => a - b);
      const cpus = frames.map((f) => f.rafCpuMs).sort((a, b) => a - b);
      const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0;
      const mean = (a) => a.length ? a.reduce((s, v) => s + v, 0) / a.length : 0;
      const mid = frames[Math.floor(frames.length / 2)] || {};
      const apiStats = window.__SANDBOX_API__?.getStats?.() || null;
      return {
        frameCount: frames.length,
        medianMs: +pct(deltas, 0.5).toFixed(2),
        meanMs: +mean(deltas).toFixed(2),
        p95Ms: +pct(deltas, 0.95).toFixed(2),
        maxDeltaMs: +(deltas[deltas.length - 1] || 0).toFixed(2),
        fpsMedian: deltas.length ? +(1000 / pct(deltas, 0.5)).toFixed(1) : 0,
        fpsMean: deltas.length ? +(1000 / mean(deltas)).toFixed(1) : 0,
        cpuMedianMs: +pct(cpus, 0.5).toFixed(2),
        cpuMaxMs: +(cpus[cpus.length - 1] || 0).toFixed(2),
        firstFrameCpuMs: stats.firstFrameCpuMs,
        perFrameDraw: {
          totalCalls: mid.calls || 0,
          instancedCalls: mid.instancedCalls || 0,
          nonInstancedCalls: (mid.calls || 0) - (mid.instancedCalls || 0),
          shadowCalls: mid.shadowCalls || 0,
          sceneAndGtaoCalls: mid.sceneAndGtaoCalls || 0,
          postQuadCalls: mid.postQuadCalls || 0,
          totalTris: mid.tris || 0,
          shadowTris: mid.shadowTris || 0,
          sceneAndGtaoTris: mid.sceneAndGtaoTris || 0,
          programSwitches: mid.programSwitches || 0,
          fboSwitches: mid.fboSwitches || 0,
        },
        rendererInfo: apiStats?.renderInfo || null,
        memoryInfo: apiStats?.memoryInfo || null,
        quality: apiStats?.quality || null,
        gpuResources: {
          programs: stats.programsCreated - stats.programsDeleted,
          textures: stats.texturesCreated - stats.texturesDeleted,
          buffers: stats.buffersCreated - stats.buffersDeleted,
          vaos: stats.vaosCreated - stats.vaosDeleted,
          fbos: stats.fbosCreated - stats.fbosDeleted,
        },
        canvas: {
          w: stats.glRef?.canvas?.width || 0,
          h: stats.glRef?.canvas?.height || 0,
          dpr: window.devicePixelRatio,
        },
        contextAttrs: stats.contextAttrs,
        unmaskedRenderer: stats.unmaskedRenderer,
        webgpuSupported: Boolean(window.__WEBGPU_SUPPORTED__),
        webgpuInfo: window.__WEBGPU_INFO__ || null,
      };
    },
  };
})();
`;

function assertCheck(failures, cond, msg) {
  if (!cond) failures.push(msg);
}

const failures = [];
let buildMs = 0;
let distInfo = null;
let swCacheName = null;
let bundleHygiene = null;

// 1. Local pre-flight checks (skipped in --url live production mode)
if (!LIVE_URL) {
  if (!skipUnit) {
    console.log('[Gate 1a] Running bun run typecheck...');
    const tcRes = spawnSync('bun', ['run', 'typecheck'], { cwd: REPO_ROOT, encoding: 'utf8' });
    if (tcRes.status !== 0) {
      console.error(tcRes.stdout, tcRes.stderr);
      failures.push(`bun run typecheck exited with code ${tcRes.status}`);
    } else {
      console.log('  bun run typecheck: PASS');
    }

    console.log('[Gate 1b] Running bun test...');
    const tRes = spawnSync('bun', ['test'], { cwd: REPO_ROOT, encoding: 'utf8' });
    if (tRes.status !== 0) {
      console.error(tRes.stdout, tRes.stderr);
      failures.push(`bun test exited with code ${tRes.status}`);
    } else {
      console.log('  bun test: PASS');
    }
  }

  if (!skipBuild) {
    console.log('[Gate 1c] Running bun run build...');
    const bt0 = Date.now();
    const bRes = spawnSync('bun', ['run', 'build'], { cwd: REPO_ROOT, encoding: 'utf8' });
    buildMs = Date.now() - bt0;
    if (bRes.status !== 0) {
      console.error(bRes.stdout, bRes.stderr);
      failures.push(`bun run build exited with code ${bRes.status}`);
    } else {
      console.log(`  bun run build: PASS (${buildMs}ms)`);
    }
  }

  distInfo = dirStats(path.join(REPO_ROOT, 'dist'));
  const distMBVal = +(distInfo.totalBytes / 1048576).toFixed(2);
  console.log(
    `  dist/ footprint: ${distMBVal.toFixed(2)} MB (${distInfo.totalFiles} files)`
  );
  assertCheck(failures, distMBVal <= 12, `dist/ footprint too large: ${distMBVal} MB (budget <= 12 MB)`);

  const swDistPath = path.join(REPO_ROOT, 'dist', 'sw.js');
  if (fs.existsSync(swDistPath)) {
    const swSrc = fs.readFileSync(swDistPath, 'utf8');
    const hasPlaceholder = /__BUILD_HASH__/.test(swSrc);
    const cacheMatch = swSrc.match(/const\s+CACHE_NAME\s*=\s*'([^']+)'/);
    swCacheName = cacheMatch ? cacheMatch[1] : null;
    assertCheck(failures, !hasPlaceholder, 'dist/sw.js still contains unresolved __BUILD_HASH__ placeholder');
    assertCheck(
      failures,
      Boolean(swCacheName && /^super-mango-whimsy-[a-z0-9-]+$/i.test(swCacheName)),
      `dist/sw.js CACHE_NAME missing valid build stamp (got ${JSON.stringify(swCacheName)})`,
    );
    console.log(`  dist/sw.js stamp: ${swCacheName}`);
  } else {
    failures.push('dist/sw.js missing after build');
  }

  const indexHtmlDistPath = path.join(REPO_ROOT, 'dist', 'index.html');
  if (fs.existsSync(indexHtmlDistPath)) {
    const indexHtml = fs.readFileSync(indexHtmlDistPath, 'utf8');
    const indexHtmlHasRapier = /<(?:link|script)\b[^>]*rapier[^>]*>/i.test(indexHtml);
    const entryScriptMatch = indexHtml.match(/<script\b[^>]*type=["']module["'][^>]*src=["']\.?\/?(assets\/[^"']+\.js)["']/i);
    const entryRelPath = entryScriptMatch ? entryScriptMatch[1] : null;
    let entryHasRapierRef = false;
    let entryJsKB = null;
    if (entryRelPath) {
      const entryFullPath = path.join(REPO_ROOT, 'dist', entryRelPath);
      if (fs.existsSync(entryFullPath)) {
        const entryJs = fs.readFileSync(entryFullPath, 'utf8');
        entryJsKB = +(Buffer.byteLength(entryJs, 'utf8') / 1024).toFixed(1);
        entryHasRapierRef = /vendor-rapier|rapier3d/i.test(entryJs);
      }
    }
    const assetsDir = path.join(REPO_ROOT, 'dist', 'assets');
    const assetFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : [];
    const rapierAssetFiles = assetFiles.filter((f) => /rapier/i.test(f));
    const wasmAssetFiles = assetFiles.filter((f) => /\.wasm$/i.test(f));
    bundleHygiene = {
      indexHtmlHasRapier,
      entryRelPath,
      entryJsKB,
      entryHasRapierRef,
      rapierAssetFiles,
      wasmAssetFiles,
    };
    assertCheck(
      failures,
      !indexHtmlHasRapier,
      'dist/index.html still contains a rapier reference',
    );
    assertCheck(
      failures,
      !entryHasRapierRef,
      `Entry bundle ${entryRelPath} still contains a rapier reference`,
    );
    assertCheck(
      failures,
      rapierAssetFiles.length === 0,
      `Unexpected rapier chunk(s) in dist/assets/: ${rapierAssetFiles.join(', ')}`,
    );
    assertCheck(
      failures,
      wasmAssetFiles.length === 0,
      `Unexpected physics WASM chunk(s) in dist/assets/: ${wasmAssetFiles.join(', ')}`,
    );
    console.log(
      `  dist/ bundle hygiene: entry=${entryRelPath || 'unknown'} (${entryJsKB ?? '?'} KB), rapierAssets=${rapierAssetFiles.length}, wasmAssets=${wasmAssetFiles.length}`,
    );
  } else {
    failures.push('dist/index.html missing after build');
  }

  if (failures.length > 0) {
    console.error('PRE-FLIGHT FAILURES:\n - ' + failures.join('\n - '));
    process.exit(1);
  }
} else {
  console.log(`[Live Mode] Validating deployed URL: ${LIVE_URL}`);
}

const BASE_URL = LIVE_URL || `http://127.0.0.1:${PORT}/`;

// 2. Launch local Vite preview (unless --url) + Headless Chrome Metal WebGL2
const vite = LIVE_URL
  ? null
  : spawn('bunx', ['vite', 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

let chrome = null;
let chromeProfile = null;
let cdp = null;

function buildChromeArgs(profileDir) {
  return [
    '--headless=new',
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${profileDir}`,
    '--window-size=1280,720',
    '--use-gl=angle',
    `--use-angle=${ANGLE_BACKEND}`,
    ...(ANGLE_BACKEND === 'swiftshader' ? ['--enable-unsafe-swiftshader'] : []),
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--enable-precise-memory-info',
    'about:blank',
  ];
}

function killChromeSync() {
  if (chrome) {
    try { chrome.kill('SIGKILL'); } catch {}
    chrome = null;
  }
  if (chromeProfile) {
    try { fs.rmSync(chromeProfile, { recursive: true, force: true }); } catch {}
    chromeProfile = null;
  }
}

let cleanedUp = false;
function cleanupSync() {
  if (cleanedUp) return;
  cleanedUp = true;
  killChromeSync();
  if (vite) {
    try { vite.kill('SIGKILL'); } catch {}
  }
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    cleanupSync();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  });
}

async function waitReady(client, timeoutMs = IS_SOFTWARE_GL ? 180000 : 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const st = await evalJson(
      client,
      '({ ready: Boolean(window.__SANDBOX_READY__), error: window.__SANDBOX_ERROR__ || null })',
    );
    if (st?.error) {
      throw new Error(`Sandbox boot error: ${st.error}`);
    }
    if (st?.ready) return Date.now() - t0;
    await sleep(IS_SOFTWARE_GL ? 500 : 60);
  }
  return -1;
}

async function drainSoftwareGl(cdpObj, timeoutMs = 15000) {
  if (!IS_SOFTWARE_GL) return;
  await evalJson(
    cdpObj,
    `new Promise((resolve) => {
      const gl = window.__E2E_PERF__?.stats?.glRef;
      if (!gl || gl.isContextLost()) { resolve(false); return; }
      let sync = null;
      try {
        sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
      } catch {
        resolve(false);
        return;
      }
      if (!sync) { resolve(false); return; }
      const t0 = performance.now();
      const poll = () => {
        if (gl.isContextLost() || performance.now() - t0 >= ${timeoutMs}) {
          try { if (!gl.isContextLost()) gl.deleteSync(sync); } catch {}
          resolve(false);
          return;
        }
        let signaled = false;
        try {
          signaled = gl.getSyncParameter(sync, gl.SYNC_STATUS) === gl.SIGNALED;
        } catch {
          signaled = true;
        }
        if (signaled) {
          try { if (!gl.isContextLost()) gl.deleteSync(sync); } catch {}
          resolve(true);
        } else {
          setTimeout(poll, 50);
        }
      };
      setTimeout(poll, 20);
    })`,
  );
}

async function waitCapturedFrames(cdpObj, minFrames, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const count = await evalJson(
      cdpObj,
      `(window.__E2E_PERF__?.stats?.frames || []).filter((f) => f.calls > 0).length`,
    );
    if (typeof count === 'number' && count >= minFrames) return count;
    await sleep(150);
  }
  return 0;
}

let errors = [];
let autoplayWarnings = [];
let webglWarnings = [];
let badHttp = [];
let reqMap = new Map();

function resetTrackers() {
  errors = [];
  autoplayWarnings = [];
  webglWarnings = [];
  badHttp = [];
  reqMap = new Map();
}

async function stopChromeProcess() {
  if (cdp) {
    try { cdp.close(); } catch {}
    cdp = null;
  }
  const proc = chrome;
  chrome = null;
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch {}
        resolve();
      }, 800);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        proc.kill('SIGTERM');
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
  if (chromeProfile) {
    try { fs.rmSync(chromeProfile, { recursive: true, force: true }); } catch {}
    chromeProfile = null;
  }
}

async function launchChromeAndConnect() {
  await stopChromeProcess();
  chromeProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'mango-e2e-chrome-'));
  chrome = spawn(CHROME, buildChromeArgs(chromeProfile), { stdio: ['ignore', 'pipe', 'pipe'] });
  const targets = await (await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/list`, 20000)).json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  cdp = await connectCdp(pageTarget.webSocketDebuggerUrl);

  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: INSTRUMENT_SCRIPT });

  cdp.on('Runtime.consoleAPICalled', (p) => {
    const txt = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    if (p.type === 'error') errors.push(`console.error: ${txt}`);
    else if (p.type === 'warning') {
      if (/AudioContext was not allowed to start/i.test(txt)) autoplayWarnings.push(txt);
      else if (IS_SOFTWARE_GL && /KHR_parallel_shader_compile extension not supported/i.test(txt)) {
        // Expected informational Three.js warning under software SwiftShader WebGL2
      } else if (/webgl|gl_|shader|framebuffer|feedback/i.test(txt)) webglWarnings.push(txt);
    }
  });
  cdp.on('Runtime.exceptionThrown', (p) => {
    errors.push(`exception: ${p.exceptionDetails?.text || ''} ${p.exceptionDetails?.exception?.description || ''}`);
  });
  cdp.on('Log.entryAdded', (p) => {
    const txt = p.entry?.text || '';
    if (p.entry?.level === 'error') errors.push(`log.error: ${txt}`);
    else if (p.entry?.level === 'warning') {
      if (/AudioContext was not allowed to start/i.test(txt)) autoplayWarnings.push(txt);
      else if (IS_SOFTWARE_GL && /KHR_parallel_shader_compile extension not supported/i.test(txt)) {
        // Expected informational Three.js warning under software SwiftShader WebGL2
      } else if (/webgl|gl_|shader|framebuffer|feedback/i.test(txt)) webglWarnings.push(txt);
    }
  });
  cdp.on('Network.responseReceived', (p) => {
    reqMap.set(p.requestId, {
      url: p.response.url,
      status: p.response.status,
      contentLength: Number(p.response.headers?.['content-length'] || p.response.headers?.['Content-Length'] || 0) || 0,
      encoded: 0,
      finished: false,
    });
    if (p.response.status >= 400) badHttp.push(`${p.response.status} ${p.response.url}`);
  });
  cdp.on('Network.loadingFinished', (p) => {
    const r = reqMap.get(p.requestId);
    if (r) {
      r.encoded = p.encodedDataLength || 0;
      r.finished = true;
    }
  });
  cdp.on('Network.loadingFailed', (p) => {
    if (!p.canceled) badHttp.push(`loadFailed: ${p.errorText}`);
  });

  return cdp;
}

async function resetBrowserForNextGate() {
  if (!IS_SOFTWARE_GL) return;
  await launchChromeAndConnect();
}

const report = {
  targetUrl: BASE_URL,
  liveMode: Boolean(LIVE_URL),
  buildMs,
  swCacheName,
  bundleHygiene,
  distMB: distInfo ? +(distInfo.totalBytes / 1048576).toFixed(2) : null,
  distFiles: distInfo ? distInfo.totalFiles : null,
  distByExtKB: distInfo
    ? Object.fromEntries(
        Object.entries(distInfo.byExt).map(([k, v]) => [k, { count: v.count, kb: +(v.bytes / 1024).toFixed(1) }])
      )
    : null,
  e2e: {},
  perf: {},
  mobile: {},
  mobileLandscape: {},
  shots: {},
  failures: [],
};

try {
  await waitForHttp(BASE_URL, 25000);
  await launchChromeAndConnect();

  // =========================================================================
  // GATE 2: Cold Boot, Network Payload, Autoplay Hygiene & Live E2E Gameplay
  // =========================================================================
  console.log('[Gate 2] Cold boot, payload audit, autoplay hygiene & live gameplay E2E...');
  resetTrackers();
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 720, deviceScaleFactor: 1, mobile: false,
  });
  await cdp.send('Page.navigate', { url: BASE_URL });
  const bootMs = await waitReady(cdp);
  if (IS_SOFTWARE_GL) await drainSoftwareGl(cdp, 15000);
  else await sleep(600);

  const bootAutoplayWarnings = autoplayWarnings.length;
  const bootReadyAtMs = await evalJson(
    cdp,
    'typeof window.__E2E_PERF__?.stats?.readyAt === "number" ? +window.__E2E_PERF__.stats.readyAt.toFixed(1) : null',
  );
  const domRapierPreloadCount = await evalJson(
    cdp,
    `[...document.querySelectorAll('link[rel="modulepreload"], script[src]')].filter((el) => /rapier/i.test(el.getAttribute('href') || el.getAttribute('src') || '')).length`,
  );
  const splashHidden = await evalJson(
    cdp,
    `(() => { const el = document.getElementById('loading-screen'); return !el || el.classList.contains('hidden') || getComputedStyle(el).opacity === '0'; })()`
  );

  // Measure steady-state 1280x720 @ 1x BEFORE touching menus
  await cdp.send('Runtime.evaluate', { expression: 'window.__E2E_PERF__.start()' });
  if (IS_SOFTWARE_GL) await waitCapturedFrames(cdp, 2, 15000);
  else await sleep(1800);
  const perf720 = await evalJson(cdp, 'window.__E2E_PERF__.stop()');
  report.perf['1280x720_1x'] = perf720;

  // Live first-keypress startup smoothness check + gesture -> triggers staggered audio decode & physics
  const beforeInputStats = await evalJson(cdp, 'window.__SANDBOX_API__?.getStats?.() || null');
  await cdp.send('Runtime.evaluate', { expression: 'window.__E2E_PERF__.start()' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowRight', code: 'ArrowRight' });
  if (IS_SOFTWARE_GL) await waitCapturedFrames(cdp, 2, 10000);
  else await sleep(450);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ' ', code: 'Space' });
  await sleep(IS_SOFTWARE_GL ? 600 : 350);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space' });
  await sleep(IS_SOFTWARE_GL ? 600 : 350);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowRight', code: 'ArrowRight' });
  await sleep(300);
  const firstInputPerf = await evalJson(cdp, 'window.__E2E_PERF__.stop()');
  const afterInputStats = await evalJson(cdp, 'window.__SANDBOX_API__?.getStats?.() || null');
  const playerWxDelta =
    typeof beforeInputStats?.playerWx === 'number' && typeof afterInputStats?.playerWx === 'number'
      ? +(afterInputStats.playerWx - beforeInputStats.playerWx).toFixed(2)
      : 0;
  report.perf.firstInputSmoothness = {
    frameCount: firstInputPerf.frameCount,
    medianMs: firstInputPerf.medianMs,
    p95Ms: firstInputPerf.p95Ms,
    maxDeltaMs: firstInputPerf.maxDeltaMs,
    cpuMedianMs: firstInputPerf.cpuMedianMs,
    cpuMaxMs: firstInputPerf.cpuMaxMs,
  };
  // Wait for deferred post-ready audio preload fetches to finish cleanly (early exit once 38/38 complete)
  const audioWaitDeadline = Date.now() + (LIVE_URL ? 3000 : 1200);
  await sleep(250);
  while (Date.now() < audioWaitDeadline) {
    let doneAudio = 0;
    const audioUrls = new Set();
    for (const r of reqMap.values()) {
      if (r.finished && (r.status === 200 || r.status === 304)) {
        const pn = new URL(r.url).pathname;
        if (/\.(ogg|mp3|wav)$/i.test(pn) && !audioUrls.has(r.url)) {
          audioUrls.add(r.url);
          doneAudio++;
        }
      }
    }
    if (doneAudio >= 38) break;
    await sleep(120);
  }

  // Tally network payload after gesture (includes audio files)
  const netByExt = {};
  let totalNetBytes = 0;
  let audioOk = 0;
  let glbOk = 0;
  const seenUrls = new Map();
  for (const r of reqMap.values()) {
    if (!seenUrls.has(r.url) || r.encoded > seenUrls.get(r.url).encoded) seenUrls.set(r.url, r);
  }
  const rapierNetworkUrls = [];
  for (const r of seenUrls.values()) {
    const pn = new URL(r.url).pathname;
    if (/rapier/i.test(pn) || (/\.wasm$/i.test(pn) && !/draco_decoder\.wasm$/i.test(pn))) {
      rapierNetworkUrls.push(pn);
    }
    const ext = pn.endsWith('/') ? 'html' : (path.extname(pn).replace('.', '').toLowerCase() || 'other');
    const bytes = r.encoded > 0 ? r.encoded : r.contentLength;
    if (!netByExt[ext]) netByExt[ext] = { count: 0, bytes: 0 };
    netByExt[ext].count++;
    netByExt[ext].bytes += bytes;
    totalNetBytes += bytes;
    if ((r.status === 200 || r.status === 304) && /\.(ogg|mp3|wav)$/i.test(pn)) audioOk++;
    if ((r.status === 200 || r.status === 304) && /\.glb$/i.test(pn)) glbOk++;
  }

  // Gate 2b: World 1 Clean Boot (1-1) & Live Phase Escalation Switching (1-1 -> 1-2 -> 1-3 -> 1-4 -> 1-5)
  const bootStageCheck = await evalJson(
    cdp,
    `(() => {
      const s = window.__SANDBOX_API__?.getStats?.() || null;
      return s ? { stageId: s.stageId, phaseCode: s.phaseCode, lightingPreset: s.lightingPreset } : null;
    })()`
  );
  const phaseSwitchChecks = [];
  if (bootStageCheck) {
    console.log('[Gate 2b] Live-switching World 1 phases 1-1 -> 1-2 -> 1-3 -> 1-4 -> 1-5...');
    for (const targetCode of ['1-2', '1-3', '1-4', '1-5']) {
      const switchRes = await cdp.send('Runtime.evaluate', {
        expression: `(async () => {
          await window.__SANDBOX_API__.loadStage(${JSON.stringify(targetCode)});
          return JSON.stringify(window.__SANDBOX_API__.getStats());
        })()`,
        returnByValue: true,
        awaitPromise: true,
      });
      if (switchRes?.exceptionDetails) {
        throw new Error(
          `Phase switch error (${targetCode}): ${switchRes.exceptionDetails.text} ${switchRes.exceptionDetails.exception?.description || ''}`,
        );
      }
      const switched = switchRes?.result?.value ? JSON.parse(switchRes.result.value) : null;
      await sleep(140);
      phaseSwitchChecks.push({ requested: targetCode, ...switched });
      console.log(`    -> ${switched?.phaseCode}(${switched?.lightingPreset}, progs=${switched?.programCount})`);
    }
    console.log(`  [Gate 2b] Switched cleanly: ${phaseSwitchChecks.map((c) => `${c.phaseCode}(${c.lightingPreset})`).join(' -> ')}`);
  }

  // Gate 2a: Full 5-Act Traversal & Mid-Run Shader-Program-Stability / Freeze Check (on Phase 1-5)
  console.log('[Gate 2a] Sweeping Acts 1 -> 2 -> 3 -> 4 (Whimsy) -> 5 (Finale) for shader & frame stability...');
  const preTraversal = await evalJson(
    cdp,
    `(() => {
      const api = window.__SANDBOX_API__;
      const stats = api?.getStats?.() || null;
      const perfStats = window.__E2E_PERF__?.stats || null;
      return {
        hasProbe: typeof api?.setProbePose === 'function',
        programCount: typeof stats?.programCount === 'number' ? stats.programCount : null,
        programsCreated: perfStats?.programsCreated ?? null,
        shaderCompiles: perfStats?.shaderCompiles ?? null,
        lightingPreset: stats?.lightingPreset ?? null,
      };
    })()`
  );
  let traversalReport = null;
  if (preTraversal?.hasProbe) {
    const waypoints = [
      { label: 'act1_start', x: 80, y: 252, wonder: false },
      { label: 'act2_bridge1', x: 520, y: 252, wonder: false },
      { label: 'act2_mill_saw', x: 1100, y: 172, wonder: false },
      { label: 'act2_rail_gorge', x: 1340, y: 252, wonder: false },
      { label: 'act3_pendulum_spire', x: 1660, y: 172, wonder: false },
      { label: 'act3_spike_crumble', x: 1880, y: 148, wonder: false },
      { label: 'act3_axe_bridge', x: 2080, y: 172, wonder: false },
      { label: 'act4_whimsy_entry', x: 2440, y: 232, wonder: true },
      { label: 'act4_whimsy_wave', x: 2740, y: 174, wonder: true },
      { label: 'act4_wonder_seed', x: 3088, y: 172, wonder: true },
      { label: 'act5_skyforge_saw', x: 3440, y: 172, wonder: false },
      { label: 'act5_goal_star', x: 3860, y: 220, wonder: false },
    ];
    await cdp.send('Runtime.evaluate', { expression: 'window.__E2E_PERF__.start()' });
    for (const wp of waypoints) {
      await evalJson(
        cdp,
        `(() => { window.__SANDBOX_API__.setProbePose(${wp.x}, ${wp.y}, ${wp.wonder}); return true; })()`
      );
      await sleep(IS_SOFTWARE_GL ? 260 : 160);
    }
    const traversalPerf = await evalJson(cdp, 'window.__E2E_PERF__.stop()');
    const postTraversal = await evalJson(
      cdp,
      `(() => {
        const stats = window.__SANDBOX_API__?.getStats?.() || null;
        const perfStats = window.__E2E_PERF__?.stats || null;
        return {
          programCount: typeof stats?.programCount === 'number' ? stats.programCount : null,
          programsCreated: perfStats?.programsCreated ?? null,
          shaderCompiles: perfStats?.shaderCompiles ?? null,
        };
      })()`
    );
    // Restore Act 1 sunny baseline cleanly before pause/settings/context-loss checks
    await evalJson(cdp, `(() => { window.__SANDBOX_API__.setProbePose(80, 252, false); return true; })()`);
    await sleep(120);

    const rendererProgramDelta =
      typeof preTraversal.programCount === 'number' && typeof postTraversal?.programCount === 'number'
        ? postTraversal.programCount - preTraversal.programCount
        : null;
    const webglProgramsCreatedDelta =
      typeof preTraversal.programsCreated === 'number' && typeof postTraversal?.programsCreated === 'number'
        ? postTraversal.programsCreated - preTraversal.programsCreated
        : null;
    const shaderCompilesDelta =
      typeof preTraversal.shaderCompiles === 'number' && typeof postTraversal?.shaderCompiles === 'number'
        ? postTraversal.shaderCompiles - preTraversal.shaderCompiles
        : null;

    traversalReport = {
      waypoints: waypoints.length,
      frameCount: traversalPerf.frameCount,
      bootProgramCount: preTraversal.programCount,
      afterProgramCount: postTraversal?.programCount ?? null,
      rendererProgramDelta,
      webglProgramsCreatedDelta,
      shaderCompilesDelta,
      medianMs: traversalPerf.medianMs,
      p95Ms: traversalPerf.p95Ms,
      maxDeltaMs: traversalPerf.maxDeltaMs,
      cpuMedianMs: traversalPerf.cpuMedianMs,
      cpuMaxMs: traversalPerf.cpuMaxMs,
    };
    report.perf.traversalStability = traversalReport;
    console.log(
      `  [Gate 2a] 5-Act Traversal: programs=${preTraversal.programCount}->${postTraversal?.programCount} (delta=${rendererProgramDelta}, glCreateProgramDelta=${webglProgramsCreatedDelta}), maxFrameDelta=${traversalPerf.maxDeltaMs}ms, cpuMax=${traversalPerf.cpuMaxMs}ms`
    );
  }

  // Test Pause (Escape) -> Settings (golden_hour) -> Resume
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await sleep(220);
  const pauseCheck = await evalJson(
    cdp,
    `({ paused: window.__SANDBOX_API__.getStats().paused, drawerVisible: !document.querySelector('.drawer-backdrop')?.classList.contains('hidden'), hasPhasesTab: Boolean(document.querySelector('.drawer-tab[data-tab="phases"]')), phaseCardCount: document.querySelectorAll('.phase-card').length })`
  );

  // Switch to Settings tab & cycle through all 5 curated lighting moods + Auto cleanly
  const settingsMoodCheck = await evalJson(
    cdp,
    `(() => {
      document.querySelector('.drawer-tab[data-tab="settings"]')?.click();
      const sel = document.querySelector('select[data-setting="lightingPreset"]');
      const opts = sel ? [...sel.options].map(o => o.value) : [];
      const cycle = ['sunny', 'misty_dawn', 'golden_hour', 'twilight_dusk', 'alpenglow_sunset'];
      const applied = [];
      for (const mood of cycle) {
        if (sel) {
          sel.value = mood;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        applied.push(window.__SANDBOX_API__.getStats().lightingPreset);
      }
      const overrideWhenConcrete = window.__SANDBOX_API__.getStats().lightingOverride;
      if (sel) {
        sel.value = 'auto';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const afterAuto = window.__SANDBOX_API__.getStats();
      return {
        preset: applied[applied.length - 1],
        options: opts,
        applied,
        overrideWhenConcrete,
        afterAutoPreset: afterAuto.lightingPreset,
        afterAutoOverride: afterAuto.lightingOverride,
        selValueAfterAuto: sel?.value ?? null,
      };
    })()`
  );
  await sleep(200);
  await evalJson(cdp, `window.__SANDBOX_API__.closeDrawer()`);
  await sleep(200);
  const resumedCheck = await evalJson(cdp, `({ paused: window.__SANDBOX_API__.getStats().paused })`);
  console.log(
    `  [Gate 2] Cold boot=${bootMs}ms (readyAt=${bootReadyAtMs ?? '?'}ms), net=${(totalNetBytes / 1048576).toFixed(2)}MB, glb=${glbOk}, audio=${audioOk}/38, 720p@1x=${perf720.fpsMedian} FPS, calls=${perf720.perFrameDraw.totalCalls}, tris=${perf720.perFrameDraw.totalTris}, programs=${perf720.gpuResources.programs}, textures=${perf720.gpuResources.textures}`
  );

  report.e2e = {
    bootMs,
    bootReadyAtMs,
    domRapierPreloadCount,
    rapierNetworkUrls,
    splashHidden,
    bootAutoplayWarnings,
    totalRequests: seenUrls.size,
    totalNetMB: +(totalNetBytes / 1048576).toFixed(2),
    netByExtKB: Object.fromEntries(
      Object.entries(netByExt).map(([k, v]) => [k, { count: v.count, kb: +(v.bytes / 1024).toFixed(1) }])
    ),
    glbFilesLoaded200: glbOk,
    audioFilesLoaded200: audioOk,
    playerMovement: {
      beforeWx: beforeInputStats?.playerWx ?? null,
      afterWx: afterInputStats?.playerWx ?? null,
      deltaWx: playerWxDelta,
      audioState: afterInputStats?.audioState ?? null,
    },
    bootStageCheck,
    phaseSwitchChecks,
    pauseCheck,
    settingsMoodCheck,
    resumedCheck,
    errors: [...errors],
    webglWarnings: [...webglWarnings],
    badHttp: [...badHttp],
  };

  assertCheck(failures, bootMs > 0, 'Live boot timed out waiting for __SANDBOX_READY__');
  assertCheck(failures, domRapierPreloadCount === 0, `Page references rapier in DOM preload/script tags (count=${domRapierPreloadCount})`);
  assertCheck(failures, rapierNetworkUrls.length === 0, `Unexpected rapier/physics-WASM network requests: ${rapierNetworkUrls.join(', ')}`);
  assertCheck(failures, report.e2e.totalNetMB < 4.0, `Total network transfer too large: ${report.e2e.totalNetMB} MB (budget < 4.0 MB)`);
  assertCheck(failures, splashHidden, 'Loading splash did not hide after boot');
  assertCheck(failures, bootAutoplayWarnings === 0, `Got ${bootAutoplayWarnings} Chrome AudioContext autoplay warnings on boot`);
  assertCheck(failures, errors.length === 0, `Live E2E console/JS errors: ${errors.join(' | ')}`);
  assertCheck(failures, webglWarnings.length === 0, `Live E2E WebGL warnings: ${webglWarnings.join(' | ')}`);
  assertCheck(failures, badHttp.length === 0, `Live E2E HTTP errors: ${badHttp.join(' | ')}`);
  assertCheck(failures, audioOk >= 38, `Expected >= 38 audio cues 200 OK, got ${audioOk}`);
  assertCheck(failures, glbOk >= 34, `Expected >= 34 GLB models 200 OK on Phase 1-1 boot, got ${glbOk}`);
  assertCheck(
    failures,
    bootStageCheck?.stageId === 'w1_p1' &&
      bootStageCheck?.phaseCode === '1-1' &&
      bootStageCheck?.lightingPreset === 'sunny',
    `Expected clean boot on World 1 Phase 1-1 (w1_p1, sunny), got ${JSON.stringify(bootStageCheck)}`
  );
  const expectedSwitches = [
    ['1-2', 'w1_p2', 'misty_dawn'],
    ['1-3', 'w1_p3', 'golden_hour'],
    ['1-4', 'w1_p4', 'twilight_dusk'],
    ['1-5', '00_sandbox_01', 'alpenglow_sunset'],
  ];
  for (let i = 0; i < expectedSwitches.length; i++) {
    const [expCode, expId, expLight] = expectedSwitches[i];
    const got = phaseSwitchChecks[i];
    assertCheck(
      failures,
      got?.phaseCode === expCode && got?.stageId === expId && got?.lightingPreset === expLight,
      `Phase switch ${expCode} mismatch: got ${JSON.stringify(got)}`
    );
  }
  assertCheck(failures, playerWxDelta > 0, `Gate 2 keyboard input did not move Mango (playerWx delta=${playerWxDelta})`);
  assertCheck(failures, pauseCheck?.paused && pauseCheck?.drawerVisible, 'Pause drawer did not open on Escape');
  assertCheck(
    failures,
    pauseCheck?.hasPhasesTab && pauseCheck?.phaseCardCount === 5,
    `Expected World 1 drawer tab with 5 phase cards, got ${JSON.stringify(pauseCheck)}`
  );
  assertCheck(
    failures,
    settingsMoodCheck?.preset === 'alpenglow_sunset' && settingsMoodCheck?.overrideWhenConcrete === true,
    `Lighting preset switch failed: ${JSON.stringify(settingsMoodCheck)}`
  );
  assertCheck(
    failures,
    Array.isArray(settingsMoodCheck?.applied) &&
      ['sunny', 'misty_dawn', 'golden_hour', 'twilight_dusk', 'alpenglow_sunset'].every(
        (m, idx) => settingsMoodCheck.applied[idx] === m
      ),
    `All-5-moods cycle failed: ${JSON.stringify(settingsMoodCheck?.applied)}`
  );
  assertCheck(
    failures,
    settingsMoodCheck?.afterAutoPreset === 'alpenglow_sunset' &&
      settingsMoodCheck?.afterAutoOverride === false &&
      settingsMoodCheck?.selValueAfterAuto === 'auto',
    `Auto lighting reset failed: ${JSON.stringify(settingsMoodCheck)}`
  );
  assertCheck(failures, !settingsMoodCheck?.options?.includes('volcanic'), 'Unexpected volcanic option still present in lighting preset dropdown');
  assertCheck(failures, resumedCheck?.paused === false, 'Drawer did not resume game');
  assertCheck(failures, perf720.perFrameDraw.totalCalls < 300, `Draw calls too high: ${perf720.perFrameDraw.totalCalls} (budget < 300)`);
  assertCheck(failures, perf720.perFrameDraw.totalTris < 1600000, `Triangles too high: ${perf720.perFrameDraw.totalTris} (budget < 1.6M)`);
  if (IS_SOFTWARE_GL) {
    assertCheck(failures, perf720.frameCount > 0, `Software WebGL2 produced 0 rendered frames at 1280x720`);
    console.log(
      `  [Software GL] Skipping hardware FPS/frame-time thresholds under ${ANGLE_BACKEND} (720p=${perf720.fpsMedian} FPS, firstInputMax=${firstInputPerf.maxDeltaMs}ms)`,
    );
  } else {
    assertCheck(failures, perf720.fpsMedian >= 55, `1280x720 FPS below target: ${perf720.fpsMedian} (budget >= 55 FPS)`);
    assertCheck(failures, firstInputPerf.maxDeltaMs < 200, `First-keypress frame hitch detected: maxDeltaMs=${firstInputPerf.maxDeltaMs}ms (budget < 200ms)`);
    assertCheck(failures, firstInputPerf.cpuMaxMs < 180, `First-keypress CPU stutter detected: cpuMaxMs=${firstInputPerf.cpuMaxMs}ms (budget < 180ms)`);
  }
  assertCheck(failures, bootStageCheck?.lightingPreset === 'sunny', `Expected default Phase 1-1 lightingPreset 'sunny', got ${JSON.stringify(bootStageCheck?.lightingPreset)}`);
  if (traversalReport) {
    assertCheck(
      failures,
      traversalReport.rendererProgramDelta === 0,
      `Mid-run shader program compile detected across Acts 1-4: renderer.info.programs grew by +${traversalReport.rendererProgramDelta} (${traversalReport.bootProgramCount} -> ${traversalReport.afterProgramCount})`,
    );
    assertCheck(
      failures,
      traversalReport.webglProgramsCreatedDelta === 0,
      `Mid-run WebGL2 createProgram detected across Acts 1-4: +${traversalReport.webglProgramsCreatedDelta} new programs`,
    );
    if (!IS_SOFTWARE_GL) {
      assertCheck(
        failures,
        traversalReport.maxDeltaMs <= 250,
        `Mid-run traversal freeze detected across Acts 1-4: maxDeltaMs=${traversalReport.maxDeltaMs}ms (budget <= 250ms)`,
      );
    }
  }
  assertCheck(failures, perf720.contextAttrs?.antialias === false, `Backbuffer antialias should be false (got ${perf720.contextAttrs?.antialias})`);
  assertCheck(failures, perf720.contextAttrs?.powerPreference === 'high-performance', `WebGL powerPreference should be high-performance (got ${perf720.contextAttrs?.powerPreference})`);

  // Gate 2c: Isolated WEBGL_lose_context -> restoreContext recovery verification
  console.log('[Gate 2c] WebGL context loss & restoration recovery check...');
  resetTrackers();
  await resetBrowserForNextGate();
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1280, height: 720, deviceScaleFactor: 1, mobile: false,
  });
  await cdp.send('Page.navigate', { url: BASE_URL });
  await waitReady(cdp);
  await sleep(300);
  const errCountBeforeCtxLoss = errors.length;
  const ctxLossCheck = await evalJson(
    cdp,
    `(() => {
      const gl = window.__E2E_PERF__?.stats?.glRef;
      if (!gl) return { supported: false };
      const ext = gl.getExtension('WEBGL_lose_context');
      if (!ext) return { supported: false };
      window.__E2E_LOSE_EXT__ = ext;
      ext.loseContext();
      return { supported: true, isLostImmediate: gl.isContextLost() };
    })()`
  );
  let ctxRecovered = false;
  let ctxPausedOnLoss = false;
  let ctxResumedAfterRestore = false;
  if (ctxLossCheck?.supported) {
    await sleep(220);
    ctxPausedOnLoss = Boolean(await evalJson(cdp, 'window.__SANDBOX_API__?.getStats?.()?.paused'));
    await evalJson(cdp, '(() => { window.__E2E_LOSE_EXT__?.restoreContext(); return true; })()');
    await sleep(450);
    const afterRestore = await evalJson(
      cdp,
      `(() => {
        const gl = window.__E2E_PERF__?.stats?.glRef;
        return { isLost: Boolean(gl?.isContextLost?.()), paused: Boolean(window.__SANDBOX_API__?.getStats?.()?.paused) };
      })()`
    );
    await evalJson(cdp, 'window.__SANDBOX_API__?.closeDrawer?.()');
    await sleep(220);
    const afterResume = await evalJson(
      cdp,
      `(() => {
        const gl = window.__E2E_PERF__?.stats?.glRef;
        return { isLost: Boolean(gl?.isContextLost?.()), paused: Boolean(window.__SANDBOX_API__?.getStats?.()?.paused) };
      })()`
    );
    console.log(`  [Gate 2c] contextLossRecovery: pausedOnLoss=${ctxPausedOnLoss}, afterRestore=${JSON.stringify(afterRestore)}, afterResume=${JSON.stringify(afterResume)}`);
    ctxRecovered = afterRestore?.isLost === false && afterResume?.isLost === false;
    ctxResumedAfterRestore = afterResume?.paused === false;
  }
  const ctxLossErrors = errors.slice(errCountBeforeCtxLoss);
  report.e2e.contextLossRecovery = {
    supported: Boolean(ctxLossCheck?.supported),
    pausedOnLoss: ctxPausedOnLoss,
    recovered: ctxRecovered,
    resumedAfterRestore: ctxResumedAfterRestore,
    errors: ctxLossErrors,
  };

  assertCheck(failures, ctxLossCheck?.supported, 'WEBGL_lose_context extension unavailable for recovery test');
  assertCheck(failures, ctxPausedOnLoss, 'Game did not auto-pause on webglcontextlost');
  assertCheck(failures, ctxRecovered, 'WebGL context failed to recover after restoreContext()');
  assertCheck(failures, ctxResumedAfterRestore, 'Game failed to resume cleanly after WebGL context restore');
  assertCheck(failures, ctxLossErrors.length === 0, `WebGL context loss/restore produced errors: ${ctxLossErrors.join(' | ')}`);

  // =========================================================================
  // GATE 3: Extended Multi-Resolution Perf Profiling (--perf)
  // =========================================================================
  if (runPerfExtended) {
    console.log('[Gate 3] Extended 1920x1080 @ 1x and @ 2x Retina profiling...');
    resetTrackers();
    if (!IS_SOFTWARE_GL) {
      await cdp.send('Runtime.evaluate', { expression: 'try { localStorage.clear(); } catch {}' });
    }
    await resetBrowserForNextGate();
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false,
    });
    await cdp.send('Page.navigate', { url: BASE_URL });
    await waitReady(cdp);
    await sleep(600);
    await cdp.send('Runtime.evaluate', { expression: 'window.__E2E_PERF__.start()' });
    await sleep(1800);
    report.perf['1920x1080_1x'] = await evalJson(cdp, 'window.__E2E_PERF__.stop()');

    await resetBrowserForNextGate();
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1920, height: 1080, deviceScaleFactor: 2, mobile: false,
    });
    await cdp.send('Page.navigate', { url: BASE_URL });
    await waitReady(cdp);
    await sleep(600);
    await cdp.send('Runtime.evaluate', { expression: 'window.__E2E_PERF__.start()' });
    await sleep(1800);
    report.perf['1920x1080_2x'] = await evalJson(cdp, 'window.__E2E_PERF__.stop()');
    console.log(
      `  [Gate 3] 1080p@1x: ${report.perf['1920x1080_1x'].fpsMedian} FPS (programs=${report.perf['1920x1080_1x'].gpuResources.programs}), 1080p@2x: ${report.perf['1920x1080_2x'].fpsMedian} FPS`
    );
    assertCheck(failures, errors.length === 0, `1080p perf errors: ${errors.join(' | ')}`);
    if (!IS_SOFTWARE_GL) {
      assertCheck(failures, report.perf['1920x1080_1x'].fpsMedian >= 52, `1920x1080@1x FPS below target: ${report.perf['1920x1080_1x'].fpsMedian} (budget >= 52 FPS)`);
      assertCheck(failures, report.perf['1920x1080_2x'].fpsMedian >= 48, `1920x1080@2x FPS below target: ${report.perf['1920x1080_2x'].fpsMedian} (budget >= 48 FPS)`);
    }
  }

  // =========================================================================
  // GATE 4: Mobile Portrait (390x844 @ 2x) HUD Overflow & Touch Controls
  // =========================================================================
  console.log('[Gate 4] Mobile portrait 390x844 responsive & HUD overflow check...');
  resetTrackers();
  if (!IS_SOFTWARE_GL) {
    await cdp.send('Runtime.evaluate', { expression: 'try { localStorage.clear(); } catch {}' });
  }
  await resetBrowserForNextGate();
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390, height: 844, deviceScaleFactor: 2, mobile: true,
  });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Page.navigate', { url: BASE_URL });
  await waitReady(cdp);
  await sleep(600);

  const mobileCheck = await evalJson(
    cdp,
    `(() => {
      const vw = window.innerWidth, vh = window.innerHeight;
      const pills = [...document.querySelectorAll('.hud-pill')].map((el) => {
        const b = el.getBoundingClientRect();
        return { text: el.textContent.trim().replace(/\\s+/g, ' '), x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1), right: +b.right.toFixed(1), bottom: +b.bottom.toFixed(1) };
      });
      const maxRightOverflow = pills.reduce((m, p) => Math.max(m, Math.max(0, +(p.right - vw).toFixed(1))), 0);
      const pillsOverlap = pills.length >= 2 && pills[0].right > pills[1].x && pills[0].y < pills[1].bottom && pills[1].y < pills[0].bottom;
      const titleBadge = document.querySelector('.title-badge')?.getBoundingClientRect();
      const touchEl = document.querySelector('.touch-controls');
      const touchVisible = touchEl ? getComputedStyle(touchEl).display !== 'none' : false;
      return {
        vw, vh, scrollW: document.documentElement.scrollWidth,
        pills, maxRightOverflow, pillsOverlap,
        titleOverflow: titleBadge ? (titleBadge.left < 0 || titleBadge.right > vw) : false,
        touchVisible,
        canvasW: document.getElementById('game-canvas')?.width || 0,
        canvasH: document.getElementById('game-canvas')?.height || 0,
      };
    })()`
  );
  report.mobile = mobileCheck;
  assertCheck(failures, mobileCheck.maxRightOverflow === 0, `Mobile 390x844 HUD pill right overflow: +${mobileCheck.maxRightOverflow}px`);
  assertCheck(failures, !mobileCheck.pillsOverlap, `Mobile 390x844 HUD pills overlap: ${JSON.stringify(mobileCheck.pills)}`);
  assertCheck(failures, !mobileCheck.titleOverflow, `Mobile 390x844 title badge overflows viewport`);
  assertCheck(failures, mobileCheck.touchVisible, 'Mobile 390x844 touch controls not visible');
  assertCheck(failures, errors.length === 0, `Mobile errors: ${errors.join(' | ')}`);
  assertCheck(failures, badHttp.length === 0, `Mobile badHttp: ${badHttp.join(' | ')}`);

  if (SCREENSHOT_DIR) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
    const outPath = path.join(SCREENSHOT_DIR, 'three_mobile_portrait.png');
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    report.shots.mobile_portrait = outPath;
  }

  // =========================================================================
  // GATE 4b: Mobile Landscape (844x390 @ 2x) HUD & Pause Modal Overflow Check
  // =========================================================================
  console.log('[Gate 4b] Mobile landscape 844x390 responsive HUD & modal overflow check...');
  resetTrackers();
  await resetBrowserForNextGate();
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 844, height: 390, deviceScaleFactor: 2, mobile: true,
  });
  if (IS_SOFTWARE_GL) {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  }
  await cdp.send('Page.navigate', { url: BASE_URL });
  await waitReady(cdp);
  await sleep(500);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape' });
  await sleep(250);

  const mobileLandscapeCheck = await evalJson(
    cdp,
    `(() => {
      const vw = window.innerWidth, vh = window.innerHeight;
      const pills = [...document.querySelectorAll('.hud-pill')].map((el) => {
        const b = el.getBoundingClientRect();
        return { x: +b.x.toFixed(1), y: +b.y.toFixed(1), right: +b.right.toFixed(1), bottom: +b.bottom.toFixed(1) };
      });
      const maxRightOverflow = pills.reduce((m, p) => Math.max(m, Math.max(0, +(p.right - vw).toFixed(1))), 0);
      const pillsOverlap = pills.length >= 2 && pills[0].right > pills[1].x && pills[0].y < pills[1].bottom && pills[1].y < pills[0].bottom;
      const drawerEl = document.querySelector('.glass-drawer, .drawer-card');
      const drawerRect = drawerEl ? drawerEl.getBoundingClientRect() : null;
      const drawerVisible = !document.querySelector('.drawer-backdrop')?.classList.contains('hidden');
      const drawerOverflowY = drawerRect ? Math.max(0, +(drawerRect.bottom - vh).toFixed(1)) : 0;
      const drawerOverflowX = drawerRect ? Math.max(0, +(drawerRect.right - vw).toFixed(1)) : 0;
      const wonderStrip = document.querySelector('.hud-wonder-strip')?.getBoundingClientRect();
      const barRight = document.querySelector('.hud-bar-right')?.getBoundingClientRect();
      const wonderCollidesRight = Boolean(
        wonderStrip && barRight && wonderStrip.width > 0 && barRight.width > 0 &&
        wonderStrip.right > barRight.left && wonderStrip.left < barRight.right &&
        wonderStrip.bottom > barRight.top && wonderStrip.top < barRight.bottom
      );
      return {
        vw, vh, maxRightOverflow, pillsOverlap, drawerVisible,
        drawerOverflowX, drawerOverflowY, wonderCollidesRight,
      };
    })()`
  );
  await evalJson(cdp, `window.__SANDBOX_API__?.closeDrawer?.()`);
  report.mobileLandscape = mobileLandscapeCheck;
  assertCheck(failures, mobileLandscapeCheck.maxRightOverflow === 0, `Mobile 844x390 HUD right overflow: +${mobileLandscapeCheck.maxRightOverflow}px`);
  assertCheck(failures, !mobileLandscapeCheck.pillsOverlap, `Mobile 844x390 HUD pills overlap`);
  assertCheck(failures, !mobileLandscapeCheck.wonderCollidesRight, `Mobile 844x390 Whimsy strip collides with right HUD bar`);
  assertCheck(failures, mobileLandscapeCheck.drawerVisible, `Mobile 844x390 pause drawer failed to open`);
  assertCheck(failures, mobileLandscapeCheck.drawerOverflowX <= 1, `Mobile 844x390 pause drawer horizontal overflow: +${mobileLandscapeCheck.drawerOverflowX}px`);
  assertCheck(failures, mobileLandscapeCheck.drawerOverflowY <= 1, `Mobile 844x390 pause drawer vertical overflow: +${mobileLandscapeCheck.drawerOverflowY}px`);
  assertCheck(failures, errors.length === 0, `Mobile landscape errors: ${errors.join(' | ')}`);
  assertCheck(failures, badHttp.length === 0, `Mobile landscape badHttp: ${badHttp.join(' | ')}`);

  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // =========================================================================
  // GATE 5: Deterministic Visual QA Captures (when --screenshots <dir> set)
  // =========================================================================
  if (SCREENSHOT_DIR) {
    console.log('[Gate 5] Capturing deterministic visual QA shots + 2x2 anim strip...');
    await resetBrowserForNextGate();
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1280, height: 720, deviceScaleFactor: 1, mobile: false,
    });
    const scratchDir = path.join(SCREENSHOT_DIR, 'scratch');
    fs.mkdirSync(scratchDir, { recursive: true });

    const SHOTS = [
      { query: 'start&stage=1-1',                              file: 'three_phase1_outskirts.png' },
      { query: 'start&stage=1-2&camX=18.8&wx=800&wy=140',      file: 'three_phase2_timber.png' },
      { query: 'start&stage=1-3&camX=31.2&wx=1476&wy=92',      file: 'three_phase3_spire.png' },
      { query: 'start&stage=1-4&camX=65.0&wx=3110&wy=140',     file: 'three_phase4_twilight.png' },
      { query: 'concept',        file: 'three_concept_hero.png' },
      { query: 'start',          file: 'three_sandbox_start.png' },
      { query: 'gauntlet&stage=1-5', file: 'three_gauntlet_spire.png' },
      { query: 'bridge',         file: 'three_sandbox_bridge.png' },
      { query: 'mood_golden',    file: 'three_mood_golden.png' },
      { query: 'wonder',         file: 'three_wonder_mode.png' },
      { query: 'anim_frame&f=0', file: 'scratch/mega_anim_f0.png' },
      { query: 'anim_frame&f=1', file: 'scratch/mega_anim_f1.png' },
      { query: 'anim_frame&f=2', file: 'scratch/mega_anim_f2.png' },
      { query: 'anim_frame&f=3', file: 'scratch/mega_anim_f3.png' },
    ];

    for (let i = 0; i < SHOTS.length; i++) {
      const shot = SHOTS[i];
      if (IS_SOFTWARE_GL && i > 0) {
        await cdp.send('Page.navigate', { url: 'about:blank' });
        await sleep(150);
      }
      resetTrackers();
      const warmupSuffix = IS_SOFTWARE_GL ? '&warmup=2' : '';
      await cdp.send('Page.navigate', { url: `${BASE_URL}?shot=${shot.query}${warmupSuffix}` });
      const ms = await waitReady(cdp);
      await sleep(180);
      const info = await evalJson(cdp, 'window.__SANDBOX_INFO__ || null');
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(SCREENSHOT_DIR, shot.file);
      fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
      console.log(`  [Gate 5] captured shot=${shot.query} (${ms}ms, errors=${errors.length})`);
      report.shots[shot.query] = {
        path: outPath,
        readyMs: ms,
        errors: errors.length,
        autoplayWarnings: autoplayWarnings.length,
        webglWarnings: webglWarnings.length,
        badHttp: badHttp.length,
        mixers: info?.entities?.mixers ?? null,
        mangoActiveClip: info?.mangoActiveClip ?? null,
      };
      assertCheck(failures, ms > 0, `[shot=${shot.query}] timed out`);
      assertCheck(failures, errors.length === 0, `[shot=${shot.query}] errors: ${errors.join(' | ')}`);
      assertCheck(failures, autoplayWarnings.length === 0, `[shot=${shot.query}] autoplay warnings: ${autoplayWarnings.length}`);
      assertCheck(failures, webglWarnings.length === 0, `[shot=${shot.query}] webgl warnings: ${webglWarnings.join(' | ')}`);
      assertCheck(failures, badHttp.length === 0, `[shot=${shot.query}] badHttp: ${badHttp.join(' | ')}`);
    }

    const pyScript = `
from PIL import Image, ImageDraw, ImageChops
import math, os, sys
out_dir = sys.argv[1]
def img_rms(a, b):
    diff = ImageChops.difference(a, b)
    h = diff.histogram()
    sq = sum((idx % 256) ** 2 * cnt for idx, cnt in enumerate(h))
    return round(math.sqrt(sq / (a.width * a.height * 3)), 2)

frames = [Image.open(os.path.join(out_dir, "scratch", f"mega_anim_f{i}.png")).convert("RGB") for i in range(4)]
rms = [img_rms(frames[i], frames[i+1]) for i in range(3)]

bridge_img = Image.open(os.path.join(out_dir, "three_sandbox_bridge.png")).convert("RGB")
golden_img = Image.open(os.path.join(out_dir, "three_mood_golden.png")).convert("RGB")
mood_rms = img_rms(bridge_img, golden_img)

cw, ch, hdr, pad = 960, 540, 28, 8
cell_h = ch + hdr
sheet = Image.new("RGB", (cw * 2 + pad * 3, cell_h * 2 + pad * 3), (18, 24, 34))
draw = ImageDraw.Draw(sheet)
labels = [
    "F0: Mango sprint + instanced puffs + reactive bridge dip + bouncepad ring",
    "F1: Elastic takeoff clear of rail + Draco saw + cracking bridge planks",
    "F2: 4-finger soar + 4-pt star glints + flapping birds + rattling planks",
    "F3: Last Star 360 starburst & confetti + vertical plank tumble + spider",
]
coords = [(pad, pad), (pad*2+cw, pad), (pad, pad*2+cell_h), (pad*2+cw, pad*2+cell_h)]
for img, (x, y), label in zip(frames, coords, labels):
    draw.rectangle([x, y, x + cw, y + hdr], fill=(28, 38, 54))
    draw.text((x + 12, y + 8), label, fill=(255, 246, 214))
    sheet.paste(img.resize((cw, ch), Image.Resampling.LANCZOS), (x, y + hdr))
out_path = os.path.join(out_dir, "three_mega_anim_strip.png")
sheet.save(out_path, optimize=True)
print(f"RMS={rms} MOOD_RMS={mood_rms}")
`;
    const pyRes = spawnSync('python3', ['-c', pyScript, SCREENSHOT_DIR], { encoding: 'utf8' });
    if (pyRes.status === 0) {
      report.shots.anim_strip_path = path.join(SCREENSHOT_DIR, 'three_mega_anim_strip.png');
      report.shots.anim_strip_rms = pyRes.stdout.trim();
      const rmsMatch = pyRes.stdout.match(/RMS=\[([^\]]+)\]/);
      const animRms = rmsMatch
        ? rmsMatch[1].split(',').map((s) => Number(s.trim())).filter(Number.isFinite)
        : [];
      report.shots.animFrameRms = animRms;
      assertCheck(
        failures,
        animRms.length === 3 && animRms.every((v) => v > 1.0),
        `anim_frame shots appear static (RMS=${JSON.stringify(animRms)}, expected all > 1.0)`,
      );
      const moodMatch = pyRes.stdout.match(/MOOD_RMS=([0-9.]+)/);
      const moodRms = moodMatch ? Number(moodMatch[1]) : 0;
      report.shots.bridgeVsGoldenRms = moodRms;
      assertCheck(failures, moodRms > 6.0, `three_sandbox_bridge.png and three_mood_golden.png are visually identical (RMS=${moodRms})`);
    } else {
      failures.push(`Pillow contact-sheet composite failed: ${pyRes.stderr}`);
    }
  }

  cdp?.close();
} finally {
  if (!cleanedUp) {
    cdp?.close();
    chrome?.kill('SIGTERM');
    if (vite) vite.kill('SIGTERM');
    await sleep(250);
    cleanupSync();
  }
}

report.failures = failures;
console.log('\n=== VERIFY SANDBOX E2E REPORT ===');
console.log(JSON.stringify(report, null, 2));

if (failures.length > 0) {
  console.error('\nFAILED GATES:\n - ' + failures.join('\n - '));
  process.exit(1);
}
console.log('\nALL E2E, PERF, MOBILE & VISUAL GATES PASSED!');
process.exit(0);
