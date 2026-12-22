// The watchlist's empty and couldn't-load states (specification, chapter 8,
// section 8.10, figures 8.12 and 8.13): drawn and worded as the chapter has
// them, a row that couldn't load tried again by itself, one try at a time and
// none without network, and the focus kept when the row fills.
import { expect, test, type Page } from '@playwright/test';
import { serve, type Answers } from '../fixtures/fakeServer';
import { films } from '../fixtures/library';
import { launch } from '../fixtures/network';
import { expectFocused, press, stopClock } from '../fixtures/remote';

// A golden of a page is of the page and the rail under the bar (addonPages.spec.ts).
const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };
const FILMS = films(3);

const LISTS = '/api/v1/me/watchlists';
const DEFAULT = '/api/v1/me/watchlists/default';
const SUNDAY = '/api/v1/me/watchlists/sunday';

const listing = (...lists: ('default' | 'sunday')[]): Answers => ({
  [LISTS]: {
    body: {
      lists: lists.map((id) =>
        id === 'default'
          ? { id, name: 'Watchlist', isDefault: true, itemCount: 3 }
          : { id, name: 'Sunday nights', itemCount: 0 },
      ),
    },
  },
});

const holds = (id: string, name: string, items: string[]) => ({ body: { id, name, isDefault: id === 'default', items } });

const BASE: Answers = {
  '/api/v1/streamtoken': { body: { token: 'stream' } },
  ...Object.fromEntries(FILMS.map((f) => [`/api/v1/items/${f.id}`, { body: f }])),
};

const THREE = holds('default', 'Watchlist', FILMS.map((f) => f.id));
const DOWNED = { status: 503, body: { error: 'down' } };

/** Sunday nights, failing until `up` says otherwise; counts the asks. */
function sunday(state: { up: boolean; asks: number }, ids: string[] = FILMS.map((f) => f.id)): Answers {
  return {
    [SUNDAY]: () => {
      state.asks += 1;
      return state.up ? holds('sunday', 'Sunday nights', ids) : DOWNED;
    },
  };
}

const rowFailed = (page: Page) => page.getByText("couldn't load this list", { exact: true });
const tryAgain = (page: Page) => page.getByRole('button', { name: 'try again', exact: true });

test('8.10: an empty Watchlist and no list of one\'s own says nothing in your Watchlist yet, and where titles come from', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...BASE, ...listing('default'), [DEFAULT]: holds('default', 'Watchlist', []) });
  await page.goto('/watchlist');
  await expect(page.getByText('nothing in your Watchlist yet', { exact: true })).toBeVisible();
  await expect(page.getByText("Titles you add with the bookmark on a title's page show up here.", { exact: true })).toBeVisible();
  // No row of the empty list: the state stands for the page. The list stays to be made.
  await expect(page.getByRole('heading', { level: 2 })).toHaveCount(0);
  await expectFocused(page, 'New list');
  await expect(page).toHaveScreenshot('watchlist-empty.png', { clip: UNDER_THE_BAR });
});

test('8.10: with no list at all the watchlist says the same', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, BASE);
  await page.goto('/watchlist');
  await expect(page.getByText('nothing in your Watchlist yet', { exact: true })).toBeVisible();
  await expectFocused(page, 'New list');
});

