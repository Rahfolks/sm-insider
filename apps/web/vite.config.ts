import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon-64.png', 'apple-touch-icon.png', 'logo-160.png'],
      manifest: {
        name: 'Donos da Bola',
        short_name: 'Donos da Bola',
        description: 'Cobertura, estatísticas e resenha da sua liga do Soccer Manager Worlds.',
        lang: 'pt-BR',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F3EFE6',
        theme_color: '#F3EFE6',
        categories: ['sports', 'news'],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Classificação', url: '/#competicoes', icons: [{ src: 'icon-192.png', sizes: '192x192' }] },
          { name: 'Central Editorial', url: '/#editorial', icons: [{ src: 'icon-192.png', sizes: '192x192' }] },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        importScripts: ['push-sw.js'],
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        runtimeCaching: [
          {
            // dados da liga: rede primeiro, cache como reserva offline
            urlPattern: ({ url }) => /\/leagues\/[^/]+\/(view|content)$/.test(url.pathname),
            handler: 'NetworkFirst',
            options: { cacheName: 'sm-league-data', networkTimeoutSeconds: 6, expiration: { maxEntries: 20, maxAgeSeconds: 7 * 24 * 3600 } },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
            handler: 'CacheFirst',
            options: { cacheName: 'sm-fonts', expiration: { maxEntries: 20, maxAgeSeconds: 365 * 24 * 3600 } },
          },
        ],
      },
    }),
  ],
  server: { port: 5173 },
});
