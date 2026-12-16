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
const onlyAbout404 = flagSet.has('--only-about-404');

const shotIdx = argv.indexOf('--screenshots');
const SCREENSHOT_DIR = shotIdx >= 0 && argv[shotIdx + 1] ? path.resolve(argv[shotIdx + 1]) : null;
const aboutShotIdx = argv.indexOf('--about-screenshots');
const ABOUT_SHOT_DIR =
  aboutShotIdx >= 0 && argv[aboutShotIdx + 1] ? path.resolve(argv[aboutShotIdx + 1]) : SCREENSHOT_DIR;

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
const CDP_TIMEOUT_MS = IS_SOFTWARE_GL ? 360000 : 30000;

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

function isThirdPartyAnalyticsUrl(url) {
  return /^https?:\/\/([a-z0-9-]+\.)*(googletagmanager\.com|google-analytics\.com|analytics\.google\.com)\//i.test(String(url || ''));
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
    if (p.entry?.level === 'error') {
      // Third-party GA4 beacons are outside the app's control (flaky/offline CI networks); ignore only those.
      if (isThirdPartyAnalyticsUrl(p.entry?.url)) return;
      trackers.errors.push(`log.error: ${txt}`);
    }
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
      if (isThirdPartyAnalyticsUrl(reqUrl)) return;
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
      el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
      const r = el.getBoundingClientRect();
      return { found: true, w: r.width, h: r.height, x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    })()`,
  );
  if (!pt?.found || pt.w <= 0 || pt.h <= 0) {
    throw new Error(`Cannot click selector ${selector}: ${JSON.stringify(pt)}`);
  }
  // Under SwiftShader (software GL) with split-view 3D rendering at ~0.2 FPS, the renderer can take several
  // minutes to ack input while hot 3D frames drain, so input dispatch gets a generous per-call budget.
  const clickTimeoutMs = IS_SOFTWARE_GL ? 900000 : CDP_TIMEOUT_MS;
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x, y: pt.y, button: 'none' }, clickTimeoutMs);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, clickTimeoutMs);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 }, clickTimeoutMs);
  await sleep(60);
}

async function setInputValue(cdp, selector, value) {
  const ok = await evalJson(
    cdp,
    `(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return false;
      el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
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

async function dispatchKey(cdp, type, key, code, extra = {}) {
  await cdp.send('Input.dispatchKeyEvent', { ...extra, type, key, code });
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

async function withFreshTab(mainCdp, cdpPort, width, height, fn, opts = {}) {
  let browserCdp = null;
  let browserContextId = null;
  let tabId = null;
  let tabCdp = null;
  try {
    if (opts.incognito) {
      const ver = await (await waitForHttp(`http://127.0.0.1:${cdpPort}/json/version`, 10000)).json();
      browserCdp = await connectCdp(ver.webSocketDebuggerUrl);
      const ctxRes = await browserCdp.send('Target.createBrowserContext', { disposeOnDetach: true });
      browserContextId = ctxRes.browserContextId;
      const res = await browserCdp.send('Target.createTarget', { url: 'about:blank', browserContextId });
      tabId = res.targetId;
    } else {
      const res = await mainCdp.send('Target.createTarget', { url: 'about:blank' });
      tabId = res.targetId;
    }
    const allTargets = await (await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 10000)).json();
    const target = allTargets.find((t) => t.id === tabId);
    if (!target) throw new Error(`Fresh target ${tabId} not found in /json/list`);
    tabCdp = await connectCdp(target.webSocketDebuggerUrl);
    const trackers = createTrackers();
    await setupTrackedTarget(tabCdp, trackers);
    await tabCdp.send('Page.bringToFront');
    await tabCdp.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: opts.deviceScaleFactor ?? 1,
      mobile: Boolean(opts.mobile),
    });
    if (opts.touch) {
      await tabCdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    }
    return await fn(tabCdp, trackers);
  } finally {
    try { tabCdp?.close(); } catch {}
    const targetCtrl = browserCdp || mainCdp;
    if (tabId) {
      try { await targetCtrl.send('Target.closeTarget', { targetId: tabId }); } catch {}
    }
    if (browserContextId && browserCdp) {
      try { await browserCdp.send('Target.disposeBrowserContext', { browserContextId }); } catch {}
    }
    try { browserCdp?.close(); } catch {}
  }
}

