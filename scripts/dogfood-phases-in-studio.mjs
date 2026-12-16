#!/usr/bin/env node
/**
 * Super Mango Whimsy Studio (`/editor/`) — Live Dogfooding & Phase Export Runner.
 *
 * Reconstructs ALL 5 World 1 campaign phases (1-1..1-5) from an empty stage inside
 * the live `/editor/` Studio web app via `window.__EDITOR_API__`, verifies bit-for-bit
 * `LevelData` parity, 0 validation issues, 100% `'ok'` Balance checks, waits for 3D
 * diorama readiness, optionally captures Split Studio screenshots, and writes Studio's
 * own TypeScript exports to `src/level/phases/w1_p1.ts`..`w1_p5.ts`.
 *
 * Usage:
 *   node scripts/dogfood-phases-in-studio.mjs
 *   node scripts/dogfood-phases-in-studio.mjs --screenshots <dir>
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');

const argv = process.argv.slice(2);
const shotIdx = argv.indexOf('--screenshots');
const SCREENSHOT_DIR = shotIdx >= 0 && argv[shotIdx + 1] ? path.resolve(argv[shotIdx + 1]) : null;

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
].filter(Boolean);

const CHROME = CHROME_CANDIDATES.find((p) => fs.existsSync(p));
if (!CHROME) {
  console.error('ERROR: Could not find Chromium/Chrome binary (expected /usr/bin/chromium). Set CHROME_PATH.');
  process.exit(1);
}

const ANGLE_BACKEND =
  process.env.E2E_ANGLE_BACKEND ||
  (process.platform === 'linux' ? 'swiftshader' : process.platform === 'darwin' ? 'metal' : 'd3d11');
const IS_SOFTWARE_GL = ANGLE_BACKEND === 'swiftshader';
const CDP_TIMEOUT_MS = IS_SOFTWARE_GL ? 360000 : 30000;

const RUN_T0 = Date.now();
const logStep = (msg) => console.log(`[+${((Date.now() - RUN_T0) / 1000).toFixed(1)}s] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PHASE_SPECS = [
  {
    file: 'src/level/phases/w1_p1.ts',
    exportName: 'WORLD1_PHASE_1',
    shotName: 'phase_1_1_studio.png',
    subtitle: 'Phase 1-1: Sunpetal Outskirts (6 screens, 2400px, par 46s, sunny)',
  },
  {
    file: 'src/level/phases/w1_p2.ts',
    exportName: 'WORLD1_PHASE_2',
    shotName: 'phase_1_2_studio.png',
    subtitle: 'Phase 1-2: Timber Mill Gorge (7 screens, 2800px, par 56s, misty_dawn)',
  },
  {
    file: 'src/level/phases/w1_p3.ts',
    exportName: 'WORLD1_PHASE_3',
    shotName: 'phase_1_3_studio.png',
    subtitle: 'Phase 1-3: Pendulum Spire Highlands (8 screens, 3200px, par 66s, golden_hour)',
  },
  {
    file: 'src/level/phases/w1_p4.ts',
    exportName: 'WORLD1_PHASE_4',
    shotName: 'phase_1_4_studio.png',
    subtitle: 'Phase 1-4: Twilight Whimsy Canyon (9 screens, 3600px, par 76s, twilight_dusk)',
  },
  {
    file: 'src/level/phases/w1_p5.ts',
    exportName: 'CREATORS_PLAYGROUND',
    shotName: 'phase_1_5_studio.png',
    subtitle: 'Phase 1-5: Sunpetal Grand Gauntlet (10 screens, 4000px, par 85s, alpenglow_sunset)',
  },
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
};

const SWIFTSHADER_FENCE_SCRIPT = `
(() => {
  let glRef = null;
  let glDrewThisRaf = false;
  let inRaf = false;
  const origGetContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function(type, attrs) {
    const ctx = origGetContext.call(this, type, attrs);
    if (ctx && (type === 'webgl2' || type === 'webgl') && !ctx.__swWrapped) {
      ctx.__swWrapped = true;
      const cls = typeof this.className === 'string' ? this.className : '';
      if (this.id === 'game-canvas' || cls.includes('studio-viewport3d-canvas')) {
        glRef = ctx;
        for (const fn of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
          const orig = ctx[fn]?.bind(ctx);
          if (orig) {
            ctx[fn] = function(...a) {
              if (inRaf) glDrewThisRaf = true;
              return orig(...a);
            };
          }
        }
      }
    }
    return ctx;
  };
  let pendingFence = null;
  let pendingGl = null;
  const clearFence = () => {
    if (pendingFence && pendingGl) {
      try { if (!pendingGl.isContextLost()) pendingGl.deleteSync(pendingFence); } catch {}
    }
    pendingFence = null;
    pendingGl = null;
  };
  const origRaf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = function(cb) {
    const runFrame = (ts) => {
      inRaf = true;
      glDrewThisRaf = false;
      try { cb(ts); } finally { inRaf = false; }
      if (glDrewThisRaf && glRef && !glRef.isContextLost()) {
        clearFence();
        try {
          pendingFence = glRef.fenceSync(glRef.SYNC_GPU_COMMANDS_COMPLETE, 0);
          pendingGl = glRef;
          glRef.flush();
        } catch {
          pendingFence = null;
          pendingGl = null;
        }
      }
    };
    if (pendingFence && pendingGl) {
      const t0 = performance.now();
      const poll = () => {
        if (!pendingFence || !pendingGl || pendingGl.isContextLost() || performance.now() - t0 > 10000) {
          clearFence();
          origRaf(runFrame);
          return;
        }
        let signaled = false;
        try {
          signaled = pendingGl.getSyncParameter(pendingFence, pendingGl.SYNC_STATUS) === pendingGl.SIGNALED;
        } catch {
          signaled = true;
        }
        if (signaled) {
          clearFence();
          origRaf(runFrame);
        } else {
          window.setTimeout(poll, 20);
        }
      };
      return window.setTimeout(poll, 20);
    }
    return origRaf(runFrame);
  };
})();
`;

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function startStaticServer(rootDir, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const parsed = new URL(req.url || '/', `http://127.0.0.1:${port}`);
      let pathname = decodeURIComponent(parsed.pathname);
      if (pathname === '/editor' || pathname === '/about') {
        res.writeHead(302, { Location: `${pathname}/${parsed.search}` });
        res.end();
        return;
      }
      if (pathname.endsWith('/')) {
        pathname += 'index.html';
      }
      const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
      const filePath = path.join(rootDir, safePath);
      if (!filePath.startsWith(rootDir)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.stat(filePath, (err, st) => {
        if (err || !st.isFile()) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store',
        });
        fs.createReadStream(filePath).pipe(res);
      });
    });
    server.on('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function waitForHttp(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return res;
    } catch {}
    await sleep(120);
  }
  throw new Error(`Timeout waiting for ${url}`);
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

    ws.addEventListener('close', (ev) => failAll(`CDP WebSocket closed (code=${ev?.code ?? 'unknown'})`));
    ws.addEventListener('error', (ev) => failAll(`CDP WebSocket error: ${ev?.message || 'connection failed'}`));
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

  send(method, params = {}, timeoutMs = CDP_TIMEOUT_MS) {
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
    expression: `Promise.resolve(${expr}).then((v) => (v === undefined ? 'null' : JSON.stringify(v)))`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (res?.exceptionDetails) {
    throw new Error(`Eval error: ${res.exceptionDetails.text} ${res.exceptionDetails.exception?.description || ''}`);
  }
  return res?.result?.value ? JSON.parse(res.result.value) : null;
}

async function waitForCondition(cdp, expr, timeoutMs = 15000, intervalMs = 120) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await evalJson(cdp, expr);
    if (val) return val;
    await sleep(intervalMs);
  }
  return null;
}

async function waitEditorReady(cdp, timeoutMs = IS_SOFTWARE_GL ? 90000 : 25000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const st = await evalJson(
      cdp,
      '({ ready: Boolean(window.__EDITOR_READY__), error: window.__EDITOR_ERROR__ || null })',
    );
    if (st?.error) throw new Error(`Studio boot error: ${st.error}`);
    if (st?.ready) return Date.now() - t0;
    await sleep(100);
  }
  throw new Error('Timed out waiting for window.__EDITOR_READY__');
}

async function wait3dSettled(cdp, minRebuildCount = null) {
  const timeoutMs = IS_SOFTWARE_GL ? 150000 : 25000;
  await evalJson(cdp, '(async () => { await window.__EDITOR_API__.wait3dReady(); return true; })()');
  if (typeof minRebuildCount === 'number') {
    await sleep(340);
    const ok = await waitForCondition(
      cdp,
      `(() => {
        const s = window.__EDITOR_API__.get3dStats();
        return s.isReady && s.status === 'ready' && s.rebuildCount >= ${minRebuildCount};
      })()`,
      timeoutMs,
      200,
    );
    if (!ok) throw new Error(`Timed out waiting for 3D rebuildCount >= ${minRebuildCount}`);
  }
  const ready = await waitForCondition(
    cdp,
    `(() => {
      const s = window.__EDITOR_API__.get3dStats();
      return s.isReady && s.status === 'ready' && s.programCount > 0;
    })()`,
    timeoutMs,
    200,
  );
  if (!ready) throw new Error('Timed out waiting for 3D viewport settled');
  await evalJson(
    cdp,
    'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
  );
}

function loadCanonicalWorld1Blueprints() {
  const res = spawnSync(
    'bun',
    [
      '-e',
      `import { WORLD_1_PHASES } from './src/level/world1.ts';
       import { normalizeLevelData } from './src/level/codec.ts';
       console.log(JSON.stringify(WORLD_1_PHASES.map((p) => normalizeLevelData(p))));`,
    ],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`Failed to load canonical World 1 phases via bun: ${res.stderr || res.stdout}`);
  }
  return JSON.parse(res.stdout.trim());
}

function normalizeViaCodec(levelObj) {
  const res = spawnSync(
    'bun',
    [
      '-e',
      `import { normalizeLevelData } from './src/level/codec.ts';
       const raw = await new Response(Bun.stdin.stream()).text();
       console.log(JSON.stringify(normalizeLevelData(JSON.parse(raw))));`,
    ],
    { cwd: REPO_ROOT, input: JSON.stringify(levelObj), encoding: 'utf8' },
  );
  if (res.status !== 0) {
    throw new Error(`Failed to normalize LevelData via codec: ${res.stderr || res.stdout}`);
  }
  return JSON.parse(res.stdout.trim());
}

function collectDiffs(a, b, prefix = '$', out = []) {
  if (Object.is(a, b)) return out;
  if (typeof a !== typeof b || a === null || b === null) {
    out.push(`${prefix}: actual=${JSON.stringify(a)} expected=${JSON.stringify(b)}`);
    return out;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) {
      out.push(`${prefix}: array mismatch`);
      return out;
    }
    if (a.length !== b.length) {
      out.push(`${prefix}.length: actual=${a.length} expected=${b.length}`);
    }
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      collectDiffs(a[i], b[i], `${prefix}[${i}]`, out);
    }
    return out;
  }
  if (typeof a === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      collectDiffs(a[k], b[k], `${prefix}.${k}`, out);
    }
    return out;
  }
  out.push(`${prefix}: actual=${JSON.stringify(a)} expected=${JSON.stringify(b)}`);
  return out;
}

function isThirdPartyAnalyticsUrl(url) {
  return /^https?:\/\/([a-z0-9-]+\.)*(googletagmanager\.com|google-analytics\.com|analytics\.google\.com)\//i.test(
    String(url || ''),
  );
}

async function run() {
  if (!fs.existsSync(path.join(DIST_DIR, 'editor', 'index.html'))) {
    throw new Error('dist/editor/index.html missing — run `bun run build` first.');
  }
  if (SCREENSHOT_DIR) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  }

  logStep('Loading canonical World 1 blueprints (1-1..1-5)...');
  const blueprints = loadCanonicalWorld1Blueprints();
  if (blueprints.length !== 5) {
    throw new Error(`Expected 5 World 1 phases, got ${blueprints.length}`);
  }

  const httpPort = await getFreePort();
  const server = await startStaticServer(DIST_DIR, httpPort);
  const baseUrl = `http://127.0.0.1:${httpPort}/`;
  const editorUrl = `${baseUrl}editor/`;

  let chromeProc = null;
  let cdp = null;
  let chromeProfile = null;
  const errors = [];
  const badHttp = [];

  try {
    const cdpPort = await getFreePort();
    chromeProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-dogfood-studio-'));
    const chromeArgs = [
      '--headless=new',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      '--enable-webgl',
      '--use-gl=angle',
      `--use-angle=${ANGLE_BACKEND}`,
      ...(IS_SOFTWARE_GL ? ['--enable-unsafe-swiftshader'] : []),
      '--ignore-gpu-blocklist',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--window-size=1440,900',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${chromeProfile}`,
      'about:blank',
    ];
    logStep(`Launching headless Chromium (${ANGLE_BACKEND})...`);
    chromeProc = spawn(CHROME, chromeArgs, { stdio: ['ignore', 'pipe', 'pipe'] });

    const targets = await (await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 20000)).json();
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    cdp = await connectCdp(pageTarget.webSocketDebuggerUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    if (IS_SOFTWARE_GL) {
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: SWIFTSHADER_FENCE_SCRIPT });
    }

    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type === 'error') {
        const txt = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
        errors.push(`console.error: ${txt}`);
      }
    });
    cdp.on('Runtime.exceptionThrown', (p) => {
      errors.push(
        `pageerror: ${p.exceptionDetails?.text || ''} ${p.exceptionDetails?.exception?.description || ''}`.trim(),
      );
    });
    cdp.on('Log.entryAdded', (p) => {
      if (p.entry?.level === 'error' && !isThirdPartyAnalyticsUrl(p.entry?.url)) {
        errors.push(`log.error: ${p.entry?.text || ''}`);
      }
    });
    cdp.on('Network.responseReceived', (p) => {
      if (p.response?.status >= 400 && !isThirdPartyAnalyticsUrl(p.response?.url)) {
        badHttp.push(`${p.response.status} ${p.response.url}`);
      }
    });

    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    // -----------------------------------------------------------------------
    // 1. Open Live Studio & Verify Topbar About Link Across Responsive Widths
    // -----------------------------------------------------------------------
    logStep(`Opening live Studio at ${editorUrl}...`);
    await cdp.send('Page.navigate', { url: editorUrl });
    const bootMs = await waitEditorReady(cdp);
    logStep(`Studio ready in ${bootMs}ms; waiting for initial 3D scene...`);
    await wait3dSettled(cdp);

    // Verify topbar About link & zero overflow at 1440, 1360, 1260, 1024, 768, 390
    const studioWidths = [1440, 1360, 1260, 1024, 768, 390];
    for (const width of studioWidths) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: width <= 768,
      });
      await sleep(80);
      const metrics = await evalJson(
        cdp,
        `(() => {
          const bar = document.querySelector('[data-testid="studio-topbar"]');
          const link = document.querySelector('[data-testid="topbar-about-link"]');
          if (!bar || !link) return { ok: false, reason: 'missing bar or topbar-about-link' };
          const barRect = bar.getBoundingClientRect();
          const linkRect = link.getBoundingClientRect();
          return {
            ok: true,
            innerWidth: window.innerWidth,
            docScrollWidth: document.documentElement.scrollWidth,
            barScrollWidth: Math.ceil(bar.scrollWidth),
            barRight: Math.ceil(barRect.right),
            href: link.getAttribute('href'),
            linkW: Math.round(linkRect.width),
            linkH: Math.round(linkRect.height),
            linkRight: Math.ceil(linkRect.right),
            linkLeft: Math.floor(linkRect.left),
          };
        })()`,
      );
      if (
        !metrics?.ok ||
        metrics.href !== '../about/' ||
        metrics.barScrollWidth > metrics.innerWidth ||
        metrics.docScrollWidth > metrics.innerWidth ||
        metrics.linkW <= 0 ||
        metrics.linkH <= 0 ||
        metrics.linkRight > metrics.innerWidth ||
        metrics.linkLeft < 0
      ) {
        throw new Error(`Studio topbar About layout check failed at ${width}px: ${JSON.stringify(metrics)}`);
      }
      logStep(
        `  Studio topbar @ ${width}px OK (barScroll=${metrics.barScrollWidth}/${metrics.innerWidth}, aboutRect=${metrics.linkW}x${metrics.linkH})`,
      );
    }

    // Restore 1440x900 split desktop studio for phase dogfooding & screenshots
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await evalJson(
      cdp,
      `(() => {
        window.__EDITOR_API__.setViewMode('split');
        const dismiss = document.querySelector('[data-testid="btn-dismiss-onboard"]');
        if (dismiss instanceof HTMLElement) dismiss.click();
        return true;
      })()`,
    );
    await wait3dSettled(cdp);

    // -----------------------------------------------------------------------
    // 2. Reconstruct, Verify & Export ALL 5 World 1 Phases Inside Live Studio
    // -----------------------------------------------------------------------
    const exportedFiles = [];
    const shotPaths = [];

    for (let i = 0; i < PHASE_SPECS.length; i++) {
      const spec = PHASE_SPECS[i];
      const blueprint = blueprints[i];
      const headerLines = [
        `${spec.subtitle}`,
        'Reconstructed and exported directly through Super Mango Whimsy Studio (/editor/).',
      ];

      logStep(`Dogfooding ${blueprint.phaseCode} "${blueprint.name}" (${blueprint.id}) in live Studio...`);
      const prevRebuild = await evalJson(cdp, 'window.__EDITOR_API__.get3dStats().rebuildCount');

      const result = await evalJson(
        cdp,
        `((bp, exportName, headerLines) => {
          const api = window.__EDITOR_API__;
          if (!api) throw new Error('Missing window.__EDITOR_API__');

          api.resetEmptyStage({ screen_count: bp.screen_count });
          api.updateLevelMeta({
            id: bp.id,
            world: bp.world,
            phaseCode: bp.phaseCode,
            difficulty: bp.difficulty,
            name: bp.name,
            description: bp.description,
            par_time: bp.par_time,
            screen_count: bp.screen_count,
            player_start_x: bp.player_start_x,
            player_start_y: bp.player_start_y,
            initial_hearts: bp.initial_hearts,
            initial_lives: bp.initial_lives,
            score_per_life: bp.score_per_life,
            coin_score: bp.coin_score,
            physics: bp.physics,
          });
          api.setLighting(bp.defaultLighting);

          let added = 0;
          const placeAndUpdate = (kind, x, y, patch, overrides) => {
            const ref = api.addEntity(kind, x, y, overrides);
            if (!ref) throw new Error('addEntity returned null for ' + kind);
            if (patch) {
              const ok = api.updateEntity(ref, patch);
              if (!ok) throw new Error('updateEntity returned false for ' + kind);
            }
            added++;
            return ref;
          };

          // Canonical entity construction order
          for (const gx of bp.floor_gaps || []) {
            placeAndUpdate('floor_gap', gx, 252, { x: gx }, { x: gx });
          }
          for (const r of bp.rails || []) {
            placeAndUpdate('rail', r.x, r.y, r);
          }
          for (const p of bp.platforms || []) {
            const kind = p.surface === 'pillar' ? 'platform_pillar' : 'platform_terrace';
            placeAndUpdate(kind, p.x, 252, p);
          }
          for (const fp of bp.float_platforms || []) {
            placeAndUpdate('float_platform', fp.x, fp.y, fp);
          }
          for (const b of bp.bridges || []) {
            placeAndUpdate('bridge', b.x, b.y, b);
          }
          for (const bpItem of bp.bouncepads_small || []) {
            placeAndUpdate('bouncepad_small', bpItem.x, 252, bpItem);
          }
          for (const bpItem of bp.bouncepads_medium || []) {
            placeAndUpdate('bouncepad_medium', bpItem.x, 252, bpItem);
          }
          for (const bpItem of bp.bouncepads_high || []) {
            placeAndUpdate('bouncepad_high', bpItem.x, 252, bpItem);
          }
          for (const v of bp.vines || []) {
            placeAndUpdate('vine', v.x, v.y, v);
          }
          for (const l of bp.ladders || []) {
            placeAndUpdate('ladder', l.x, l.y, l);
          }
          for (const r of bp.ropes || []) {
            placeAndUpdate('rope', r.x, r.y, r);
          }
          for (const s of bp.spiders || []) {
            placeAndUpdate('spider', s.x, 252, s);
          }
          for (const s of bp.jumping_spiders || []) {
            placeAndUpdate('jumping_spider', s.x, 252, s);
          }
          for (const b of bp.birds || []) {
            placeAndUpdate('bird', b.x, b.base_y, b);
          }
          for (const b of bp.faster_birds || []) {
            placeAndUpdate('faster_bird', b.x, b.base_y, b);
          }
          for (const f of bp.fish || []) {
            placeAndUpdate('fish', f.x, 252, f);
          }
          for (const f of bp.faster_fish || []) {
            placeAndUpdate('faster_fish', f.x, 252, f);
          }
          for (const a of bp.axe_traps || []) {
            placeAndUpdate('axe_trap', a.pillar_x, a.y, a);
          }
          for (const cs of bp.circular_saws || []) {
            placeAndUpdate('circular_saw', cs.x, cs.y, cs);
          }
          for (const sr of bp.spike_rows || []) {
            placeAndUpdate('spike_row', sr.x, sr.y, sr);
          }
          for (const sp of bp.spike_platforms || []) {
            placeAndUpdate('spike_platform', sp.x, sp.y, sp);
          }
          for (const sb of bp.spike_blocks || []) {
            placeAndUpdate('spike_block', 0, 0, sb);
          }
          for (const fl of bp.blue_flames || []) {
            placeAndUpdate('blue_flame', fl.x, 252, fl);
          }
          for (const fl of bp.fire_flames || []) {
            placeAndUpdate('fire_flame', fl.x, 252, fl);
          }
          for (const c of bp.coins || []) {
            placeAndUpdate('coin', c.x, c.y, c);
          }
          for (const s of bp.star_yellows || []) {
            placeAndUpdate('star_yellow', s.x, s.y, s);
          }
          for (const s of bp.star_greens || []) {
            placeAndUpdate('star_green', s.x, s.y, s);
          }
          for (const s of bp.star_reds || []) {
            placeAndUpdate('star_red', s.x, s.y, s);
          }
          for (const wc of bp.wonder_coins || []) {
            placeAndUpdate('wonder_coin', wc.x, wc.y, wc);
          }
          for (const wb of bp.wonder_buds || []) {
            placeAndUpdate('wonder_bud', wb.x, wb.y, wb);
          }
          for (const ss of bp.secret_stashes || []) {
            placeAndUpdate('secret_stash', ss.x, ss.y, ss);
          }
          if (bp.wonder_flower) {
            placeAndUpdate('wonder_flower', bp.wonder_flower.x, bp.wonder_flower.y, bp.wonder_flower);
          }
          if (bp.wonder_seed) {
            placeAndUpdate('wonder_seed', bp.wonder_seed.x, bp.wonder_seed.y, bp.wonder_seed);
          }
          for (const cp of bp.checkpoints || []) {
            placeAndUpdate('checkpoint', cp.x, cp.y ?? 252, cp);
          }
          if (bp.last_star) {
            placeAndUpdate('last_star', bp.last_star.x, bp.last_star.y, bp.last_star);
          }

          const validation = api.runValidation();
          const balance = api.computeBalanceReport();
          const builtLevel = api.getLevel();
          const tsSource = api.exportTypeScript({
            exportName,
            typesImportPath: '../types',
            headerLines,
          });
          return {
            added,
            validationIssues: validation.issues,
            validationScore: validation.scoreLabel,
            balance,
            builtLevel,
            tsSource,
          };
        })(${JSON.stringify(blueprint)}, ${JSON.stringify(spec.exportName)}, ${JSON.stringify(headerLines)})`,
      );

      // Bit-for-bit normalized LevelData parity check
      const builtNormalized = normalizeViaCodec(result.builtLevel);
      const diffs = collectDiffs(builtNormalized, blueprint);
      if (diffs.length > 0) {
        throw new Error(
          `[${blueprint.phaseCode}] Parity check FAILED with ${diffs.length} diff(s):\n${diffs.slice(0, 20).join('\n')}`,
        );
      }

      if (result.validationIssues.length !== 0) {
        throw new Error(
          `[${blueprint.phaseCode}] Validation failed (${result.validationIssues.length} issues): ${JSON.stringify(result.validationIssues)}`,
        );
      }

      const nonOkBalance = result.balance.filter((item) => item.status !== 'ok');
      if (nonOkBalance.length > 0) {
        throw new Error(
          `[${blueprint.phaseCode}] Balance report has non-ok items: ${JSON.stringify(nonOkBalance)}`,
        );
      }

      // Wait for 3D diorama rebuild & settle
      await wait3dSettled(cdp, prevRebuild + 1);
      const stats3d = await evalJson(cdp, 'window.__EDITOR_API__.get3dStats()');
      if (!stats3d?.isReady || stats3d?.status !== 'ready') {
        throw new Error(`[${blueprint.phaseCode}] 3D viewport not ready: ${JSON.stringify(stats3d)}`);
      }

      // Clear selection & fit full course in 2D before capturing Split Studio screenshot
      await evalJson(
        cdp,
        `(() => {
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }));
          window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', bubbles: true }));
          return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))));
        })()`,
      );
      await sleep(160);

      if (SCREENSHOT_DIR) {
        const shotPath = path.join(SCREENSHOT_DIR, spec.shotName);
        const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
        shotPaths.push(shotPath);
      }

      // Write Studio-exported TypeScript file
      const outPath = path.join(REPO_ROOT, spec.file);
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, result.tsSource, 'utf8');
      exportedFiles.push(spec.file);

      logStep(
        `  ${blueprint.phaseCode} OK: ${result.added} entities, 0 diffs, 0 issues, ${result.balance.length}/${result.balance.length} balance ok, 3D ready (rebuilds=${stats3d.rebuildCount}) -> ${spec.file}`,
      );
    }

    // -----------------------------------------------------------------------
    // 3. Verify Main Game Welcome About Link & 0px Mobile Overflow
    // -----------------------------------------------------------------------
    logStep(`Checking Main Game welcome About link & mobile overflow at ${baseUrl}...`);
    await cdp.send('Page.navigate', { url: baseUrl });
    const gameReady = await waitForCondition(
      cdp,
      'Boolean(window.__SANDBOX_READY__ || document.querySelector("[data-testid=\\"welcome-about-link\\"]"))',
      IS_SOFTWARE_GL ? 120000 : 25000,
      200,
    );
    if (!gameReady) {
      throw new Error('Timed out waiting for Main Game HUD welcome overlay');
    }

    for (const vp of [
      { width: 390, height: 844, label: '390x844 portrait' },
      { width: 844, height: 390, label: '844x390 landscape' },
    ]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await sleep(120);
      const check = await evalJson(
        cdp,
        `(() => {
          const link = document.querySelector('[data-testid="welcome-about-link"]');
          if (!link) return { ok: false, reason: 'missing welcome-about-link' };
          const r = link.getBoundingClientRect();
          return {
            ok: true,
            href: link.getAttribute('href'),
            innerWidth: window.innerWidth,
            docScrollWidth: document.documentElement.scrollWidth,
            bodyScrollWidth: document.body.scrollWidth,
            linkW: Math.round(r.width),
            linkH: Math.round(r.height),
            linkLeft: Math.floor(r.left),
            linkRight: Math.ceil(r.right),
          };
        })()`,
      );
      if (
        !check?.ok ||
        check.href !== './about/' ||
        check.docScrollWidth > check.innerWidth ||
        check.bodyScrollWidth > check.innerWidth ||
        check.linkW <= 0 ||
        check.linkH <= 0 ||
        check.linkLeft < 0 ||
        check.linkRight > check.innerWidth
      ) {
        throw new Error(`Main Game mobile About check failed (${vp.label}): ${JSON.stringify(check)}`);
      }
      logStep(
        `  Main Game @ ${vp.label} OK (scroll=${check.docScrollWidth}/${check.innerWidth}, welcome-about=${check.linkW}x${check.linkH})`,
      );
    }

    if (errors.length > 0) {
      throw new Error(`Browser errors encountered:\n${errors.join('\n')}`);
    }
    if (badHttp.length > 0) {
      throw new Error(`HTTP >= 400 responses encountered:\n${badHttp.join('\n')}`);
    }

    logStep(`SUCCESS: Exported ${exportedFiles.length} phases via live Studio: ${exportedFiles.join(', ')}`);
    if (shotPaths.length > 0) {
      logStep(`Captured ${shotPaths.length} Split Studio screenshots:\n  ${shotPaths.join('\n  ')}`);
    }
  } finally {
    if (cdp) cdp.close();
    if (chromeProc && !chromeProc.killed) {
      try {
        chromeProc.kill('SIGTERM');
      } catch {}
    }
    server.close();
    if (chromeProfile) {
      try {
        fs.rmSync(chromeProfile, { recursive: true, force: true });
      } catch {}
    }
  }
}

run().catch((err) => {
  console.error('DOGFOOD FAILED:', err?.stack || err);
  process.exit(1);
});
