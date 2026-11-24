import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

/**
 * Security headers for the web app itself (the API sets its own). The same values go in the
 * production web server; see deploy/nginx.conf. Leaflet map tiles come from OpenStreetMap.
 */
const SECURITY_HEADERS = {
  'Content-Security-Policy': [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https://*.tile.openstreetmap.org",
    "font-src 'self'", "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'", "object-src 'none'", "base-uri 'self'",
    "form-action 'self'", "frame-ancestors 'none'",
  ].join('; '),
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), geolocation=(self), microphone=()',
};

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt', // a new version waits until the student taps "Update", so nothing reloads mid-entry
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png', 'offline.html', 'push-sw.js'],
      manifest: {
        id: '/',
        name: 'PesaFlex',
        short_name: 'PesaFlex',
        description: 'Plan your money for the semester and see the day it runs out before it happens.',
        lang: 'en-KE',
        start_url: '/?source=pwa',
        scope: '/',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'portrait',
        background_color: '#0F3D2E', // splash screen background on Android
        theme_color: '#0F3D2E',
        categories: ['finance', 'education', 'productivity'],
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        shortcuts: [
          { name: 'Log an expense', short_name: 'Add', url: '/add', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
          { name: 'Help and support', short_name: 'Help', url: '/help', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
        ],
        screenshots: [
          { src: '/screenshots/plan-narrow.png', sizes: '780x1688', type: 'image/png', form_factor: 'narrow', label: 'Safe to spend today and how long your money lasts' },
          { src: '/screenshots/plan-wide.png', sizes: '1440x900', type: 'image/png', form_factor: 'wide', label: 'PesaFlex on a laptop' },
        ],
      },
      workbox: {
        // App shell only: code, styles, fonts and icons. Never API responses, so no financial data
        // or session ever sits in the cache. The admin bundle is not precached either.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        globIgnores: ['**/admin-*.js', '**/screenshots/**', '**/splash/**', 'push-sw.js'],
        // shows alert notifications sent by the server (web push) and opens Alerts when tapped
        importScripts: ['/push-sw.js'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//, /^\/admin/],
        cleanupOutdatedCaches: true,
        runtimeCaching: [
          { urlPattern: ({ url }) => url.pathname.startsWith('/api/'), handler: 'NetworkOnly' },
          {
            // the admin portal works online only; offline, staff see a plain notice
            urlPattern: ({ request, url }) => request.mode === 'navigate' && url.pathname.startsWith('/admin'),
            handler: 'NetworkOnly',
            options: { precacheFallback: { fallbackURL: '/offline.html' } },
          },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
  resolve: { alias: { '@shared': fileURLToPath(new URL('../shared', import.meta.url)) } },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/src/admin/')) return 'admin'; // one admin bundle, kept out of the student app and the offline cache
          // code both halves use stays with the student app, so the admin bundle holds admin-only code
          // and the student app never needs it to start (it is not in the offline cache)
          if (/\/src\/(lib|components|features)\//.test(id) || /\/shared\//.test(id) || id.includes('node_modules/zod')) return 'app';
          if (id.includes('node_modules/recharts') || id.includes('node_modules/d3-') || id.includes('node_modules/victory')) return 'charts';
          if (/node_modules\/(react|react-dom|react-router|react-router-dom|scheduler)\//.test(id)) return 'react';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    // HTTPS tunnels for testing on a real iPhone (see README, "Install on iPhone")
    allowedHosts: ['.trycloudflare.com', '.ngrok-free.app'],
    fs: { allow: ['..'] },
    // same origin in development: the browser talks to Vite, Vite forwards /api to Express
    proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: false } },
  },
  preview: {
    port: 4173,
    headers: SECURITY_HEADERS,
    allowedHosts: ['.trycloudflare.com', '.ngrok-free.app'],
    proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: false } },
  },
});
