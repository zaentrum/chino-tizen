// The built app opened from a file: address, as a packaged TV app may be: a
// current engine runs the module script, and the classic script for older
// engines is never asked for (tools/legacy-loader.js). The engine may read
// the app's own files there, as a TV's does for its packaged app.
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';

test.use({ launchOptions: { args: ['--allow-file-access-from-files'] } });

test('from a file: address a current engine runs the module script and asks for no classic one', async ({ page }) => {
  const scripts: string[] = [];
  page.on('request', (r) => {
    if (r.resourceType() === 'script') scripts.push(r.url());
  });
  await page.goto(pathToFileURL(resolve('dist/index.html')).href);
  // A TV with no server added yet: the app asks for one.
  await expect(page.getByText('connect to a server')).toBeVisible();
  expect(scripts.some((s) => /\/assets\/index-[^/]*\.js$/.test(s) && !s.includes('-legacy')), 'the module script').toBe(true);
  expect(scripts.filter((s) => s.includes('-legacy')), 'no classic script').toEqual([]);
});
