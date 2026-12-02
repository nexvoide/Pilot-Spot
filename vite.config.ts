import path from 'node:path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { VitePWA } from 'vite-plugin-pwa';
import { isLocalRequest } from './server/local-access';

function localOnly() {
  const guard = (request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, next: () => void) => {
    if (isLocalRequest(request)) return next();
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Local access only.');
  };
  return {
    name: 'local-only',
    configureServer(server: import('vite').ViteDevServer) { server.middlewares.use(guard); },
    configurePreviewServer(server: import('vite').PreviewServer) { server.middlewares.use(guard); },
  };
}

export default defineConfig({
  plugins: [
    ...(process.env.SITES_MANAGED_LINUX_CONTAINER === '1' ? [] : [localOnly()]),
    react(),
    tailwindcss(),
    VitePWA({
      includeAssets: ['candlelane-mark.svg', 'candlelane-apple.png'],
      manifest: {
        background_color: '#0f131c',
        display: 'standalone',
        icons: [
          {
            sizes: '192x192',
            src: '/candlelane-192.png',
            type: 'image/png',
          },
          {
            sizes: '512x512',
            src: '/candlelane-512.png',
            type: 'image/png',
          },
        ],
        name: 'Candlelane — Market workspace',
        short_name: 'Candlelane',
        start_url: '/',
        theme_color: '#0b1119',
      },
      registerType: 'prompt',
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '127.0.0.1',
    allowedHosts: process.env.SITES_MANAGED_LINUX_CONTAINER === '1' ? true : undefined,
    proxy: {
      '/api': {
        changeOrigin: true,
        target: 'http://127.0.0.1:8787',
      },
    },
  },
  preview: { host: '127.0.0.1' },
  test: {
    environment: 'jsdom',
    exclude: ['dist/**', 'dist-server/**', 'e2e/**', 'node_modules/**'],
    globals: true,
    setupFiles: './src/test/setup.ts',
    css: true,
  },
});
