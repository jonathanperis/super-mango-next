import { defineConfig, loadEnv, type Plugin } from 'vite';

const GA_ID_PATTERN = /^G-[A-Z0-9]+$/i;

function googleAnalyticsPlugin(rawId: string): Plugin {
  return {
    name: 'super-mango-ga4',
    transformIndexHtml(html) {
      const trimmed = rawId.trim();
      if (!GA_ID_PATTERN.test(trimmed)) return html;
      const gaId = trimmed.toUpperCase();
      const snippet = `    <script>
      if (!location.search.includes('shot=')) {
        window.dataLayer = window.dataLayer || [];
        window.gtag = function gtag() { window.dataLayer.push(arguments); };
        window.gtag('js', new Date());
        window.gtag('config', '${gaId}');
        var s = document.createElement('script');
        s.async = true;
        s.src = 'https://www.googletagmanager.com/gtag/js?id=${gaId}';
        document.head.appendChild(s);
      }
    </script>`;
      return html.replace('</head>', `${snippet}\n  </head>`);
    },
  };
}

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function serviceWorkerVersionPlugin(): Plugin {
  let rootDir = '.';
  let outDir = 'dist';
  let buildStamp = '';
  return {
    name: 'super-mango-sw-version',
    apply: 'build',
    configResolved(config) {
      rootDir = config.root;
      outDir = config.build.outDir;
    },
    generateBundle(_options, bundle) {
      const parts: string[] = [];
      for (const fileName of Object.keys(bundle).sort()) {
        const item = bundle[fileName];
        const size =
          item.type === 'chunk'
            ? item.code.length
            : typeof item.source === 'string'
              ? item.source.length
              : item.source.byteLength;
        parts.push(`${fileName}:${size}`);
      }
      buildStamp = `${fnv1aHex(parts.join('|'))}-${Date.now().toString(36)}`;
    },
    async closeBundle() {
      const fsMod = 'node:' + 'fs';
      const pathMod = 'node:' + 'path';
      const fs = (await import(/* @vite-ignore */ fsMod)) as {
        existsSync(p: string): boolean;
        readFileSync(p: string, enc: string): string;
        writeFileSync(p: string, data: string, enc: string): void;
      };
      const path = (await import(/* @vite-ignore */ pathMod)) as {
        resolve(...segs: string[]): string;
        join(...segs: string[]): string;
      };
      const swPath = path.join(path.resolve(rootDir, outDir), 'sw.js');
      if (!fs.existsSync(swPath)) return;
      const stamp = buildStamp || Date.now().toString(36);
      const src = fs.readFileSync(swPath, 'utf8');
      fs.writeFileSync(swPath, src.replaceAll('__BUILD_HASH__', stamp), 'utf8');
    },
  };
}

/**
 * Converts the static `@dimforge/rapier3d-compat` import inside `src/physics/physicsWorld.ts`
 * into a lazy dynamic `import()` inside `ensureRapierInit()` so modules that only import pure
 * lane/dimension constants (`worldBuilder`, `player`, `collectibles`, `wonder`) never pull the
 * 4.1 MB `vendor-rapier` chunk into the entry module graph. No-ops cleanly if `physicsWorld.ts`
 * already uses dynamic import.
 */
function lazyRapierPlugin(): Plugin {
  const staticImportRe =
    /^\s*import\s+([A-Za-z_$][\w$]*)\s+from\s+['"]@dimforge\/rapier3d-compat['"];?\s*$/m;
  return {
    name: 'super-mango-lazy-rapier',
    transform(code, id) {
      const cleanId = id.split('?', 1)[0].replaceAll('\\', '/');
      if (!cleanId.endsWith('/src/physics/physicsWorld.ts')) return null;
      const match = code.match(staticImportRe);
      if (!match) return null;
      const rapierIdent = match[1];
      const initCallRe = new RegExp(`\\b${rapierIdent}\\.init\\(\\s*\\)`);
      if (!initCallRe.test(code)) return null;
      const transformed = code
        .replace(staticImportRe, `let ${rapierIdent};`)
        .replace(
          initCallRe,
          `import('@dimforge/rapier3d-compat').then((m) => { ${rapierIdent} = m.default ?? m; return ${rapierIdent}.init(); })`,
        );
      return { code: transformed, map: null };
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', ['PUBLIC_', 'VITE_']);
  return {
    base: './',
    plugins: [lazyRapierPlugin(), googleAnalyticsPlugin(env.PUBLIC_GA_ID ?? ''), serviceWorkerVersionPlugin()],
  assetsInclude: ['**/*.glb', '**/*.wasm'],
  server: {
    port: 5173,
    strictPort: false,
  },
  preview: {
    port: 4173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 760,
    modulePreload: {
      resolveDependencies(_filename, deps) {
        return deps.filter((d) => !d.includes('vendor-rapier'));
      },
    },
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/@dimforge/rapier3d-compat')) {
            return 'vendor-rapier';
          }
          if (id.includes('node_modules/three/examples/jsm') || id.includes('node_modules/three/addons')) {
            return 'vendor-three-addons';
          }
          if (id.includes('node_modules/three')) {
            return 'vendor-three';
          }
        },
      },
    },
  },
  };
});
