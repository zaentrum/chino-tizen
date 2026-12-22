// The whole settings page walked by the remote: DOWN from the top to the end
// and UP again meets every row once, with every group the page can have. A
// switch's row takes the focus as a whole, so that UP and DOWN reach it from
// whatever side of the row above or below they start on.
import { expect, test, type Page } from '@playwright/test';
import { addonServer } from '../fixtures/addons';
import { serve } from '../fixtures/fakeServer';
import { expectFocused, focused, press, still } from '../fixtures/remote';

const EVERYTHING = {
  '/api/config': { body: { features: { extensions: true, watchlist_kinds: true, home_rows: true } } },
  '/api/v1/me/settings': { body: { watchlist_by_kind: false, home_rows_hidden: [] } },
};

/** The rows of settings' cards, in the page's order. */
const ROWS = 'section > div:last-child > :not([role="alert"])';

/** Which row has the focus; -1 where it is on none (the top bar, the rail). */
function rowWithFocus(page: Page): Promise<number> {
  return page.evaluate((rows) => {
    const at = document.querySelector('[data-focused="true"]');
    return Array.from(document.querySelectorAll(rows)).findIndex((row) => !!at && row.contains(at));
  }, ROWS);
}

/** Presses `key` until the focus stays where it is, or leaves the rows again:
 *  the rows met, in order (a row of two lines of chips is met once). */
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
  return page.locator(ROWS).count();
}

test('settings, DOWN to the end and UP again: every row is met once, in order', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer(EVERYTHING));
  const count = await openSettings(page);
  const all = Array.from({ length: count }, (_, i) => i);
  expect(await walk(page, 'down'), 'DOWN').toEqual(all);
  expect(await walk(page, 'up'), 'UP').toEqual([...all].reverse());
});

test('each language chip of the line above a switch reaches it with DOWN, and UP from it goes back to the chips', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer(EVERYTHING));
  await openSettings(page);
  const SWITCH = 'Separate movies and shows';
  for (let i = 0; i < 40 && (await focused(page)) !== SWITCH; i++) {
    await press(page, 'down');
    await still(page);
  }
  await expectFocused(page, SWITCH);
  await press(page, 'up');
  await still(page);
  // UP enters the subtitle languages' last line at its left end (never press
  // LEFT there: it would open the rail). Then chip by chip to its right end.
  const top = async (): Promise<number> => (await page.locator('[data-focused="true"]').boundingBox())!.y;
  const first = await focused(page);
  const line = await top();
  const seen: string[] = [];
  while (seen.length < 12) {
    const chip = await focused(page);
    // RIGHT from the line's last chip stays, or leaves the line.
    if (chip === seen[seen.length - 1] || (await top()) !== line) break;
    seen.push(chip);
    await press(page, 'down');
    await expectFocused(page, SWITCH, `DOWN from ${chip}`);
    await press(page, 'up');
    await expectFocused(page, first, 'UP goes back to the chips');
    for (let j = 0; j < seen.length; j++) {
      await press(page, 'right');
      await still(page);
    }
  }
  expect(seen.length, 'chips on the line').toBeGreaterThan(1);
});
