// RIGHT on the last card of a row keeps the focus there: it goes to nothing
// above or below that happens to stand further right.
import { expect, test } from '@playwright/test';
import { serve, type Answers } from '../fixtures/fakeServer';
import { films } from '../fixtures/library';
import { expectFocused, press } from '../fixtures/remote';

const FILMS = films(9);

/** The Watchlist with three films over a list with nine. */
const ANSWERS: Answers = {
  '/api/v1/streamtoken': { body: { token: 'stream' } },
  '/api/v1/me/watchlists': {
    body: {
      lists: [
        { id: 'default', name: 'Watchlist', isDefault: true, itemCount: 3 },
        { id: 'later', name: 'Later', itemCount: 9 },
      ],
    },
  },
  '/api/v1/me/watchlists/default': { body: { id: 'default', name: 'Watchlist', isDefault: true, items: FILMS.slice(0, 3).map((f) => f.id) } },
  '/api/v1/me/watchlists/later': { body: { id: 'later', name: 'Later', items: FILMS.map((f) => f.id) } },
  ...Object.fromEntries(FILMS.map((f) => [`/api/v1/items/${f.id}`, { body: f }])),
};

test('watchlist: RIGHT on the see all card of the first row stays on it, under create list and over a longer row', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, ANSWERS);
  await page.goto('/watchlist');
  await expect(page.getByText('see all', { exact: true })).toHaveCount(2);
  await expectFocused(page, /^Watchlist/);
  await press(page, 'down', 'right', 'right', 'right');
  await expectFocused(page, 'see all');
  await press(page, 'right');
  await expectFocused(page, 'see all');
  // LEFT still walks back along the row.
  await press(page, 'left');
  await expectFocused(page, /Film 3/);
});

test('home: RIGHT on the last card of a short row stays on it, over a longer row', async ({ context, page, baseURL }) => {
  const rows = films(9, 'Film');
  await serve(context, page, baseURL!, {
    '/api/v1/streamtoken': { body: { token: 'stream' } },
    '/api/v1/me/continue-watching': { body: { items: rows.slice(0, 2).map((f) => ({ ...f, position_sec: 60, duration_sec: 600 })) } },
    '/api/v1/items': { body: { items: rows, total: rows.length, limit: 20, offset: 0 } },
  });
  await page.goto('/');
  await expect(page.getByText('Film 9').first()).toBeAttached();
  const focus = page.locator('[data-focused="true"]');
  // Down from the hero into the first row, then to its end.
  for (let i = 0; i < 4 && !/Film/.test((await focus.textContent()) ?? ''); i++) await press(page, 'down');
  await press(page, 'right');
  await expectFocused(page, /Film 2/);
  await press(page, 'right');
  await expectFocused(page, /Film 2/);
});
