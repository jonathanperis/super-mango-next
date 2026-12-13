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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', ['PUBLIC_', 'VITE_']);
  return {
    base: './',
    plugins: [googleAnalyticsPlugin(env.PUBLIC_GA_ID ?? '')],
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
