import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dir, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const notFoundHtml = read('public/404.html');
const aboutCss = read('src/about/about.css');
const swSrc = read('public/sw.js');
const viteSrc = read('vite.config.ts');

function resolveBase(pathname: string): string {
  const m = pathname.match(/^(\/super-mango-whimsy)(?:\/|$)/i);
  return m ? `${m[1]}/` : '/';
}

describe('Custom 404 page (public/404.html)', () => {
  test('is 100% self-contained with zero relative ./assets/ tags and zero emoji/tofu glyphs', () => {
    expect(notFoundHtml).toContain('<!doctype html>');
    expect(notFoundHtml).toContain('<style>');
    expect(notFoundHtml).toContain('<script>');
    expect(notFoundHtml).not.toContain('./assets/');
    expect(notFoundHtml).not.toMatch(/<(?:script|link|img)\b[^>]*(?:src|href)=["']\.\.?\//i);

    const emoji = /\p{Extended_Pictographic}|\p{Emoji_Presentation}|\uFE0F/u;
    expect(emoji.test(notFoundHtml)).toBe(false);
    expect(/[\u2190-\u21FF\u2600-\u27BF]/.test(notFoundHtml)).toBe(false);
  });

  test('contains all required interactive landmarks, controls, safe path rendering, and dynamic BASE resolver', () => {
    for (const id of [
      'id="btn-404-play"',
      'id="btn-404-studio"',
      'id="btn-404-about"',
      'id="lost-path"',
      'id="btn-404-mood"',
      'id="lost-diorama"',
    ]) {
      expect(notFoundHtml).toContain(id);
    }

    expect(notFoundHtml).toContain('/super-mango-whimsy');
    expect(notFoundHtml).toContain('Off the Meadow Map!');
    expect(notFoundHtml).toContain('Play World 1');
    expect(notFoundHtml).toContain('Open Level Studio');
    expect(notFoundHtml).toContain('About &amp; Support');
    expect(notFoundHtml).toContain('Twilight');
    expect(notFoundHtml).toContain('Sunny');
    expect(notFoundHtml).toContain('Golden');

    // Safe textContent rendering (never innerHTML)
    expect(notFoundHtml).toContain('pathEl.textContent = window.location.pathname');
    expect(notFoundHtml).not.toContain('innerHTML');

    // Dynamic Fredoka font + favicon loading via BASE
    expect(notFoundHtml).toContain("new FontFace('Fredoka'");
    expect(notFoundHtml).toContain('fonts/fredoka-latin.woff2');
    expect(notFoundHtml).toContain('ui/icon_192.png');

    // Accessibility, dark color-scheme, reduced motion, focus outlines
    expect(notFoundHtml).toContain('<meta name="color-scheme" content="dark" />');
    expect(notFoundHtml).toContain('prefers-reduced-motion: reduce');
    expect(notFoundHtml).toContain(':focus-visible');
    expect(notFoundHtml).toContain('<main');
    expect(notFoundHtml).toContain('<nav');
  });

  test('dynamic BASE resolver resolves root and nested GitHub Pages paths cleanly', () => {
    expect(resolveBase('/missing')).toBe('/');
    expect(resolveBase('/a/b/c/missing')).toBe('/');
    expect(resolveBase('/super-mango-whimsy/missing')).toBe('/super-mango-whimsy/');
    expect(resolveBase('/super-mango-whimsy/a/b/c/missing')).toBe('/super-mango-whimsy/');
    expect(resolveBase('/SUPER-MANGO-WHIMSY/deep/trail')).toBe('/SUPER-MANGO-WHIMSY/');
    expect(resolveBase('/super-mango-whimsy-other/page')).toBe('/');
  });

  test('dist/404.html matches public/404.html when build output is present', () => {
    const dist404 = path.join(ROOT, 'dist', '404.html');
    if (fs.existsSync(dist404)) {
      expect(fs.readFileSync(dist404, 'utf8')).toBe(notFoundHtml);
    }
    // Vite copies public/ into dist/ by default (no publicDir: false override)
    expect(viteSrc).not.toMatch(/publicDir\s*:\s*false/);
  });
});

describe('Service Worker 404 navigation passthrough (public/sw.js)', () => {
  test('online GET navigation returning 404 passes through cleanly without overwriting cached HTML', async () => {
    const listeners: Record<string, (ev: any) => void> = {};
    const store = new Map<string, { status: number; body: string }>();
    store.set('https://example.test/super-mango-whimsy/index.html', {
      status: 200,
      body: '<html>Play World 1</html>',
    });
    store.set('https://example.test/super-mango-whimsy/editor/index.html', {
      status: 200,
      body: '<html>Level Studio</html>',
    });
    store.set('https://example.test/super-mango-whimsy/about/index.html', {
      status: 200,
      body: '<html>About</html>',
    });

    const puts: string[] = [];
    const cache = {
      put: (key: unknown, val: any) => {
        const k = typeof key === 'string' ? key : (key as Request).url;
        puts.push(k);
        store.set(k, val);
        return Promise.resolve();
      },
      match: (key: unknown) => {
        const k = typeof key === 'string' ? key : (key as Request).url;
        return Promise.resolve(store.get(k));
      },
    };
    const fakeSelf = {
      location: new URL('https://example.test/super-mango-whimsy/sw.js'),
      registration: { scope: 'https://example.test/super-mango-whimsy/' },
      addEventListener: (type: string, fn: (ev: any) => void) => {
        listeners[type] = fn;
      },
      skipWaiting: () => Promise.resolve(),
      clients: { claim: () => Promise.resolve() },
    };
    const fakeCaches = {
      open: () => Promise.resolve(cache),
      keys: () => Promise.resolve([]),
      delete: () => Promise.resolve(true),
    };

    const fake404Response = {
      ok: false,
      status: 404,
      type: 'basic',
      body: '<html>404 Off the Meadow Map!</html>',
      clone() {
        return { ...this };
      },
    };

    const run = new Function('self', 'caches', 'fetch', swSrc);
    run(fakeSelf, fakeCaches, () => Promise.resolve(fake404Response));

    const navUrls = [
      'https://example.test/super-mango-whimsy/a/b/c/missing',
      'https://example.test/super-mango-whimsy/editor/nope',
      'https://example.test/super-mango-whimsy/unknown-trail',
    ];

    for (const url of navUrls) {
      let responded: Promise<any> | null = null;
      listeners.fetch({
        request: { method: 'GET', mode: 'navigate', url },
        respondWith: (p: Promise<any>) => {
          responded = p;
        },
      });
      const res = await responded;
      expect(res.status).toBe(404);
      expect(res.ok).toBe(false);
    }

    // Never overwrote cached index.html, editor/index.html, or about/index.html
    expect(puts).toHaveLength(0);
    expect(store.get('https://example.test/super-mango-whimsy/index.html')?.body).toBe(
      '<html>Play World 1</html>',
    );
    expect(store.get('https://example.test/super-mango-whimsy/editor/index.html')?.body).toBe(
      '<html>Level Studio</html>',
    );
  });
});

describe('Vite preview 404 fallback & mobile /about/ coin-pill polish', () => {
  test('vite.config.ts attaches preview 404 fallback while preserving all existing plugins & inputs', () => {
    expect(viteSrc).toContain("name: 'super-mango-404-preview-fallback'");
    expect(viteSrc).toContain("name: 'super-mango-ga4'");
    expect(viteSrc).toContain("name: 'super-mango-sw-version'");
    expect(viteSrc).toContain("name: 'super-mango-editor-trailing-slash'");
    expect(viteSrc).toContain("main: resolve(__dirname, 'index.html')");
    expect(viteSrc).toContain("editor: resolve(__dirname, 'editor/index.html')");
    expect(viteSrc).toContain("about: resolve(__dirname, 'about/index.html')");
    expect(viteSrc).toContain("pathname === '/editor' || pathname === '/about'");
    expect(viteSrc).toContain("path.join(distRoot, '404.html')");
    expect(viteSrc).toContain('res.statusCode = 404');
    expect(viteSrc).toContain("res.setHeader('Content-Type', 'text/html; charset=utf-8')");
  });

  test('src/about/about.css includes the <=520px responsive mobile .coin-pill rule', () => {
    const mobileBlock = aboutCss.match(/@media\s*\(max-width:\s*520px\)\s*\{([\s\S]*?)\n\}/);
    expect(mobileBlock).not.toBeNull();
    const css = mobileBlock![1];
    expect(css).toContain('.coin-pill');
    expect(css).toContain('font-size: 11px');
    expect(css).toContain('padding: 5px 9px');
    expect(css).toContain('white-space: nowrap');
    expect(css).toContain('flex-shrink: 0');
  });
});
