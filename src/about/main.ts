/**
 * /about/ entry: animated showcase (clay diorama hero, mood switcher, scroll reveals,
 * meadow-coin Easter egg, Pix copy) + offline PWA registration.
 * Deliberately independent of the game and Studio bundles.
 */
import { Diorama } from './diorama';
import { DEFAULT_MOOD_ID, getMood } from './moods';

declare global {
  interface Window {
    __ABOUT_READY__?: boolean;
  }
}

const PIX_KEY = '19362f78-50ac-49fc-ad02-a67527d15e5a';
const COIN_TOTAL = 5;
const COIN_STORAGE_KEY = 'smw-about-coins';

const root = document.documentElement;
root.classList.add('js');

const reducedMotionQuery =
  typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
const reducedMotion = reducedMotionQuery?.matches ?? false;

/* ---------------------------------------------------------------- toast */
let toastTimer = 0;
function showToast(message: string, ms = 2400): void {
  const el = document.getElementById('about-toast');
  if (!el) return;
  el.classList.remove('show');
  el.textContent = '';
  // re-announce for assistive tech
  window.setTimeout(() => {
    el.textContent = message;
    el.classList.add('show');
  }, 30);
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
}

/* ------------------------------------------------------- hero diorama */
function initHero(): void {
  const canvas = document.getElementById('about-hero-canvas') as HTMLCanvasElement | null;
  const hero = document.getElementById('top');
  const chips = Array.from(document.querySelectorAll<HTMLButtonElement>('.mood-chip'));
  const gels = Array.from(document.querySelectorAll<HTMLButtonElement>('.mood-gel[data-mood-pick]'));
  const whimsyBtn = document.getElementById('whimsy-toggle') as HTMLButtonElement | null;
  const desc = document.getElementById('mood-desc');

  const diorama = canvas ? new Diorama(canvas, reducedMotion, DEFAULT_MOOD_ID) : null;

  const applyMood = (id: string, focus = false): void => {
    const mood = getMood(id);
    root.dataset.mood = mood.id;
    chips.forEach((chip) => {
      const on = chip.dataset.mood === mood.id;
      chip.classList.toggle('is-active', on);
      chip.setAttribute('aria-checked', on ? 'true' : 'false');
      chip.tabIndex = on ? 0 : -1;
      if (on && focus) chip.focus();
    });
    gels.forEach((gel) => {
      const on = gel.dataset.moodPick === mood.id;
      gel.classList.toggle('is-active', on);
      gel.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    if (desc) desc.textContent = mood.blurb;
    diorama?.setMood(mood);
  };

  gels.forEach((gel) => {
    gel.addEventListener('click', () => applyMood(gel.dataset.moodPick ?? DEFAULT_MOOD_ID));
  });

  chips.forEach((chip) => {
    chip.addEventListener('click', () => applyMood(chip.dataset.mood ?? DEFAULT_MOOD_ID));
    chip.addEventListener('keydown', (e) => {
      const idx = chips.indexOf(chip);
      let next = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % chips.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + chips.length) % chips.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = chips.length - 1;
      if (next >= 0) {
        e.preventDefault();
        applyMood(chips[next].dataset.mood ?? DEFAULT_MOOD_ID, true);
      }
    });
  });
  applyMood(DEFAULT_MOOD_ID);

  whimsyBtn?.addEventListener('click', () => {
    const on = whimsyBtn.getAttribute('aria-checked') !== 'true';
    whimsyBtn.setAttribute('aria-checked', on ? 'true' : 'false');
    root.dataset.whimsy = on ? 'on' : 'off';
    diorama?.setWhimsy(on);
  });

  if (!diorama || !hero) return;
  const stage = canvas?.parentElement ?? hero;

  diorama.resize();
  let heroRect = hero.getBoundingClientRect();
  const refreshHeroRect = (): void => {
    heroRect = hero.getBoundingClientRect();
  };
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      diorama.resize();
      refreshHeroRect();
    }).observe(stage);
  } else {
    window.addEventListener('resize', () => {
      diorama.resize();
      refreshHeroRect();
    });
  }

  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver((entries) => {
      for (const en of entries) diorama.setVisible(en.isIntersecting);
    }).observe(hero);
  }
  document.addEventListener('visibilitychange', () => diorama.setVisible(!document.hidden));

  if (!reducedMotion) {
    hero.addEventListener('pointerenter', refreshHeroRect, { passive: true });
    hero.addEventListener(
      'pointermove',
      (e) => {
        if (heroRect.width <= 0 || heroRect.height <= 0) return;
        diorama.setPointer(((e.clientX - heroRect.left) / heroRect.width) * 2 - 1, ((e.clientY - heroRect.top) / heroRect.height) * 2 - 1);
      },
      { passive: true },
    );
    hero.addEventListener('pointerleave', () => diorama.setPointer(0, 0), { passive: true });
    let ticking = false;
    window.addEventListener(
      'scroll',
      () => {
        if (ticking) return;
        ticking = true;
        requestAnimationFrame(() => {
          ticking = false;
          diorama.setScroll(window.scrollY);
        });
      },
      { passive: true },
    );
  }
  diorama.start();
}

