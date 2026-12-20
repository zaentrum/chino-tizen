// The words of the notifications and the empty state (docs/chino,
// notifications, changes 15.C1 and 15.C2): what is on screen and what a
// screen reader is told, not the words in the source.
import { expect, test } from '@playwright/test';
import { serve } from '../fixtures/fakeServer';
import { addonServer } from '../fixtures/addons';
import { expectFocused, press, stopClock } from '../fixtures/remote';

const notice = (id: string, title: string, more: Record<string, unknown>) => ({
  id,
  addon: 'subtitles',
  addonTitle: 'subtitles',
  addonIcon: 'puzzle',
  title,
  body: '',
  link: '',
  itemId: '',
  open: null,
  createdAt: '2026-12-12T18:06:08Z',
  readAt: null,
  ...more,
});

const LIST = [
  notice('00000000-0000-4000-8000-000000000001', 'German subtitles for Sintel', { itemId: 'demo-sintel' }),
  notice('00000000-0000-4000-8000-000000000002', 'Tears of Steel is ready', { itemId: 'demo-tears' }),
  notice('00000000-0000-4000-8000-000000000003', 'English subtitles for 12 titles', { readAt: '2026-12-12T18:07:08Z' }),
];

const answering = (notices: unknown[], unread: number) =>
  addonServer({ '/api/v1/notices': { body: { available: true, notices, unread } } });

test('15.C1: the screen, the bell, a notification and its delete are called by the words of the specification', async ({ context, page, baseURL }) => {
  await stopClock(page);
  await serve(context, page, baseURL!, answering(LIST, 2));
  await page.goto('/notices');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('notifications');
  await expect(page.getByLabel('notifications, 2 unread')).toHaveCount(1);
  await expectFocused(page, /German subtitles for Sintel/);
  const leads = page.locator('[data-leads]');
  await expect(leads).toHaveText(['open title', 'open title']);
  // Mark all read: plain text, no border, no icon; the remote reaches it from the bell, as before.
  const readAll = page.locator('[data-focused]').filter({ hasText: /^mark all read$/ });
  await expect(readAll).toHaveCount(1);
  expect(await readAll.evaluate((el) => ({ border: getComputedStyle(el).borderTopWidth, icons: el.querySelectorAll('svg').length }))).toEqual({ border: '0px', icons: 0 });
  await press(page, 'up', 'right');
  await expectFocused(page, 'notifications, 2 unread');
  await press(page, 'down');
  await expectFocused(page, 'mark all read');
  // Unread notifications are announced as such before their title; a read one is not.
  const rows = page.locator('li > [data-focused]:not([aria-label])');
  await expect(rows.nth(0)).toContainText(/unread German subtitles for Sintel/);
  await expect(rows.nth(1)).toContainText(/unread Tears of Steel is ready/);
  await expect(rows.nth(2)).not.toContainText('unread');
  await expect(page.locator('li [aria-label^="delete notification: "]')).toHaveCount(3);
  await expect(page.getByLabel('delete notification: German subtitles for Sintel')).toHaveCount(1);
  await expect(page.getByLabel(/^Delete notice/)).toHaveCount(0);
});

test('15.C2: with no notifications the screen shows the terminal-window illustration above "no notifications yet", and nothing under it', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, answering([], 0));
  await page.goto('/notices');
  const empty = page.locator('[data-empty]');
  await expect(empty).toBeVisible();
  await expect(empty.locator('p')).toHaveText('no notifications yet');
  await expect(empty.locator('svg')).toHaveCount(1);
  // Nothing under the words: no other text, no button.
  await expect(empty).toHaveText('no notifications yet');
  await expect(empty.locator('button, a, [data-focused]')).toHaveCount(0);
  // The illustration is above the words; both are centred.
  const [art, words] = await Promise.all([empty.locator('svg').boundingBox(), empty.locator('p').boundingBox()]);
  expect(art!.y + art!.height).toBeLessThan(words!.y);
  const middle = (b: { x: number; width: number }) => b.x + b.width / 2;
  expect(Math.abs(middle(art!) - middle(words!))).toBeLessThan(2);
  await expect(page.getByText(/An addon you use/)).toHaveCount(0);
});