test('8.10: empty rows beside each other keep their names and say the small empty state, each in its own words', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {
    ...BASE,
    ...listing('default', 'sunday'),
    [DEFAULT]: holds('default', 'Watchlist', []),
    [SUNDAY]: holds('sunday', 'Sunday nights', []),
  });
  await page.goto('/watchlist');
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Watchlist', 'Sunday nights']);
  await expect(page.getByText('nothing in your Watchlist yet', { exact: true })).toBeVisible();
  await expect(page.getByText("Add titles with the bookmark on a title's page.", { exact: true })).toBeVisible();
  await expect(page.getByText('nothing in Sunday nights yet', { exact: true })).toBeVisible();
  await expect(page.getByText("Add titles with the arrow beside the bookmark on a title's page.", { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot('watchlist-empty-rows.png', { clip: UNDER_THE_BAR });

  // Opened, a list shows it under its heading.
  await expectFocused(page, /^Watchlist/);
  await press(page, 'down', 'ok');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sunday nights');
  await expect(page.getByText('nothing in Sunday nights yet', { exact: true })).toBeVisible();
  await expect(page).toHaveScreenshot('watchlist-empty-opened.png', { clip: UNDER_THE_BAR });
});

test('8.10: lists that couldn\'t load say why, with try again in focus, and OK loads them', async ({ context, page, baseURL }) => {
  let up = false;
  await stopClock(page);
  await serve(context, page, baseURL!, {
    ...BASE,
    [LISTS]: () => (up ? { body: { lists: [{ id: 'default', name: 'Watchlist', isDefault: true, itemCount: 3 }] } } : DOWNED),
    [DEFAULT]: THREE,
  });
  await page.goto('/watchlist');
  await expect(page.getByText("couldn't load your watchlists", { exact: true })).toBeVisible();
  await expect(page.getByText('The server ran into a problem.', { exact: true })).toBeVisible();
  await expect(page.getByText('HTTP 503 Service Unavailable', { exact: true })).toBeVisible();
  // Create list comes back with the lists.
  await expect(page.getByText('New list')).toHaveCount(0);
  await expectFocused(page, 'try again');
  await expect(page).toHaveScreenshot('watchlist-couldnt-load.png', { clip: UNDER_THE_BAR });
  up = true;
  await press(page, 'ok');
  await expect(page.getByText('see all', { exact: true })).toHaveCount(1);
  await expect(page.getByText('New list')).toHaveCount(1);
  await expectFocused(page, /^Watchlist/);
});

for (const { name, answer, sentence, details } of [
  { name: 'busy', answer: { status: 429, body: {} }, sentence: 'The server is busy.', details: 'HTTP 429 Too Many Requests' },
  { name: 'not accepted', answer: { status: 404, body: {} }, sentence: "The server didn't accept the request. Check for an app update.", details: 'HTTP 404 Not Found' },
  { name: 'unreadable', answer: { raw: Buffer.from('<html>'), contentType: 'text/html' }, sentence: 'The server ran into a problem.', details: "an answer that couldn't be read" },
]) {
  test(`8.10: a row that couldn't load says its cause: ${name}`, async ({ context, page, baseURL }) => {
    await stopClock(page);
    await serve(context, page, baseURL!, { ...BASE, ...listing('default', 'sunday'), [DEFAULT]: THREE, [SUNDAY]: answer });
    await page.goto('/watchlist');
    await expect(rowFailed(page)).toBeVisible();
    await expect(page.getByText(sentence, { exact: true })).toBeVisible();
    await expect(page.getByText(details, { exact: true })).toBeVisible();
  });
}

test('8.10: one row couldn\'t load: it keeps its name, the other rows show, and try again is reached by DOWN from any card above', async ({ context, page, baseURL }) => {
  const state = { up: false, asks: 0 };
  await stopClock(page);
  await serve(context, page, baseURL!, { ...BASE, ...listing('default', 'sunday'), [DEFAULT]: THREE, ...sunday(state) });
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Watchlist', 'Sunday nights']);
  await expect(page.getByText('see all', { exact: true })).toHaveCount(1);
  await expect(page).toHaveScreenshot('watchlist-row-couldnt-load.png', { clip: UNDER_THE_BAR });

  await expectFocused(page, /^Watchlist/);
  await press(page, 'down');
  await expectFocused(page, /Film 1/);
  await press(page, 'down');
  await expectFocused(page, /^Sunday nights/);
  await press(page, 'down');
  await expectFocused(page, 'try again');
  await press(page, 'up', 'up');
  await expectFocused(page, /Film/);

  // OK asks again, and the row fills with the focus on its first card.
  await press(page, 'down', 'down');
  await expectFocused(page, 'try again');
  state.up = true;
  await press(page, 'ok');
  await expect(rowFailed(page)).toHaveCount(0);
  expect(state.asks).toBe(2);
  await expectFocused(page, /Film 1/);
  // And it is the row's card: up from it is the row's name.
  await press(page, 'up');
  await expectFocused(page, /^Sunday nights/);
});

test('8.10: a row that couldn\'t load is tried again by itself, later each time, and the focus stays where it is', async ({ context, page, baseURL }) => {
  const state = { up: false, asks: 0 };
  await stopClock(page);
  await serve(context, page, baseURL!, { ...BASE, ...listing('default', 'sunday'), [DEFAULT]: THREE, ...sunday(state) });
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await press(page, 'down', 'right');
  await expectFocused(page, /Film 2/);
  // Once after 5 s, not before.
  await page.clock.runFor(4000);
  expect(state.asks).toBe(1);
  await page.clock.runFor(1500);
  await expect.poll(() => state.asks).toBe(2);
  // Then after 10 s more.
  await page.clock.runFor(8000);
  expect(state.asks).toBe(2);
  await page.clock.runFor(3000);
  await expect.poll(() => state.asks).toBe(3);
  state.up = true;
  await page.clock.runFor(21_000);
  await expect(rowFailed(page)).toHaveCount(0);
  await expectFocused(page, /Film 2/);
  // Filled: nothing more is asked.
  const asks = state.asks;
  await page.clock.runFor(120_000);
  expect(state.asks).toBe(asks);
});

test('8.10: a row filling by itself takes the focus from its try again to its first card', async ({ context, page, baseURL }) => {
  const state = { up: false, asks: 0 };
  await stopClock(page);
  await serve(context, page, baseURL!, { ...BASE, ...listing('default', 'sunday'), [DEFAULT]: THREE, ...sunday(state) });
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await press(page, 'down', 'down', 'down');
  await expectFocused(page, 'try again');
  state.up = true;
  await page.clock.runFor(5500);
  await expect(rowFailed(page)).toHaveCount(0);
  await expectFocused(page, /Film 1/);
});

test('8.10: a row is not asked again while an ask is unanswered', async ({ context, page, baseURL }) => {
  let asks = 0;
  await stopClock(page);
  await serve(context, page, baseURL!, {
    ...BASE,
    ...listing('default', 'sunday'),
    [DEFAULT]: THREE,
    [SUNDAY]: () => (++asks === 1 ? DOWNED : new Promise<never>(() => undefined)),
  });
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await page.clock.runFor(5500);
  await expect.poll(() => asks).toBe(2);
  // Its button pressed meanwhile asks for nothing either.
  await press(page, 'down', 'down', 'down', 'ok');
  await page.clock.runFor(20_000);
  expect(asks).toBe(2);
});

test('8.10: a row is not asked again while the TV has no network, and once when it is back', async ({ context, page, baseURL }) => {
  const state = { up: false, asks: 0 };
  const net = await launch(context, page, baseURL!, { path: '/watchlist', answers: { ...BASE, ...listing('default', 'sunday'), [DEFAULT]: THREE, ...sunday(state) } }, false);
  await expect(rowFailed(page)).toBeVisible();
  await net.set(true);
  // Every ask for the lists the page makes, the ones the lost network fails too.
  let made = 0;
  page.on('request', (r) => (made += r.url().includes(LISTS) ? 1 : 0));
  await page.clock.runFor(300_000);
  expect(made).toBe(0);
  expect(state.asks).toBe(1);
  await expect(rowFailed(page)).toBeVisible();
  state.up = true;
  await net.set(false);
  await expect(rowFailed(page)).toHaveCount(0);
  await page.clock.runFor(1000);
  expect(state.asks).toBe(2);
});

test('8.8.1, 8.10: with movies and shows apart, a row that couldn\'t load is tried again by itself and its try again hands the focus on', async ({ context, page, baseURL }) => {
  let up = false;
  let series = 0;
  await stopClock(page);
  await serve(context, page, baseURL!, {
    ...BASE,
    ...listing('default'),
    '/api/config': { body: { features: { watchlist_kinds: true } } },
    '/api/v1/me/settings': { body: { watchlist_by_kind: true } },
    '/api/v1/items/show-1': { body: { id: 'show-1', type: 'series', title: 'Show 1', year: 2011 } },
    [DEFAULT]: (route) => {
      const kind = new URL(route.request().url()).searchParams.get('kind');
      if (kind !== 'series') return holds('default', 'Watchlist', FILMS.map((f) => f.id));
      series += 1;
      return up ? holds('default', 'Watchlist', ['show-1']) : DOWNED;
    },
  });
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await expect(page.getByText(/^shows( · \d+)?$/)).toHaveText('shows');
  await expect(page).toHaveScreenshot('watchlist-kind-row-couldnt-load.png', { clip: UNDER_THE_BAR });
  await expectFocused(page, /^Watchlist/);
  await press(page, 'down', 'down');
  await expectFocused(page, 'try again');
  const before = series;
  up = true;
  await page.clock.runFor(5500);
  await expect(rowFailed(page)).toHaveCount(0);
  expect(series).toBe(before + 1);
  await expectFocused(page, /Show 1/);
});

test('8.10: an opened list that couldn\'t load says so under its heading, and try again loads it', async ({ context, page, baseURL }) => {
  const state = { up: false, asks: 0 };
  await stopClock(page);
  await serve(context, page, baseURL!, { ...BASE, ...listing('default', 'sunday'), [DEFAULT]: THREE, ...sunday(state) });
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await press(page, 'down', 'down', 'ok');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sunday nights');
  await expect(rowFailed(page)).toBeVisible();
  await expect(tryAgain(page)).toBeVisible();
  await expect(page).toHaveScreenshot('watchlist-opened-couldnt-load.png', { clip: UNDER_THE_BAR });
  await expectFocused(page, 'Back');
  await press(page, 'down');
  await expectFocused(page, 'try again');
  state.up = true;
  await press(page, 'ok');
  await expect(rowFailed(page)).toHaveCount(0);
  await expectFocused(page, /Film 1/);
});