/* ------------------------------------------------------------ tilt card */
function initTilt(): void {
  const card = document.getElementById('tilt-card');
  if (!card || reducedMotion) return;
  let rect: DOMRect | null = null;
  let pendingRaf = 0;
  let lastX = 0;
  let lastY = 0;

  const invalidateRect = (): void => {
    rect = null;
  };
  const applyTilt = (): void => {
    pendingRaf = 0;
    if (!rect) rect = card.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (lastX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (lastY - rect.top) / rect.height));
    card.classList.add('is-tilting');
    card.style.setProperty('--ry', `${((nx - 0.5) * 16).toFixed(2)}deg`);
    card.style.setProperty('--rx', `${((0.5 - ny) * 12).toFixed(2)}deg`);
    card.style.setProperty('--sx', `${((nx - 0.5) * 50).toFixed(1)}%`);
    card.style.setProperty('--sy', `${((ny - 0.5) * 50).toFixed(1)}%`);
    card.style.setProperty('--so', '1');
  };

  card.addEventListener('pointerenter', () => {
    rect = card.getBoundingClientRect();
  }, { passive: true });
  window.addEventListener('resize', invalidateRect, { passive: true });
  window.addEventListener('scroll', invalidateRect, { passive: true });

  card.addEventListener(
    'pointermove',
    (e) => {
      lastX = e.clientX;
      lastY = e.clientY;
      if (!pendingRaf) pendingRaf = requestAnimationFrame(applyTilt);
    },
    { passive: true },
  );
  card.addEventListener('pointerleave', () => {
    if (pendingRaf) {
      cancelAnimationFrame(pendingRaf);
      pendingRaf = 0;
    }
    rect = null;
    card.classList.remove('is-tilting');
    card.style.setProperty('--ry', '0deg');
    card.style.setProperty('--rx', '0deg');
    card.style.setProperty('--so', '0');
  });
}

/* ------------------------------------------- pause offscreen animations */
function initAnimPause(): void {
  if (reducedMotion || typeof IntersectionObserver !== 'function') return;
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        en.target.classList.toggle('anim-paused', !en.isIntersecting);
      }
    },
    { rootMargin: '80px 0px' },
  );
  document.querySelectorAll('#top, .meadow-coin, .studio-demo, .envelope').forEach((el) => io.observe(el));
}

/* --------------------------------------------------------- scroll reveal */
function animateCount(el: HTMLElement): void {
  const end = Number(el.dataset.count ?? '0');
  const suffix = el.dataset.suffix ?? '';
  if (reducedMotion || !Number.isFinite(end)) {
    el.textContent = `${end}${suffix}`;
    return;
  }
  const start = performance.now();
  const dur = 1100;
  const tick = (now: number): void => {
    const k = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - k, 3);
    el.textContent = `${Math.round(end * eased)}${suffix}`;
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function initReveal(): void {
  const items = Array.from(document.querySelectorAll<HTMLElement>('.reveal'));
  // stagger by position among reveal siblings
  const counters = new Map<Element, number>();
  for (const el of items) {
    const parent = el.parentElement;
    if (!parent) continue;
    const n = counters.get(parent) ?? 0;
    el.style.setProperty('--i', String(Math.min(n, 6)));
    counters.set(parent, n + 1);
  }
  const reveal = (el: HTMLElement): void => {
    el.classList.add('in');
    el.querySelectorAll<HTMLElement>('[data-count]').forEach(animateCount);
    if (el.matches('[data-count]')) animateCount(el);
  };
  if (reducedMotion || typeof IntersectionObserver !== 'function') {
    items.forEach(reveal);
    return;
  }
  // start counters from 0 only when JS can animate them
  document.querySelectorAll<HTMLElement>('[data-count]').forEach((n) => (n.textContent = `0${n.dataset.suffix ?? ''}`));
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        reveal(en.target as HTMLElement);
        io.unobserve(en.target);
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -6% 0px' },
  );
  items.forEach((el) => io.observe(el));
}

