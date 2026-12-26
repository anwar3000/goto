import { defineConfig } from '@playwright/test';
const launchOptions = { executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--no-sandbox'] };
const common = { baseURL: 'http://localhost:4155', permissions: ['geolocation', 'clipboard-read', 'clipboard-write', 'microphone'], geolocation: { latitude: 8.5241, longitude: 76.9366, accuracy: 6 }, serviceWorkers: 'block' as const, launchOptions };
export default defineConfig({
  testDir: 'e2e', timeout: 60000, workers: 1, retries: process.env.CI ? 1 : 0, reporter: [['list']],
  webServer: { command: 'npx tsx e2e/server.ts', url: 'http://localhost:4155/api/health', timeout: 60000, reuseExistingServer: false },
  // CSS pixels of a Galaxy Z Fold 7 at its default display size: cover screen, then main screen
  projects: [
    { name: 'fold', use: { ...common, viewport: { width: 411, height: 960 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true } },
    { name: 'unfolded', use: { ...common, viewport: { width: 832, height: 749 }, deviceScaleFactor: 2, hasTouch: true } },
  ],
});
