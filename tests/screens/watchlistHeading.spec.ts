// The watchlist's heading (docs/chino, watchlist, change 8.C1, figure 8.5):
// the view of the lists is headed "watchlist", in the design system's heading
// face, where the TV said "Your lists".
import { expect, test } from '@playwright/test';
import { films } from '../fixtures/library';
import { open } from '../fixtures/screens';

// A golden of a page is of the page and the rail under the bar (addonPages.spec.ts).
const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };
const FILMS = films(3);

test('8.C1: the view of the lists is headed "watchlist", in the heading face', async ({ context, page, baseURL }) => {
  await open(context, page, baseURL!, {
    name: 'the watchlist',
    answers: {
      '/api/v1/streamtoken': { body: { token: 'stream' } },
      '/api/v1/me/watchlists': { body: { lists: [{ id: 'default', name: 'Watchlist', isDefault: true, itemCount: 3 }] } },
      '/api/v1/me/watchlists/default': { body: { id: 'default', name: 'Watchlist', isDefault: true, items: FILMS.map((f) => f.id) } },
      ...Object.fromEntries(FILMS.map((f) => [`/api/v1/items/${f.id}`, { body: f }])),
    },
    path: '/watchlist',
    drawn: async (p) => {
      await expect(p.getByRole('heading', { level: 1 })).toBeVisible();
    },
  });
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('watchlist');
  expect(await heading.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^"?JetBrains Mono/);
  await expect(page.getByText('Your lists', { exact: true })).toHaveCount(0);
  await expect(page).toHaveScreenshot('watchlist-heading.png', { clip: UNDER_THE_BAR });
});
