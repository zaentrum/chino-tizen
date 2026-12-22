// A row of the watchlist ends with its see all card, in lowercase as the
// design system writes it (specification, chapter 8, change 8.C3, figure 8.5).
import { expect, test } from '@playwright/test';
import { films } from '../fixtures/library';
import { open } from '../fixtures/screens';
import { expectFocused, press } from '../fixtures/remote';

// A golden of a page is of the page and the rail under the bar (addonPages.spec.ts).
const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };
const FILMS = films(3);

test('8.C3: a row of the watchlist ends with its see all card, in lowercase, and OK on it opens the list', async ({ context, page, baseURL }) => {
  await open(context, page, baseURL!, {
    name: 'the watchlist with a row',
    answers: {
      '/api/v1/streamtoken': { body: { token: 'stream' } },
      '/api/v1/me/watchlists': { body: { lists: [{ id: 'default', name: 'Watchlist', isDefault: true, itemCount: 3 }] } },
      '/api/v1/me/watchlists/default': { body: { id: 'default', name: 'Watchlist', isDefault: true, items: FILMS.map((f) => f.id) } },
      ...Object.fromEntries(FILMS.map((f) => [`/api/v1/items/${f.id}`, { body: f }])),
    },
    path: '/watchlist',
    drawn: async (p) => {
      await expect(p.getByText('see all', { exact: true })).toBeVisible();
    },
  });
  // Lowercase, once, and the card that ends the row's cards.
  await expect(page.getByText('See all', { exact: true })).toHaveCount(0);
  const card = page.getByText('see all', { exact: true });
  await expect(card).toHaveCount(1);
  await expect(page).toHaveScreenshot('watchlist-see-all.png', { clip: UNDER_THE_BAR });

  // From the first card, right to the last: the see all card has the focus, and OK opens the list.
  const focus = page.locator('[data-focused="true"]');
  await expectFocused(page, /^Watchlist/);
  await press(page, 'down', 'right', 'right', 'right');
  await expect(focus).toHaveText('see all');
  // RIGHT at the row's end stays there: not up to the chip at the top.
  await press(page, 'right');
  await expect(focus).toHaveText('see all');
  await press(page, 'ok');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Watchlist');
  await expect(page.getByLabel('Back')).toHaveCount(1);
});
