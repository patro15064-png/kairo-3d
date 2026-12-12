import { defineConfig } from 'vite';
import { resolve } from 'path';

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api/adaption': {
        target: 'https://api.prod.adaptionlabs.ai',
        changeOrigin: true,
        rewrite: () => '/api/v1/responses',
      },
    },
  },
  preview: {
    proxy: {
      '/api/adaption': {
        target: 'https://api.prod.adaptionlabs.ai',
        changeOrigin: true,
        rewrite: () => '/api/v1/responses',
      },
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        app: resolve(import.meta.dirname, 'main_page.html'),
      },
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/three/') || id.includes('node_modules\\three\\')) {
            return 'three';
          }
          if (
            id.includes('node_modules/animejs') ||
            id.includes('node_modules\\animejs') ||
            id.includes('node_modules/dompurify') ||
            id.includes('node_modules\\dompurify') ||
            id.includes('node_modules/lz-string') ||
            id.includes('node_modules\\lz-string')
          ) {
            return 'vendor';
          }
        },
      },
    },
  },
});
