import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

import {
  ABOUT_MOODS,
  auroraEnabled,
  getMood,
  hexToRgb,
  hopPose,
  mixHex,
} from '../src/about/moods';

const ROOT = path.resolve(import.meta.dir, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const aboutHtml = read('about/index.html');
const aboutMain = read('src/about/main.ts');
const aboutCss = read('src/about/about.css');
const swSrc = read('public/sw.js');
const viteSrc = read('vite.config.ts');

/** Visible copy = HTML minus tags/scripts/comments, plus string literals shipped by main.ts. */
function visibleCopy(): string {
  const noScripts = aboutHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
  const meta = Array.from(noScripts.matchAll(/content="([^"]*)"/g)).map((m) => m[1]);
  const text = noScripts.replace(/<[^>]+>/g, ' ');
  const literals = Array.from(aboutMain.matchAll(/'([^'\n]*)'|`([^`\n]*)`/g)).map((m) => m[1] ?? m[2] ?? '');
  const moods = ABOUT_MOODS.map((m) => `${m.label} ${m.blurb}`);
  return [text, ...meta, ...literals, ...moods].join('\n');
}

describe('/about/ page: routes, build and PWA wiring', () => {
  test('about/index.html links manifest, Fredoka preload, icons, OG card, theme and entry script', () => {
    expect(aboutHtml).toContain('<html lang="en"');
    expect(aboutHtml).toContain('href="../manifest.webmanifest"');
    expect(aboutHtml).toContain('href="../fonts/fredoka-latin.woff2"');
    expect(aboutHtml).toMatch(/rel="preload"[^>]*fredoka-latin\.woff2[^>]*as="font"/);
    expect(aboutHtml).toContain('href="../ui/icon_192.png"');
    expect(aboutHtml).toContain('href="../ui/icon_512.png"');
    expect(aboutHtml).toContain('href="../ui/icon_mango.svg"');
    expect(aboutHtml).toContain('property="og:image"');
    expect(aboutHtml).toContain('name="twitter:image"');
    expect(aboutHtml).toContain('ui/og_card.jpg');
    expect(aboutHtml).toContain('src="../ui/og_card.jpg"');
    expect(aboutHtml).toContain('<meta name="color-scheme" content="dark" />');
    expect(aboutHtml).toContain('<meta name="theme-color" content="#0d131f" />');
    expect(aboutHtml).toContain('<script type="module" src="/src/about/main.ts"></script>');
    expect(aboutHtml).toContain('id="about-hero-canvas"');
    expect(aboutHtml).toContain('src="../ui/super_mango_whimsy_logo.webp"');
  });

  test('nav has brand, section jump links, coin chip and Play + Studio CTAs', () => {
    for (const label of ['Vision', 'Art', 'Process', 'Studio', 'Support']) {
      expect(aboutHtml).toMatch(new RegExp(`<a href="#${label.toLowerCase()}">${label}</a>`));
    }
    expect(aboutHtml).toContain('data-testid="about-coin-pill"');
    expect(aboutHtml).toContain('Coins: 0/5');
    expect(aboutHtml).toContain('href="../" data-testid="nav-play"');
    expect(aboutHtml).toContain('href="../editor/" data-testid="nav-studio"');
    expect(aboutHtml).toContain('Play Game');
    expect(aboutHtml).toContain('Open Level Studio');
    expect(aboutHtml).toContain('Support Project');
    expect(aboutHtml).toContain('href="#support"');
  });

  test('vite config registers the about input and 302 redirects /about and /editor with query strings', () => {
    expect(viteSrc).toContain("about: resolve(__dirname, 'about/index.html')");
    expect(viteSrc).toContain("main: resolve(__dirname, 'index.html')");
    expect(viteSrc).toContain("editor: resolve(__dirname, 'editor/index.html')");
    expect(viteSrc).toContain('configureServer');
    expect(viteSrc).toContain('configurePreviewServer');
    expect(viteSrc).toContain("name: 'super-mango-editor-trailing-slash'");
    expect(viteSrc).toContain("pathname === '/editor' || pathname === '/about'");
    expect(viteSrc).toContain('`${pathname}/${search}`');
  });

  test('service worker precaches /about/ and keeps /about/, /editor/ and / navigations isolated offline', async () => {
    expect(swSrc).toContain("const CACHE_NAME = 'super-mango-whimsy-__BUILD_HASH__';");
    expect(swSrc).toContain("'./editor/'");
    expect(swSrc).toContain("'./editor/index.html'");
    expect(swSrc).toContain("isEditorNav ? './editor/index.html' : './index.html'");
    expect(swSrc).toContain("'./about/'");
    expect(swSrc).toContain("'./about/index.html'");
    expect(swSrc).toContain('isAboutNav');
    expect(swSrc).toContain("const navKey = isAboutNav ? './about/index.html' : navCacheKey;");

    // Execute the real SW with an offline fake runtime and check which cache key each navigation falls back to.
    const listeners: Record<string, (ev: any) => void> = {};
    const matched: string[] = [];
    const cache = {
      put: () => Promise.resolve(),
      match: (key: unknown) => {
        matched.push(typeof key === 'string' ? key : (key as Request).url);
        return Promise.resolve(undefined);
      },
    };
    const fakeSelf = {
      location: new URL('https://example.test/game/sw.js'),
      registration: { scope: 'https://example.test/game/' },
      addEventListener: (type: string, fn: (ev: any) => void) => {
        listeners[type] = fn;
      },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    };
    const fakeCaches = { open: () => Promise.resolve(cache), keys: () => Promise.resolve([]), delete: () => Promise.resolve(true) };
    const run = new Function('self', 'caches', 'fetch', swSrc);
    run(fakeSelf, fakeCaches, () => Promise.reject(new Error('offline')));

    const navigate = async (pathname: string): Promise<string> => {
      matched.length = 0;
      let responded: Promise<unknown> | null = null;
      listeners.fetch({
        request: { method: 'GET', mode: 'navigate', url: `https://example.test${pathname}` },
        respondWith: (p: Promise<unknown>) => {
          responded = p;
        },
      });
      await responded;
      return matched[0];
    };
    expect(await navigate('/game/about/')).toBe('https://example.test/game/about/index.html');
    expect(await navigate('/game/about')).toBe('https://example.test/game/about/index.html');
    expect(await navigate('/game/about/index.html')).toBe('https://example.test/game/about/index.html');
    expect(await navigate('/game/editor/')).toBe('https://example.test/game/editor/index.html');
    expect(await navigate('/game/')).toBe('https://example.test/game/index.html');
    expect(await navigate('/game/index.html')).toBe('https://example.test/game/index.html');
  });

  test('about/main.ts registers ../sw.js at ../ scope and warms CACHE_URLS', () => {
    expect(aboutMain).toContain("register('../sw.js', { scope: '../' })");
    expect(aboutMain).toContain("type: 'CACHE_URLS'");
    expect(aboutMain).toContain("window.addEventListener('load'");
  });
});

describe('/about/ page: support panel credentials', () => {
  test('Buy Me a Coffee link matches the exact itaverso credentials', () => {
    expect(aboutHtml).toContain('id="support-bmc"');
    expect(aboutHtml).toMatch(
      /<a\s+id="support-bmc"[\s\S]*?href="https:\/\/buymeacoffee\.com\/jonathanperis"\s+target="_blank"\s+rel="noopener"/,
    );
    expect(aboutHtml).toContain('Buy Me a Coffee');
    // External-link arrow is an inline SVG (a raw arrow glyph renders as tofu on headless Linux).
    expect(aboutHtml).toMatch(/<svg class="ico bmc-arrow" aria-hidden="true"/);
    const bmc = aboutHtml.match(/<a\s+id="support-bmc"[\s\S]*?<\/a>/)![0];
    expect(bmc).toMatch(/<svg[^>]*aria-hidden="true"/);
  });

  test('Pix random key card is accessible, exact, and has no QR / BR code', () => {
    expect(aboutHtml).toContain('class="pix" role="group" aria-labelledby="pix-k"');
    expect(aboutHtml).toContain('id="pix-k">Pix · random key (Brazil)</span>');
    expect(aboutHtml).toContain(
      '<code id="pix-key" translate="no">19362f78-50ac-49fc-ad02-a67527d15e5a</code>',
    );
    expect(aboutHtml).toContain('<button id="pix-copy" type="button">');
    expect(aboutHtml).toContain('Copy Pix key');
    expect(aboutHtml).toContain('id="about-toast"');
    expect(aboutHtml).toContain('role="status"');
    const pixSection = aboutHtml.match(/<div class="pix"[\s\S]*?<\/button>\s*<\/div>/)![0];
    expect(pixSection).not.toMatch(/br\s*code|brcode|qr|<img|<canvas|000201/i);
    expect(aboutMain).toContain("const PIX_KEY = '19362f78-50ac-49fc-ad02-a67527d15e5a'");
    expect(aboutMain).toContain('navigator.clipboard.writeText');
    expect(aboutMain).toContain("document.execCommand('copy')");
    expect(aboutMain).toContain('selectNodeContents');
    expect(aboutMain).toContain("'Pix key copied'");
    expect(aboutCss).toMatch(/#pix-key\s*\{[^}]*user-select:\s*all/);
    expect(aboutCss).toMatch(/\.support-card\s*\{[^}]*width:\s*min\(540px/);
  });

  test('support copy keeps the warm independent tone', () => {
    expect(aboutHtml).toContain('Support Independent Craft');
    expect(aboutHtml).toContain('no ads, no accounts, playable offline anywhere');
    expect(aboutHtml).toContain('leave a small tip to support future worlds and polish');
  });
});

describe('/about/ page: content, copy and icon invariants', () => {
  test('has the four editorial chapters with required content', () => {
    for (const s of ['Built for Instant Joy', 'Hand-Sculpted Tabletop Diorama', 'Tactile 2.5D Feel', 'The Creator Studio']) {
      expect(aboutHtml).toContain(s);
    }
    expect(aboutHtml).toContain('Kish&#333;tenketsu');
    for (const s of ['5</strong><span>Phases', '5</strong><span>Moods', '37</strong><span>Studio Assets', '100%</strong><span>Client-Side']) {
      expect(aboutHtml.replace(/data-[a-z]+="[^"]*"\s*/g, '').replace(/class="[^"]*"/g, '')).toContain(s);
    }
    for (const t of ['organic_earth', 'grass_turf', 'mossy_stone', 'carved_wood']) {
      expect(aboutHtml).toContain(`../textures/${t}_albedo.webp`);
      expect(fs.existsSync(path.join(ROOT, 'public/textures', `${t}_albedo.webp`))).toBe(true);
    }
    for (const s of ['Rhythmic jump arcs', 'Coyote time', 'Jump buffering', 'Ledge auto-vault', 'Momentum sprint &amp; skid', 'Water-skim recovery']) {
      expect(aboutHtml).toContain(s);
    }
    for (const s of ['11 physics sliders', 'Figma-style rulers', 'Course Packs', '1200&times;630 Share Cards', 'Creator Seal', '2D Blueprint', 'Live 3D Diorama']) {
      expect(aboutHtml).toContain(s);
    }
  });

  test('five meadow coins, mood switcher and Whimsy toggle exist', () => {
    const coins = aboutHtml.match(/class="meadow-coin [^"]*" data-coin="\d"/g) ?? [];
    expect(coins.length).toBe(5);
    for (const id of ['sunny', 'misty_dawn', 'golden_hour', 'twilight_dusk', 'alpenglow_sunset']) {
      expect(aboutHtml).toContain(`data-mood="${id}"`);
    }
    for (const label of ['Sunny Alpine', 'Misty Dawn', 'Golden Hour', 'Twilight Dusk', 'Alpenglow Sunset', 'Whimsy']) {
      expect(aboutHtml).toContain(label);
    }
    expect(aboutHtml).toContain('role="switch"');
    expect(aboutMain).toContain("`Coins: ${n}/${COIN_TOTAL}${explorer ? ' \\u00b7 Explorer' : ''}`");
    expect(aboutMain).toContain("'+100'");
    for (const v of ['--sky-top', '--sky-bot', '--accent', '--glow']) expect(aboutCss).toContain(v);
    expect(aboutCss).toContain('prefers-reduced-motion: reduce');
  });

  test('zero AI-focused copy anywhere on /about/', () => {
    const copy = visibleCopy();
    expect(copy).not.toMatch(/\bAI\b|\bA\.I\.|\bLLMs?\b|claude|gemini|chatgpt|openai|anthropic|copilot|machine learning|generative|prompt/i);
    const allSources = [aboutHtml, aboutMain, aboutCss, read('src/about/diorama.ts'), read('src/about/moods.ts')].join('\n');
    expect(allSources).not.toMatch(/\bLLMs?\b|claude|gemini|chatgpt|openai/i);
  });

  test('no raw emoji / pictographs / arrow glyphs (inline SVG + ASCII punctuation only)', () => {
    const emoji = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\uFE0F/u;
    for (const [name, src] of [
      ['about/index.html', aboutHtml],
      ['src/about/main.ts', aboutMain],
      ['src/about/about.css', aboutCss],
      ['src/about/diorama.ts', read('src/about/diorama.ts')],
    ] as const) {
      expect(`${name}:${emoji.test(src)}`).toBe(`${name}:false`);
      expect(`${name}:${/[\u2190-\u21FF\u2600-\u27BF]/.test(src)}`).toBe(`${name}:false`);
    }
  });

  test('author credits footer, multi-world agnostic copy, and compositor performance invariants are intact', () => {
    expect(aboutHtml).toContain('<meta name="author" content="Jonathan Peris" />');
    expect(aboutHtml).toContain('href="https://jonathanperis.dev/"');
    expect(aboutHtml).toContain('href="https://github.com/jonathanperis/super-mango-whimsy"');
    expect(aboutHtml).toContain('href="https://github.com/jonathanperis"');
    expect(aboutHtml).toContain('MIT license');
    expect(aboutHtml).toContain('Itanha&eacute;m, SP');
    expect(aboutHtml).toContain('&copy; 2026');
    expect(aboutHtml).not.toMatch(/world\s*0?1|sunpetal/i);
    expect(aboutCss).not.toMatch(/backdrop-filter\s*:/i);
  });
});

describe('/about/ page: palettes and animation helpers', () => {
  test('five moods with aurora enabled for dusk, alpenglow, or Whimsy only', () => {
    expect(ABOUT_MOODS.map((m) => m.id)).toEqual(['sunny', 'misty_dawn', 'golden_hour', 'twilight_dusk', 'alpenglow_sunset']);
    expect(auroraEnabled(getMood('sunny'), false)).toBe(false);
    expect(auroraEnabled(getMood('misty_dawn'), false)).toBe(false);
    expect(auroraEnabled(getMood('golden_hour'), false)).toBe(false);
    expect(auroraEnabled(getMood('twilight_dusk'), false)).toBe(true);
    expect(auroraEnabled(getMood('alpenglow_sunset'), false)).toBe(true);
    expect(auroraEnabled(getMood('sunny'), true)).toBe(true);
    expect(getMood('nope').id).toBe('sunny');
  });

  test('CSS mood blocks carry every page-wide custom property for all five moods', () => {
    for (const m of ABOUT_MOODS) {
      const block = aboutCss.match(new RegExp(`html\\[data-mood='${m.id}'\\]\\s*\\{([^}]*)\\}`));
      expect(block).not.toBeNull();
      for (const v of ['--sky-top', '--sky-mid', '--sky-bot', '--accent', '--glow', '--bg-deep']) {
        expect(block![1]).toContain(v);
      }
      expect(block![1]).toContain(`--sky-top: ${m.skyTop}`);
      expect(block![1]).toContain(`--sky-bot: ${m.skyBot}`);
    }
  });

  test('color helpers and Mango hop squash-and-stretch stay well-formed', () => {
    expect(hexToRgb('#ff8000')).toEqual([255, 128, 0]);
    expect(mixHex('#000000', '#ffffff', 0.5)).toBe('#808080');
    const crouch = hopPose(0.15);
    expect(crouch.sy).toBeLessThan(1);
    expect(crouch.sx).toBeGreaterThan(1);
    const apex = hopPose(0.48);
    expect(apex.lift).toBeGreaterThan(0.95);
    expect(hopPose(0.5).sy).toBeGreaterThanOrEqual(1);
    expect(hopPose(0.2).lift).toBeLessThan(0.2);
    for (let i = 0; i <= 100; i++) {
      const p = hopPose(i / 100);
      expect(p.lift).toBeGreaterThanOrEqual(0);
      expect(p.lift).toBeLessThanOrEqual(1.0001);
      expect(p.sx).toBeGreaterThan(0.7);
      expect(p.sy).toBeGreaterThan(0.7);
    }
  });
});

describe('cross-page navigation links', () => {
  test('HUD welcome overlay and pause drawer link to ./about/ without any src/editor imports', () => {
    const hud = read('src/ui/hud.ts');
    expect(hud).toContain("aboutLink.href = './about/'");
    expect(hud).toContain("footerLinks.className = 'drawer-footer-links'");
    expect(hud).toContain("aboutLink.className = 'drawer-about-link'");
    expect(hud).toContain("welcomeAboutLink.href = './about/'");
    expect(hud).toContain("welcomeAboutLink.setAttribute('data-testid', 'welcome-about-link')");
    expect(hud).not.toMatch(/from\s+['"][^'"]*editor/i);
    expect(hud).not.toMatch(/src\/editor\//);
    const css = read('src/ui/style.css');
    expect(css).toContain('.drawer-footer-links');
    expect(css).toContain('.drawer-about-link');
    expect(css).toContain('.welcome-about-link');
  });

  test('Studio topbar and shortcuts modal footer link to ../about/', () => {
    const chrome = read('src/editor/chrome.ts');
    expect(chrome).toContain("topbarAboutLink.href = '../about/'");
    expect(chrome).toContain("topbarAboutLink.setAttribute('data-testid', 'topbar-about-link')");
    expect(chrome).toContain("aboutLink.href = '../about/'");
    expect(chrome).toContain("aboutLink.textContent = 'About & Support'");
    expect(chrome).toContain("aboutLink.setAttribute('data-testid', 'shortcuts-about-link')");
    expect((chrome.match(/\.\.\/about\//g) ?? []).length).toBe(2);
  });

  test('src/main.ts stays untouched by the About page (no about imports)', () => {
    const main = read('src/main.ts');
    expect(main).not.toMatch(/about\//i);
  });
});
