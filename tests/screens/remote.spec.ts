// The focus engine (src/tv/focus.tsx) under the remote's real keys, as the
// later screen tests drive it: the rail's items one under the other, OK on
// one opens its screen, the remote's BACK goes back, and a held key reaches
// the app as a TV sends it, its keydown repeated until it is let go.
import { expect, test } from '@playwright/test';
import { serve } from '../fixtures/fakeServer';
import { back, focused, hold, press } from '../fixtures/remote';

test.beforeEach(async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!);
  await page.goto('/');
  await expect(page.locator('nav [aria-label="Settings"]')).toBeVisible();
});

test('DOWN walks the rail from Home to Settings, one item at a time', async ({ page }) => {
  await press(page, 'left');
  await press(page, 'down');
  expect(await focused(page)).toBe('Home');
  const walked: string[] = [];
  for (let i = 0; i < 5; i++) {
    await press(page, 'down');
    walked.push(await focused(page));
  }
  expect(walked).toEqual(['Movies', 'Series', 'Watchlist', 'Zap', 'Settings']);
  await press(page, 'down');
  expect(await focused(page), 'nothing under Settings').toBe('Settings');
});

test('OK on a rail item opens its screen, and BACK comes back', async ({ page }) => {
  await press(page, 'left', 'down', 'down');
  expect(await focused(page)).toBe('Movies');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/browse\/movie$/);
  await back(page);
  await expect(page).toHaveURL(/\/$/);
});

test('a held key reaches the app as a TV sends it: one first keydown, then repeats, then the release', async ({ page }) => {
  await page.evaluate(() => {
    const w = window as unknown as { keysSeen: string[] };
    w.keysSeen = [];
    window.addEventListener('keydown', (e) => w.keysSeen.push(e.repeat ? 'repeat' : 'down'), true);
    window.addEventListener('keyup', () => w.keysSeen.push('up'), true);
  });
  await hold(page, 'down', 900);
  const seen = await page.evaluate(() => (window as unknown as { keysSeen: string[] }).keysSeen);
  expect(seen[0]).toBe('down');
  expect(seen.at(-1)).toBe('up');
  expect(seen.filter((k) => k === 'repeat').length).toBeGreaterThan(3);
  expect(seen.filter((k) => k === 'down')).toHaveLength(1);
});
