// The watchlist's empty and couldn't-load states (specification, chapter 8,
// section 8.10, figures 8.12 and 8.13): drawn and worded as the chapter has
// them, a row that couldn't load tried again by itself, one try at a time and
// none without network, and the focus kept when the row fills.
import { expect, test, type Page } from '@playwright/test';
import { serve, type Answers } from '../fixtures/fakeServer';
import { films } from '../fixtures/library';
import { asked, launch } from '../fixtures/network';
import { expectFocused, inView, openInApp, press, stopClock } from '../fixtures/remote';

// A golden of a page is of the page and the rail under the bar (addonPages.spec.ts).
const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };
const FILMS = films(3);

const ADD = "add: + on a title's page";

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
  await expect(page.getByText(ADD, { exact: true })).toBeVisible();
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
  await expect(page.getByText('nothing in Sunday nights yet', { exact: true })).toBeVisible();
  // Where titles come from stands under the Watchlist alone: this TV cannot add to a list of one's own.
  await expect(page.getByText(ADD, { exact: true })).toHaveCount(1);
  await expect(page).toHaveScreenshot('watchlist-empty-rows.png', { clip: UNDER_THE_BAR });

  // Opened, a list shows it under its heading.
  await expectFocused(page, /^Watchlist/);
  await press(page, 'down', 'ok');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sunday nights');
  await expect(page.getByText('nothing in Sunday nights yet', { exact: true })).toBeVisible();
  await expect(page.getByText(ADD, { exact: true })).toHaveCount(0);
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

/** A gate an answer waits at until the test opens it. */
function gate(): { opened: Promise<void>; open: () => void } {
  let open!: () => void;
  const opened = new Promise<void>((done) => (open = done));
  return { opened, open };
}

test('8.10: a row that couldn\'t load is tried again by itself, later each time, and the focus stays where it is', async ({ context, page, baseURL }) => {
  // The answers that are waited for come late, on purpose: the Watchlist's
  // titles after Sunday nights has failed, and each later failure after its
  // ask was seen.
  const titles = gate();
  const later = [gate(), gate()];
  // Each try fails with a status of its own: the screen says which it has drawn.
  const failures = [503, 502, 500];
  let up = false;
  let asks = 0;
  await stopClock(page);
  await serve(context, page, baseURL!, {
    ...BASE,
    ...listing('default', 'sunday'),
    [DEFAULT]: THREE,
    ...Object.fromEntries(FILMS.map((f) => [`/api/v1/items/${f.id}`, () => titles.opened.then(() => ({ body: f }))])),
    [SUNDAY]: async () => {
      const n = asks++;
      if (up) return holds('sunday', 'Sunday nights', FILMS.map((f) => f.id));
      if (n > 0) await later[n - 1].opened;
      return { status: failures[n], body: {} };
    },
  });
  // A failure drawn has set when its row is due again: from here the clock can move.
  const drawn = (status: string) => expect(page.getByText(`HTTP ${status}`, { exact: true })).toBeVisible();
  await page.goto('/watchlist');
  await drawn('503 Service Unavailable');
  await expectFocused(page, /^Watchlist/);
  // DOWN before the Watchlist's cards are there would pass their row by.
  titles.open();
  await expect(page.locator('[data-focusable]').filter({ hasText: 'Film 2' })).toBeVisible();
  await press(page, 'down', 'right');
  await expectFocused(page, /Film 2/);
  // Once after 5 s, not before.
  await page.clock.runFor(4000);
  expect(asks).toBe(1);
  await page.clock.runFor(1500);
  await expect.poll(() => asks).toBe(2);
  later[0].open();
  await drawn('502 Bad Gateway');
  // Then after 10 s more.
  await page.clock.runFor(8000);
  expect(asks).toBe(2);
  await page.clock.runFor(3000);
  await expect.poll(() => asks).toBe(3);
  later[1].open();
  await drawn('500 Internal Server Error');
  up = true;
  await page.clock.runFor(21_000);
  await expect(rowFailed(page)).toHaveCount(0);
  await expectFocused(page, /Film 2/);
  // Filled: nothing more is asked.
  const filled = asks;
  await page.clock.runFor(120_000);
  expect(asks).toBe(filled);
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

test('8.5: UP from the first row reaches New list', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...BASE, ...listing('default', 'sunday'), [DEFAULT]: THREE, [SUNDAY]: holds('sunday', 'Sunday nights', ['film-1']) });
  await page.goto('/watchlist');
  await expect(page.getByText('see all', { exact: true })).toHaveCount(2);
  await expectFocused(page, /^Watchlist/);
  await press(page, 'up');
  await expectFocused(page, 'New list');
  await press(page, 'down');
  await expectFocused(page, /^Watchlist/);
  // And from a card of the first row, by way of its name.
  await press(page, 'down');
  await expectFocused(page, /Film 1/);
  await press(page, 'up', 'up');
  await expectFocused(page, 'New list');
});

