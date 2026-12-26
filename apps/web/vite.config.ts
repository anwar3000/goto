import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
export default defineConfig({
  define: { __VERSION__: JSON.stringify(version), __BUILD__: JSON.stringify((process.env.GIT_SHA ?? 'local').slice(0, 7)) },
  resolve: { alias: { '@goto/shared': new URL('../../packages/shared/src/index.ts', import.meta.url).pathname } },
  plugins: [react(), tailwind(), VitePWA({
    registerType: 'autoUpdate', injectRegister: false,
    includeAssets: ['icon.svg'],
    manifest: {
      name: 'GoTo', short_name: 'GoTo', description: 'Places, trips, navigation and a lifetime travel history on your own server.',
      start_url: '/', display: 'standalone', background_color: '#0F1613', theme_color: '#00603F', orientation: 'any',
      icons: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
      share_target: { action: '/', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } },
    },
    workbox: { globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2}'], maximumFileSizeToCacheInBytes: 6e6, navigateFallbackDenylist: [/^\/api\//] },
  })],
  build: { target: 'es2022', chunkSizeWarningLimit: 1600 },
  server: { proxy: { '/api': 'http://localhost:4055' } },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
