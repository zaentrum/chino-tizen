// The whole settings page walked by the remote: DOWN from the top to the end
// and UP again meets every control once, in the page's order, with every group
// the page can have.
import { expect, test, type Page } from '@playwright/test';
import { addonServer } from '../fixtures/addons';
import { serve } from '../fixtures/fakeServer';
import { press, still } from '../fixtures/remote';

const EVERYTHING = {
  '/api/config': { body: { features: { extensions: true, watchlist_kinds: true, home_rows: true, feedback: true } } },
  '/api/v1/me/settings': { body: { watchlist_by_kind: false, home_rows_hidden: [] } },
};

/** Settings' controls, in the page's order. */
const ROWS = '[data-settings-column] [data-focusable]';

/** Which row has the focus; -1 where it is on none (the top bar, the rail). */
function rowWithFocus(page: Page): Promise<number> {
  return page.evaluate((rows) => {
    const at = document.querySelector('[data-focused="true"]');
    return Array.from(document.querySelectorAll(rows)).findIndex((row) => !!at && row.contains(at));
  }, ROWS);
}

/** Presses `key` until the focus stays where it is, or leaves the controls
 *  again: the controls met, in order. */
async function walk(page: Page, key: 'up' | 'down'): Promise<number[]> {
  const met: number[] = [];
  const note = async (): Promise<void> => {
    const row = await rowWithFocus(page);
    if (row >= 0 && met[met.length - 1] !== row) met.push(row);
  };
  await note();
  for (let i = 0; i < 60; i++) {
    const before = await page.evaluate(() => document.querySelector('[data-focused="true"]')?.outerHTML ?? '');
    await press(page, key);
    await still(page);
    const after = await page.evaluate(() => document.querySelector('[data-focused="true"]')?.outerHTML ?? '');
    await note();
    if (after === before) break;
  }
  return met;
}

async function openSettings(page: Page): Promise<number> {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'addons', exact: true })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Separate movies and shows', exact: true })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'top rated', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'report a bug', exact: true })).toBeVisible();
  return page.locator(ROWS).count();
}

test('settings, DOWN to the end and UP again: every row is met once, in order', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer(EVERYTHING));
  const count = await openSettings(page);
  const all = Array.from({ length: count }, (_, i) => i);
  expect(await walk(page, 'down'), 'DOWN').toEqual(all);
  expect(await walk(page, 'up'), 'UP').toEqual([...all].reverse());
});