function initNavSpy(): void {
  if (typeof IntersectionObserver !== 'function') return;
  const links = new Map<string, HTMLAnchorElement>();
  document.querySelectorAll<HTMLAnchorElement>('.nav-links a[href^="#"]').forEach((a) => {
    links.set(a.getAttribute('href')!.slice(1), a);
  });
  const io = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        links.forEach((a, id) => a.classList.toggle('is-current', id === en.target.id));
      }
    },
    { rootMargin: '-35% 0px -55% 0px' },
  );
  links.forEach((_a, id) => {
    const sec = document.getElementById(id);
    if (sec) io.observe(sec);
  });
}

/* ------------------------------------------------ meadow coin Easter egg */
function initCoins(): void {
  const coins = Array.from(document.querySelectorAll<HTMLButtonElement>('.meadow-coin'));
  const pill = document.getElementById('about-coin-pill');
  const text = document.getElementById('about-coin-text');
  const found = new Set<string>();
  try {
    const raw = window.localStorage.getItem(COIN_STORAGE_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    if (Array.isArray(arr)) arr.forEach((v) => typeof v === 'string' && found.add(v));
  } catch {
    // storage unavailable
  }

  let fx = document.querySelector<HTMLDivElement>('.fx-layer');
  if (!fx) {
    fx = document.createElement('div');
    fx.className = 'fx-layer';
    fx.setAttribute('aria-hidden', 'true');
    document.body.appendChild(fx);
  }
  const fxLayer = fx;

  const renderPill = (bump: boolean): void => {
    const n = Math.min(found.size, COIN_TOTAL);
    const explorer = n >= COIN_TOTAL;
    if (text) text.textContent = `Coins: ${n}/${COIN_TOTAL}${explorer ? ' \u00b7 Explorer' : ''}`;
    pill?.classList.toggle('is-explorer', explorer);
    if (bump && pill && !reducedMotion) {
      pill.classList.remove('bump');
      void pill.offsetWidth;
      pill.classList.add('bump');
    }
    root.dataset.coins = String(n);
  };

  const burst = (x: number, y: number): void => {
    if (reducedMotion) return;
    const ring = document.createElement('span');
    ring.className = 'fx-ring';
    ring.style.left = `${x}px`;
    ring.style.top = `${y}px`;
    fxLayer.appendChild(ring);
    for (let i = 0; i < 14; i++) {
      const p = document.createElement('span');
      p.className = 'fx-particle';
      const ang = (i / 14) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 44 + Math.random() * 52;
      p.style.left = `${x}px`;
      p.style.top = `${y}px`;
      p.style.setProperty('--dx', `${Math.cos(ang) * dist}px`);
      p.style.setProperty('--dy', `${Math.sin(ang) * dist}px`);
      fxLayer.appendChild(p);
      window.setTimeout(() => p.remove(), 900);
    }
    const score = document.createElement('span');
    score.className = 'fx-score';
    score.textContent = '+100';
    score.style.left = `${x}px`;
    score.style.top = `${y}px`;
    fxLayer.appendChild(score);
    window.setTimeout(() => {
      ring.remove();
      score.remove();
    }, 1200);
  };

  coins.forEach((btn) => {
    const id = btn.dataset.coin ?? '';
    if (found.has(id)) btn.classList.add('is-collected');
    btn.addEventListener('click', () => {
      if (found.has(id)) return;
      found.add(id);
      btn.classList.add('is-collected');
      btn.setAttribute('aria-label', `Meadow coin ${id} of ${COIN_TOTAL} collected`);
      const r = btn.getBoundingClientRect();
      burst(r.left + r.width / 2, r.top + r.height / 2);
      try {
        window.localStorage.setItem(COIN_STORAGE_KEY, JSON.stringify(Array.from(found)));
      } catch {
        // storage unavailable
      }
      renderPill(true);
      if (found.size >= COIN_TOTAL) showToast('Explorer! All 5 meadow coins found');
    });
  });
  renderPill(false);
}

/* -------------------------------------------------------------- Pix copy */
async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // fall through to legacy path
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.setAttribute('aria-hidden', 'true');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, value.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function selectPixKey(): void {
  const el = document.getElementById('pix-key');
  const sel = window.getSelection?.();
  if (!el || !sel) return;
  const range = document.createRange();
  range.selectNodeContents(el);
  sel.removeAllRanges();
  sel.addRange(range);
}

function initPix(): void {
  const btn = document.getElementById('pix-copy') as HTMLButtonElement | null;
  const label = btn?.querySelector('span');
  if (!btn) return;
  let timer = 0;
  btn.addEventListener('click', async () => {
    const keyEl = document.getElementById('pix-key');
    const value = (keyEl?.textContent ?? PIX_KEY).trim() || PIX_KEY;
    const ok = await copyText(value);
    if (ok) {
      selectPixKey();
      showToast('Pix key copied');
      btn.classList.add('is-done');
      if (label) label.textContent = 'Copied';
    } else {
      selectPixKey();
      showToast('Key selected. Press Ctrl/Cmd + C to copy');
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      btn.classList.remove('is-done');
      if (label) label.textContent = 'Copy Pix key';
    }, 2000);
  });
}

