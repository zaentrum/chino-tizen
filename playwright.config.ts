import { defineConfig, devices } from '@playwright/test';

// The screen tests: the built app (dist/, `npm run build` first) in Chromium
// at a TV's 1920 × 1080, driven by the remote's keys, against the fake server
// of tests/fixtures. A golden is compared at 0.5 % of its pixels; goldens are
// made on CI's Linux only (fonts differ elsewhere), so a run on another
// system writes its own and compares nothing it didn't make.
const PORT = 4173;

export default defineConfig({
  testDir: 'tests/screens',
  outputDir: 'test-results/screens',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'test-results/report' }]] : 'list',
  timeout: 30_000,
  updateSnapshots: 'missing',
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}-{platform}{ext}',
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0.005, animations: 'disabled', caret: 'hide' },
  },
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    // One language and one clock wherever it runs: the days a fact says.
    locale: 'en-GB',
    timezoneId: 'UTC',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'tv', use: { browserName: 'chromium' } }],
  webServer: {
    command: `node tests/fixtures/serve.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: false,
    stdout: 'ignore',
  },
});
