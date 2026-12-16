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

function editorTrailingSlashPlugin(): Plugin {
  const attach = (middlewares: {
    use: (fn: (req: any, res: any, next: (err?: unknown) => void) => void) => void;
  }) => {
    middlewares.use((req, res, next) => {
      const url = typeof req?.url === 'string' ? req.url : '';
      const qIdx = url.indexOf('?');
      const pathname = qIdx >= 0 ? url.slice(0, qIdx) : url;
      const search = qIdx >= 0 ? url.slice(qIdx) : '';
      if (pathname === '/editor' || pathname === '/about') {
        res.statusCode = 302;
        res.setHeader('Location', `${pathname}/${search}`);
        res.end();
        return;
      }
      next();
    });
  };
  return {
    name: 'super-mango-editor-trailing-slash',
    configureServer(server) {
      attach(server.middlewares);
    },
    configurePreviewServer(server) {
      attach(server.middlewares);
    },
  };
}

const NON_HTML_ASSET_EXT =
  /\.(?:js|mjs|cjs|css|map|json|webmanifest|png|jpe?g|webp|gif|svg|ico|avif|woff2?|ttf|otf|eot|glb|gltf|wasm|ogg|mp3|wav|mp4|webm|txt|xml|pdf)$/i;

function notFoundPreviewFallbackPlugin(): Plugin {
  let rootDir = '.';
  let outDir = 'dist';
  return {
    name: 'super-mango-404-preview-fallback',
    configResolved(config) {
      rootDir = config.root;
      outDir = config.build.outDir;
    },
    configurePreviewServer(server) {
      return () => {
        server.middlewares.use(async (req: any, res: any, next: (err?: unknown) => void) => {
          const method = (req?.method || 'GET').toUpperCase();
          if (method !== 'GET' && method !== 'HEAD') {
            next();
            return;
          }
          const rawUrl = typeof req?.url === 'string' ? req.url : '';
          const qIdx = rawUrl.indexOf('?');
          const pathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
          let decodedPath = pathname;
          try {
            decodedPath = decodeURIComponent(pathname);
          } catch {
            // Keep raw pathname if percent-encoding is malformed
          }

          const fsMod = 'node:' + 'fs';
          const pathMod = 'node:' + 'path';
          const fs = (await import(/* @vite-ignore */ fsMod)) as {
            existsSync(p: string): boolean;
            statSync(p: string): { isFile(): boolean };
            readFileSync(p: string, enc: string): string;
          };
          const path = (await import(/* @vite-ignore */ pathMod)) as {
            resolve(...segs: string[]): string;
            join(...segs: string[]): string;
            sep: string;
          };

          const distRoot = path.resolve(rootDir, outDir);
          // Let existing HTML files (e.g. /index.html, /editor/index.html, /about/index.html) continue to Vite's handler
          const relPath = decodedPath.replace(/^\/+/, '');
          if (relPath) {
            const candidate = path.resolve(distRoot, relPath);
            const insideDist = candidate === distRoot || candidate.startsWith(distRoot + path.sep);
            if (insideDist && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
              next();
              return;
            }
          }

          const lastSegment = decodedPath.slice(decodedPath.lastIndexOf('/') + 1);
          const accept = typeof req.headers?.accept === 'string' ? req.headers.accept : '';
          const isMissingAsset = NON_HTML_ASSET_EXT.test(lastSegment);
          const hasExt = /\.[a-z0-9]+$/i.test(lastSegment);
          const wantsHtml =
            !isMissingAsset && (accept.includes('text/html') || !hasExt || /\.html?$/i.test(lastSegment));
          if (!wantsHtml) {
            next();
            return;
          }

          const notFoundPath = path.join(distRoot, '404.html');
          if (!fs.existsSync(notFoundPath)) {
            next();
            return;
          }

          const html = fs.readFileSync(notFoundPath, 'utf8');
          res.statusCode = 404;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(method === 'HEAD' ? undefined : html);
        });
      };
    },
  };
}

export default defineConfig(async ({ mode }) => {
  const env = loadEnv(mode, '.', ['PUBLIC_', 'VITE_']);
  const pathMod = 'node:' + 'path';
  const urlMod = 'node:' + 'url';
  const { resolve, dirname } = (await import(/* @vite-ignore */ pathMod)) as {
    resolve(...segs: string[]): string;
    dirname(p: string): string;
  };
  const { fileURLToPath } = (await import(/* @vite-ignore */ urlMod)) as {
    fileURLToPath(u: string): string;
  };
  const __dirname = dirname(fileURLToPath(import.meta.url));
  return {
    appType: 'mpa' as const,
    base: './',
    plugins: [
      editorTrailingSlashPlugin(),
      notFoundPreviewFallbackPlugin(),
      googleAnalyticsPlugin(env.PUBLIC_GA_ID ?? ''),
      serviceWorkerVersionPlugin(),
    ],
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
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        editor: resolve(__dirname, 'editor/index.html'),
        about: resolve(__dirname, 'about/index.html'),
      },
      output: {
        manualChunks(id: string) {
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