/** The app's document hidden, or shown again, as a TV's does it. */
const setHidden = (page: Page, hidden: boolean) =>
  page.evaluate((now) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (now ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);

test('8.10: a row is not asked again while the app is hidden, and at once when it shows again', async ({ context, page, baseURL }) => {
  const state = { up: false, asks: 0 };
  await stopClock(page);
  await serve(context, page, baseURL!, { ...BASE, ...listing('default', 'sunday'), [DEFAULT]: THREE, ...sunday(state) });
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await setHidden(page, true);
  // Ten minutes, in steps between which an answer can arrive.
  for (let i = 0; i < 40; i++) {
    await page.clock.runFor(15_000);
    await page.waitForTimeout(30);
  }
  expect(state.asks).toBe(1);
  await setHidden(page, false);
  await page.clock.runFor(100);
  await expect.poll(() => state.asks).toBe(2);
});

/** Three lists: the Watchlist, which comes, and two that fail; the first
 *  of them answers its second ask only when `release` is called. */
function threeRows(asks: { sunday: number; monday: number }, hang: { release?: () => void }): Answers {
  return {
    ...BASE,
    [LISTS]: {
      body: {
        lists: [
          { id: 'default', name: 'Watchlist', isDefault: true },
          { id: 'sunday', name: 'Sunday nights' },
          { id: 'monday', name: 'Monday nights' },
        ],
      },
    },
    [DEFAULT]: THREE,
    [SUNDAY]: () => {
      asks.sunday += 1;
      if (asks.sunday === 1) return DOWNED;
      return new Promise((done) => (hang.release = () => done(DOWNED)));
    },
    '/api/v1/me/watchlists/monday': () => {
      asks.monday += 1;
      return DOWNED;
    },
  };
}

test('8.10: try again of one row asks at once while another row\'s ask is unanswered', async ({ context, page, baseURL }) => {
  const asks = { sunday: 0, monday: 0 };
  await stopClock(page);
  await serve(context, page, baseURL!, threeRows(asks, {}));
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toHaveCount(2);
  await page.clock.runFor(5500);
  await expect.poll(() => asks.sunday).toBe(2);
  // By itself one ask at a time: the other row waits.
  expect(asks.monday).toBe(1);
  await press(page, 'down', 'down', 'down', 'down', 'down');
  await expectFocused(page, 'try again');
  await press(page, 'ok');
  await expect.poll(() => asks.monday).toBe(2);
  expect(asks.sunday).toBe(2);
});

test('8.10: a round of tries ends where the screen is left', async ({ context, page, baseURL }) => {
  const asks = { sunday: 0, monday: 0 };
  const hang: { release?: () => void } = {};
  await stopClock(page);
  await serve(context, page, baseURL!, threeRows(asks, hang));
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toHaveCount(2);
  await page.clock.runFor(5500);
  await expect.poll(() => asks.sunday).toBe(2);
  await openInApp(page, '/settings');
  await expect(rowFailed(page)).toHaveCount(0);
  hang.release!();
  await page.waitForTimeout(500);
  expect(asks.monday).toBe(1);
  await page.clock.runFor(300_000);
  await page.waitForTimeout(200);
  expect(asks).toEqual({ sunday: 2, monday: 1 });
});

test('8.10: try again starts its row\'s wait anew', async ({ context, page, baseURL }) => {
  const state = { up: false, asks: 0 };
  await stopClock(page);
  await serve(context, page, baseURL!, { ...BASE, ...listing('default', 'sunday'), [DEFAULT]: THREE, ...sunday(state) });
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await page.clock.runFor(4000);
  await press(page, 'down', 'down', 'down', 'ok');
  await expect.poll(() => state.asks).toBe(2);
  await page.waitForTimeout(200);
  // Where it would have been tried by itself, 5 s after it first failed: not yet.
  await page.clock.runFor(1500);
  await page.waitForTimeout(200);
  expect(state.asks).toBe(2);
  // 5 s after the press.
  await page.clock.runFor(4000);
  await expect.poll(() => state.asks).toBe(3);
});

test('8.10: each row waits by itself: one that fails later is tried after 5 s, not after a minute', async ({ context, page, baseURL }) => {
  const state = { up: false, asks: 0 };
  let monday = 0;
  let added = false;
  const net = await launch(
    context,
    page,
    baseURL!,
    {
      path: '/watchlist',
      answers: {
        ...BASE,
        [LISTS]: () => ({
          body: {
            lists: [
              { id: 'default', name: 'Watchlist', isDefault: true },
              { id: 'sunday', name: 'Sunday nights' },
              ...(added ? [{ id: 'monday', name: 'Monday nights' }] : []),
            ],
          },
        }),
        [DEFAULT]: THREE,
        ...sunday(state),
        '/api/v1/me/watchlists/monday': () => {
          monday += 1;
          return DOWNED;
        },
      },
    },
    false,
  );
  await expect(rowFailed(page)).toBeVisible();
  // Sunday nights is tried by itself until it waits a minute.
  for (const [wait, asks] of [[5500, 2], [10_500, 3], [20_500, 4], [40_500, 5]]) {
    await page.clock.runFor(wait);
    await expect.poll(() => state.asks).toBe(asks);
    await page.waitForTimeout(200);
  }
  // A list made on another device comes with the lists asked again, and fails.
  added = true;
  await net.set(true);
  await net.set(false);
  await expect(rowFailed(page)).toHaveCount(2);
  await expect.poll(() => state.asks).toBe(6);
  await page.waitForTimeout(200);
  expect(monday).toBe(1);
  await page.clock.runFor(5500);
  await expect.poll(() => monday).toBe(2);
  expect(state.asks).toBe(6);
});

for (const split of [false, true]) {
  test(`8.10: rows still loading where asking the lists again fails say so, and are tried again${split ? ', movies and shows apart' : ''}`, async ({ context, page, baseURL }) => {
    let listUp = true;
    let answering = false;
    const held: (() => void)[] = [];
    const net = await launch(
      context,
      page,
      baseURL!,
      {
        path: '/watchlist',
        answers: {
          ...BASE,
          ...(split
            ? { '/api/config': { body: { features: { watchlist_kinds: true } } }, '/api/v1/me/settings': { body: { watchlist_by_kind: true } } }
            : {}),
          [LISTS]: () => (listUp ? { body: { lists: [{ id: 'default', name: 'Watchlist', isDefault: true, itemCount: 3 }] } } : DOWNED),
          [DEFAULT]: () => (answering ? THREE : new Promise((done) => held.push(() => done(THREE)))),
        },
      },
      false,
    );
    await expect(page.getByText('Loading…', { exact: true })).toBeVisible();
    // With the kinds apart, the lists are asked for again once the server said so.
    if (split) await expect.poll(() => held.length).toBe(2);
    listUp = false;
    await net.set(true);
    await net.set(false);
    await expect(rowFailed(page)).toHaveCount(split ? 2 : 1);
    await expect(page.getByText('Loading…', { exact: true })).toHaveCount(0);
    held.forEach((done) => done());
    answering = true;
    await page.clock.runFor(5500);
    await expect(page.getByText('see all', { exact: true })).toHaveCount(split ? 2 : 1);
    await expect(rowFailed(page)).toHaveCount(0);
  });
}

/** Every title of the three answers with `status`. */
const titles = (...status: number[]): Answers =>
  Object.fromEntries(FILMS.map((f, i) => [`/api/v1/items/${f.id}`, { status: status[i % status.length], body: {} }]));

test('8.10: a list none of whose titles came couldn\'t load: it is not empty', async ({ context, page, baseURL }) => {
  let up = false;
  await stopClock(page);
  await serve(context, page, baseURL!, {
    ...BASE,
    ...listing('default'),
    [DEFAULT]: THREE,
    ...Object.fromEntries(FILMS.map((f) => [`/api/v1/items/${f.id}`, () => (up ? { body: f } : DOWNED)])),
  });
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await expect(page.getByText('HTTP 503 Service Unavailable', { exact: true })).toBeVisible();
  await expect(page.getByText('nothing in your Watchlist yet', { exact: true })).toHaveCount(0);
  up = true;
  await page.clock.runFor(5500);
  await expect(page.getByText('see all', { exact: true })).toHaveCount(1);
});

test('8.10: a list whose titles are gone is empty', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...BASE, ...listing('default'), [DEFAULT]: THREE, ...titles(404, 410) });
  await page.goto('/watchlist');
  await expect(page.getByText('nothing in your Watchlist yet', { exact: true })).toBeVisible();
  await expect(rowFailed(page)).toHaveCount(0);
});

