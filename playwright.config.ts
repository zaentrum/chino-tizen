import { defineConfig, devices } from '@playwright/test';

// The screen tests: the built app (dist/, `npm run build` first) in Chromium
// at a TV's 1920 × 1080, driven by the remote's keys, against the fake server
// of tests/fixtures. Goldens are made on CI's Linux only (fonts differ
// elsewhere): a run on another system writes its own and compares nothing it
// didn't make. One may differ from what is drawn by GOLDEN_PIXELS, less than
// the shortest text on a screen takes: a label that goes missing fails. A
// pixel differs where its colour is further off than GOLDEN_COLOUR (0 to 1,
// Playwright's own measure): under every step between two of the theme's
// surfaces and borders (tools/golden-colours.test.js), so that a row without
// its tile fails, and over what rounding a colour by one shade makes. On CI
// a golden that isn't there fails too ('default' writes it and fails the test;
// 'none' would fail it without drawing anything): what was drawn is in the
// run's artifact, to be looked at and committed.
const PORT = 4173;
const GOLDEN_PIXELS = 20;
const GOLDEN_COLOUR = 0.005;

export default defineConfig({
  testDir: 'tests/screens',
  outputDir: 'test-results/screens',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never', outputFolder: 'test-results/report' }]] : 'list',
  timeout: 30_000,
  updateSnapshots: process.env.CI ? 'default' : 'missing',
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFilePath}/{arg}-{platform}{ext}',
  expect: {
    toHaveScreenshot: { threshold: GOLDEN_COLOUR, maxDiffPixels: GOLDEN_PIXELS, animations: 'disabled', caret: 'hide' },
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
