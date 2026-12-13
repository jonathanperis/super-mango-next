import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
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
});