/* ----------------------------------------------------- offline PWA (SW) */
function collectWarmUrls(): string[] {
  if (typeof document === 'undefined' || typeof window === 'undefined') return [];
  const raw: string[] = [];
  document
    .querySelectorAll(
      'script[src], link[rel="stylesheet"][href], link[rel="modulepreload"][href], link[rel="manifest"][href], link[rel="icon"][href], link[rel="preload"][href], img[src]',
    )
    .forEach((el) => {
      const v = el.getAttribute('src') || el.getAttribute('href');
      if (v) raw.push(v);
    });
  raw.push(window.location.pathname);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    try {
      const u = new URL(r, window.location.href);
      if (u.origin !== window.location.origin || seen.has(u.href)) continue;
      seen.add(u.href);
      out.push(u.href);
    } catch {
      // ignore malformed
    }
  }
  return out;
}

function registerAboutServiceWorker(): void {
  try {
    if (!('serviceWorker' in navigator) || window.location.protocol === 'file:') return;
    navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
    navigator.serviceWorker.ready
      .then((reg) => {
        const target = navigator.serviceWorker.controller || reg?.active;
        const urls = collectWarmUrls();
        if (target && urls.length > 0) target.postMessage({ type: 'CACHE_URLS', urls });
      })
      .catch(() => {});
  } catch {
    // restricted contexts
  }
}

interface EnvelopePreset {
  path: string;
  gravity: string;
  jump: string;
  drag: string;
}

const ENVELOPE_PRESETS: Record<string, EnvelopePreset> = {
  classic: {
    path: 'M8 62 C 50 -8, 150 -8, 192 62',
    gravity: '1.00x',
    jump: '14.2',
    drag: '0.18',
  },
  floaty: {
    path: 'M8 62 C 40 -22, 162 -22, 192 62',
    gravity: '0.76x',
    jump: '15.6',
    drag: '0.11',
  },
  crisp: {
    path: 'M8 62 C 48 6, 134 10, 192 62',
    gravity: '1.28x',
    jump: '13.4',
    drag: '0.26',
  },
};

/* ------------------------------------------- Chapter 04 jump envelope presets */
function initEnvelopePresets(): void {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-env-preset]'));
  const pathEl = document.getElementById('env-path');
  const dotEl = document.getElementById('env-dot') as (Element & ElementCSSInlineStyle) | null;
  const telemetry = document.getElementById('env-telemetry');
  if (buttons.length === 0 || !pathEl || !telemetry) return;

  const metricValues = Array.from(telemetry.querySelectorAll<HTMLElement>('b'));

  const applyPreset = (key: string): void => {
    const preset = ENVELOPE_PRESETS[key] ?? ENVELOPE_PRESETS.classic;
    pathEl.setAttribute('d', preset.path);
    if (dotEl) dotEl.style.offsetPath = `path('${preset.path}')`;
    if (metricValues.length >= 3) {
      metricValues[0].textContent = preset.gravity;
      metricValues[1].textContent = preset.jump;
      metricValues[2].textContent = preset.drag;
    }
    buttons.forEach((btn) => {
      const active = btn.dataset.envPreset === key;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  };

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.envPreset ?? 'classic'));
  });
}

/* ------------------------------------------------------------------ boot */
function boot(): void {
  initHero();
  initTilt();
  initEnvelopePresets();
  initAnimPause();
  initReveal();
  initNavSpy();
  initCoins();
  initPix();
  window.__ABOUT_READY__ = true;
  if (document.readyState === 'complete') registerAboutServiceWorker();
  else window.addEventListener('load', registerAboutServiceWorker, { once: true });
}

boot();