test('8.10: a row shows the titles that came', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...BASE, ...listing('default'), [DEFAULT]: THREE, ...titles(503, 503), '/api/v1/items/film-3': { body: FILMS[2] } });
  await page.goto('/watchlist');
  await expect(page.getByText('see all', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Film 3', { exact: true })).toBeVisible();
  await expect(rowFailed(page)).toHaveCount(0);
});

test('a row above that fills does not push the focused card off the screen', async ({ context, page, baseURL }) => {
  const beta = films(9, 'Beta');
  let up = false;
  await stopClock(page);
  await serve(context, page, baseURL!, {
    ...BASE,
    ...Object.fromEntries(beta.map((f) => [`/api/v1/items/${f.id}`, { body: f }])),
    [LISTS]: {
      body: {
        lists: [
          { id: 'default', name: 'Watchlist', isDefault: true },
          { id: 'sunday', name: 'Sunday nights' },
          { id: 'later', name: 'Later' },
        ],
      },
    },
    [DEFAULT]: THREE,
    [SUNDAY]: () => (up ? holds('sunday', 'Sunday nights', beta.map((f) => f.id)) : DOWNED),
    '/api/v1/me/watchlists/later': holds('later', 'Later', beta.map((f) => f.id)),
  });
  await page.goto('/watchlist');
  await expect(rowFailed(page)).toBeVisible();
  await expectFocused(page, /^Watchlist/);
  // Down to the last row's card: the Watchlist's cards, Sunday nights, its try again, Later.
  await press(page, 'down', 'down', 'down', 'down', 'down');
  await expectFocused(page, /Beta/);
  const card = page.locator('[data-focused="true"]');
  // The card has grown to its full size, as it has long before a row is tried again.
  await expect.poll(() => card.evaluate((el) => getComputedStyle(el).transform)).toBe('matrix(1.05, 0, 0, 1.05, 0, 0)');
  await expect.poll(() => inView(card)).toBe(true);
  up = true;
  await page.clock.runFor(5500);
  await expect(rowFailed(page)).toHaveCount(0);
  await expectFocused(page, /Beta/);
  await expect.poll(() => inView(card)).toBe(true);
});