async function captureShot(cdp, outDir, filename, shotsMap) {
  if (!outDir) return null;
  fs.mkdirSync(outDir, { recursive: true });
  await evalJson(cdp, 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' }, IS_SOFTWARE_GL ? 360000 : CDP_TIMEOUT_MS);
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

  // 1a. Local Route Redirect Check (/editor -> 302 -> /editor/, /about -> 302 -> /about/)
  if (!urls.isLive) {
    console.log('[Step 1a] Checking /editor & /about -> 302 redirects...');
    const rPlain = await fetch(`http://127.0.0.1:${browserPort}/editor`, { redirect: 'manual' });
    const rQuery = await fetch(`http://127.0.0.1:${browserPort}/editor?level=foo`, { redirect: 'manual' });
    const rAbout = await fetch(`http://127.0.0.1:${browserPort}/about`, { redirect: 'manual' });
    const rAboutQuery = await fetch(`http://127.0.0.1:${browserPort}/about?x=1`, { redirect: 'manual' });
    const locPlain = rPlain.headers.get('location');
    const locQuery = rQuery.headers.get('location');
    const locAbout = rAbout.headers.get('location');
    const locAboutQuery = rAboutQuery.headers.get('location');
    report.routeRedirect = {
      plainStatus: rPlain.status,
      plainLocation: locPlain,
      queryStatus: rQuery.status,
      queryLocation: locQuery,
      aboutStatus: rAbout.status,
      aboutLocation: locAbout,
      aboutQueryStatus: rAboutQuery.status,
      aboutQueryLocation: locAboutQuery,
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
    assertCheck(
      failures,
      rAbout.status === 302 && locAbout === '/about/',
      `Expected GET /about -> 302 Location: /about/, got ${rAbout.status} ${JSON.stringify(locAbout)}`,
    );
    assertCheck(
      failures,
      rAboutQuery.status === 302 && locAboutQuery === '/about/?x=1',
      `Expected GET /about?x=1 -> 302 Location: /about/?x=1, got ${rAboutQuery.status} ${JSON.stringify(locAboutQuery)}`,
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

  // Wave 8: PWA Manifest, Shortcuts & getPwaStatus() Check
  logStep('[Step 1b+] Verifying Studio PWA manifest, shortcuts & getPwaStatus()...');
  const pwaCheck = await evalJson(
    mainCdp,
    `(async () => {
      const status = window.__EDITOR_API__.getPwaStatus();
      if (!status?.manifestHref) return { status, manifestOk: false };
      const res = await fetch(status.manifestHref);
      const json = res.ok ? await res.json() : null;
      const shortcuts = Array.isArray(json?.shortcuts) ? json.shortcuts.map((s) => ({ name: s.name, url: s.url })) : [];
      return { status, manifestStatus: res.status, shortcuts };
    })()`,
  );
  const hasStudioShortcut = pwaCheck?.shortcuts?.some((s) => s.url === './editor/' || s.url?.endsWith('/editor/'));
  const hasGameShortcut = pwaCheck?.shortcuts?.some((s) => s.url === './');
  assertCheck(
    failures,
    pwaCheck?.status?.hasManifestLink === true &&
      pwaCheck?.status?.swSupported === true &&
      pwaCheck?.manifestStatus === 200 &&
      hasStudioShortcut &&
      hasGameShortcut,
    `Studio PWA manifest/getPwaStatus check failed: ${JSON.stringify(pwaCheck)}`,
  );
  report.wave8Pwa = { bootStatus: pwaCheck?.status, manifestStatus: pwaCheck?.manifestStatus, shortcuts: pwaCheck?.shortcuts };

  // Wave 10: Direct About link in Studio topbar + zero topbar horizontal overflow
  const studioAboutLink = await evalJson(
    mainCdp,
    `(() => {
      const a = document.querySelector('[data-testid="topbar-about-link"]');
      const bar = document.querySelector('.smw-topbar');
      const r = a?.getBoundingClientRect();
      return {
        exists: Boolean(a),
        hrefAttr: a?.getAttribute('href') ?? null,
        visible: Boolean(r && r.width > 16 && r.height > 16),
        topbarScrollW: bar ? Math.round(bar.scrollWidth) : 0,
        innerW: window.innerWidth,
      };
    })()`,
  );
  assertCheck(
    failures,
    studioAboutLink?.exists &&
      studioAboutLink?.hrefAttr === '../about/' &&
      studioAboutLink?.visible &&
      studioAboutLink?.topbarScrollW <= studioAboutLink?.innerW,
    `Studio topbar About link / overflow check failed: ${JSON.stringify(studioAboutLink)}`,
  );
  report.wave10AboutLinks = { studioTopbar: studioAboutLink };

  if (onlyAbout404) {
    logStep('[Only-About-404] Capturing 03_studio_mango_spawn.png (Canonical Mango Spawn & Left Rail icon)...');
    await wait3dSettled(mainCdp);
    await sleep(300);
    await captureShot(mainCdp, SCREENSHOT_DIR, '03_studio_mango_spawn.png', report.shots);
    assertTrackersClean(failures, 'StudioMainSession', mainTrackers);
    await evalJson(mainCdp, `window.__EDITOR_API__.setViewMode('2d')`);
  }

  if (!onlyAbout404) {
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

  // 3e. Wave 7 Coordinate Rulers, Camera Bookmarks (Shift+1 / Alt+1) & Labeled History Timeline Popover
  logStep('  [Step 3e] Testing Rulers toggle, Shift+1/Alt+1 Bookmarks & History Timeline Popover jump...');
  await evalJson(mainCdp, '(() => { document.activeElement?.blur?.(); return true; })()');
  const rulersInitial = await evalJson(mainCdp, 'window.__EDITOR_API__.isRulersVisible()');
  const rulerOverlayClearance = await evalJson(
    mainCdp,
    `(() => {
      const pane = document.querySelector('.smw-2d-pane');
      const ov = document.querySelector('.smw-2d-overlay');
      const pr = pane?.getBoundingClientRect();
      const or = ov?.getBoundingClientRect();
      return {
        hasRulersClass: Boolean(pane?.classList.contains('has-rulers')),
        offsetTop: pr && or ? Math.round(or.top - pr.top) : -1,
        offsetLeft: pr && or ? Math.round(or.left - pr.left) : -1,
      };
    })()`,
  );
  await clickSelector(mainCdp, '[data-testid="btn-toggle-rulers"]');
  const rulersOff = await evalJson(
    mainCdp,
    `({
      visible: window.__EDITOR_API__.isRulersVisible(),
      pressed: document.querySelector('[data-testid="btn-toggle-rulers"]')?.getAttribute('aria-pressed'),
      hasRulersClass: Boolean(document.querySelector('.smw-2d-pane')?.classList.contains('has-rulers')),
    })`,
  );
  await clickSelector(mainCdp, '[data-testid="btn-toggle-rulers"]');
  const rulersOn = await evalJson(
    mainCdp,
    `({
      visible: window.__EDITOR_API__.isRulersVisible(),
      pressed: document.querySelector('[data-testid="btn-toggle-rulers"]')?.getAttribute('aria-pressed'),
      hasRulersClass: Boolean(document.querySelector('.smw-2d-pane')?.classList.contains('has-rulers')),
    })`,
  );
  assertCheck(
    failures,
    rulersInitial === true &&
      rulerOverlayClearance.hasRulersClass === true &&
      rulerOverlayClearance.offsetTop >= 20 &&
      rulerOverlayClearance.offsetLeft >= 26 &&
      rulersOff.visible === false &&
      rulersOff.pressed === 'false' &&
      rulersOff.hasRulersClass === false &&
      rulersOn.visible === true &&
      rulersOn.pressed === 'true' &&
      rulersOn.hasRulersClass === true,
    `Rulers toggle or .has-rulers overlay clearance mismatch: ${JSON.stringify({ rulersInitial, rulerOverlayClearance, rulersOff, rulersOn })}`,
  );

  // Pan to far right (~78% of 2400px) and save Bookmark #1 with Shift+Digit1
  const bmSaveMiniPt = await evalJson(
    mainCdp,
    `(() => {
      const r = document.querySelector('[data-testid="minimap-canvas"]')?.getBoundingClientRect();
      return r ? { x: r.left + r.width * 0.78, y: r.top + r.height * 0.5 } : null;
    })()`,
  );
  if (bmSaveMiniPt) {
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bmSaveMiniPt.x, y: bmSaveMiniPt.y, button: 'none' });
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: bmSaveMiniPt.x, y: bmSaveMiniPt.y, button: 'left', clickCount: 1 });
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bmSaveMiniPt.x, y: bmSaveMiniPt.y, button: 'left', clickCount: 1 });
    await sleep(60);
  }
  await evalJson(mainCdp, '(() => { document.activeElement?.blur?.(); return true; })()');
  await dispatchKey(mainCdp, 'keyDown', '!', 'Digit1', { modifiers: 8, windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49 });
  await dispatchKey(mainCdp, 'keyUp', '!', 'Digit1', { modifiers: 8, windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49 });
  await sleep(60);
  const bmSaveToast = await evalJson(mainCdp, `document.querySelector('[data-testid="studio-toast"]')?.textContent?.trim() || ''`);
  const bmSavedCamX = await evalJson(mainCdp, 'window.__EDITOR_API__.setCameraBookmark(3)?.xPx ?? null');

  // Pan back left (~15%) then jump back to Bookmark #1 via Alt+Digit1
  const bmAwayMiniPt = await evalJson(
    mainCdp,
    `(() => {
      const r = document.querySelector('[data-testid="minimap-canvas"]')?.getBoundingClientRect();
      return r ? { x: r.left + r.width * 0.15, y: r.top + r.height * 0.5 } : null;
    })()`,
  );
  if (bmAwayMiniPt) {
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: bmAwayMiniPt.x, y: bmAwayMiniPt.y, button: 'none' });
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: bmAwayMiniPt.x, y: bmAwayMiniPt.y, button: 'left', clickCount: 1 });
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: bmAwayMiniPt.x, y: bmAwayMiniPt.y, button: 'left', clickCount: 1 });
    await sleep(60);
  }
  const camBeforeAltJump = await evalJson(mainCdp, 'window.__EDITOR_API__.setCameraBookmark(4)?.xPx ?? null');
  await dispatchKey(mainCdp, 'keyDown', '1', 'Digit1', { modifiers: 1, windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49 });
  await dispatchKey(mainCdp, 'keyUp', '1', 'Digit1', { modifiers: 1, windowsVirtualKeyCode: 49, nativeVirtualKeyCode: 49 });
  await sleep(80);
  const bmJumpToast = await evalJson(mainCdp, `document.querySelector('[data-testid="studio-toast"]')?.textContent?.trim() || ''`);
  const camAfterAltJump = await evalJson(mainCdp, 'window.__EDITOR_API__.setCameraBookmark(5)?.xPx ?? null');
  const apiBookmark2 = await evalJson(mainCdp, `(() => { const s = window.__EDITOR_API__.setCameraBookmark(2, 'Vista'); return { saved: Boolean(s), jumped: window.__EDITOR_API__.jumpToCameraBookmark(2), xPx: s?.xPx ?? null }; })()`);
  assertCheck(
    failures,
    bmSaveToast.includes('Bookmark #1') &&
      bmJumpToast.includes('Bookmark #1') &&
      typeof bmSavedCamX === 'number' &&
      bmSavedCamX >= 1200 &&
      typeof camBeforeAltJump === 'number' &&
      camBeforeAltJump < 750 &&
      typeof camAfterAltJump === 'number' &&
      Math.abs(camAfterAltJump - bmSavedCamX) <= 80 &&
      apiBookmark2.saved &&
      apiBookmark2.jumped,
    `Bookmark Shift+1/Alt+1 failed: ${JSON.stringify({ bmSaveToast, bmJumpToast, bmSavedCamX, camBeforeAltJump, camAfterAltJump, apiBookmark2 })}`,
  );
  await clickSelector(mainCdp, '[data-testid="btn-fit-course"]');
  await sleep(60);

  // History Timeline Popover: open, jump backward, capture 16_history_timeline_rulers.png, then jump forward to restore tip
  const timelineMetaBefore = await evalJson(mainCdp, 'window.__EDITOR_API__.getHistoryTimeline()');
  const latestHistoryEntry = timelineMetaBefore[timelineMetaBefore.length - 1];
  const earlierEntry = [...timelineMetaBefore]
    .reverse()
    .find((e) => e.index < latestHistoryEntry.index - 1 && e.entityCount < latestHistoryEntry.entityCount);
  assertCheck(
    failures,
    Array.isArray(timelineMetaBefore) && timelineMetaBefore.length >= 6 && Boolean(earlierEntry),
    `Expected >= 6 timeline states & an earlier entry with fewer entities: ${JSON.stringify(timelineMetaBefore)}`,
  );

  await clickSelector(mainCdp, '[data-testid="btn-history-timeline"]');
  const popBeforeJump = await evalJson(
    mainCdp,
    `(() => {
      const pop = document.querySelector('[data-testid="history-timeline-popover"]');
      const items = pop ? pop.querySelectorAll('[data-testid^="history-entry-"]').length : 0;
      return { visible: Boolean(pop && !pop.classList.contains('hidden')), items };
    })()`,
  );
  assertCheck(
    failures,
    popBeforeJump.visible && popBeforeJump.items === timelineMetaBefore.length,
    `History Timeline popover entry mismatch: ${JSON.stringify(popBeforeJump)} vs ${timelineMetaBefore.length}`,
  );

  const preJumpRc = await evalJson(mainCdp, 'window.__EDITOR_API__.get3dStats().rebuildCount');
  await clickSelector(mainCdp, `[data-testid="history-entry-${earlierEntry.index}"]`);
  await sleep(80);
  const timelineAfterJump = await evalJson(mainCdp, 'window.__EDITOR_API__.getHistoryTimeline()');
  const jumpedActive = timelineAfterJump.find((e) => e.isCurrent);
  assertCheck(
    failures,
    jumpedActive?.index === earlierEntry.index && jumpedActive?.entityCount === earlierEntry.entityCount,
    `History jump to #${earlierEntry.index} did not restore earlier entityCount=${earlierEntry.entityCount}: ${JSON.stringify(jumpedActive)}`,
  );

  // Let background 3D rebuild settle completely after jumpToHistory before screenshot
  await wait3dSettled(mainCdp, preJumpRc + 1);
  logStep('    [Step 3e-pop] Opening History Timeline popover for 16_history_timeline_rulers.png...');

  // Re-open popover so 16_history_timeline_rulers.png captures both Rulers & active Popover cleanly
  await clickSelector(mainCdp, '[data-testid="btn-history-timeline"]');
  await sleep(80);
  const popBounds = await evalJson(
    mainCdp,
    `(() => {
      const r = document.querySelector('[data-testid="history-timeline-popover"]')?.getBoundingClientRect();
      return r ? { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) } : null;
    })()`,
  );
  assertCheck(
    failures,
    popBounds && popBounds.left >= 0 && popBounds.top >= 0 && popBounds.right <= 1440 && popBounds.bottom <= 900,
    `History Timeline popover clipped outside 1440x900 viewport: ${JSON.stringify(popBounds)}`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '16_history_timeline_rulers.png', report.shots);

  // Restore back to latest state cleanly for Steps 4-8
  const preRestoreRc = await evalJson(mainCdp, 'window.__EDITOR_API__.get3dStats().rebuildCount');
  await clickSelector(mainCdp, `[data-testid="history-entry-${latestHistoryEntry.index}"]`);
  await sleep(80);
  await wait3dSettled(mainCdp, preRestoreRc + 1);
  const timelineRestored = await evalJson(mainCdp, 'window.__EDITOR_API__.getHistoryTimeline()');
  const restoredActive = timelineRestored.find((e) => e.isCurrent);
  assertCheck(
    failures,
    restoredActive?.index === latestHistoryEntry.index && restoredActive?.entityCount === latestHistoryEntry.entityCount,
    `History forward jump failed to restore #${latestHistoryEntry.index}: ${JSON.stringify(restoredActive)}`,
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
  await setInputValue(mainCdp, '[data-testid="meta-creatorName"]', 'Chef Mango');
  console.log('  [Step 4a] Mood + name + creatorName set; opening Physics & Camera tab...');

  await clickSelector(mainCdp, '[data-testid="insp-tab-physics"]');
  const graphBeforePreset = await evalJson(
    mainCdp,
    `(() => {
      const svg = document.querySelector('[data-testid="physics-comparison-graph"]');
      const r = svg?.getBoundingClientRect();
      const paths = svg ? [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d') || '') : [];
      return {
        exists: Boolean(svg),
        w: r ? Math.round(r.width) : 0,
        h: r ? Math.round(r.height) : 0,
        pathCount: paths.length,
        paths,
        metrics: document.querySelector('[data-testid="physics-graph-metrics"]')?.textContent?.trim() || '',
      };
    })()`,
  );
  await clickSelector(mainCdp, '[data-testid="physics-preset-floaty_moon"]');
  await sleep(80);
  const graphAfterFloaty = await evalJson(
    mainCdp,
    `(() => {
      const svg = document.querySelector('[data-testid="physics-comparison-graph"]');
      const paths = svg ? [...svg.querySelectorAll('path')].map((p) => p.getAttribute('d') || '') : [];
      return {
        floatyActive: document.querySelector('[data-testid="physics-preset-floaty_moon"]')?.classList.contains('active') === true,
        paths,
        metrics: document.querySelector('[data-testid="physics-graph-metrics"]')?.textContent?.trim() || '',
      };
    })()`,
  );
  assertCheck(
    failures,
    graphBeforePreset.exists &&
      graphBeforePreset.w > 120 &&
      graphBeforePreset.h > 40 &&
      graphBeforePreset.pathCount >= 2 &&
      graphBeforePreset.paths.every((d) => d.length > 10) &&
      graphAfterFloaty.floatyActive &&
      JSON.stringify(graphAfterFloaty.paths) !== JSON.stringify(graphBeforePreset.paths),
    `Physics comparison mini-graph SVG did not render or update on preset change: ${JSON.stringify({ graphBeforePreset, graphAfterFloaty })}`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '17_physics_graph.png', report.shots);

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

  const preCoinArcRc = await evalJson(mainCdp, 'window.__EDITOR_API__.get3dStats().rebuildCount');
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
  await wait3dSettled(mainCdp, preCoinArcRc + 1);

  // 6. Library Save/Load + JSON & TypeScript Export Validation
  logStep('[Step 6] Saving to Library, checking card/thumbnail, and validating JSON + TypeScript exports...');
  const saveClickT0 = Date.now();
  await clickSelector(mainCdp, '[data-testid="btn-save-stage"]');
  logStep(`  [Step 6a] Saved current stage (click took ${Date.now() - saveClickT0}ms); opening Library modal...`);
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

  // Open Share Modal -> test Download .json, Copy TypeScript, Share Links, QR SVG & ARIA Focus Trap/Restore
  logStep('[Step 7] Testing JSON/TypeScript exports, QR Share modal, ARIA focus trap & bidirectional live URL round-trips...');
  await evalJson(mainCdp, `(() => { document.querySelector('[data-testid="btn-share-stage"]')?.focus(); return true; })()`);
  await clickSelector(mainCdp, '[data-testid="btn-share-stage"]');
  await waitForCondition(
    mainCdp,
    `(() => {
      const p = document.querySelector('[data-testid="share-play-url"]')?.value || '';
      const e = document.querySelector('[data-testid="share-editor-url"]')?.value || '';
      const k = document.querySelector('[data-testid="share-creator-key"]')?.value || '';
      return /^https?:\\/\\//i.test(p) && p.includes('?level=') && /^https?:\\/\\//i.test(e) && e.includes('#editKey=smwk_') && /^smwk_/i.test(k);
    })()`,
    10000,
    80,
  );
  const modalAriaCheck = await evalJson(
    mainCdp,
    `(() => {
      const modal = document.querySelector('[data-testid="modal-share"]');
      const labelledBy = modal?.getAttribute('aria-labelledby') || '';
      const titleEl = labelledBy ? document.getElementById(labelledBy) : null;
      const closeBtn = document.querySelector('[data-testid="modal-close"]');
      const activeInside = Boolean(modal && document.activeElement && modal.contains(document.activeElement));
      return {
        role: modal?.getAttribute('role') ?? null,
        ariaModal: modal?.getAttribute('aria-modal') ?? null,
        labelledBy,
        titleText: titleEl?.textContent?.trim() || '',
        closeAriaLabel: closeBtn?.getAttribute('aria-label') ?? null,
        activeInside,
      };
    })()`,
  );
  assertCheck(
    failures,
    modalAriaCheck.role === 'dialog' &&
      modalAriaCheck.ariaModal === 'true' &&
      modalAriaCheck.titleText.length > 0 &&
      modalAriaCheck.closeAriaLabel === 'Close dialog' &&
      modalAriaCheck.activeInside,
    `Share Modal ARIA/initial-focus check failed: ${JSON.stringify(modalAriaCheck)}`,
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

  // Validate Share Modal fields, Creator Auth keys & QR SVG
  const shareModalData = await evalJson(
    mainCdp,
    `(() => {
      const playUrl = document.querySelector('[data-testid="share-play-url"]')?.value || '';
      const editorUrl = document.querySelector('[data-testid="share-editor-url"]')?.value || '';
      const creatorKey = document.querySelector('[data-testid="share-creator-key"]')?.value || '';
      const privateBox = document.querySelector('[data-testid="private-creator-access"]');
      const shareCode = document.querySelector('[data-testid="share-code-output"]')?.value || '';
      const svg = document.querySelector('[data-testid="qr-box"] svg');
      const svgRect = svg ? svg.getBoundingClientRect() : null;
      const qrShapes = svg ? svg.querySelectorAll('rect, path').length : 0;
      return {
        playUrl,
        editorUrl,
        creatorKey,
        hasPrivateBox: Boolean(privateBox),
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
    shareModalData?.playUrl?.startsWith(MAIN_GAME_URL) &&
      shareModalData.playUrl.includes('?level=') &&
      !shareModalData.playUrl.includes('smwk_') &&
      !shareModalData.playUrl.includes('editKey'),
    `Public Play URL mismatch or secret leaked: ${shareModalData?.playUrl}`,
  );
  assertCheck(
    failures,
    shareModalData?.editorUrl?.startsWith(EDITOR_URL) &&
      shareModalData.editorUrl.includes('?level=') &&
      shareModalData.editorUrl.includes('#editKey=smwk_'),
    `Private Creator Continue URL missing #editKey=smwk_ or prefix ${EDITOR_URL}: ${shareModalData?.editorUrl}`,
  );
  assertCheck(
    failures,
    shareModalData?.hasPrivateBox && /^smwk_[A-Za-z0-9_-]{10,}/.test(shareModalData?.creatorKey || ''),
    `Share Modal missing Private Creator Access box or smwk_ key: ${JSON.stringify({ hasPrivateBox: shareModalData?.hasPrivateBox, keyLen: shareModalData?.creatorKey?.length })}`,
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
  await evalJson(
    mainCdp,
    `(() => { document.querySelector('[data-testid="private-creator-access"]')?.scrollIntoView({ block: 'center' }); return true; })()`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '13_share_creator_access.png', report.shots);
  const toggle3dShareCheck = await evalJson(
    mainCdp,
    `(() => {
      const cb = document.querySelector('[data-testid="toggle-share-3d-shot"]');
      const beforeChecked = cb ? cb.checked : null;
      return { exists: Boolean(cb), beforeChecked };
    })()`,
  );
  assertCheck(failures, toggle3dShareCheck.exists === true, 'Share modal missing [data-testid="toggle-share-3d-shot"]');
  await clickSelector(mainCdp, '[data-testid="toggle-share-3d-shot"]');
  await clickSelector(mainCdp, '[data-testid="toggle-share-3d-shot"]');
  const share3dAfterClick = await evalJson(
    mainCdp,
    `(() => {
      const cb = document.querySelector('[data-testid="toggle-share-3d-shot"]');
      if (cb && !cb.checked) cb.click();
      document.querySelector('.smw-share-card-group')?.scrollIntoView({ block: 'center' });
      return Boolean(cb?.checked);
    })()`,
  );
  assertCheck(failures, share3dAfterClick === true, 'Failed to keep [data-testid="toggle-share-3d-shot"] checked');
  await captureShot(mainCdp, SCREENSHOT_DIR, '18_share_3d_shot_card.png', report.shots);
  const shareCardStats = await evalJson(mainCdp, 'window.__EDITOR_API__.exportShareCardBlob()');
  assertCheck(
    failures,
    shareCardStats?.width === 1200 && shareCardStats?.height === 630 && Number(shareCardStats?.sizeBytes) > 5000,
    `Expected 1200x630 Share Card PNG (>5000 bytes), got ${JSON.stringify(shareCardStats)}`,
  );
  // Test Tab focus trap inside modal + Escape closing and restoring focus to trigger button
  await dispatchKey(mainCdp, 'keyDown', 'Tab', 'Tab');
  await dispatchKey(mainCdp, 'keyUp', 'Tab', 'Tab');
  await sleep(40);
  const trappedInside = await evalJson(
    mainCdp,
    `Boolean(document.querySelector('[data-testid="modal-share"]')?.contains(document.activeElement))`,
  );
  await dispatchKey(mainCdp, 'keyDown', 'Escape', 'Escape');
  await dispatchKey(mainCdp, 'keyUp', 'Escape', 'Escape');
  await waitForCondition(
    mainCdp,
    `!document.querySelector('[data-testid="modal-share"]')`,
    5000,
    50,
  );
  const focusRestored = await evalJson(
    mainCdp,
    `document.activeElement === document.querySelector('[data-testid="btn-share-stage"]')`,
  );
  assertCheck(
    failures,
    trappedInside === true && focusRestored === true,
    `Modal focus trap / Escape restoration failed: ${JSON.stringify({ trappedInside, focusRestored })}`,
  );
  report.wave8A11y = { ...modalAriaCheck, trappedInside, focusRestored };

  const expectedLevel = await evalJson(mainCdp, 'window.__EDITOR_API__.getLevel()');

  // 7a. Open Studio Share URL in a fresh tab & verify 100% lossless round-trip + stripped #editKey
  logStep('[Step 7a] Opening Studio Share URL in fresh tab...');
  let studioRoundTripOk = false;
  await withFreshTab(mainCdp, cdpPort, 1440, 900, async (studioTabCdp, studioTabTrackers) => {
    await studioTabCdp.send('Page.navigate', { url: shareModalData.editorUrl });
    const tabBootMs = await waitEditorReady(studioTabCdp);
    assertCheck(failures, tabBootMs > 0, 'Studio Share URL tab timed out waiting for __EDITOR_READY__');
    const studioMeta = await evalJson(
      studioTabCdp,
      `({
        lvl: window.__EDITOR_API__.getLevel(),
        access: window.__EDITOR_API__.getCreatorAccess(),
        href: window.location.href,
      })`,
    );
    const roundTripped = studioMeta?.lvl;
    studioRoundTripOk = deepEqualValues(expectedLevel, roundTripped);
    assertCheck(
      failures,
      roundTripped?.name === 'E2E Twilight Reef' && roundTripped?.defaultLighting === 'twilight_dusk' && roundTripped?.creatorName === 'Chef Mango',
      `Studio Share round-trip metadata mismatch: ${JSON.stringify({ name: roundTripped?.name, lighting: roundTripped?.defaultLighting, creator: roundTripped?.creatorName })}`,
    );
    assertCheck(
      failures,
      studioMeta?.access?.sealed === true && studioMeta?.access?.isCreator === true && studioMeta?.access?.isLocked === false,
      `Creator access check failed in StudioShareTab: ${JSON.stringify(studioMeta?.access)}`,
    );
    assertCheck(
      failures,
      typeof studioMeta?.href === 'string' && !studioMeta.href.includes('editKey') && !studioMeta.href.includes('smwk_'),
      `Expected #editKey stripped from StudioShareTab URL, got ${studioMeta?.href}`,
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

    // Wave 10: Verify direct Game About links (Welcome Card + Pause Drawer footer)
    const gameAboutLinks = await evalJson(
      playTabCdp,
      `(() => {
        const w = document.querySelector('[data-testid="welcome-about-link"]');
        const d = document.querySelector('#drawer-about-link');
        return {
          welcomeExists: Boolean(w),
          welcomeHref: w?.getAttribute('href') ?? null,
          drawerExists: Boolean(d),
          drawerHref: d?.getAttribute('href') ?? null,
        };
      })()`,
    );
    assertCheck(
      failures,
      gameAboutLinks?.welcomeExists &&
        gameAboutLinks?.welcomeHref === './about/' &&
        gameAboutLinks?.drawerExists &&
        gameAboutLinks?.drawerHref === './about/',
      `Main Game direct About links check failed: ${JSON.stringify(gameAboutLinks)}`,
    );
    report.wave10AboutLinks = { ...(report.wave10AboutLinks || {}), game: gameAboutLinks };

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

  // 7d. Wave 6B Incognito Stranger Context: Play-Only Game CTA, Studio Lock, Wrong Key & Creator Continue Unlock
  logStep('[Step 7d] Testing Stranger Incognito Play-Only Game CTA, Studio Lock & Creator Continue Unlock...');
  let wave6CreatorAuthReport = {};

  // 7d-1. Stranger plays Public Play URL in incognito context (zero smw_creator_vault_v1)
  await withFreshTab(
    mainCdp,
    cdpPort,
    1280,
    720,
    async (strangerPlayCdp, strangerPlayTrackers) => {
      await strangerPlayCdp.send('Page.navigate', { url: shareModalData.playUrl });
      const bootMs7d1 = await waitSandboxReady(strangerPlayCdp);
      assertCheck(failures, bootMs7d1 > 0, 'Stranger incognito play tab timed out');
      await sleep(250);

      await dispatchKey(strangerPlayCdp, 'keyDown', 'Escape', 'Escape');
      await dispatchKey(strangerPlayCdp, 'keyUp', 'Escape', 'Escape');
      await waitForCondition(
        strangerPlayCdp,
        `!document.querySelector('.drawer-backdrop')?.classList.contains('hidden')`,
        5000,
        50,
      );

      const strangerGameCheck = await evalJson(
        strangerPlayCdp,
        `(() => {
          const vault = localStorage.getItem('smw_creator_vault_v1');
          const studioPauseBtn = document.querySelector('#btn-open-studio');
          const studioPhasesBtn = document.querySelector('#btn-open-studio-phases');
          const badges = [...document.querySelectorAll('.drawer-studio-badge')].map((b) => b.textContent?.trim() || '');
          const captions = [...document.querySelectorAll('.drawer-studio-caption')].map((c) => c.textContent?.trim() || '');
          const hasEditInStudio = [...document.querySelectorAll('a, button')].some((el) => /edit in studio/i.test(el.textContent || ''));
          return {
            vaultIsNull: vault === null,
            pauseStudioText: studioPauseBtn?.textContent?.trim() || '',
            pauseStudioHref: studioPauseBtn?.getAttribute('href') || '',
            phasesStudioText: studioPhasesBtn?.textContent?.trim() || '',
            phasesStudioHref: studioPhasesBtn?.getAttribute('href') || '',
            badges,
            captions,
            hasEditInStudio,
            autoplayWarnings: 0,
          };
        })()`,
      );
      assertCheck(failures, strangerGameCheck?.vaultIsNull === true, 'Incognito stranger tab had unexpected creator vault');
      assertCheck(
        failures,
        strangerGameCheck?.pauseStudioText === 'Create Your Own' &&
          strangerGameCheck?.phasesStudioText === 'Create Your Own' &&
          !strangerGameCheck.pauseStudioHref.includes('level=') &&
          !strangerGameCheck.phasesStudioHref.includes('level='),
        `Stranger pause CTA should be "Create Your Own" -> ./editor/ without ?level=: ${JSON.stringify(strangerGameCheck)}`,
      );
      assertCheck(
        failures,
        strangerGameCheck?.hasEditInStudio === false &&
          strangerGameCheck?.badges?.some((b) => b === 'PLAY ONLY') &&
          strangerGameCheck?.captions?.some((c) => c.includes('Play Only') && c.includes('Chef Mango')),
        `Stranger Play-Only badge/attribution check failed: ${JSON.stringify(strangerGameCheck)}`,
      );
      assertTrackersClean(failures, 'StrangerPlayTab', strangerPlayTrackers);
      wave6CreatorAuthReport.strangerPlay = strangerGameCheck;
    },
    { incognito: true },
  );

  // 7d-2. Stranger opens /editor/?level=<public-code> WITHOUT #editKey= in incognito
  const publicEditorUrl = shareModalData.editorUrl.split('#')[0];
  await withFreshTab(
    mainCdp,
    cdpPort,
    1440,
    900,
    async (strangerLockCdp, lockTrackers) => {
      await strangerLockCdp.send('Page.navigate', { url: publicEditorUrl });
      const bootMs7d2 = await waitEditorReady(strangerLockCdp);
      assertCheck(failures, bootMs7d2 > 0, 'Stranger locked Studio tab timed out');
      await waitForCondition(
        strangerLockCdp,
        `(() => {
          const ov = document.querySelector('[data-testid="creator-lock-overlay"]');
          return Boolean(ov && !ov.classList.contains('hidden'));
        })()`,
        5000,
        50,
      );

      const lockedCheck = await evalJson(
        strangerLockCdp,
        `(() => {
          const access = window.__EDITOR_API__.getCreatorAccess();
          const before = window.__EDITOR_API__.getLevel();
          const beforeCoins = (before.coins || []).length;
          const beforePlatforms = (before.platforms || []).length;
          window.__EDITOR_API__.addEntity('coin', 320, 180);
          window.__EDITOR_API__.undo();
          const jumpBlocked = window.__EDITOR_API__.jumpToHistory(0) === false;
          window.__EDITOR_API__.generateCourse('sprint_4');
          const after = window.__EDITOR_API__.getLevel();
          return {
            access,
            jumpBlocked,
            attrText: document.querySelector('[data-testid="creator-lock-attribution"]')?.textContent?.trim() || '',
            beforeCoins,
            afterCoins: (after.coins || []).length,
            beforePlatforms,
            afterPlatforms: (after.platforms || []).length,
            afterName: after.name,
          };
        })()`,
      );
      assertCheck(
        failures,
        lockedCheck?.access?.sealed === true && lockedCheck?.access?.isCreator === false && lockedCheck?.access?.isLocked === true,
        `Stranger Studio should be locked without #editKey=: ${JSON.stringify(lockedCheck?.access)}`,
      );
      assertCheck(
        failures,
        lockedCheck?.jumpBlocked === true &&
          lockedCheck?.afterCoins === lockedCheck?.beforeCoins &&
          lockedCheck?.afterPlatforms === lockedCheck?.beforePlatforms &&
          lockedCheck?.afterName === 'E2E Twilight Reef',
        `Locked Studio allowed mutation!: ${JSON.stringify(lockedCheck)}`,
      );

      // Wrong key produces inline error
      await setInputValue(strangerLockCdp, '[data-testid="input-creator-unlock-key"]', 'smwk_wrong_invalid_key_000000');
      await clickSelector(strangerLockCdp, '[data-testid="btn-creator-unlock"]');
      const errVisible = await waitForCondition(
        strangerLockCdp,
        `(() => {
          const el = document.querySelector('[data-testid="creator-unlock-error"]');
          return Boolean(el && !el.classList.contains('hidden') && el.textContent?.trim());
        })()`,
        5000,
        50,
      );
      assertCheck(failures, Boolean(errVisible), 'Wrong Creator Key did not display [data-testid="creator-unlock-error"]');
      await captureShot(strangerLockCdp, SCREENSHOT_DIR, '14_creator_locked_playonly.png', report.shots);

      // Correct creatorKey unlocks Studio and re-enables mutations
      await setInputValue(strangerLockCdp, '[data-testid="input-creator-unlock-key"]', shareModalData.creatorKey);
      await clickSelector(strangerLockCdp, '[data-testid="btn-creator-unlock"]');
      await waitForCondition(
        strangerLockCdp,
        `window.__EDITOR_API__.getCreatorAccess().isLocked === false`,
        5000,
        50,
      );
      const afterUnlockCheck = await evalJson(
        strangerLockCdp,
        `(() => {
          const access = window.__EDITOR_API__.getCreatorAccess();
          const overlayHidden = Boolean(document.querySelector('[data-testid="creator-lock-overlay"]')?.classList.contains('hidden'));
          const beforeCoins = (window.__EDITOR_API__.getLevel().coins || []).length;
          window.__EDITOR_API__.addEntity('coin', 320, 180);
          const afterCoins = (window.__EDITOR_API__.getLevel().coins || []).length;
          return { access, overlayHidden, beforeCoins, afterCoins };
        })()`,
      );
      assertCheck(
        failures,
        afterUnlockCheck?.access?.isCreator === true &&
          afterUnlockCheck?.access?.isLocked === false &&
          afterUnlockCheck?.overlayHidden === true &&
          afterUnlockCheck?.afterCoins === afterUnlockCheck?.beforeCoins + 1,
        `Real creatorKey unlock failed: ${JSON.stringify(afterUnlockCheck)}`,
      );
      assertTrackersClean(failures, 'StrangerLockedStudioTab', lockTrackers);
      wave6CreatorAuthReport.strangerLockedStudio = {
        lockedAccess: lockedCheck?.access,
        wrongKeyErrorShown: Boolean(errVisible),
        unlockedAccess: afterUnlockCheck?.access,
        postUnlockCoinsAdded: (afterUnlockCheck?.afterCoins ?? 0) - (afterUnlockCheck?.beforeCoins ?? 0),
      };
    },
    { incognito: true },
  );

  // 7d-3. Fresh incognito context opens Private Continue Link (/editor/?level=...#editKey=smwk_...)
  await withFreshTab(
    mainCdp,
    cdpPort,
    1440,
    900,
    async (contCdp, contTrackers) => {
      await contCdp.send('Page.navigate', { url: shareModalData.editorUrl });
      const bootMs7d3 = await waitEditorReady(contCdp);
      assertCheck(failures, bootMs7d3 > 0, 'Creator Continue Link tab timed out');
      await sleep(120);
      const contCheck = await evalJson(
        contCdp,
        `(() => {
          const access = window.__EDITOR_API__.getCreatorAccess();
          const overlayHidden = Boolean(document.querySelector('[data-testid="creator-lock-overlay"]')?.classList.contains('hidden'));
          const href = window.location.href;
          const beforeCoins = (window.__EDITOR_API__.getLevel().coins || []).length;
          window.__EDITOR_API__.addEntity('coin', 320, 180);
          const afterCoins = (window.__EDITOR_API__.getLevel().coins || []).length;
          return { access, overlayHidden, href, beforeCoins, afterCoins };
        })()`,
      );
      assertCheck(
        failures,
        contCheck?.access?.sealed === true &&
          contCheck?.access?.isCreator === true &&
          contCheck?.access?.isLocked === false &&
          contCheck?.overlayHidden === true &&
          !contCheck.href.includes('editKey') &&
          !contCheck.href.includes('smwk_') &&
          contCheck.afterCoins === contCheck.beforeCoins + 1,
        `Creator Continue URL auto-unlock/strip check failed: ${JSON.stringify(contCheck)}`,
      );
      assertTrackersClean(failures, 'CreatorContinueTab', contTrackers);
      wave6CreatorAuthReport.creatorContinue = {
        access: contCheck?.access,
        editKeyStrippedFromUrl: !contCheck?.href?.includes('editKey') && !contCheck?.href?.includes('smwk_'),
        coinsAdded: (contCheck?.afterCoins ?? 0) - (contCheck?.beforeCoins ?? 0),
      };
    },
    { incognito: true },
  );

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
    wave6CreatorAuth: wave6CreatorAuthReport,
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

  // Wave 7: Cycle all 4 3D Camera Presets, capture 15_3d_hero_preset.png, verify 3D Snapshot & Use-3D Share Card
  logStep('[Step 8a] Testing 4 3D Camera Presets, capture3dSnapshot() & 3D Share Card PNG...');
  const presetOrder = ['closeup', 'wide', 'gameplay', 'hero_angle'];
  const presetCheckResults = [];
  for (const presetId of presetOrder) {
    await clickSelector(mainCdp, `[data-testid="cam-preset-${presetId}"]`);
    await sleep(550);
    await evalJson(mainCdp, 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    const st = await evalJson(
      mainCdp,
      `(() => {
        const pressedBtns = [...document.querySelectorAll('[data-testid="cam-preset-group"] button')]
          .filter((b) => b.getAttribute('aria-pressed') === 'true')
          .map((b) => b.getAttribute('data-testid'));
        return {
          apiPreset: window.__EDITOR_API__.getCameraPreset(),
          statsPreset: window.__EDITOR_API__.get3dStats().cameraPreset,
          ariaPressed: document.querySelector('[data-testid="cam-preset-${presetId}"]')?.getAttribute('aria-pressed'),
          pressedBtns,
        };
      })()`,
    );
    presetCheckResults.push({ presetId, ...st });
    assertCheck(
      failures,
      st.apiPreset === presetId &&
        st.statsPreset === presetId &&
        st.ariaPressed === 'true' &&
        st.pressedBtns.length === 1 &&
        st.pressedBtns[0] === `cam-preset-${presetId}`,
      `3D Camera Preset ${presetId} check failed: ${JSON.stringify(st)}`,
    );
  }
  await evalJson(
    mainCdp,
    `new Promise((resolve) => {
      let n = 0;
      const tick = () => (++n >= 6 ? resolve(true) : requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    })`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '15_3d_hero_preset.png', report.shots);

  const snapshotUrl = await evalJson(mainCdp, 'window.__EDITOR_API__.capture3dSnapshot()');
  assertCheck(
    failures,
    typeof snapshotUrl === 'string' && snapshotUrl.startsWith('data:image/png;base64,') && snapshotUrl.length > 500,
    `capture3dSnapshot() returned invalid PNG URL (len=${snapshotUrl?.length ?? 0})`,
  );
  const shareCard3dStats = await evalJson(mainCdp, 'window.__EDITOR_API__.exportShareCardBlob({ use3dShot: true })');
  const shareCard2dStats = await evalJson(mainCdp, 'window.__EDITOR_API__.exportShareCardBlob({ use3dShot: false })');
  assertCheck(
    failures,
    shareCard3dStats?.width === 1200 &&
      shareCard3dStats?.height === 630 &&
      Number(shareCard3dStats?.sizeBytes) > 5000 &&
      shareCard2dStats?.width === 1200 &&
      shareCard2dStats?.height === 630 &&
      shareCard3dStats.sizeBytes !== shareCard2dStats.sizeBytes,
    `Use 3D Shot share card check failed: ${JSON.stringify({ shareCard3dStats, shareCard2dStats })}`,
  );
  // Restore Gameplay camera preset before instant playtest
  await clickSelector(mainCdp, '[data-testid="cam-preset-gameplay"]');
  await sleep(450);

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
  const playtestOverlayHide = await evalJson(
    mainCdp,
    `(() => {
      const pane = document.querySelector('.smw-3d-pane');
      const ov = document.querySelector('.smw-3d-overlay');
      const dock = document.querySelector('.smw-3d-preset-dock');
      const ovCs = ov ? getComputedStyle(ov) : null;
      const dockCs = dock ? getComputedStyle(dock) : null;
      return {
        paneIsPlaying: Boolean(pane?.classList.contains('is-playing')),
        ovOpacity: ovCs?.opacity ?? null,
        ovPointerEvents: ovCs?.pointerEvents ?? null,
        dockOpacity: dockCs?.opacity ?? null,
        dockPointerEvents: dockCs?.pointerEvents ?? null,
      };
    })()`,
  );
  assertCheck(
    failures,
    playtestOverlayHide.paneIsPlaying &&
      playtestOverlayHide.ovOpacity === '0' &&
      playtestOverlayHide.ovPointerEvents === 'none' &&
      playtestOverlayHide.dockOpacity === '0' &&
      playtestOverlayHide.dockPointerEvents === 'none',
    `Playtest HUD polish did not hide 3D overlay/preset dock: ${JSON.stringify(playtestOverlayHide)}`,
  );
  const playtestBestText = await evalJson(
    mainCdp,
    `document.querySelector('[data-testid="playtest-best-time"]')?.textContent?.trim() || ''`,
  );
  assertCheck(
    failures,
    /^Best:\s/.test(playtestBestText),
    `Playtest HUD missing [data-testid="playtest-best-time"] chip: ${JSON.stringify(playtestBestText)}`,
  );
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
    playtestBestText,
  };
  report.wave7StudioPro = {
    rulers: { rulersInitial, rulersOff, rulersOn },
    bookmarks: { bmSaveToast, bmJumpToast, bmSavedCamX, camBeforeAltJump, camAfterAltJump, apiBookmark2 },
    historyTimeline: {
      totalStates: timelineMetaBefore.length,
      jumpedToIndex: earlierEntry.index,
      jumpedEntityCount: earlierEntry.entityCount,
      restoredIndex: latestHistoryEntry.index,
      restoredEntityCount: latestHistoryEntry.entityCount,
      popBounds,
    },
    physicsGraph: {
      pathCount: graphBeforePreset.pathCount,
      beforeMetrics: graphBeforePreset.metrics,
      afterFloatyMetrics: graphAfterFloaty.metrics,
      curveChangedOnPreset: JSON.stringify(graphAfterFloaty.paths) !== JSON.stringify(graphBeforePreset.paths),
    },
    cameraPresets: presetCheckResults,
    snapshot3dPngLength: snapshotUrl?.length ?? 0,
    shareCard3dStats,
    shareCard2dStats,
  };

  // 8b. Wave 6A 10x Consecutive 3D Hot-Rebuild Leak Check + Sunpetal Skyway Showcase Template
  logStep('[Step 8b] Running 10x consecutive 3D hot-rebuild leak check & loading Sunpetal Skyway showcase...');
  await clickSelector(mainCdp, '[data-testid="view-mode-split"]');
  await wait3dSettled(mainCdp);
  const startRebuildSnap = await evalJson(mainCdp, 'window.__EDITOR_API__.get3dStats()');
  const rebuildSequence = [
    'blank_meadow',
    'sunpetal_skyway',
    '1-1',
    'sunpetal_skyway',
    '1-2',
    'sunpetal_skyway',
    '1-3',
    'sunpetal_skyway',
    'blank_meadow',
    'sunpetal_skyway',
  ];
  const rebuildSnapshots = [];
  for (const tplId of rebuildSequence) {
    const beforeRc = await evalJson(mainCdp, 'window.__EDITOR_API__.get3dStats().rebuildCount');
    const loadedOk = await evalJson(mainCdp, `window.__EDITOR_API__.loadTemplate(${JSON.stringify(tplId)})`);
    assertCheck(failures, loadedOk === true, `loadTemplate(${JSON.stringify(tplId)}) returned false`);
    await wait3dSettled(mainCdp, beforeRc + 1);
    const snap = await evalJson(mainCdp, 'window.__EDITOR_API__.get3dStats()');
    rebuildSnapshots.push({ tplId, geometries: snap.geometries, textures: snap.textures, programCount: snap.programCount, rebuildCount: snap.rebuildCount, contextLost: snap.contextLost });
  }
  const skywaySnapFirst = rebuildSnapshots[1];
  const skywaySnapLast = rebuildSnapshots[9];
  const texLeakDelta = Math.abs((skywaySnapLast?.textures ?? 0) - (skywaySnapFirst?.textures ?? 0));
  const geomLeakDelta = Math.abs((skywaySnapLast?.geometries ?? 0) - (skywaySnapFirst?.geometries ?? 0));
  const progLeakDelta = Math.abs((skywaySnapLast?.programCount ?? 0) - (skywaySnapFirst?.programCount ?? 0));
  assertCheck(
    failures,
    (skywaySnapLast?.rebuildCount ?? 0) >= (startRebuildSnap?.rebuildCount ?? 0) + 10,
    `Expected >= 10 3D rebuilds (${startRebuildSnap?.rebuildCount} -> ${skywaySnapLast?.rebuildCount})`,
  );
  assertCheck(
    failures,
    texLeakDelta <= 4 && geomLeakDelta <= 12 && progLeakDelta <= 4 && skywaySnapLast?.contextLost === false,
    `3D hot-rebuild memory growth exceeded bounds (first=${JSON.stringify(skywaySnapFirst)}, last=${JSON.stringify(skywaySnapLast)})`,
  );

  // Verify Sunpetal Skyway (currently loaded from step #10)
  await clickSelector(mainCdp, '[data-testid="btn-fit-course"]');
  const skywayCheck = await evalJson(
    mainCdp,
    `(() => {
      const lvl = window.__EDITOR_API__.getLevel();
      const s = window.__EDITOR_API__.getStats();
      return {
        id: lvl.id,
        name: lvl.name,
        phaseCode: lvl.phaseCode,
        screen_count: lvl.screen_count,
        defaultLighting: lvl.defaultLighting,
        validationIssueCount: s.validationIssueCount,
      };
    })()`,
  );
  assertCheck(
    failures,
    skywayCheck?.screen_count === 6 && skywayCheck?.defaultLighting === 'golden_hour' && skywayCheck?.validationIssueCount === 0,
    `Sunpetal Skyway metadata/validation mismatch: ${JSON.stringify(skywayCheck)}`,
  );
  // Frame Golden Hour skyway near world x~950px before screenshot
  const skyMiniPt = await evalJson(
    mainCdp,
    `(() => {
      const r = document.querySelector('[data-testid="minimap-canvas"]')?.getBoundingClientRect();
      return r ? { x: r.left + r.width * 0.40, y: r.top + r.height * 0.5 } : null;
    })()`,
  );
  if (skyMiniPt) {
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: skyMiniPt.x, y: skyMiniPt.y, button: 'none' });
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: skyMiniPt.x, y: skyMiniPt.y, button: 'left', clickCount: 1 });
    await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: skyMiniPt.x, y: skyMiniPt.y, button: 'left', clickCount: 1 });
  }
  await waitForCondition(mainCdp, 'window.__EDITOR_API__.get3dStats().cameraX >= 700', IS_SOFTWARE_GL ? 30000 : 5000, 150);
  const desktop3dDockCheck = await evalJson(
    mainCdp,
    `(() => {
      const pane = document.querySelector('.smw-3d-pane');
      const ov = document.querySelector('.smw-3d-overlay');
      const dock = document.querySelector('.smw-3d-preset-dock');
      const pr = pane?.getBoundingClientRect();
      const or = ov?.getBoundingClientRect();
      const dr = dock?.getBoundingClientRect();
      const childTops = ov ? [...ov.children].map((c) => Math.round(c.getBoundingClientRect().top)) : [];
      const rowSpread = childTops.length > 0 ? Math.max(...childTops) - Math.min(...childTops) : 999;
      return {
        ovHeight: or ? Math.round(or.height) : 0,
        rowSpread,
        dockBottomRight: Boolean(
          pr && dr && dr.right <= pr.right + 1 && dr.bottom <= pr.bottom + 1 && dr.top >= pr.top + pr.height * 0.5,
        ),
      };
    })()`,
  );
  assertCheck(
    failures,
    desktop3dDockCheck.ovHeight <= 42 && desktop3dDockCheck.rowSpread <= 6 && desktop3dDockCheck.dockBottomRight,
    `3D single-row header or bottom-right preset dock layout mismatch: ${JSON.stringify(desktop3dDockCheck)}`,
  );
  report.wave8Polish = { rulerOverlayClearance, playtestOverlayHide, desktop3dDockCheck };
  await captureShot(mainCdp, SCREENSHOT_DIR, '10_sunpetal_skyway.png', report.shots);

  report.wave6HotRebuildAndShowcase = {
    startRebuildCount: startRebuildSnap?.rebuildCount ?? 0,
    endRebuildCount: skywaySnapLast?.rebuildCount ?? 0,
    skywayFirst: skywaySnapFirst,
    skywayLast: skywaySnapLast,
    deltas: { textures: texLeakDelta, geometries: geomLeakDelta, programs: progLeakDelta },
    skywayCheck,
  };

  // 9. Responsive Tablet Viewport (1024x768) + Wave 6B Tablet (768x1024) & Mobile (390x844) Drawers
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

  // 9b. Wave 6B Responsive Tablet (768x1024) & Mobile (390x844) Auto-Collapse, Mutual Exclusion & Scrim Dismiss
  logStep('[Step 9b] Checking 768x1024 tablet & 390x844 mobile auto-collapsed drawers, scrim dismiss & 0px overflow...');
  // Re-open both rails while still >= 1024px so crossing below 1024px tests responsive auto-collapse
  await evalJson(
    mainCdp,
    `(() => {
      const left = document.querySelector('[data-testid="left-rail"]');
      const right = document.querySelector('[data-testid="right-rail"]');
      if (left?.classList.contains('collapsed')) document.querySelector('[data-testid="btn-toggle-left-rail"]')?.click();
      if (right?.classList.contains('collapsed')) document.querySelector('[data-testid="btn-toggle-right-rail"]')?.click();
      window.dispatchEvent(new Event('resize'));
      return true;
    })()`,
  );
  await sleep(120);

  await mainCdp.send('Emulation.setDeviceMetricsOverride', {
    width: 768,
    height: 1024,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await evalJson(mainCdp, '(() => { window.dispatchEvent(new Event("resize")); return true; })()');
  await sleep(350);
  await wait3dSettled(mainCdp);

  const tablet768Check = await evalJson(
    mainCdp,
    `(() => {
      const left = document.querySelector('[data-testid="left-rail"]');
      const right = document.querySelector('[data-testid="right-rail"]');
      return {
        innerW: window.innerWidth,
        scrollW: document.documentElement.scrollWidth,
        bodyScrollW: document.body.scrollWidth,
        leftCollapsed: Boolean(left?.classList.contains('collapsed')),
        rightCollapsed: Boolean(right?.classList.contains('collapsed')),
      };
    })()`,
  );
  assertCheck(
    failures,
    tablet768Check.scrollW <= 768 && tablet768Check.bodyScrollW <= 768,
    `Tablet 768x1024 horizontal overflow: ${JSON.stringify(tablet768Check)}`,
  );
  assertCheck(
    failures,
    tablet768Check.leftCollapsed && tablet768Check.rightCollapsed,
    `Drawers did not auto-collapse at 768x1024: ${JSON.stringify(tablet768Check)}`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '11_tablet_768.png', report.shots);

  // Test Left toggle -> Right mutual exclusion -> Scrim click dismiss at 768x1024
  await clickSelector(mainCdp, '[data-testid="btn-toggle-left-rail"]');
  await sleep(120);
  const drawer768Left = await evalJson(
    mainCdp,
    `({
      leftCollapsed: document.querySelector('[data-testid="left-rail"]')?.classList.contains('collapsed') === true,
      rightCollapsed: document.querySelector('[data-testid="right-rail"]')?.classList.contains('collapsed') === true,
      scrimHidden: document.querySelector('.smw-drawer-scrim')?.classList.contains('hidden') === true,
      ariaLeft: document.querySelector('[data-testid="btn-toggle-left-rail"]')?.getAttribute('aria-expanded'),
    })`,
  );
  await clickSelector(mainCdp, '[data-testid="btn-toggle-right-rail"]');
  await sleep(120);
  const drawer768Right = await evalJson(
    mainCdp,
    `({
      leftCollapsed: document.querySelector('[data-testid="left-rail"]')?.classList.contains('collapsed') === true,
      rightCollapsed: document.querySelector('[data-testid="right-rail"]')?.classList.contains('collapsed') === true,
      scrimHidden: document.querySelector('.smw-drawer-scrim')?.classList.contains('hidden') === true,
      ariaRight: document.querySelector('[data-testid="btn-toggle-right-rail"]')?.getAttribute('aria-expanded'),
    })`,
  );
  // Dismiss via .smw-drawer-scrim click on exposed left workspace edge
  const scrimPt768 = await evalJson(
    mainCdp,
    `(() => {
      const r = document.querySelector('.smw-drawer-scrim')?.getBoundingClientRect();
      return r ? { x: r.left + 16, y: r.top + Math.max(24, r.height * 0.5) } : { x: 24, y: 420 };
    })()`,
  );
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: scrimPt768.x, y: scrimPt768.y, button: 'none' });
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: scrimPt768.x, y: scrimPt768.y, button: 'left', clickCount: 1 });
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: scrimPt768.x, y: scrimPt768.y, button: 'left', clickCount: 1 });
  await sleep(120);
  const drawer768Scrim = await evalJson(
    mainCdp,
    `({
      leftCollapsed: document.querySelector('[data-testid="left-rail"]')?.classList.contains('collapsed') === true,
      rightCollapsed: document.querySelector('[data-testid="right-rail"]')?.classList.contains('collapsed') === true,
      scrimHidden: document.querySelector('.smw-drawer-scrim')?.classList.contains('hidden') === true,
    })`,
  );
  assertCheck(
    failures,
    !drawer768Left.leftCollapsed && drawer768Left.rightCollapsed && !drawer768Left.scrimHidden && drawer768Left.ariaLeft === 'true',
    `768px Left drawer toggle check failed: ${JSON.stringify(drawer768Left)}`,
  );
  assertCheck(
    failures,
    drawer768Right.leftCollapsed && !drawer768Right.rightCollapsed && !drawer768Right.scrimHidden && drawer768Right.ariaRight === 'true',
    `768px Right drawer mutual-exclusion check failed: ${JSON.stringify(drawer768Right)}`,
  );
  assertCheck(
    failures,
    drawer768Scrim.leftCollapsed && drawer768Scrim.rightCollapsed && drawer768Scrim.scrimHidden,
    `768px Scrim dismiss failed: ${JSON.stringify(drawer768Scrim)}`,
  );

  // Mobile 390x844 viewport check
  await mainCdp.send('Emulation.setDeviceMetricsOverride', {
    width: 390,
    height: 844,
    deviceScaleFactor: 2,
    mobile: true,
  });
  if (IS_SOFTWARE_GL) {
    await mainCdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  }
  await evalJson(mainCdp, '(() => { window.dispatchEvent(new Event("resize")); return true; })()');
  await sleep(350);
  await wait3dSettled(mainCdp);

  const mobile390Check = await evalJson(
    mainCdp,
    `(() => {
      const split = document.querySelector('[data-testid="split-stage"]');
      return {
        innerW: window.innerWidth,
        scrollW: document.documentElement.scrollWidth,
        bodyScrollW: document.body.scrollWidth,
        splitFlexDir: split ? getComputedStyle(split).flexDirection : '',
        leftCollapsed: document.querySelector('[data-testid="left-rail"]')?.classList.contains('collapsed') === true,
        rightCollapsed: document.querySelector('[data-testid="right-rail"]')?.classList.contains('collapsed') === true,
      };
    })()`,
  );
  assertCheck(
    failures,
    mobile390Check.scrollW <= 390 && mobile390Check.bodyScrollW <= 390,
    `Mobile 390x844 horizontal overflow: ${JSON.stringify(mobile390Check)}`,
  );
  assertCheck(
    failures,
    mobile390Check.splitFlexDir === 'column' && mobile390Check.leftCollapsed && mobile390Check.rightCollapsed,
    `Mobile 390x844 stacked split or auto-collapse check failed: ${JSON.stringify(mobile390Check)}`,
  );
  await captureShot(mainCdp, SCREENSHOT_DIR, '12_mobile_390.png', report.shots);

  // Verify 390px mobile drawer toggle + mutual exclusion + scrim dismiss with 0px overflow
  await clickSelector(mainCdp, '[data-testid="btn-toggle-left-rail"]');
  await sleep(100);
  await clickSelector(mainCdp, '[data-testid="btn-toggle-right-rail"]');
  await sleep(100);
  const mobileDrawerCheck = await evalJson(
    mainCdp,
    `({
      scrollW: document.documentElement.scrollWidth,
      leftCollapsed: document.querySelector('[data-testid="left-rail"]')?.classList.contains('collapsed') === true,
      rightCollapsed: document.querySelector('[data-testid="right-rail"]')?.classList.contains('collapsed') === true,
      scrimHidden: document.querySelector('.smw-drawer-scrim')?.classList.contains('hidden') === true,
    })`,
  );
  const scrimPtMobile = await evalJson(
    mainCdp,
    `(() => {
      const r = document.querySelector('.smw-drawer-scrim')?.getBoundingClientRect();
      return r ? { x: r.left + 14, y: r.top + Math.max(24, r.height * 0.5) } : { x: 24, y: 420 };
    })()`,
  );
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: scrimPtMobile.x, y: scrimPtMobile.y, button: 'none' });
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: scrimPtMobile.x, y: scrimPtMobile.y, button: 'left', clickCount: 1 });
  await mainCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: scrimPtMobile.x, y: scrimPtMobile.y, button: 'left', clickCount: 1 });
  await sleep(100);
  const mobileScrimAfter = await evalJson(
    mainCdp,
    `document.querySelector('.smw-drawer-scrim')?.classList.contains('hidden') === true`,
  );
  assertCheck(
    failures,
    mobileDrawerCheck.scrollW <= 390 &&
      mobileDrawerCheck.leftCollapsed &&
      !mobileDrawerCheck.rightCollapsed &&
      !mobileDrawerCheck.scrimHidden &&
      mobileScrimAfter === true,
    `Mobile 390x844 drawer mutual-exclusion or scrim dismiss failed: ${JSON.stringify({ mobileDrawerCheck, mobileScrimAfter })}`,
  );

  report.wave6ResponsiveDrawers = {
    tablet768: tablet768Check,
    drawer768: { left: drawer768Left, right: drawer768Right, scrim: drawer768Scrim },
    mobile390: mobile390Check,
    mobileDrawer: { ...mobileDrawerCheck, scrimDismissed: mobileScrimAfter },
  };

  // Final runtime hygiene gate for primary Studio session
  assertTrackersClean(failures, 'StudioMainSession', mainTrackers);

  // Pause unused background Studio 3D WebGL loop on mainCdp so Steps 10 & 11 run with zero SwiftShader GPU contention
  await evalJson(mainCdp, `window.__EDITOR_API__.setViewMode('2d')`);

  // 10. Wave 8 Service Worker Offline /editor/ Reload Proof
  logStep('[Step 10] Verifying Service Worker offline reload of /editor/ & capturing 19_offline_pwa_editor.png...');
  await withFreshTab(
    mainCdp,
    cdpPort,
    1440,
    900,
    async (offCdp, offTrackers) => {
      await offCdp.send('Page.navigate', { url: EDITOR_URL });
      const onlineBootMs = await waitEditorReady(offCdp);
      assertCheck(failures, onlineBootMs > 0, 'PWA online warm tab timed out waiting for __EDITOR_READY__');
      await wait3dSettled(offCdp);
      await evalJson(offCdp, '(async () => { await navigator.serviceWorker.ready; return true; })()');
      await sleep(400);
      let swOnline = await evalJson(offCdp, 'window.__EDITOR_API__.getPwaStatus()');
      if (!swOnline?.swControlled) {
        await offCdp.send('Page.reload', { ignoreCache: false });
        await waitEditorReady(offCdp);
        await evalJson(offCdp, '(async () => { await navigator.serviceWorker.ready; return true; })()');
        await sleep(300);
        swOnline = await evalJson(offCdp, 'window.__EDITOR_API__.getPwaStatus()');
      }
      await waitForCondition(
        offCdp,
        `(async () => {
          const required = new Set([new URL(window.location.pathname, window.location.href).href]);
          document.querySelectorAll('script[src], link[rel="stylesheet"][href], link[rel="modulepreload"][href]').forEach((el) => {
            const raw = el.getAttribute('src') || el.getAttribute('href');
            if (!raw) return;
            try {
              const u = new URL(raw, window.location.href);
              if (u.origin === window.location.origin) required.add(u.href);
            } catch {}
          });
          const cached = new Set();
          const names = await caches.keys();
          for (const n of names) {
            const c = await caches.open(n);
            for (const k of await c.keys()) cached.add(k.url);
          }
          for (const reqUrl of required) {
            if (!cached.has(reqUrl)) return false;
          }
          return cached.size > 0;
        })()`,
        20000,
        200,
      );

      // Clear online trackers right before switching Chromium CDP offline
      offTrackers.errors.length = 0;
      offTrackers.autoplayWarnings.length = 0;
      offTrackers.webglWarnings.length = 0;
      offTrackers.badHttp.length = 0;
      offTrackers.requestFailed.length = 0;

      const offlineSwResponses = [];
      offCdp.on('Network.responseReceived', (p) => {
        if (p.response?.fromServiceWorker) {
          offlineSwResponses.push({ url: p.response.url, status: p.response.status, type: p.type });
        }
      });

      await offCdp.send('Network.emulateNetworkConditions', {
        offline: true,
        latency: 0,
        downloadThroughput: 0,
        uploadThroughput: 0,
      });
      try {
        await offCdp.send('Page.reload', { ignoreCache: false });
        const offBootMs = await waitEditorReady(offCdp);
        assertCheck(failures, offBootMs > 0, 'Offline Studio reload timed out waiting for __EDITOR_READY__');
        if (offBootMs > 0) {
          await wait3dSettled(offCdp);
          await sleep(300);
          const offCheck = await evalJson(
            offCdp,
            `(() => {
              const stats = window.__EDITOR_API__.getStats();
              const pwa = window.__EDITOR_API__.getPwaStatus();
              const c2d = document.querySelector('[data-testid="canvas2d-host"] canvas')?.getBoundingClientRect();
              const topbar = document.querySelector('.smw-topbar')?.getBoundingClientRect();
              return {
                ready: window.__EDITOR_READY__ === true && stats?.ready === true,
                levelName: stats?.levelName ?? null,
                pwa,
                canvas2dVisible: Boolean(c2d && c2d.width > 100 && c2d.height > 100),
                topbarVisible: Boolean(topbar && topbar.width > 500 && topbar.height > 20),
              };
            })()`,
          );
          const offPageErrors = offTrackers.errors.filter((e) => e.startsWith('pageerror:'));
          const docSwOk = offlineSwResponses.some((r) => /\/editor\/?(?:\?.*)?$/.test(r.url) && r.status === 200);
          const jsSwOk = offlineSwResponses.some((r) => /\/assets\/.*\.js/.test(r.url) && r.status === 200);
          const cssSwOk = offlineSwResponses.some((r) => /\/assets\/.*\.css/.test(r.url) && r.status === 200);
          assertCheck(
            failures,
            offCheck.ready &&
              offCheck.canvas2dVisible &&
              offCheck.topbarVisible &&
              offCheck.pwa?.swControlled === true &&
              docSwOk &&
              jsSwOk &&
              cssSwOk &&
              offPageErrors.length === 0,
            `Offline Studio PWA reload failed: ${JSON.stringify({ offCheck, docSwOk, jsSwOk, cssSwOk, offPageErrors, errors: offTrackers.errors })}`,
          );
          await captureShot(offCdp, SCREENSHOT_DIR, '19_offline_pwa_editor.png', report.shots);
          report.wave8Pwa = {
            ...report.wave8Pwa,
            swOnline,
            offline: {
              offBootMs,
              ...offCheck,
              swResponseCount: offlineSwResponses.length,
              docSwOk,
              jsSwOk,
              cssSwOk,
              pageErrorCount: offPageErrors.length,
              consoleErrorCount: offTrackers.errors.length,
            },
          };
        }
      } finally {
        await offCdp.send('Network.emulateNetworkConditions', {
          offline: false,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1,
        });
      }
    },
    { incognito: false },
  );
  } // end if (!onlyAbout404)

  // 11. Wave 9 & 10: /about/ Animated Showcase, Mood Switcher, 5 Coins, Pix/BMC Support & Responsive Zero Overflow
  const ABOUT_URL = new URL('../about/', EDITOR_URL).href;
  logStep(`[Step 11] Verifying /about/ showcase at ${ABOUT_URL}...`);
  report.aboutShots = {};
  await withFreshTab(
    mainCdp,
    cdpPort,
    1440,
    900,
    async (aboutCdp, aboutTrackers) => {
      await aboutCdp.send('Page.navigate', { url: ABOUT_URL });
      const aboutReady = await waitForCondition(
        aboutCdp,
        `window.__ABOUT_READY__ === true && Boolean(document.querySelector('#about-hero-canvas')?.width > 0)`,
        IS_SOFTWARE_GL ? 60000 : 15000,
        100,
      );
      assertCheck(failures, Boolean(aboutReady), '/about/ timed out waiting for __ABOUT_READY__ & hero canvas');
      await evalJson(aboutCdp, `(async () => { if (document.fonts?.ready) await document.fonts.ready; return true; })()`);
      await sleep(300);

      const desktopOverflow = await evalJson(
        aboutCdp,
        `({ innerW: window.innerWidth, scrollW: Math.round(document.documentElement.scrollWidth) })`,
      );
      assertCheck(
        failures,
        desktopOverflow.scrollW <= desktopOverflow.innerW,
        `/about/ desktop 1440px horizontal overflow: ${JSON.stringify(desktopOverflow)}`,
      );
      await captureShot(aboutCdp, ABOUT_SHOT_DIR, '01_about_hero_desktop.png', report.aboutShots);

      // Cycle all 5 lighting moods and assert --sky-top + diorama mood update
      const moodIds = ['sunny', 'misty_dawn', 'golden_hour', 'twilight_dusk', 'alpenglow_sunset'];
      const moodResults = [];
      let prevSkyTop = '';
      for (const moodId of moodIds) {
        await clickSelector(aboutCdp, `[data-testid="mood-${moodId}"]`);
        if (prevSkyTop) {
          await waitForCondition(
            aboutCdp,
            `getComputedStyle(document.documentElement).getPropertyValue('--sky-top').trim() !== ${JSON.stringify(prevSkyTop)}`,
            10000,
            120,
          );
        } else {
          await sleep(100);
        }
        const state = await evalJson(
          aboutCdp,
          `({
            mood: document.documentElement.dataset.mood,
            canvasMood: document.getElementById('about-hero-canvas')?.dataset.mood ?? null,
            aurora: document.getElementById('about-hero-canvas')?.dataset.aurora ?? null,
            skyTop: getComputedStyle(document.documentElement).getPropertyValue('--sky-top').trim(),
          })`,
        );
        assertCheck(
          failures,
          state?.mood === moodId && state?.canvasMood === moodId && Boolean(state?.skyTop),
          `/about/ mood switch failed for ${moodId}: ${JSON.stringify(state)}`,
        );
        prevSkyTop = state?.skyTop || prevSkyTop;
        moodResults.push({ moodId, ...state });
      }
      const uniqueSkyTops = new Set(moodResults.map((m) => m.skyTop)).size;
      assertCheck(
        failures,
        uniqueSkyTops >= 4,
        `/about/ moods did not produce distinct --sky-top values: ${JSON.stringify(moodResults)}`,
      );

      // Twilight Dusk + Whimsy Aurora toggle -> capture 02_about_twilight_whimsy.png
      await clickSelector(aboutCdp, '[data-testid="mood-twilight_dusk"]');
      await clickSelector(aboutCdp, '[data-testid="whimsy-toggle"]');
      await sleep(250);
      const whimsyState = await evalJson(
        aboutCdp,
        `({
          mood: document.documentElement.dataset.mood,
          whimsy: document.documentElement.dataset.whimsy,
          checked: document.getElementById('whimsy-toggle')?.getAttribute('aria-checked'),
          aurora: document.getElementById('about-hero-canvas')?.dataset.aurora,
        })`,
      );
      assertCheck(
        failures,
        whimsyState?.mood === 'twilight_dusk' &&
          whimsyState?.whimsy === 'on' &&
          whimsyState?.checked === 'true' &&
          whimsyState?.aurora === 'on',
        `/about/ Twilight + Whimsy toggle failed: ${JSON.stringify(whimsyState)}`,
      );
      await captureShot(aboutCdp, ABOUT_SHOT_DIR, '02_about_twilight_whimsy.png', report.aboutShots);

      // Scroll to Art / Process chapters -> capture 03_about_art_process.png
      await evalJson(
        aboutCdp,
        `(() => { document.getElementById('art')?.scrollIntoView({ behavior: 'instant', block: 'start' }); return true; })()`,
      );
      await sleep(500);
      await captureShot(aboutCdp, ABOUT_SHOT_DIR, '03_about_art_process.png', report.aboutShots);

      // Collect all 5 Easter-egg coins
      for (let c = 1; c <= 5; c++) {
        await clickSelector(aboutCdp, `.meadow-coin[data-coin="${c}"]`);
        await sleep(60);
      }
      const coinState = await evalJson(
        aboutCdp,
        `({
          pillText: document.querySelector('[data-testid="about-coin-pill"]')?.textContent?.trim() ?? '',
          datasetCoins: document.documentElement.dataset.coins ?? null,
          isExplorer: Boolean(document.querySelector('[data-testid="about-coin-pill"]')?.classList.contains('is-explorer')),
        })`,
      );
      assertCheck(
        failures,
        coinState?.pillText.includes('Coins: 5/5') && coinState?.datasetCoins === '5' && coinState?.isExplorer === true,
        `/about/ 5-coin Easter egg check failed: ${JSON.stringify(coinState)}`,
      );

      // Scroll to #support -> wait for reveal transition -> verify BuyMeACoffee link + Pix key + Pix copy toast
      await evalJson(
        aboutCdp,
        `(() => { document.getElementById('support')?.scrollIntoView({ behavior: 'instant', block: 'center' }); return true; })()`,
      );
      await waitForCondition(
        aboutCdp,
        `Boolean(document.querySelector('#support .support-card')?.classList.contains('in'))`,
        5000,
        60,
      );
      await sleep(700);
      await installClipboardSpy(aboutCdp);
      await clickSelector(aboutCdp, '#pix-copy');
      await waitForCondition(
        aboutCdp,
        `document.getElementById('about-toast')?.classList.contains('show') && document.getElementById('about-toast')?.textContent?.trim() === 'Pix key copied'`,
        8000,
        50,
      );
      await captureShot(aboutCdp, ABOUT_SHOT_DIR, '04_about_support_panel.png', report.aboutShots);
      const supportCheck = await evalJson(
        aboutCdp,
        `(() => {
          const bmc = document.getElementById('support-bmc');
          const pix = document.getElementById('pix-key');
          const toast = document.getElementById('about-toast');
          return {
            bmcHref: bmc?.getAttribute('href') ?? null,
            bmcTarget: bmc?.getAttribute('target') ?? null,
            bmcRel: bmc?.getAttribute('rel') ?? null,
            pixKey: pix?.textContent?.trim() ?? null,
            toastText: toast?.textContent?.trim() ?? null,
            copiedText: window.__E2E_LAST_CLIPBOARD__ ?? null,
          };
        })()`,
      );
      assertCheck(
        failures,
        supportCheck?.bmcHref === 'https://buymeacoffee.com/jonathanperis' &&
          supportCheck?.bmcTarget === '_blank' &&
          /\bnoopener\b/.test(supportCheck?.bmcRel || '') &&
          supportCheck?.pixKey === '19362f78-50ac-49fc-ad02-a67527d15e5a' &&
          supportCheck?.toastText === 'Pix key copied',
        `/about/ support panel check failed: ${JSON.stringify(supportCheck)}`,
      );

      // Responsive 768x1024 check
      await aboutCdp.send('Emulation.setDeviceMetricsOverride', {
        width: 768,
        height: 1024,
        deviceScaleFactor: 1,
        mobile: true,
      });
      await sleep(150);
      const tablet768Overflow = await evalJson(
        aboutCdp,
        `({ innerW: window.innerWidth, scrollW: Math.round(document.documentElement.scrollWidth) })`,
      );
      assertCheck(
        failures,
        tablet768Overflow.scrollW <= 768,
        `/about/ tablet 768x1024 horizontal overflow: ${JSON.stringify(tablet768Overflow)}`,
      );

      // Responsive 390x844 mobile check -> capture 05_about_mobile_390.png
      await aboutCdp.send('Emulation.setDeviceMetricsOverride', {
        width: 390,
        height: 844,
        deviceScaleFactor: 1,
        mobile: true,
      });
      await evalJson(aboutCdp, `(() => { window.scrollTo({ top: 0, behavior: 'instant' }); return true; })()`);
      await sleep(300);
      const mobile390Overflow = await evalJson(
        aboutCdp,
        `(() => {
          const pill = document.querySelector('[data-testid="about-coin-pill"]');
          const play = document.querySelector('[data-testid="nav-play"]');
          const studio = document.querySelector('[data-testid="nav-studio"]');
          const pr = pill?.getBoundingClientRect();
          const plr = play?.getBoundingClientRect();
          const sr = studio?.getBoundingClientRect();
          return {
            innerW: window.innerWidth,
            scrollW: Math.round(document.documentElement.scrollWidth),
            pillText: pill?.textContent?.trim() ?? '',
            pillScrollW: pill ? Math.round(pill.scrollWidth) : 0,
            pillClientW: pill ? Math.round(pill.clientWidth) : 0,
            pillRight: pr ? Math.round(pr.right) : 0,
            playRight: plr ? Math.round(plr.right) : 0,
            studioRight: sr ? Math.round(sr.right) : 0,
          };
        })()`,
      );
      assertCheck(
        failures,
        mobile390Overflow.scrollW <= 390 &&
          mobile390Overflow.pillScrollW <= mobile390Overflow.pillClientW &&
          mobile390Overflow.pillRight <= 390 &&
          mobile390Overflow.playRight <= 390 &&
          mobile390Overflow.studioRight <= 390,
        `/about/ mobile 390x844 overflow or .coin-pill clip: ${JSON.stringify(mobile390Overflow)}`,
      );
      await captureShot(aboutCdp, ABOUT_SHOT_DIR, '05_about_mobile_390.png', report.aboutShots);

      assertTrackersClean(failures, 'AboutTab', aboutTrackers);
      report.wave9About = {
        aboutUrl: ABOUT_URL,
        desktopOverflow,
        tablet768Overflow,
        mobile390Overflow,
        moodResults,
        whimsyState,
        coinState,
        supportCheck,
      };
    },
    { incognito: true },
  );

  // 12. Wave 11: Custom Animated 404 Page E2E (shallow + deep nested paths, mood cycle, Mango hop, 0 subresource 404s)
  const ROOT_BASE_URL = MAIN_GAME_URL.endsWith('/') ? MAIN_GAME_URL : `${MAIN_GAME_URL}/`;
  const NOT_FOUND_SHALLOW_URL = `${ROOT_BASE_URL}testing404`;
  const NOT_FOUND_DEEP_URL = `${ROOT_BASE_URL}nested/deep/testing404`;
  logStep(`[Step 12] Verifying custom 404.html at ${NOT_FOUND_SHALLOW_URL} and ${NOT_FOUND_DEEP_URL}...`);
  const notFoundResults = {};
  for (const [key, target404Url, captureShots] of [
    ['shallow', NOT_FOUND_SHALLOW_URL, true],
    ['nested', NOT_FOUND_DEEP_URL, false],
  ]) {
    await withFreshTab(
      mainCdp,
      cdpPort,
      1440,
      900,
      async (nfCdp, nfTrackers) => {
        let docStatus = null;
        nfCdp.on('Network.responseReceived', (p) => {
          if (p.type === 'Document' && p.response?.url === target404Url) {
            docStatus = p.response.status;
          }
        });
        await nfCdp.send('Page.navigate', { url: target404Url });
        const nfReady = await waitForCondition(
          nfCdp,
          `Boolean(document.getElementById('lost-heading') && document.getElementById('lost-diorama')?.width > 0)`,
          IS_SOFTWARE_GL ? 60000 : 15000,
          100,
        );
        assertCheck(failures, Boolean(nfReady), `404 page (${key}) failed to render #lost-heading / #lost-diorama`);
        await evalJson(nfCdp, `(async () => { if (document.fonts?.ready) await document.fonts.ready; return true; })()`);
        await sleep(300);

        const expectedPath = new URL(target404Url).pathname;
        const pageCheck = await evalJson(
          nfCdp,
          `({
            heading: document.getElementById('lost-heading')?.textContent?.trim() ?? '',
            lostPath: document.getElementById('lost-path')?.textContent?.trim() ?? '',
            playHref: document.getElementById('btn-404-play')?.href ?? '',
            studioHref: document.getElementById('btn-404-studio')?.href ?? '',
            aboutHref: document.getElementById('btn-404-about')?.href ?? '',
            moodInitial: document.documentElement.dataset.mood ?? null,
            innerW: window.innerWidth,
            scrollW: Math.round(document.documentElement.scrollWidth),
          })`,
        );
        assertCheck(failures, docStatus === 404, `Expected HTTP 404 for ${target404Url}, got ${docStatus}`);
        assertCheck(
          failures,
          pageCheck?.heading.includes('Off the Meadow Map!') && pageCheck?.lostPath === expectedPath,
          `404 page (${key}) heading/path mismatch (expected ${expectedPath}): ${JSON.stringify(pageCheck)}`,
        );
        assertCheck(
          failures,
          pageCheck?.playHref === ROOT_BASE_URL &&
            pageCheck?.studioHref === `${ROOT_BASE_URL}editor/` &&
            pageCheck?.aboutHref === `${ROOT_BASE_URL}about/`,
          `404 page (${key}) dynamic BASE links mismatch: ${JSON.stringify(pageCheck)}`,
        );
        assertCheck(
          failures,
          pageCheck?.scrollW <= 1440,
          `404 page (${key}) desktop 1440px horizontal overflow: ${JSON.stringify(pageCheck)}`,
        );

        let moodCycle = null;
        let hopCheck = null;
        let mobile390 = null;
        if (captureShots) {
          await captureShot(nfCdp, SCREENSHOT_DIR, '01_404_desktop.png', report.shots);

          // Cycle #btn-404-mood (twilight -> sunny -> golden -> twilight)
          const moods = [pageCheck.moodInitial];
          for (let i = 0; i < 3; i++) {
            await clickSelector(nfCdp, '#btn-404-mood');
            await sleep(80);
            moods.push(await evalJson(nfCdp, `document.documentElement.dataset.mood ?? null`));
          }
          moodCycle = moods;
          assertCheck(
            failures,
            moods[0] === 'twilight' && moods[1] === 'sunny' && moods[2] === 'golden' && moods[3] === 'twilight',
            `404 mood cycle unexpected: ${JSON.stringify(moods)}`,
          );

          // Click #lost-diorama + press Space -> verify Mango hop coin burst increments #hop-count-val
          const hopBefore = Number(await evalJson(nfCdp, `document.getElementById('hop-count-val')?.textContent?.trim() ?? '0'`));
          await nfCdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 820, button: 'none' });
          await nfCdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 720, y: 820, button: 'left', clickCount: 1 });
          await nfCdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 720, y: 820, button: 'left', clickCount: 1 });
          await sleep(120);
          const hopAfterClick = Number(await evalJson(nfCdp, `document.getElementById('hop-count-val')?.textContent?.trim() ?? '0'`));
          await dispatchKey(nfCdp, 'keyDown', ' ', 'Space');
          await dispatchKey(nfCdp, 'keyUp', ' ', 'Space');
          await sleep(120);
          const hopAfterSpace = Number(await evalJson(nfCdp, `document.getElementById('hop-count-val')?.textContent?.trim() ?? '0'`));
          hopCheck = { hopBefore, hopAfterClick, hopAfterSpace };
          assertCheck(
            failures,
            hopAfterClick > hopBefore && hopAfterSpace > hopAfterClick,
            `404 Mango hop counter did not increment on click + Space: ${JSON.stringify(hopCheck)}`,
          );

          // Mobile 390x844 check -> capture 02_404_mobile_390.png
          await nfCdp.send('Emulation.setDeviceMetricsOverride', {
            width: 390,
            height: 844,
            deviceScaleFactor: 1,
            mobile: true,
          });
          await sleep(250);
          mobile390 = await evalJson(
            nfCdp,
            `({ innerW: window.innerWidth, scrollW: Math.round(document.documentElement.scrollWidth) })`,
          );
          assertCheck(
            failures,
            mobile390.scrollW <= 390,
            `404 page mobile 390x844 horizontal overflow: ${JSON.stringify(mobile390)}`,
          );
          await captureShot(nfCdp, SCREENSHOT_DIR, '02_404_mobile_390.png', report.shots);
        }

        // Ignore ONLY the intentional main-document 404 response & Chromium's resource-404 log for target404Url
        const filteredBadHttp = nfTrackers.badHttp.filter((entry) => entry !== `404 ${target404Url}`);
        const filteredErrors = nfTrackers.errors.filter(
          (entry) => !/^log\.error: Failed to load resource: the server responded with a status of 404/i.test(entry),
        );
        assertCheck(
          failures,
          filteredBadHttp.length === 0,
          `[404Tab:${key}] unexpected subresource HTTP >= 400: ${filteredBadHttp.join(' | ')}`,
        );
        assertCheck(
          failures,
          filteredErrors.length === 0,
          `[404Tab:${key}] console/page errors: ${filteredErrors.join(' | ')}`,
        );
        assertCheck(
          failures,
          nfTrackers.requestFailed.length === 0,
          `[404Tab:${key}] failed network requests: ${nfTrackers.requestFailed.join(' | ')}`,
        );
        notFoundResults[key] = {
          url: target404Url,
          docStatus,
          pageCheck,
          moodCycle,
          hopCheck,
          mobile390,
          subresourceBadHttp: filteredBadHttp,
        };
      },
      { incognito: true },
    );
  }
  report.wave11NotFound = notFoundResults;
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
