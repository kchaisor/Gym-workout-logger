import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const base = '/Gym-workout-logger/';

export default defineConfig({
  base,
  test: {
    environment: 'node',
  },
  server: {
    // `npm run dev:server` runs the API alongside the Vite dev server.
    proxy: { '/api': 'http://localhost:3000' },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Gym Workout Logger',
        short_name: 'Gym Log',
        description: 'Fast gym workout logging for iPhone, with targets from Liftwright.',
        theme_color: '#0c0d0f',
        background_color: '#0c0d0f',
        display: 'standalone',
        orientation: 'portrait',
        lang: 'en',
        start_url: base,
        scope: base,
        icons: [
          {
            src: 'pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
        navigateFallback: `${base}index.html`,
        // Workout data always comes from the server, never from the offline copy of the app.
        navigateFallbackDenylist: [/^\/api\//],
      },
    }),
  ],
});
