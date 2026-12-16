import { defineConfig } from '@playwright/test';

// Editor smoke tests (§2). Uses the Chromium that ships with the installed
// Playwright; builds the app and serves the production bundle.
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: { baseURL: 'http://localhost:4174', viewport: { width: 1440, height: 860 }, trace: 'off' },
  webServer: {
    command: 'npx vite build && npx vite preview --port 4174 --strictPort',
    url: 'http://localhost:4174',
    // always build and serve the current code; a server left on 4174 is an error, not silently reused
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
