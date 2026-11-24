import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Android (APK/AAB) and iPhone (App Store / TestFlight) packaging with Capacitor, for when PesaFlex
 * goes beyond the installable PWA. Building the iPhone app needs a Mac with Xcode.
 *
 * The app loads the hosted site (server.url) instead of bundled files. That keeps one codebase,
 * keeps the session cookie same-site with the API (so HttpOnly + SameSite=Strict still work),
 * and means a web deploy updates the Android app too. Set PESAFLEX_APP_URL to the production
 * HTTPS address before running `npx cap sync android` or `npx cap sync ios`.
 */
const config: CapacitorConfig = {
  appId: 'ke.co.pesaflex.app',
  appName: 'PesaFlex',
  webDir: 'dist',
  server: {
    url: process.env.PESAFLEX_APP_URL ?? 'https://app.pesaflex.co.ke',
    cleartext: false,
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#0F3D2E',
  },
  ios: {
    // the web app already pads for the notch and home bar (env(safe-area-inset-*))
    contentInset: 'never',
    backgroundColor: '#0F3D2E',
  },
};

export default config;