for (const split of [false, true]) {
  test(`8.10: a row that is drawn stays where asking it again fails${split ? ', movies and shows apart' : ''}`, async ({ context, page, baseURL }) => {
    let up = true;
    let defaultAsks = 0;
    const net = await launch(
      context,
      page,
      baseURL!,
      {
        path: '/watchlist',
        answers: {
          ...BASE,
          ...listing('default', 'sunday'),
          ...(split
            ? { '/api/config': { body: { features: { watchlist_kinds: true } } }, '/api/v1/me/settings': { body: { watchlist_by_kind: true } } }
            : {}),
          [DEFAULT]: () => {
            defaultAsks += 1;
            return up ? THREE : DOWNED;
          },
          // Without an answer for it, the lost network brings everything to be asked again.
          [SUNDAY]: DOWNED,
        },
      },
      false,
    );
    await expect(rowFailed(page)).toHaveCount(split ? 2 : 1);
    await expect(page.getByText('see all', { exact: true })).toHaveCount(split ? 2 : 1);
    await page.waitForTimeout(300);
    const before = defaultAsks;
    up = false;
    await net.set(true);
    await net.set(false);
    await expect.poll(() => defaultAsks).toBe(before + (split ? 2 : 1));
    await page.waitForTimeout(300);
    await expect(page.getByText('see all', { exact: true })).toHaveCount(split ? 2 : 1);
    await expect(rowFailed(page)).toHaveCount(split ? 2 : 1);
  });
}

test('8.10: the lists that are drawn stay where asking them again fails by itself', async ({ context, page, baseURL }) => {
  let up = true;
  const net = await launch(
    context,
    page,
    baseURL!,
    {
      path: '/watchlist',
      answers: {
        ...BASE,
        [LISTS]: () =>
          up ? { body: { lists: [{ id: 'default', name: 'Watchlist', isDefault: true }, { id: 'sunday', name: 'Sunday nights' }] } } : DOWNED,
        [DEFAULT]: THREE,
        [SUNDAY]: DOWNED,
      },
    },
    false,
  );
  await expect(rowFailed(page)).toBeVisible();
  await expect(page.getByText('see all', { exact: true })).toHaveCount(1);
  const before = asked(net.seen, LISTS);
  up = false;
  await net.set(true);
  await net.set(false);
  await expect.poll(() => asked(net.seen, LISTS)).toBe(before + 1);
  await page.waitForTimeout(300);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Watchlist', 'Sunday nights']);
  await expect(page.getByText('see all', { exact: true })).toHaveCount(1);
  await expect(page.getByText("couldn't load your watchlists", { exact: true })).toHaveCount(0);
});
