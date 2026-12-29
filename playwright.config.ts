import { defineConfig } from '@playwright/test'

const live = 'VITE_SUPABASE_URL=http://supabase.test VITE_SUPABASE_KEY=test'
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: true,
  use: {
    actionTimeout: 8_000,
    viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true, permissions: ['microphone'], screenshot: 'only-on-failure',
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
  webServer: [
    { command: 'SITE_OUT=_site/ndesho node site/build.mjs && npx vite preview --outDir _site --port 4175 --strictPort --bypass-lock', port: 4175, timeout: 90_000 },
    { command: 'npx vite build web && npx vite preview web --port 4173 --strictPort --bypass-lock', port: 4173, timeout: 60_000 },
    { command: `${live} npx vite build web --outDir dist-live && npx vite preview web --outDir dist-live --port 4174 --strictPort --bypass-lock`, port: 4174, timeout: 60_000 },
  ],
})
