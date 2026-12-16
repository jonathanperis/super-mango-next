#!/usr/bin/env node
/**
 * Super Mango Whimsy Studio (`/editor/`) — Pure-Node Chromium WebGL2/CDP E2E & Visual QA Gate.
 *
 * Usage:
 *   node scripts/verify-editor-e2e.mjs
 *   node scripts/verify-editor-e2e.mjs --screenshots <dir>
 *   node scripts/verify-editor-e2e.mjs --url <https://.../editor/> [--screenshots <dir>]
 *   node scripts/verify-editor-e2e.mjs --no-build [--screenshots <dir>]
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

// ---------------------------------------------------------------------------
// CLI Arguments & Environment Discovery
// ---------------------------------------------------------------------------

const argv = process.argv.slice(2);
const flagSet = new Set(argv);
const skipBuild = flagSet.has('--no-build');

const shotIdx = argv.indexOf('--screenshots');
const SCREENSHOT_DIR = shotIdx >= 0 && argv[shotIdx + 1] ? path.resolve(argv[shotIdx + 1]) : null;

const urlIdx = argv.indexOf('--url');
const LIVE_URL_RAW = urlIdx >= 0 && argv[urlIdx + 1] ? argv[urlIdx + 1].trim() : null;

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
const CDP_TIMEOUT_MS = IS_SOFTWARE_GL ? 240000 : 30000;

const EXPECTED_PHYSICS_FIELDS = [
  ['walk_max_speed', 225],
  ['run_max_speed', 285],
  ['walk_ground_accel', 955],
  ['run_ground_accel', 805],
  ['ground_friction', 720],
  ['ground_counter_accel', 640],
  ['air_accel_walk', 460],
  ['air_accel_run', 300],
  ['air_friction', 110],
  ['cam_lookahead_vx_factor', 0.44],
  ['cam_lookahead_max', 112],
];

const RUN_T0 = Date.now();
const logStep = (msg) => console.log(`[+${((Date.now() - RUN_T0) / 1000).toFixed(1)}s] ${msg}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

function assertCheck(failures, cond, msg) {
  if (!cond) failures.push(msg);
}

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

function deriveUrls(rawUrl, localPort) {
  if (!rawUrl) {
    const mainGameUrl = `http://127.0.0.1:${localPort}/`;
    return {
      mainGameUrl,
      editorUrl: `${mainGameUrl}editor/`,
      isLive: false,
    };
  }
  const u = new URL(rawUrl);
  u.search = '';
  u.hash = '';
  if (/\/editor(?:\/(?:index\.html)?)?$/i.test(u.pathname)) {
    u.pathname = u.pathname.replace(/\/editor(?:\/(?:index\.html)?)?$/i, '/');
  } else if (/\/index\.html$/i.test(u.pathname)) {
    u.pathname = u.pathname.replace(/\/index\.html$/i, '/');
  } else if (!u.pathname.endsWith('/')) {
    u.pathname += '/';
  }
  const mainGameUrl = u.toString();
  const editorUrl = new URL('editor/', mainGameUrl).toString();
  return { mainGameUrl, editorUrl, isLive: true };
}

async function waitForHttp(url, timeoutMs = 25000) {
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

// ---------------------------------------------------------------------------
// CDP Client & Per-Tab Error/Network Tracking
// ---------------------------------------------------------------------------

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

function createTrackers() {
  return {
    errors: [],
    autoplayWarnings: [],
    webglWarnings: [],
    badHttp: [],
    requestFailed: [],
    reqUrls: new Map(),
    seenUrls: new Set(),
  };
}

function classifyWarning(trackers, txt) {
  if (/AudioContext was not allowed to start/i.test(txt)) {
    trackers.autoplayWarnings.push(txt);
    return;
  }
  if (IS_SOFTWARE_GL && /KHR_parallel_shader_compile extension not supported/i.test(txt)) {
    return;
  }
  if (/webgl|gl_|shader|framebuffer|feedback/i.test(txt)) {
    trackers.webglWarnings.push(txt);
  }
}

async function setupTrackedTarget(cdp, trackers) {
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (IS_SOFTWARE_GL) {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: SWIFTSHADER_FENCE_SCRIPT });
  }

  cdp.on('Runtime.consoleAPICalled', (p) => {
    const txt = (p.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
    if (p.type === 'error') trackers.errors.push(`console.error: ${txt}`);
    else if (p.type === 'warning') classifyWarning(trackers, txt);
  });
  cdp.on('Runtime.exceptionThrown', (p) => {
    trackers.errors.push(
      `pageerror: ${p.exceptionDetails?.text || ''} ${p.exceptionDetails?.exception?.description || ''}`.trim(),
    );
  });
  cdp.on('Log.entryAdded', (p) => {
    const txt = p.entry?.text || '';
    if (p.entry?.level === 'error') trackers.errors.push(`log.error: ${txt}`);
    else if (p.entry?.level === 'warning') classifyWarning(trackers, txt);
  });
  cdp.on('Network.requestWillBeSent', (p) => {
    if (p.requestId && p.request?.url) {
      trackers.reqUrls.set(p.requestId, p.request.url);
    }
  });
  cdp.on('Network.responseReceived', (p) => {
    if (p.response?.url) trackers.seenUrls.add(p.response.url);
    if (p.response?.status >= 400) {
      trackers.badHttp.push(`${p.response.status} ${p.response.url}`);
    }
  });
  cdp.on('Network.loadingFailed', (p) => {
    if (!p.canceled) {
      const reqUrl = trackers.reqUrls.get(p.requestId) || p.requestId;
      trackers.requestFailed.push(`${p.errorText || 'loadingFailed'} (${reqUrl})`);
    }
  });
}

function assertTrackersClean(failures, label, trackers) {
  assertCheck(failures, trackers.errors.length === 0, `[${label}] console/page errors: ${trackers.errors.join(' | ')}`);
  assertCheck(
    failures,
    trackers.autoplayWarnings.length === 0,
    `[${label}] AudioContext autoplay warnings: ${trackers.autoplayWarnings.join(' | ')}`,
  );
  assertCheck(
    failures,
    trackers.webglWarnings.length === 0,
    `[${label}] WebGL warnings: ${trackers.webglWarnings.join(' | ')}`,
  );
  assertCheck(failures, trackers.badHttp.length === 0, `[${label}] HTTP >= 400 responses: ${trackers.badHttp.join(' | ')}`);
  assertCheck(
    failures,
    trackers.requestFailed.length === 0,
    `[${label}] failed network requests: ${trackers.requestFailed.join(' | ')}`,
  );
}

// ---------------------------------------------------------------------------
// DOM, Input, Timing & Screenshot Helpers
// ---------------------------------------------------------------------------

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

async function waitForCondition(cdp, expr, timeoutMs = 15000, intervalMs = 100) {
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
  return -1;
}

async function waitSandboxReady(cdp, timeoutMs = IS_SOFTWARE_GL ? 180000 : 30000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const st = await evalJson(
      cdp,
      '({ ready: Boolean(window.__SANDBOX_READY__), error: window.__SANDBOX_ERROR__ || null })',
    );
    if (st?.error) throw new Error(`Main game boot error: ${st.error}`);
    if (st?.ready) return Date.now() - t0;
    await sleep(IS_SOFTWARE_GL ? 350 : 80);
  }
  return -1;
}

async function wait3dSettled(cdp, waitForRebuildSince = null) {
  const timeoutMs = IS_SOFTWARE_GL ? 150000 : 25000;
  await evalJson(cdp, '(async () => { await window.__EDITOR_API__.wait3dReady(); return true; })()');
  // Wait past SYNC_DEBOUNCE_MS (220ms) when edits just occurred so pending rebuild starts
  if (typeof waitForRebuildSince === 'number') {
    await sleep(340);
    await waitForCondition(
      cdp,
      `(() => {
        const s = window.__EDITOR_API__.get3dStats();
        return s.isReady && s.status === 'ready' && s.rebuildCount >= ${waitForRebuildSince};
      })()`,
      timeoutMs,
      200,
    );
  }
  await waitForCondition(
    cdp,
    `(() => {
      const s = window.__EDITOR_API__.get3dStats();
      return s.isReady && s.status === 'ready' && s.programCount > 0;
    })()`,
    timeoutMs,
    200,
  );
  await evalJson(
    cdp,
    'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))',
  );
}

async function clickSelector(cdp, selector) {
  const pt = await evalJson(
    cdp,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return { found: false };
      el.scrollIntoView({ block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { found: true, w: r.width, h: r.height, x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    })()`,
  );
  if (!pt?.found || pt.w <= 0 || pt.h <= 0) {
    throw new Error(`Cannot click selector ${selector}: ${JSON.stringify(pt)}`);
  }
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none' });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
  await sleep(60);
}

async function setInputValue(cdp, selector, value) {
  const ok = await evalJson(
    cdp,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      el.focus();
      el.value = ${JSON.stringify(String(value))};
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.blur();
      return true;
    })()`,
  );
  if (!ok) throw new Error(`Cannot set input value for ${selector}`);
  await sleep(40);
}

async function dispatchKey(cdp, type, key, code) {
  await cdp.send('Input.dispatchKeyEvent', { type, key, code });
}

async function installClipboardSpy(cdp) {
  await evalJson(
    cdp,
    `(() => {
      window.__E2E_LAST_CLIPBOARD__ = '';
      if (window.Clipboard && Clipboard.prototype && !Clipboard.prototype.__e2eWrapped) {
        const origWrite = Clipboard.prototype.writeText;
        Clipboard.prototype.writeText = async function(txt) {
          window.__E2E_LAST_CLIPBOARD__ = String(txt ?? '');
          return origWrite ? origWrite.call(this, txt) : undefined;
        };
        Clipboard.prototype.__e2eWrapped = true;
      }
      if (typeof HTMLTextAreaElement !== 'undefined' && HTMLTextAreaElement.prototype && !HTMLTextAreaElement.prototype.__e2eWrapped) {
        const origSel = HTMLTextAreaElement.prototype.select;
        HTMLTextAreaElement.prototype.select = function(...a) {
          if (this.style?.left === '-9999px' && this.value) {
            window.__E2E_LAST_CLIPBOARD__ = String(this.value);
          }
          return origSel.apply(this, a);
        };
        HTMLTextAreaElement.prototype.__e2eWrapped = true;
      }
      return true;
    })()`,
  );
}

async function withFreshTab(mainCdp, cdpPort, width, height, fn) {
  const res = await mainCdp.send('Target.createTarget', { url: 'about:blank' });
  const tabId = res.targetId;
  let tabCdp = null;
  try {
    const allTargets = await (await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 10000)).json();
    const target = allTargets.find((t) => t.id === tabId);
    tabCdp = await connectCdp(target.webSocketDebuggerUrl);
    const trackers = createTrackers();
    await setupTrackedTarget(tabCdp, trackers);
    await tabCdp.send('Page.bringToFront');
    await tabCdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    return await fn(tabCdp, trackers);
  } finally {
    try { tabCdp?.close(); } catch {}
    try { await mainCdp.send('Target.closeTarget', { targetId: tabId }); } catch {}
  }
}

async function captureShot(cdp, outDir, filename, shotsMap) {
  if (!outDir) return null;
  fs.mkdirSync(outDir, { recursive: true });
  await evalJson(cdp, 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
  const fullPath = path.join(outDir, filename);
  fs.writeFileSync(fullPath, Buffer.from(data, 'base64'));
  shotsMap[filename] = fullPath;
  console.log(`  [shot] ${filename} -> ${fullPath}`);
  return fullPath;
}

function deepEqualValues(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqualValues(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === 'object') {
    const keysA = Object.keys(a).filter((k) => a[k] !== undefined).sort();
    const keysB = Object.keys(b).filter((k) => b[k] !== undefined).sort();
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i++) {
      if (keysA[i] !== keysB[i]) return false;
      if (!deepEqualValues(a[keysA[i]], b[keysB[i]])) return false;
    }
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Main Execution
// ---------------------------------------------------------------------------

const failures = [];
let buildMs = 0;
let viteProc = null;
let chromeProc = null;
let chromeProfile = null;
let tmpDownloadDir = null;
let mainCdp = null;
let browserPort = 0;
let cdpPort = 0;

let cleanedUp = false;
function cleanupSync() {
  if (cleanedUp) return;
  cleanedUp = true;
  try { mainCdp?.close(); } catch {}
  if (chromeProc) {
    try { chromeProc.kill('SIGKILL'); } catch {}
    chromeProc = null;
  }
  if (viteProc) {
    try { viteProc.kill('SIGKILL'); } catch {}
    viteProc = null;
  }
  if (chromeProfile) {
    try { fs.rmSync(chromeProfile, { recursive: true, force: true }); } catch {}
    chromeProfile = null;
  }
  if (tmpDownloadDir) {
    try { fs.rmSync(tmpDownloadDir, { recursive: true, force: true }); } catch {}
    tmpDownloadDir = null;
  }
}

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    cleanupSync();
    process.exit(sig === 'SIGINT' ? 130 : 143);
  });
}

const report = {
  targetEditorUrl: null,
  targetMainGameUrl: null,
  liveMode: Boolean(LIVE_URL_RAW),
  buildMs: 0,
  routeRedirect: null,
  boot: null,
  world1_5: null,
  editing: null,
  physicsStudio: null,
  validator: null,
  libraryAndExport: null,
  shareAndRoundTrip: null,
  preview3dAndPlaytest: null,
  tabletViewport: null,
  shots: {},
  failures,
};

try {
  // 0. Build (unless --url or --no-build)
  if (!LIVE_URL_RAW && !skipBuild) {
    console.log('[Step 0] Running bun run build...');
    const t0 = Date.now();
    const res = spawnSync('bun', ['run', 'build'], { cwd: REPO_ROOT, encoding: 'utf8' });
    buildMs = Date.now() - t0;
    report.buildMs = buildMs;
    if (res.status !== 0) {
      console.error(res.stdout, res.stderr);
      throw new Error(`bun run build failed with exit code ${res.status}`);
    }
    console.log(`  bun run build: PASS (${buildMs}ms)`);
  }

  if (!LIVE_URL_RAW) {
    const editorDist = path.join(REPO_ROOT, 'dist', 'editor', 'index.html');
    assertCheck(failures, fs.existsSync(editorDist), 'dist/editor/index.html missing — run bun run build first');
    browserPort = await getFreePort();
    viteProc = spawn(
      'bunx',
      ['vite', 'preview', '--port', String(browserPort), '--strictPort', '--host', '127.0.0.1'],
      { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] },
    );
  }

  const urls = deriveUrls(LIVE_URL_RAW, browserPort);
  const EDITOR_URL = urls.editorUrl;
  const MAIN_GAME_URL = urls.mainGameUrl;
  report.targetEditorUrl = EDITOR_URL;
  report.targetMainGameUrl = MAIN_GAME_URL;

  await waitForHttp(EDITOR_URL, 25000);

  // 1a. Local Route Redirect Check (/editor -> 302 -> /editor/)
  if (!urls.isLive) {
    console.log('[Step 1a] Checking /editor -> 302 -> /editor/ redirects...');
    const rPlain = await fetch(`http://127.0.0.1:${browserPort}/editor`, { redirect: 'manual' });
    const rQuery = await fetch(`http://127.0.0.1:${browserPort}/editor?level=foo`, { redirect: 'manual' });
    const locPlain = rPlain.headers.get('location');
    const locQuery = rQuery.headers.get('location');
    report.routeRedirect = {
      plainStatus: rPlain.status,
      plainLocation: locPlain,
      queryStatus: rQuery.status,
      queryLocation: locQuery,
    };
    assertCheck(
      failures,
      rPlain.status === 302 && locPlain === '/editor/',
      `Expected GET /editor -> 302 Location: /editor/, got ${rPlain.status} ${JSON.stringify(locPlain)}`,
    );
    assertCheck(
      failures,
      rQuery.status === 302 && locQuery === '/editor/?level=foo',
      `Expected GET /editor?level=foo -> 302 Location: /editor/?level=foo, got ${rQuery.status} ${JSON.stringify(locQuery)}`,
    );
  }

  // Launch headless Chromium
  cdpPort = await getFreePort();
  chromeProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-editor-e2e-'));
  tmpDownloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smw-editor-dl-'));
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
    '--enable-precise-memory-info',
    '--window-size=1440,900',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${chromeProfile}`,
    'about:blank',
  ];
  chromeProc = spawn(CHROME, chromeArgs, { stdio: ['ignore', 'pipe', 'pipe'] });

  const targets = await (await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 20000)).json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  mainCdp = await connectCdp(pageTarget.webSocketDebuggerUrl);
  const mainTrackers = createTrackers();
  await setupTrackedTarget(mainCdp, mainTrackers);

  try {
    await mainCdp.send('Browser.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: tmpDownloadDir,
      eventsEnabled: true,
    });
  } catch {
    await mainCdp.send('Page.setDownloadBehavior', {
      behavior: 'allow',
      downloadPath: tmpDownloadDir,
    });
  }
  try {
    await mainCdp.send('Browser.grantPermissions', {
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    });
  } catch {}

  await mainCdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });

  // 1b. Studio Boot & Canvas Check
  console.log(`[Step 1b] Booting Studio at ${EDITOR_URL}...`);
  await mainCdp.send('Page.navigate', { url: EDITOR_URL });
  const bootMs = await waitEditorReady(mainCdp);
  assertCheck(failures, bootMs > 0, 'Studio timed out waiting for window.__EDITOR_READY__');

  await wait3dSettled(mainCdp);
  const bootCheck = await evalJson(
    mainCdp,
    `(() => {
      const canvases = [...document.querySelectorAll('canvas')].map((c) => {
        const r = c.getBoundingClientRect();
        return { className: c.className, w: c.width, h: c.height, rectW: Math.round(r.width), rectH: Math.round(r.height) };
      });
      return {
        ready: window.__EDITOR_READY__ === true,
        apiMethods: Object.keys(window.__EDITOR_API__ || {}),
        canvases,
        stats: window.__EDITOR_API__.getStats(),
      };
    })()`,
  );
  report.boot = { bootMs, ...bootCheck };
  assertCheck(failures, bootCheck?.ready === true, 'window.__EDITOR_READY__ is not true');
  assertCheck(
    failures,
    Array.isArray(bootCheck?.canvases) &&
      bootCheck.canvases.length >= 2 &&
      bootCheck.canvases.every((c) => c.w > 0 && c.h > 0 && c.rectW > 0 && c.rectH > 0),
    `Expected non-zero 2D & 3D canvases, got ${JSON.stringify(bootCheck?.canvases)}`,
  );
  // Verify pre-gesture Escape & Tab keys on Studio never trigger Chrome AudioContext autoplay warnings
  await dispatchKey(mainCdp, 'keyDown', 'Escape', 'Escape');
  await dispatchKey(mainCdp, 'keyUp', 'Escape', 'Escape');
  await dispatchKey(mainCdp, 'keyDown', 'Tab', 'Tab');
  await dispatchKey(mainCdp, 'keyUp', 'Tab', 'Tab');
  await sleep(60);
  assertTrackersClean(failures, 'Boot', mainTrackers);

  // 1c. Studio Mute Toggle UI + __EDITOR_API__.toggleMute() + Autoplay Hygiene
  logStep('[Step 1c] Verifying #btn-studio-mute UI + toggleMute() API...');
  const muteBtnCheck = await evalJson(
    mainCdp,
    `(() => {
      const btn = document.querySelector('#btn-studio-mute');
      return {
        exists: Boolean(btn),
        dataTestId: btn?.getAttribute('data-testid') ?? null,
        initialMuted: window.__EDITOR_API__.getStats().muted,
      };
    })()`,
  );
  assertCheck(failures, muteBtnCheck?.exists === true, '#btn-studio-mute missing from Studio topbar');
  assertCheck(failures, muteBtnCheck?.initialMuted === false, `Expected initial muted=false, got ${muteBtnCheck?.initialMuted}`);

  await clickSelector(mainCdp, '#btn-studio-mute');
  const uiMuteOn = await evalJson(
    mainCdp,
    `({ muted: window.__EDITOR_API__.getStats().muted, hasClass: document.querySelector('#btn-studio-mute')?.classList.contains('is-muted') === true, pressed: document.querySelector('#btn-studio-mute')?.getAttribute('aria-pressed') })`,
  );
  await clickSelector(mainCdp, '#btn-studio-mute');
  const uiMuteOff = await evalJson(
    mainCdp,
    `({ muted: window.__EDITOR_API__.getStats().muted, hasClass: document.querySelector('#btn-studio-mute')?.classList.contains('is-muted') === true, pressed: document.querySelector('#btn-studio-mute')?.getAttribute('aria-pressed') })`,
  );
  const apiToggleSeq = await evalJson(
    mainCdp,
    `[window.__EDITOR_API__.toggleMute(), window.__EDITOR_API__.toggleMute()]`,
  );
  report.wave4Audio = {
    uiToggle: [uiMuteOn, uiMuteOff],
    apiToggle: apiToggleSeq,
    autoplayWarnings: mainTrackers.autoplayWarnings.length,
  };
  assertCheck(
    failures,
    uiMuteOn?.muted === true && uiMuteOn?.hasClass && uiMuteOn?.pressed === 'true' && uiMuteOff?.muted === false && !uiMuteOff?.hasClass && uiMuteOff?.pressed === 'false',
    `#btn-studio-mute UI toggle failed: ${JSON.stringify({ uiMuteOn, uiMuteOff })}`,
  );
  assertCheck(
    failures,
    apiToggleSeq?.[0] === true && apiToggleSeq?.[1] === false,
    `window.__EDITOR_API__.toggleMute() expected [true, false], got ${JSON.stringify(apiToggleSeq)}`,
  );
  assertCheck(
    failures,
    mainTrackers.autoplayWarnings.length === 0,
    `Unexpected AudioContext autoplay warnings after mute toggles: ${JSON.stringify(mainTrackers.autoplayWarnings)}`,
  );

  // 1d. Wave 5 Quick-Start Onboarding Banner visibility & persisted dismissal
  logStep('[Step 1d] Verifying Quick-Start Onboarding banner visibility & persisted dismissal...');
  const onboardBefore = await evalJson(
    mainCdp,
    `(() => {
      const el = document.querySelector('[data-testid="onboarding-banner"]');
      const r = el?.getBoundingClientRect();
      return {
        exists: Boolean(el),
        visible: Boolean(el && !el.classList.contains('hidden') && r && r.width > 100 && r.height > 20),
        storageBefore: localStorage.getItem('smw_editor_onboard_dismissed_v1'),
      };
    })()`,
  );
  assertCheck(
    failures,
    onboardBefore?.exists && onboardBefore.visible && onboardBefore.storageBefore === null,
    `Expected visible onboarding banner on fresh boot: ${JSON.stringify(onboardBefore)}`,
  );
  await clickSelector(mainCdp, '[data-testid="onboard-dismiss"]');
  const onboardAfter = await evalJson(
    mainCdp,
    `(() => {
      const el = document.querySelector('[data-testid="onboarding-banner"]');
      return {
        hidden: Boolean(el?.classList.contains('hidden')),
        storageAfter: localStorage.getItem('smw_editor_onboard_dismissed_v1'),
      };
    })()`,
  );
  report.wave5Onboarding = { before: onboardBefore, after: onboardAfter };
  assertCheck(
    failures,
    onboardAfter?.hidden === true && onboardAfter.storageAfter === '1',
    `Onboarding dismiss failed to hide banner or persist localStorage: ${JSON.stringify(onboardAfter)}`,
  );

  // 2. Templates & World 1 Loading (1-5 Sunpetal Grand Gauntlet)
  logStep('[Step 2] Loading World 1 Phase 1-5 (Sunpetal Grand Gauntlet)...');
  const rebuildBefore15 = await evalJson(mainCdp, 'window.__EDITOR_API__.get3dStats().rebuildCount');
  await clickSelector(mainCdp, '[data-testid="btn-templates"]');
  await clickSelector(mainCdp, '[data-testid="lib-tab-world1"]');
  await clickSelector(mainCdp, '[data-testid="tpl-load-1-5"]');
  await clickSelector(mainCdp, '[data-testid="btn-fit-course"]');
  await wait3dSettled(mainCdp, rebuildBefore15 + 1);
  // Allow 3D preview camera lerp to arrive near world midpoint (2000px) for a rich Act 2/3 diorama framing
  await waitForCondition(
    mainCdp,
    'window.__EDITOR_API__.get3dStats().cameraX >= 1400',
    IS_SOFTWARE_GL ? 60000 : 6000,
    200,
  );

  const w15 = await evalJson(
    mainCdp,
    `(() => {
      const lvl = window.__EDITOR_API__.getLevel();
      const s = window.__EDITOR_API__.getStats();
      return {
        id: lvl.id,
        name: lvl.name,
        phaseCode: lvl.phaseCode,
        lightingPreset: lvl.defaultLighting,
        bridges: (lvl.bridges || []).length,
        rails: (lvl.rails || []).length,
        coins: (lvl.coins || []).length,
        statsName: s.levelName,
      };
    })()`,
  );
  report.world1_5 = w15;
  assertCheck(failures, w15?.phaseCode === '1-5', `Expected phaseCode '1-5', got ${JSON.stringify(w15?.phaseCode)}`);
  assertCheck(
    failures,
    typeof w15?.name === 'string' && w15.name.includes('Sunpetal Grand Gauntlet'),
    `Expected Sunpetal Grand Gauntlet, got ${JSON.stringify(w15?.name)}`,
  );
  assertCheck(failures, w15?.bridges >= 3, `Expected bridges >= 3 on 1-5, got ${w15?.bridges}`);
  assertCheck(failures, w15?.rails >= 3, `Expected rails >= 3 on 1-5, got ${w15?.rails}`);
  assertCheck(failures, w15?.coins >= 40, `Expected coins >= 40 on 1-5, got ${w15?.coins}`);
  await captureShot(mainCdp, SCREENSHOT_DIR, '01_split_world1_5.png', report.shots);

  // 2b. Wave 5 One-Click Full Course Recipe, Kishotenketsu Act Composer, Entity Outline & Ctrl+K Search
  logStep('[Step 2b] Testing Wave 5 Course Recipe, Kishotenketsu Composer, Entity Outline & Ctrl+K search...');
  await clickSelector(mainCdp, '[data-testid="left-tab-prefabs"]');
  await waitForCondition(
    mainCdp,
    `Boolean(document.querySelector('[data-testid="btn-recipe-classic_6"]') && document.querySelector('[data-testid="btn-append-seg-timber_saw_mill"]'))`,
    5000,
    50,
  );
  const rebuildBeforeRecipe = await evalJson(mainCdp, 'window.__EDITOR_API__.get3dStats().rebuildCount');
  await clickSelector(mainCdp, '[data-testid="btn-recipe-classic_6"]');
  await wait3dSettled(mainCdp, rebuildBeforeRecipe + 1);
  const recipeState = await evalJson(
    mainCdp,
    `(() => ({
      lvl: { screen_count: window.__EDITOR_API__.getLevel().screen_count, name: window.__EDITOR_API__.getLevel().name },
      validation: window.__EDITOR_API__.runValidation(),
      recipeCards: document.querySelectorAll('[data-testid^="recipe-"]').length,
      composerCards: document.querySelectorAll('[data-testid^="composer-seg-"]').length,
    }))()`,
  );
  assertCheck(
    failures,
    recipeState?.lvl?.screen_count === 6 && (recipeState?.validation?.issues?.length ?? 99) === 0,
    `generateCourse('classic_6') failed: ${JSON.stringify(recipeState)}`,
  );
  assertCheck(
    failures,
    recipeState?.recipeCards === 3 && recipeState?.composerCards === 6,
    `Expected 3 recipe cards and 6 composer act cards, got ${JSON.stringify(recipeState)}`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '02c_prefabs_composer.png', report.shots);

  const appendRes = await evalJson(mainCdp, `window.__EDITOR_API__.appendSegment('timber_saw_mill')`);
  const postAppendState = await evalJson(
    mainCdp,
    `(() => {
      const lvl = window.__EDITOR_API__.getLevel();
      return {
        screenCount: lvl.screen_count,
        floorGaps: (lvl.floor_gaps || []).length,
        saws: (lvl.circular_saws || []).length,
        validation: window.__EDITOR_API__.runValidation(),
      };
    })()`,
  );
  assertCheck(
    failures,
    postAppendState?.screenCount >= 8 && postAppendState?.floorGaps <= 8 && (postAppendState?.validation?.issues?.length ?? 99) === 0,
    `appendSegment('timber_saw_mill') failed validation or screen/gap bounds: ${JSON.stringify(postAppendState)}`,
  );
  const undoAppendOk = await evalJson(mainCdp, 'window.__EDITOR_API__.undo()');
  const screensAfterAppendUndo = await evalJson(mainCdp, 'window.__EDITOR_API__.getLevel().screen_count');
  const redoAppendOk = await evalJson(mainCdp, 'window.__EDITOR_API__.redo()');
  const screensAfterAppendRedo = await evalJson(mainCdp, 'window.__EDITOR_API__.getLevel().screen_count');
  assertCheck(
    failures,
    undoAppendOk && screensAfterAppendUndo === 6 && redoAppendOk && screensAfterAppendRedo >= 8,
    `Undo/redo on appendSegment failed (${screensAfterAppendUndo} -> ${screensAfterAppendRedo})`,
  );

  // Entity Outline filter & focus + Ctrl+K live entity search
  await clickSelector(mainCdp, '[data-testid="left-tab-outline"]');
  await waitForCondition(mainCdp, `Boolean(document.querySelector('[data-testid="outline-search-input"]'))`, 5000, 50);
  await setInputValue(mainCdp, '[data-testid="outline-search-input"]', 'bridge');
  await sleep(60);
  const outlineCheck = await evalJson(
    mainCdp,
    `(() => ({
      badge: document.querySelector('[data-testid="outline-count-badge"]')?.textContent?.trim() || '',
      renderedBridges: document.querySelectorAll('[data-testid^="outline-item-bridge-"]').length,
      apiBridges: window.__EDITOR_API__.searchEntities('bridge').length,
    }))()`,
  );
  assertCheck(
    failures,
    outlineCheck?.renderedBridges >= 1 && outlineCheck.apiBridges === outlineCheck.renderedBridges,
    `Outline filter for "bridge" mismatch: ${JSON.stringify(outlineCheck)}`,
  );
  await clickSelector(mainCdp, '[data-testid="outline-item-bridge-0"]');
  await sleep(80);
  const outlineSelectedKind = await evalJson(mainCdp, `window.__EDITOR_API__.getStats().selectionCount`);
  assertCheck(failures, outlineSelectedKind === 1, `Clicking Outline item did not select entity (selectionCount=${outlineSelectedKind})`);
  await captureShot(mainCdp, SCREENSHOT_DIR, '02b_outline_tab.png', report.shots);

  await clickSelector(mainCdp, '[data-testid="btn-open-palette"]');
  await waitForCondition(mainCdp, `Boolean(document.querySelector('[data-testid="palette-search-input"]'))`, 5000, 50);
  await setInputValue(mainCdp, '[data-testid="palette-search-input"]', 'saw');
  await sleep(60);
  const paletteCheck = await evalJson(
    mainCdp,
    `(() => {
      const items = [...document.querySelectorAll('[data-testid^="palette-item-"]')].map((el) => ({
        group: el.querySelector('.smw-pal-grp')?.textContent?.trim() || '',
        label: el.querySelector('.smw-pal-lbl')?.textContent?.trim() || '',
        hint: el.querySelector('.smw-pal-hint')?.textContent?.trim() || '',
      }));
      return {
        total: items.length,
        hasLiveSawEntity: items.some((i) => /^S\\d+$/.test(i.group) && /saw/i.test(i.label) && /^\\(\\d+,\\s*\\d+\\)$/.test(i.hint)),
      };
    })()`,
  );
  assertCheck(
    failures,
    paletteCheck?.hasLiveSawEntity === true,
    `Ctrl+K palette search "saw" missing live course entity match: ${JSON.stringify(paletteCheck)}`,
  );
  await clickSelector(mainCdp, '[data-testid="modal-close"]');
  await clickSelector(mainCdp, '[data-testid="left-tab-assets"]');

  report.wave5ComposerAndOutline = {
    recipeScreenCount: recipeState?.lvl?.screen_count ?? 0,
    appendStartX: appendRes?.startX ?? 0,
    appendEndX: appendRes?.endX ?? 0,
    postAppendScreens: postAppendState?.screenCount ?? 0,
    postAppendGaps: postAppendState?.floorGaps ?? 0,
    outlineBridges: outlineCheck?.renderedBridges ?? 0,
    paletteLiveEntityMatch: paletteCheck?.hasLiveSawEntity ?? false,
  };

  // 3. Full Editing, Handles, Prefabs, Arcs & 2D Live Sim
  logStep('[Step 3] Switching to Blank Meadow, 2D mode...');
  await clickSelector(mainCdp, '[data-testid="btn-templates"]');
  await clickSelector(mainCdp, '[data-testid="lib-tab-starters"]');
  await clickSelector(mainCdp, '[data-testid="tpl-load-blank_meadow"]');
  await clickSelector(mainCdp, '[data-testid="view-mode-2d"]');
  await sleep(120);

  logStep('  [Step 3a] Adding platform_terrace & dragging resize_e handle...');
  // Place platform_terrace, resize via real 2D canvas handle drag, and verify undo/redo
  await evalJson(mainCdp, `window.__EDITOR_API__.addEntity('platform_terrace', 400, 220)`);
  await clickSelector(mainCdp, '[data-testid="btn-fit-course"]');
  await clickSelector(mainCdp, '[data-testid="insp-focus"]');
  await sleep(80);

  // At focusEntity after fitCourse, _zoom=1.25 and cam=(472, 228); resize_e handle at (544, 228) -> +90px screen X
  const dragCoords = await evalJson(
    mainCdp,
    `(() => {
      const c = document.querySelector('[data-testid="canvas2d-host"] canvas');
      const r = c.getBoundingClientRect();
      return {
        x0: r.left + r.width * 0.5 + (544 - 472) * 1.25,
        y0: r.top + r.height * 0.5,
      };
    })()`,
  );
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragCoords.x0, y: dragCoords.y0, button: 'none' });
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: dragCoords.x0, y: dragCoords.y0, button: 'left', clickCount: 1 });
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: dragCoords.x0 + 60, y: dragCoords.y0, button: 'left' });
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: dragCoords.x0 + 60, y: dragCoords.y0, button: 'left', clickCount: 1 });
  await sleep(80);

  const afterHandleDragWidth = await evalJson(
    mainCdp,
    `window.__EDITOR_API__.getLevel().platforms.find((p) => p.x === 400)?.tile_width ?? null`,
  );
  assertCheck(
    failures,
    afterHandleDragWidth === 4,
    `2D resize_e handle drag expected tile_width=4, got ${afterHandleDragWidth}`,
  );

  logStep('  [Step 3b] Undo/redo + placing remaining 7 entity kinds...');
  // Undo & Redo consistency via API + UI check
  const undoOk = await evalJson(mainCdp, 'window.__EDITOR_API__.undo()');
  const widthAfterUndo = await evalJson(
    mainCdp,
    `window.__EDITOR_API__.getLevel().platforms.find((p) => p.x === 400)?.tile_width ?? null`,
  );
  const redoOk = await evalJson(mainCdp, 'window.__EDITOR_API__.redo()');
  const widthAfterRedo = await evalJson(
    mainCdp,
    `window.__EDITOR_API__.getLevel().platforms.find((p) => p.x === 400)?.tile_width ?? null`,
  );
  assertCheck(failures, undoOk && widthAfterUndo === 3, `Undo resize failed (undoOk=${undoOk}, width=${widthAfterUndo})`);
  assertCheck(failures, redoOk && widthAfterRedo === 4, `Redo resize failed (redoOk=${redoOk}, width=${widthAfterRedo})`);

  // Place remaining 7 required entity kinds & modify parameters via Inspector
  await evalJson(mainCdp, `window.__EDITOR_API__.addEntity('bridge', 640, 172)`);
  await setInputValue(mainCdp, '[data-testid="insp-field-brick_count"]', 7);

  await evalJson(mainCdp, `window.__EDITOR_API__.addEntity('rail', 800, 144, { w: 8, h: 1, layout: 'HORIZ', end_cap: 1 })`);
  await evalJson(
    mainCdp,
    `window.__EDITOR_API__.addEntity('float_platform', 816, 136, { mode: 'RAIL', rail_index: 0, t_offset: 1.0, speed: 2.4 })`,
  );

  await evalJson(mainCdp, `window.__EDITOR_API__.addEntity('spider', 448, 204, { patrol_x0: 408, patrol_x1: 576 })`);
  await setInputValue(mainCdp, '[data-testid="insp-field-vx"]', 56);

  await evalJson(
    mainCdp,
    `window.__EDITOR_API__.addEntity('circular_saw', 1200, 220, { patrol_x0: 1144, patrol_x1: 1264, direction: 1 })`,
  );
  await evalJson(mainCdp, `window.__EDITOR_API__.addEntity('wonder_flower', 1328, 216)`);
  await evalJson(mainCdp, `window.__EDITOR_API__.addEntity('last_star', 2224, 128)`);

  logStep('  [Step 3c] Stamping prefab + coin arc + floor gaps + tall terrace + 2D sim...');
  // Stamp Prefab + Parabolic Coin Arc (elevated cleanly above bridge deck)
  const prefabRefs = await evalJson(mainCdp, `window.__EDITOR_API__.stampPrefab('twin_pier_bridge', 1488, 252)`);
  const arcRefs = await evalJson(mainCdp, `window.__EDITOR_API__.stampCoinArc(648, 140, 744, 140, 7, 48)`);

  // Add a 3-tile waterfall chasm under Bridge [640..736] (96px = 2.0t) and a tall terrace (h=80px > 66px)
  // so 2D canvas draws Walk/Sprint/Roll/Wall jump envelopes, Gap Clearance Caliper & Telemetry HUD
  await evalJson(
    mainCdp,
    `(() => {
      window.__EDITOR_API__.addEntity('floor_gap', 640, 252);
      window.__EDITOR_API__.addEntity('floor_gap', 672, 252);
      window.__EDITOR_API__.addEntity('floor_gap', 704, 252);
      window.__EDITOR_API__.addEntity('vine', 944, 172, { tile_count: 3 });
      window.__EDITOR_API__.addEntity('platform_terrace', 960, 172, { tile_width: 2, tile_height: 2 });
      return true;
    })()`,
  );

  // Enable 2D Live Sim & frame tall terrace + gap chasm + envelopes cleanly
  await clickSelector(mainCdp, '[data-testid="btn-motion-sim"]');
  const motionActive = await evalJson(
    mainCdp,
    `document.querySelector('[data-testid="btn-motion-sim"]')?.classList.contains('active') === true`,
  );
  assertCheck(failures, motionActive, '2D Live Sim toggle did not activate');

  // Focus selected tall terrace (_zoom=1.25, cam=(1008, 212)), zoom out 1 step (_zoom=1.05), hover gap (688, 266)
  await clickSelector(mainCdp, '[data-testid="btn-fit-course"]');
  await clickSelector(mainCdp, '[data-testid="insp-focus"]');
  await clickSelector(mainCdp, '[data-testid="btn-zoom-out"]');
  await sleep(100);
  const hoverGapPt = await evalJson(
    mainCdp,
    `(() => {
      const c = document.querySelector('[data-testid="canvas2d-host"] canvas');
      const r = c.getBoundingClientRect();
      return {
        x: r.left + r.width * 0.5 + (688 - 1008) * 1.05,
        y: r.top + r.height * 0.5 + (266 - 212) * 1.05,
      };
    })()`,
  );
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hoverGapPt.x, y: hoverGapPt.y, button: 'none' });
  await sleep(350);
  logStep('  [Step 3d] Capturing 02_blueprint_2d_arcs.png...');
  await captureShot(mainCdp, SCREENSHOT_DIR, '02_blueprint_2d_arcs.png', report.shots);
  // Pause continuous 2D Motion Sim loop before opening blur modals under SwiftShader
  await clickSelector(mainCdp, '[data-testid="btn-motion-sim"]');

  const editState = await evalJson(
    mainCdp,
    `(() => {
      const lvl = window.__EDITOR_API__.getLevel();
      return {
        platforms: lvl.platforms.length,
        bridges: lvl.bridges.length,
        rails: lvl.rails.length,
        float_platforms: lvl.float_platforms.length,
        spiders: lvl.spiders.length,
        circular_saws: lvl.circular_saws.length,
        coins: lvl.coins.length,
        wonder_flower: lvl.wonder_flower,
        last_star: lvl.last_star,
        editedTerraceWidth: lvl.platforms.find((p) => p.x === 400)?.tile_width ?? null,
        editedBridgeBricks: lvl.bridges.find((b) => b.x === 640)?.brick_count ?? null,
        editedSpiderVx: lvl.spiders[0]?.vx ?? null,
      };
    })()`,
  );
  report.editing = {
    afterHandleDragWidth,
    widthAfterUndo,
    widthAfterRedo,
    prefabCount: prefabRefs?.length ?? 0,
    arcCount: arcRefs?.length ?? 0,
    motionActive,
    ...editState,
  };
  assertCheck(failures, editState?.editedBridgeBricks === 7, `Bridge brick_count edit failed: ${editState?.editedBridgeBricks}`);
  assertCheck(failures, editState?.editedSpiderVx === 56, `Spider vx edit failed: ${editState?.editedSpiderVx}`);
  assertCheck(failures, (prefabRefs?.length ?? 0) >= 6, `stampPrefab returned too few refs: ${prefabRefs?.length}`);
  assertCheck(failures, (arcRefs?.length ?? 0) === 7, `stampCoinArc expected 7 coins, got ${arcRefs?.length}`);
  assertCheck(failures, editState?.rails >= 1 && editState?.float_platforms >= 1, 'Missing placed rail or float_platform');
  assertCheck(failures, editState?.circular_saws >= 1, 'Missing placed circular_saw');
  assertCheck(
    failures,
    editState?.wonder_flower?.x === 1328 && editState?.last_star?.x === 2224,
    `Missing placed wonder_flower or last_star: ${JSON.stringify({ wf: editState?.wonder_flower, ls: editState?.last_star })}`,
  );

  // 4. Course Rules (Lighting & Name) + Physics Studio (Preset + All 11 Sliders)
  console.log('[Step 4] Testing Lighting mood, Physics Studio preset & all 11 physics sliders...');
  // Clear selection so Inspector switches to Course Studio
  await dispatchKey(mainCdp, 'keyDown', 'Escape', 'Escape');
  await dispatchKey(mainCdp, 'keyUp', 'Escape', 'Escape');
  await waitForCondition(
    mainCdp,
    `Boolean(document.querySelector('[data-testid="mood-card-twilight_dusk"]'))`,
    5000,
    50,
  );

  await clickSelector(mainCdp, '[data-testid="mood-card-twilight_dusk"]');
  await setInputValue(mainCdp, '[data-testid="input-level-name"]', 'E2E Twilight Reef');
  console.log('  [Step 4a] Mood + name set; opening Physics & Camera tab...');

  await clickSelector(mainCdp, '[data-testid="insp-tab-physics"]');
  await clickSelector(mainCdp, '[data-testid="physics-preset-tight_kaizo"]');
  const presetCheck = await evalJson(mainCdp, 'window.__EDITOR_API__.getLevel().physics');
  assertCheck(
    failures,
    presetCheck?.walk_max_speed === 215 && presetCheck?.run_max_speed === 268,
    `Physics preset tight_kaizo failed: ${JSON.stringify(presetCheck)}`,
  );

  for (const [key, val] of EXPECTED_PHYSICS_FIELDS) {
    await setInputValue(mainCdp, `[data-testid="physics-slider-${key}"]`, val);
  }
  console.log('  [Step 4b] All 11 physics sliders updated; capturing 03_physics_studio.png...');
  const physicsAfter = await evalJson(mainCdp, 'window.__EDITOR_API__.getLevel().physics');
  const lightingAfter = await evalJson(mainCdp, 'window.__EDITOR_API__.getLevel().defaultLighting');
  const nameAfter = await evalJson(mainCdp, 'window.__EDITOR_API__.getLevel().name');
  report.physicsStudio = {
    lightingPreset: lightingAfter,
    courseName: nameAfter,
    physics: physicsAfter,
  };
  assertCheck(failures, lightingAfter === 'twilight_dusk', `Expected defaultLighting twilight_dusk, got ${lightingAfter}`);
  assertCheck(failures, nameAfter === 'E2E Twilight Reef', `Expected name "E2E Twilight Reef", got ${nameAfter}`);
  for (const [key, val] of EXPECTED_PHYSICS_FIELDS) {
    assertCheck(
      failures,
      Math.abs(Number(physicsAfter?.[key]) - val) < 1e-4,
      `Physics field ${key} expected ${val}, got ${physicsAfter?.[key]}`,
    );
  }
  await captureShot(mainCdp, SCREENSHOT_DIR, '03_physics_studio.png', report.shots);

  // 5. Live Validator Drawer + Auto-Resolve + Wave 4 Balance Report & Smart Co-Designer Assists
  logStep('[Step 5] Triggering Live Validator overlap bugs, Balance Report & Wave 4 Smart Co-Designer assists...');
  const preSmartCounts = await evalJson(
    mainCdp,
    `(() => {
      window.__EDITOR_API__.addEntity('bouncepad_small', 420, 252);
      window.__EDITOR_API__.addEntity('coin', 204, 120);
      window.__EDITOR_API__.addEntity('rail', 1800, 176, { w: 4, h: 1 });
      const lvl = window.__EDITOR_API__.getLevel();
      return { rails: lvl.rails.length, coins: lvl.coins.length };
    })()`,
  );
  // Select terrace [400..592] at (560, 236) via real canvas click so Coin Arc on Selection can run against it
  await clickSelector(mainCdp, '[data-testid="btn-fit-course"]');
  const selectTerracePt = await evalJson(
    mainCdp,
    `(() => {
      const c = document.querySelector('[data-testid="canvas2d-host"] canvas');
      const r = c.getBoundingClientRect();
      const worldW = 2400;
      const z = Math.min((r.width - 48) / worldW, (r.height - 48) / 364);
      return {
        x: r.left + r.width * 0.5 + (580 - worldW * 0.5) * z,
        y: r.top + r.height * 0.5 + (238 - 150) * z,
      };
    })()`,
  );
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: selectTerracePt.x, y: selectTerracePt.y, button: 'none' });
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: selectTerracePt.x, y: selectTerracePt.y, button: 'left', clickCount: 1 });
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: selectTerracePt.x, y: selectTerracePt.y, button: 'left', clickCount: 1 });
  const inspCoinArcFound = await waitForCondition(
    mainCdp,
    `Boolean(document.querySelector('[data-testid="insp-coin-arc"]'))`,
    5000,
    50,
  );
  assertCheck(failures, Boolean(inspCoinArcFound), 'Failed to select Meadow Terrace [400..592] via 2D canvas click');

  const valBefore = await evalJson(mainCdp, 'window.__EDITOR_API__.runValidation()');
  assertCheck(
    failures,
    Array.isArray(valBefore?.issues) && valBefore.issues.length >= 2,
    `Expected validator to report >= 2 overlap issues, got ${JSON.stringify(valBefore?.issues)}`,
  );

  await clickSelector(mainCdp, '[data-testid="btn-validator"]');
  await waitForCondition(mainCdp, `Boolean(document.querySelector('[data-testid="modal-validator"]'))`, 5000, 50);
  const balanceUiCheck = await evalJson(
    mainCdp,
    `(() => {
      const sec = document.querySelector('[data-testid="balance-report-section"]');
      const items = [...document.querySelectorAll('[data-testid^="balance-item-"]')].map((el) => el.textContent?.trim() || '');
      const pruneBtn = document.querySelector('[data-testid="btn-prune-unused-rails"]');
      const coinArcBtn = document.querySelector('[data-testid="btn-coin-arc-selection"]');
      return {
        hasSection: Boolean(sec),
        heading: sec?.querySelector('h3')?.textContent?.trim() ?? null,
        itemCount: items.length,
        hasPruneBtn: Boolean(pruneBtn) && pruneBtn.textContent?.includes('Clean Unused Rails'),
        hasCoinArcBtn: Boolean(coinArcBtn) && coinArcBtn.textContent?.includes('Coin Arc on Selection'),
      };
    })()`,
  );
  assertCheck(
    failures,
    balanceUiCheck?.hasSection && balanceUiCheck.itemCount >= 4 && balanceUiCheck.hasPruneBtn && balanceUiCheck.hasCoinArcBtn,
    `Wave 4 Balance Report / Smart Assist buttons missing in Validator modal: ${JSON.stringify(balanceUiCheck)}`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '08_validator_drawer.png', report.shots);

  await clickSelector(mainCdp, '[data-testid="btn-auto-resolve"]');
  await sleep(100);
  const valAfter = await evalJson(mainCdp, 'window.__EDITOR_API__.runValidation()');

  await clickSelector(mainCdp, '[data-testid="btn-prune-unused-rails"]');
  await sleep(100);
  const railsAfterPrune = await evalJson(mainCdp, 'window.__EDITOR_API__.getLevel().rails.length');

  await clickSelector(mainCdp, '[data-testid="btn-coin-arc-selection"]');
  await sleep(100);
  const postSmartCounts = await evalJson(
    mainCdp,
    `(() => {
      const lvl = window.__EDITOR_API__.getLevel();
      return { coins: lvl.coins.length, validation: window.__EDITOR_API__.runValidation() };
    })()`,
  );

  report.validator = {
    beforeCount: valBefore?.issues?.length ?? 0,
    beforeMessages: (valBefore?.issues || []).map((i) => i.message),
    afterCount: postSmartCounts?.validation?.issues?.length ?? 0,
    afterMessages: (postSmartCounts?.validation?.issues || []).map((i) => i.message),
    balanceReport: balanceUiCheck,
    railsBeforePrune: preSmartCounts?.rails ?? 0,
    railsAfterPrune,
    coinsBeforeArcAssist: preSmartCounts?.coins ?? 0,
    coinsAfterArcAssist: postSmartCounts?.coins ?? 0,
  };
  assertCheck(
    failures,
    (valAfter?.issues?.length ?? 999) < (valBefore?.issues?.length ?? 0),
    `Auto-Resolve did not reduce issues (${valBefore?.issues?.length} -> ${valAfter?.issues?.length})`,
  );
  assertCheck(
    failures,
    (valAfter?.issues?.length ?? 999) === 0,
    `Expected 0 remaining issues after Auto-Resolve, got ${JSON.stringify(valAfter?.issues)}`,
  );
  assertCheck(
    failures,
    preSmartCounts.rails === 2 && railsAfterPrune === 1,
    `pruneUnusedRails() failed to remove orphan rail (${preSmartCounts.rails} -> ${railsAfterPrune})`,
  );
  assertCheck(
    failures,
    (postSmartCounts?.coins ?? 0) >= (preSmartCounts?.coins ?? 0) + 5,
    `Coin Arc on Selection did not add expected coins (${preSmartCounts?.coins} -> ${postSmartCounts?.coins})`,
  );
  assertCheck(
    failures,
    (postSmartCounts?.validation?.issues?.length ?? 999) === 0,
    `Validator issues introduced by Smart Assists: ${JSON.stringify(postSmartCounts?.validation?.issues)}`,
  );
  await clickSelector(mainCdp, '[data-testid="modal-close"]');

  // 6. Library Save/Load + JSON & TypeScript Export Validation
  logStep('[Step 6] Saving to Library, checking card/thumbnail, and validating JSON + TypeScript exports...');
  await clickSelector(mainCdp, '[data-testid="btn-save-stage"]');
  await sleep(120);
  await clickSelector(mainCdp, '[data-testid="btn-library"]');
  await waitForCondition(mainCdp, `Boolean(document.querySelector('[data-testid="modal-library"]'))`, 5000, 50);

  const libraryCardCheck = await evalJson(
    mainCdp,
    `(() => {
      const cards = [...document.querySelectorAll('[data-testid^="saved-stage-"]')];
      const match = cards.find((c) => c.textContent?.includes('E2E Twilight Reef'));
      if (!match) return { found: false, cardCount: cards.length };
      const img = match.querySelector('.smw-stage-thumb img');
      return {
        found: true,
        cardCount: cards.length,
        hasThumbImg: Boolean(img),
        thumbPrefixOk: Boolean(img?.src?.startsWith('data:image/png')),
        thumbLoaded: Boolean(img && img.complete && img.naturalWidth > 0 && img.naturalHeight > 0),
        naturalW: img?.naturalWidth ?? 0,
        naturalH: img?.naturalHeight ?? 0,
      };
    })()`,
  );
  assertCheck(failures, libraryCardCheck?.found, 'Saved card "E2E Twilight Reef" missing from Library modal');
  assertCheck(
    failures,
    libraryCardCheck?.hasThumbImg && libraryCardCheck?.thumbPrefixOk && libraryCardCheck?.thumbLoaded,
    `Library card thumbnail invalid: ${JSON.stringify(libraryCardCheck)}`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '07_library_modal.png', report.shots);

  // 6b. Wave 5 Course Packs Tab inside Library Modal -> Build, Save & Copy Pack Play URL
  logStep('[Step 6b] Building, saving & copying Course Pack URL in Library -> Course Packs tab...');
  await clickSelector(mainCdp, '[data-testid="lib-tab-packs"]');
  await waitForCondition(mainCdp, `Boolean(document.querySelector('[data-testid="pack-builder-card"]'))`, 5000, 50);
  await setInputValue(mainCdp, '[data-testid="pack-name-input"]', 'E2E Pack Odyssey');
  await clickSelector(mainCdp, '[data-testid="btn-pack-quick-3"]');
  await waitForCondition(
    mainCdp,
    `document.querySelectorAll('[data-testid^="pack-draft-stage-"]').length === 3`,
    5000,
    50,
  );
  await clickSelector(mainCdp, '[data-testid="btn-pack-save"]');
  await waitForCondition(
    mainCdp,
    `[...document.querySelectorAll('[data-testid^="saved-pack-"]')].some((el) => el.textContent?.includes('E2E Pack Odyssey'))`,
    5000,
    50,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '07b_course_packs_tab.png', report.shots);

  await installClipboardSpy(mainCdp);
  await clickSelector(mainCdp, '[data-testid="btn-pack-copy-url"]');
  const copiedPackUrl = await waitForCondition(
    mainCdp,
    `window.__E2E_LAST_CLIPBOARD__ && window.__E2E_LAST_CLIPBOARD__.includes('?pack=') ? window.__E2E_LAST_CLIPBOARD__ : null`,
    5000,
    50,
  );
  const apiPackUrl = await evalJson(mainCdp, `window.__EDITOR_API__.buildPackShareUrl('E2E Api Pack')`);
  assertCheck(
    failures,
    typeof copiedPackUrl === 'string' && copiedPackUrl.startsWith(MAIN_GAME_URL) && copiedPackUrl.includes('?pack=smwp1'),
    `Course Pack copied Play URL invalid (expected ${MAIN_GAME_URL}?pack=smwp1...): ${copiedPackUrl}`,
  );
  assertCheck(
    failures,
    typeof apiPackUrl === 'string' && apiPackUrl.startsWith(MAIN_GAME_URL) && apiPackUrl.includes('?pack=smwp1'),
    `__EDITOR_API__.buildPackShareUrl() returned invalid URL: ${apiPackUrl}`,
  );

  await clickSelector(mainCdp, '[data-testid="modal-close"]');

  // Open Share Modal -> test Download .json, Copy TypeScript, Share Links & QR SVG
  logStep('[Step 7] Testing JSON/TypeScript exports, QR Share modal & bidirectional live URL round-trips...');
  await clickSelector(mainCdp, '[data-testid="btn-share-stage"]');
  await waitForCondition(
    mainCdp,
    `(() => {
      const p = document.querySelector('[data-testid="share-play-url"]')?.value || '';
      const e = document.querySelector('[data-testid="share-editor-url"]')?.value || '';
      return /^https?:\\/\\//i.test(p) && p.includes('level=') && /^https?:\\/\\//i.test(e) && e.includes('level=');
    })()`,
    10000,
    80,
  );

  // Trigger Download .json and read downloaded file
  await clickSelector(mainCdp, '[data-testid="btn-download-json"]');
  let jsonFilePath = null;
  const dlDeadline = Date.now() + 8000;
  while (Date.now() < dlDeadline) {
    const files = fs.readdirSync(tmpDownloadDir).filter((f) => f.endsWith('.json'));
    if (files.length > 0) {
      jsonFilePath = path.join(tmpDownloadDir, files[0]);
      break;
    }
    await sleep(100);
  }
  let exportedJsonValid = false;
  let exportedJsonBytes = 0;
  if (jsonFilePath) {
    const rawJson = fs.readFileSync(jsonFilePath, 'utf8');
    exportedJsonBytes = Buffer.byteLength(rawJson, 'utf8');
    const parsed = JSON.parse(rawJson);
    exportedJsonValid =
      parsed?.name === 'E2E Twilight Reef' &&
      parsed?.defaultLighting === 'twilight_dusk' &&
      Array.isArray(parsed?.platforms) &&
      Array.isArray(parsed?.bridges) &&
      Array.isArray(parsed?.rails) &&
      Array.isArray(parsed?.float_platforms) &&
      Array.isArray(parsed?.spiders) &&
      Array.isArray(parsed?.circular_saws) &&
      Array.isArray(parsed?.coins) &&
      Boolean(parsed?.wonder_flower) &&
      Boolean(parsed?.last_star) &&
      EXPECTED_PHYSICS_FIELDS.every(([k, v]) => Math.abs(Number(parsed?.physics?.[k]) - v) < 1e-4);
  }
  assertCheck(failures, Boolean(jsonFilePath) && exportedJsonValid, `Downloaded JSON missing or schema invalid (${jsonFilePath})`);

  // Trigger Copy TypeScript and capture exact copied text (via Clipboard.prototype + textarea fallback spy)
  await installClipboardSpy(mainCdp);
  await clickSelector(mainCdp, '[data-testid="btn-copy-typescript"]');
  const copiedTs = await waitForCondition(
    mainCdp,
    `window.__E2E_LAST_CLIPBOARD__ && window.__E2E_LAST_CLIPBOARD__.length > 0 ? window.__E2E_LAST_CLIPBOARD__ : null`,
    5000,
    50,
  );
  const tsValid =
    typeof copiedTs === 'string' &&
    copiedTs.includes("import type { LevelData } from './types';") &&
    /export const [A-Z0-9_]+: LevelData = \{/.test(copiedTs) &&
    copiedTs.includes('E2E Twilight Reef') &&
    copiedTs.includes("'twilight_dusk'") &&
    /export default [A-Z0-9_]+;/.test(copiedTs);
  assertCheck(
    failures,
    tsValid,
    `Copied TypeScript export invalid or unreadable from clipboard (len=${copiedTs?.length ?? 0})`,
  );

  report.libraryAndExport = {
    libraryCard: libraryCardCheck,
    exportedJsonBytes,
    exportedJsonValid,
    exportedTsLength: copiedTs?.length ?? 0,
    exportedTsValid: tsValid,
  };

  // Validate Share Modal fields & QR SVG
  const shareModalData = await evalJson(
    mainCdp,
    `(() => {
      const playUrl = document.querySelector('[data-testid="share-play-url"]')?.value || '';
      const editorUrl = document.querySelector('[data-testid="share-editor-url"]')?.value || '';
      const shareCode = document.querySelector('[data-testid="share-code-output"]')?.value || '';
      const svg = document.querySelector('[data-testid="qr-box"] svg');
      const svgRect = svg ? svg.getBoundingClientRect() : null;
      const qrShapes = svg ? svg.querySelectorAll('rect, path').length : 0;
      return {
        playUrl,
        editorUrl,
        shareCode,
        hasQrSvg: Boolean(svg),
        qrWidth: svgRect ? Math.round(svgRect.width) : 0,
        qrHeight: svgRect ? Math.round(svgRect.height) : 0,
        qrShapes,
      };
    })()`,
  );
  assertCheck(
    failures,
    shareModalData?.playUrl?.startsWith(MAIN_GAME_URL) && shareModalData.playUrl.includes('?level='),
    `Play URL mismatch (expected prefix ${MAIN_GAME_URL}): ${shareModalData?.playUrl}`,
  );
  assertCheck(
    failures,
    shareModalData?.editorUrl?.startsWith(EDITOR_URL) && shareModalData.editorUrl.includes('?level='),
    `Studio URL mismatch (expected prefix ${EDITOR_URL}): ${shareModalData?.editorUrl}`,
  );
  assertCheck(
    failures,
    /^smw1z?\./i.test(shareModalData?.shareCode || ''),
    `Share code must start with smw1/smw1z: ${(shareModalData?.shareCode || '').slice(0, 24)}`,
  );
  assertCheck(
    failures,
    shareModalData?.hasQrSvg && shareModalData.qrWidth > 50 && shareModalData.qrHeight > 50 && shareModalData.qrShapes > 0,
    `QR SVG invalid or empty: ${JSON.stringify(shareModalData)}`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '06_share_qr_modal.png', report.shots);
  const shareCardStats = await evalJson(mainCdp, 'window.__EDITOR_API__.exportShareCardBlob()');
  assertCheck(
    failures,
    shareCardStats?.width === 1200 && shareCardStats?.height === 630 && Number(shareCardStats?.sizeBytes) > 5000,
    `Expected 1200x630 Share Card PNG (>5000 bytes), got ${JSON.stringify(shareCardStats)}`,
  );
  await clickSelector(mainCdp, '[data-testid="modal-close"]');

  const expectedLevel = await evalJson(mainCdp, 'window.__EDITOR_API__.getLevel()');

  // 7a. Open Studio Share URL in a fresh tab & verify 100% lossless round-trip
  logStep('[Step 7a] Opening Studio Share URL in fresh tab...');
  let studioRoundTripOk = false;
  await withFreshTab(mainCdp, cdpPort, 1440, 900, async (studioTabCdp, studioTabTrackers) => {
    await studioTabCdp.send('Page.navigate', { url: shareModalData.editorUrl });
    const tabBootMs = await waitEditorReady(studioTabCdp);
    assertCheck(failures, tabBootMs > 0, 'Studio Share URL tab timed out waiting for __EDITOR_READY__');
    const roundTripped = await evalJson(studioTabCdp, 'window.__EDITOR_API__.getLevel()');
    studioRoundTripOk = deepEqualValues(expectedLevel, roundTripped);
    assertCheck(
      failures,
      roundTripped?.name === 'E2E Twilight Reef' && roundTripped?.defaultLighting === 'twilight_dusk',
      `Studio Share round-trip metadata mismatch: name=${roundTripped?.name}, lighting=${roundTripped?.defaultLighting}`,
    );
    assertCheck(
      failures,
      studioRoundTripOk,
      'Studio Share URL round-trip differed from original LevelData',
    );
    assertTrackersClean(failures, 'StudioShareTab', studioTabTrackers);
  });

  // 7b. Open Play Share URL in main game tab & verify gameplay movement
  logStep('[Step 7b] Opening Play Share URL in main game tab...');
  let playCheck = null;
  await withFreshTab(mainCdp, cdpPort, 1280, 720, async (playTabCdp, playTrackers) => {
    await playTabCdp.send('Page.navigate', { url: shareModalData.playUrl });
    const playBootMs = await waitSandboxReady(playTabCdp);
    assertCheck(failures, playBootMs > 0, 'Play Share URL tab timed out waiting for __SANDBOX_READY__');
    await sleep(300);

    // Verify pre-gesture Escape toggles pause cleanly with 0 Chrome AudioContext autoplay warnings
    await dispatchKey(playTabCdp, 'keyDown', 'Escape', 'Escape');
    await dispatchKey(playTabCdp, 'keyUp', 'Escape', 'Escape');
    await waitForCondition(
      playTabCdp,
      `window.__SANDBOX_API__.getStats().paused === true && !document.querySelector('.drawer-backdrop')?.classList.contains('hidden')`,
      5000,
      50,
    );
    assertCheck(
      failures,
      playTrackers.autoplayWarnings.length === 0,
      `Pre-gesture Escape triggered AudioContext autoplay warnings on Play Share URL: ${JSON.stringify(playTrackers.autoplayWarnings)}`,
    );
    await dispatchKey(playTabCdp, 'keyDown', 'Escape', 'Escape');
    await dispatchKey(playTabCdp, 'keyUp', 'Escape', 'Escape');
    await waitForCondition(playTabCdp, `window.__SANDBOX_API__.getStats().paused === false`, 5000, 50);

    const beforePlay = await evalJson(playTabCdp, 'window.__SANDBOX_API__.getStats()');
    await dispatchKey(playTabCdp, 'keyDown', 'ArrowRight', 'ArrowRight');
    await dispatchKey(playTabCdp, 'keyDown', ' ', 'Space');
    await waitForCondition(
      playTabCdp,
      `window.__SANDBOX_API__.getStats().playerWx > ${Number(beforePlay?.playerWx ?? 0)}`,
      IS_SOFTWARE_GL ? 30000 : 8000,
      200,
    );
    await dispatchKey(playTabCdp, 'keyUp', ' ', 'Space');
    await dispatchKey(playTabCdp, 'keyUp', 'ArrowRight', 'ArrowRight');
    await sleep(200);
    const afterPlay = await evalJson(playTabCdp, 'window.__SANDBOX_API__.getStats()');

    playCheck = {
      playBootMs,
      stageId: beforePlay?.stageId ?? null,
      phaseCode: beforePlay?.phaseCode ?? null,
      isCustomStage: Boolean(beforePlay?.isCustomStage),
      lightingPreset: beforePlay?.lightingPreset ?? null,
      startWx: beforePlay?.playerWx ?? null,
      endWx: afterPlay?.playerWx ?? null,
    };
    assertCheck(
      failures,
      playCheck.isCustomStage === true || playCheck.phaseCode === 'custom' || playCheck.stageId === 'custom',
      `Play Share URL did not register custom stage: ${JSON.stringify(playCheck)}`,
    );
    assertCheck(
      failures,
      playCheck.lightingPreset === 'twilight_dusk',
      `Play Share URL lighting mismatch: ${playCheck.lightingPreset}`,
    );
    assertCheck(
      failures,
      typeof playCheck.startWx === 'number' && typeof playCheck.endWx === 'number' && playCheck.endWx > playCheck.startWx,
      `Play Share URL Right+Jump did not move Mango (startWx=${playCheck.startWx}, endWx=${playCheck.endWx})`,
    );
    assertTrackersClean(failures, 'PlayShareTab', playTrackers);
  });

  // 7c. Open Wave 5 Course Pack Play URL (?pack=...) in main game tab & verify Pause Drawer pack phases
  logStep('[Step 7c] Opening Course Pack Play URL (?pack=...) in main game tab...');
  let packPlayCheck = null;
  await withFreshTab(mainCdp, cdpPort, 1280, 720, async (packTabCdp, packTrackers) => {
    await packTabCdp.send('Page.navigate', { url: copiedPackUrl });
    const packBootMs = await waitSandboxReady(packTabCdp);
    assertCheck(failures, packBootMs > 0, 'Course Pack Play URL tab timed out waiting for __SANDBOX_READY__');
    await sleep(250);

    const stats = await evalJson(packTabCdp, 'window.__SANDBOX_API__.getStats()');
    await dispatchKey(packTabCdp, 'keyDown', 'Escape', 'Escape');
    await dispatchKey(packTabCdp, 'keyUp', 'Escape', 'Escape');
    await waitForCondition(
      packTabCdp,
      `!document.querySelector('.drawer-backdrop')?.classList.contains('hidden')`,
      5000,
      50,
    );
    await clickSelector(packTabCdp, '.drawer-tab[data-tab="phases"]');
    await sleep(100);
    const drawerInfo = await evalJson(
      packTabCdp,
      `(() => {
        const exitBtn = document.querySelector('#btn-exit-pack-world1');
        return {
          phaseCardCount: document.querySelectorAll('.phase-card').length,
          hasExitWorld1Btn: Boolean(exitBtn && !exitBtn.classList.contains('hidden')),
          exitWorld1Label: exitBtn?.textContent?.trim() || '',
          worldTitle: document.querySelector('.phase-world-title')?.textContent?.trim() || '',
        };
      })()`,
    );

    packPlayCheck = {
      packBootMs,
      packUrlLength: copiedPackUrl?.length ?? 0,
      isCustomPack: Boolean(stats?.isCustomPack),
      packStageIndex: stats?.packStageIndex ?? null,
      packStageCount: stats?.packStageCount ?? null,
      lightingPreset: stats?.lightingPreset ?? null,
      ...drawerInfo,
    };
    assertCheck(
      failures,
      packPlayCheck.isCustomPack === true && packPlayCheck.packStageIndex === 0 && (packPlayCheck.packStageCount ?? 0) >= 2,
      `Main game ?pack= failed to register pack progression: ${JSON.stringify(packPlayCheck)}`,
    );
    assertCheck(
      failures,
      packPlayCheck.phaseCardCount >= 2 && packPlayCheck.hasExitWorld1Btn && packPlayCheck.exitWorld1Label.includes('World 1 Campaign'),
      `Main game Pack Phases drawer missing pack cards or "World 1 Campaign" button: ${JSON.stringify(packPlayCheck)}`,
    );
    assertTrackersClean(failures, 'PackPlayTab', packTrackers);
  });

  report.shareAndRoundTrip = {
    playUrlLength: shareModalData?.playUrl?.length ?? 0,
    editorUrlLength: shareModalData?.editorUrl?.length ?? 0,
    shareCodeLength: shareModalData?.shareCode?.length ?? 0,
    qrWidth: shareModalData?.qrWidth ?? 0,
    qrShapes: shareModalData?.qrShapes ?? 0,
    shareCard: shareCardStats,
    studioRoundTripOk,
    playCheck,
    packPlayCheck,
  };

  // 8. Real-Time 3D Clay Preview + Whimsy Glow + Instant Playtest + Ghost Trail
  logStep('[Step 8] Switching to 3D Clay Preview, Whimsy Glow & Live Playtest...');
  await mainCdp.send('Page.bringToFront');
  // Scrub minimap to ~650px so 3D diorama frames our custom Terrace, Bridge, Coin Arc & Rail
  const miniPt = await evalJson(
    mainCdp,
    `(() => {
      const r = document.querySelector('[data-testid="minimap-canvas"]')?.getBoundingClientRect();
      return r ? { x: r.left + r.width * 0.27, y: r.top + r.height * 0.5 } : null;
    })()`,
  );
  if (miniPt) {
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: miniPt.x, y: miniPt.y, button: 'none' });
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: miniPt.x, y: miniPt.y, button: 'left', clickCount: 1 });
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: miniPt.x, y: miniPt.y, button: 'left', clickCount: 1 });
  }
  await clickSelector(mainCdp, '[data-testid="view-mode-3d"]');
  await wait3dSettled(mainCdp);
  await waitForCondition(
    mainCdp,
    'Math.abs(window.__EDITOR_API__.get3dStats().cameraX - 650) <= 180',
    IS_SOFTWARE_GL ? 60000 : 5000,
    200,
  );

  // Toggle Whimsy Glow preview and let blend reach full aurora glow
  await clickSelector(mainCdp, '[data-testid="btn-wonder-preview"]');
  await evalJson(
    mainCdp,
    `new Promise((resolve) => {
      let n = 0;
      const tick = () => {
        n++;
        if (n >= 10) resolve(true);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })`,
  );
  const stats3d = await evalJson(mainCdp, 'window.__EDITOR_API__.get3dStats()');
  assertCheck(failures, stats3d?.isReady === true, `Expected 3D viewport isReady=true, got ${stats3d?.isReady}`);
  assertCheck(failures, (stats3d?.programCount ?? 0) > 0, `Expected 3D programCount > 0, got ${stats3d?.programCount}`);
  assertCheck(failures, stats3d?.wonderPreview === true, 'Whimsy Glow preview toggle failed');
  await captureShot(mainCdp, SCREENSHOT_DIR, '04_full_3d_whimsy.png', report.shots);

  // Start Playtest, send ArrowRight + Space, capture live shot, then stop and verify ghost trail
  await clickSelector(mainCdp, '[data-testid="btn-playtest"]');
  await waitForCondition(
    mainCdp,
    'window.__EDITOR_API__.getStats().isPlaying === true && window.__EDITOR_API__.get3dStats().isPlaying === true',
    10000,
    60,
  );
  await evalJson(mainCdp, 'new Promise((r) => requestAnimationFrame(() => r(true)))');
  await dispatchKey(mainCdp, 'keyDown', 'ArrowRight', 'ArrowRight');
  await dispatchKey(mainCdp, 'keyDown', ' ', 'Space');
  await waitForCondition(
    mainCdp,
    `(() => {
      const hudTime = parseFloat(document.querySelector('[data-hud="time"]')?.textContent || '0');
      return Number.isFinite(hudTime) && hudTime >= 0.15;
    })()`,
    IS_SOFTWARE_GL ? 60000 : 10000,
    250,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '05_playtest_live.png', report.shots);
  await dispatchKey(mainCdp, 'keyUp', ' ', 'Space');
  await dispatchKey(mainCdp, 'keyUp', 'ArrowRight', 'ArrowRight');
  await sleep(100);

  const ghostTrail = await evalJson(mainCdp, 'window.__EDITOR_API__.stopPlaytest()');
  const ghostLen = Array.isArray(ghostTrail) ? ghostTrail.length : 0;
  const ghostStartX = ghostLen > 0 ? ghostTrail[0].x : null;
  const ghostEndX = ghostLen > 0 ? ghostTrail[ghostLen - 1].x : null;
  assertCheck(failures, ghostLen > 0, `Expected stopPlaytest() ghostTrail.length > 0, got ${ghostLen}`);
  assertCheck(
    failures,
    typeof ghostStartX === 'number' && typeof ghostEndX === 'number' && ghostEndX > ghostStartX,
    `Playtest player position did not advance (${ghostStartX} -> ${ghostEndX})`,
  );

  report.preview3dAndPlaytest = {
    stats3d,
    ghostTrailLength: ghostLen,
    ghostStartX,
    ghostEndX,
  };

  // 9. Responsive Tablet Viewport (1024x768)
  logStep('[Step 9] Checking responsive 1024x768 tablet layout (zero horizontal overflow)...');
  await clickSelector(mainCdp, '[data-testid="view-mode-split"]');
  await mainCdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1024,
    height: 768,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await evalJson(mainCdp, '(() => { window.dispatchEvent(new Event("resize")); return true; })()');
  await sleep(350);

  const tabletCheckOpenRails = await evalJson(
    mainCdp,
    '({ innerW: window.innerWidth, scrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth })',
  );
  assertCheck(
    failures,
    tabletCheckOpenRails.scrollW <= 1024,
    `Tablet 1024x768 overflow with rails open: scrollWidth=${tabletCheckOpenRails.scrollW}`,
  );

  // Collapse side rails if open so tablet screenshot frames the responsive split studio cleanly
  await evalJson(
    mainCdp,
    `(() => {
      const left = document.querySelector('[data-testid="left-rail"]');
      const right = document.querySelector('[data-testid="right-rail"]');
      if (left && !left.classList.contains('collapsed')) {
        document.querySelector('[data-testid="btn-toggle-left-rail"]')?.click();
      }
      if (right && !right.classList.contains('collapsed')) {
        document.querySelector('[data-testid="btn-toggle-right-rail"]')?.click();
      }
      window.dispatchEvent(new Event('resize'));
      return true;
    })()`,
  );
  await sleep(400);
  await wait3dSettled(mainCdp);
  const tabletCheckCollapsed = await evalJson(
    mainCdp,
    '({ innerW: window.innerWidth, scrollW: document.documentElement.scrollWidth, bodyScrollW: document.body.scrollWidth })',
  );
  assertCheck(
    failures,
    tabletCheckCollapsed.scrollW <= 1024,
    `Tablet 1024x768 overflow with rails collapsed: scrollWidth=${tabletCheckCollapsed.scrollW}`,
  );
  report.tabletViewport = {
    openRails: tabletCheckOpenRails,
    collapsedRails: tabletCheckCollapsed,
  };
  await captureShot(mainCdp, SCREENSHOT_DIR, '09_tablet_1024.png', report.shots);

  // Final runtime hygiene gate for primary Studio session
  assertTrackersClean(failures, 'StudioMainSession', mainTrackers);
} catch (err) {
  failures.push(`Fatal E2E runner error: ${err instanceof Error ? err.stack || err.message : String(err)}`);
} finally {
  cleanupSync();
}

console.log('\n=== SUPER MANGO WHIMSY STUDIO E2E SUMMARY ===');
console.log(JSON.stringify(report, null, 2));

if (failures.length > 0) {
  console.error(`\nFAILED (${failures.length} failure(s)):\n - ${failures.join('\n - ')}`);
  process.exit(1);
}

console.log('\nALL STUDIO E2E CHECKS PASSED (0 failures).');
process.exit(0);
