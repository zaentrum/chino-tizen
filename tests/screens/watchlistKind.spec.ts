// Settings' group watchlist (docs/chino, 16.C25): Separate movies and shows,
// off at first, kept by the account as `watchlist_by_kind`
// (GET and PATCH /api/v1/me/settings), offered where /api/config says
// `features.watchlist_kinds`.
import { expect, test, type Page } from '@playwright/test';
import { serve, type Answers } from '../fixtures/fakeServer';
import { films } from '../fixtures/library';
import { expectFocused, press, stopClock } from '../fixtures/remote';

const SETTINGS = '/api/v1/me/settings';
const OFFERS: Answers = { '/api/config': { body: { features: { watchlist_kinds: true } } } };
const LINE = 'Every list shows its movies in one row and its shows in another. Your choice goes with your account, to every device you sign in on.';
const SWITCH = 'Separate movies and shows';

/** OK on the switch: the engine moves by geometry, so go DOWN to the page's end and back UP to it. */
async function focusSwitch(page: Page): Promise<void> {
  const focused = () =>
    page.evaluate(() => document.querySelector('[data-focused="true"]')?.getAttribute('aria-label') ?? '');
  await expect(page.getByRole('switch', { name: SWITCH, exact: true })).toBeVisible();
  for (let i = 0; i < 40 && (await focused()) !== SWITCH; i++) {
    await press(page, i < 12 ? 'down' : 'up');
    await page.waitForTimeout(150);
  }
  expect(await focused()).toBe(SWITCH);
}

test('16.C25: settings have the group Watchlist with Separate movies and shows, off at first, with its line, after the audio and subtitles; OK switches it on and it is kept by the account', async ({ context, page, baseURL }) => {
  const patches: unknown[] = [];
  let kept = false;
  const seen = await serve(context, page, baseURL!, {
    ...OFFERS,
    [SETTINGS]: (route) => {
      if (route.request().method() === 'PATCH') {
        const p = route.request().postDataJSON() as { watchlist_by_kind: boolean };
        patches.push(p);
        kept = p.watchlist_by_kind;
      }
      return { body: { watchlist_by_kind: kept } };
    },
  });
  await page.goto('/settings');
  const sw = page.getByRole('switch', { name: SWITCH, exact: true });
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText(LINE)).toHaveCount(1);
  const groups = await page.getByRole('heading', { level: 2 }).allTextContents();
  expect(groups.indexOf('Watchlist')).toBeGreaterThan(groups.indexOf('Subtitles'));
  expect(groups.indexOf('Watchlist')).toBeLessThan(groups.indexOf('Account'));

  await focusSwitch(page);
  await press(page, 'ok');
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  expect(patches).toEqual([{ watchlist_by_kind: true }]);
  expect(seen.some((s) => s.method === 'PATCH' && s.path === SETTINGS && s.headers.authorization === 'Bearer token-viewer')).toBe(true);
});

test('16.C25: the switch shows the choice last known on the device while it is read, and the server\'s once read', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...OFFERS, [SETTINGS]: { body: { watchlist_by_kind: false } } });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('test:known')) {
      sessionStorage.setItem('test:known', '1');
      localStorage.setItem('chino.watchlistByKind.viewer', 'true');
    }
  });
  await page.goto('/settings');
  await expect(page.getByRole('switch', { name: SWITCH, exact: true })).toHaveAttribute('aria-checked', 'false');
});

test('16.C25: a save the server refuses takes the switch back and says "Couldn\'t save the setting."', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {
    ...OFFERS,
    [SETTINGS]: (route) => (route.request().method() === 'PATCH' ? { status: 500, body: { error: 'failed' } } : { body: { watchlist_by_kind: false } }),
  });
  await page.goto('/settings');
  await focusSwitch(page);
  await press(page, 'ok');
  await expect(page.getByText("Couldn't save the setting.")).toBeVisible();
  await expect(page.getByRole('switch', { name: SWITCH, exact: true })).toHaveAttribute('aria-checked', 'false');
});

test('16.C25: where /api/config does not say features.watchlist_kinds, settings leave the group out', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { '/api/config': { body: { features: {} } }, [SETTINGS]: { body: { watchlist_by_kind: true } } });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Watchlist', exact: true })).toHaveCount(0);
  await expect(page.getByRole('switch', { name: SWITCH })).toHaveCount(0);
});

// The lists split by kind (8.8.1, change 8.C18, brought by 16.C25): with the
// setting on, each list keeps its name and count over its movies and its shows.
const MOVIES = films(2, 'Film');
const SHOWS = [1, 2, 3].map((n) => ({ id: `show-${n}`, type: 'series', title: `Show ${n}`, year: 2010 + n }));
const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };

const list = (kind: string | null, ids: string[]) => ({ body: { id: 'default', name: 'Watchlist', isDefault: true, items: ids }, kind });

/** A watchlist of two films and three shows, answered by kind where asked for it. */
function lists(asked: string[], more: Answers = {}, byKind = { movie: MOVIES.map((f) => f.id), series: SHOWS.map((s) => s.id) }): Answers {
  const answer = (route: { request(): { url(): string } }) => {
    const kind = new URL(route.request().url()).searchParams.get('kind');
    asked.push(kind ?? 'all');
    const ids = kind === 'movie' ? byKind.movie : kind === 'series' ? byKind.series : [...byKind.movie, ...byKind.series];
    return { body: { id: 'default', name: 'Watchlist', isDefault: true, items: ids } };
  };
  return {
    '/api/config': { body: { features: { watchlist_kinds: true } } },
    '/api/v1/streamtoken': { body: { token: 'stream' } },
    '/api/v1/me/watchlists': { body: { lists: [{ id: 'default', name: 'Watchlist', isDefault: true, itemCount: 5 }] } },
    '/api/v1/me/watchlists/default': answer,
    ...Object.fromEntries([...MOVIES, ...SHOWS].map((t) => [`/api/v1/items/${t.id}`, { body: t }])),
    ...more,
  };
}

const setting = (on: boolean): Answers => ({ [SETTINGS]: { body: { watchlist_by_kind: on } } });
const rows = (page: Page) => page.getByText(/^(movies|shows)( · \d+)?$/);

test('16.C25: with the setting on, a list is headed by its name and count over movies · 2 and shows · 3, each ended by see all, the movies asked for first', async ({ context, page, baseURL }) => {
  const asked: string[] = [];
  await stopClock(page);
  await serve(context, page, baseURL!, lists(asked, setting(true)));
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  await expect(rows(page)).toHaveText(['movies · 2', 'shows · 3']);
  await expect(page.getByRole('heading', { level: 2 })).toHaveText('Watchlist');
  await expect(page.getByText('· 5', { exact: true })).toHaveCount(1);
  await expect(page.getByText('see all', { exact: true })).toHaveCount(2);
  expect(asked.filter((k) => k !== 'all')).toEqual(['movie', 'series']);
  expect(asked).not.toContain('all');
  await expect(page).toHaveScreenshot('watchlist-by-kind.png', { clip: UNDER_THE_BAR });

  // Up and down go from row to row; the rows' names take no focus. OK on see all opens the list, split the same way.
  await expectFocused(page, /^Watchlist/);
  await press(page, 'down');
  await expectFocused(page, /Film 1/);
  await press(page, 'down');
  await expectFocused(page, /Show 1/);
  await press(page, 'right', 'right', 'right');
  await expectFocused(page, 'see all');
  await press(page, 'ok');
  await expect(page.getByLabel('Back')).toHaveCount(1);
  await expect(rows(page)).toHaveText(['movies · 2', 'shows · 3']);
  await expect(page.getByText(/^Film [12]$/)).toHaveCount(2);
});

test('16.C25: up and down go from one row of a list to the other, and each row keeps the card it was left on', async ({ context, page, baseURL }) => {
  await stopClock(page);
  await serve(context, page, baseURL!, lists([], setting(true)));
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  await expect(page.getByText('see all', { exact: true })).toHaveCount(2);
  await expectFocused(page, /^Watchlist/);
  await press(page, 'down', 'right');
  await expectFocused(page, /Film 2/);
  await press(page, 'down');
  await expectFocused(page, /^Show/);
  await press(page, 'right');
  await expectFocused(page, /Show 3/);
  // The movies row was left on Film 2, the shows row on Show 3.
  await press(page, 'up');
  await expectFocused(page, /Film 2/);
  await press(page, 'down');
  await expectFocused(page, /Show 3/);
  await press(page, 'up', 'left');
  await expectFocused(page, /Film 1/);
  await press(page, 'down');
  await expectFocused(page, /Show 3/);
});

test('16.C25: a list of movies alone shows its movies row alone', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, lists([], setting(true), { movie: MOVIES.map((f) => f.id), series: [] }));
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  await expect(rows(page)).toHaveText(['movies · 2']);
  await expect(page.getByText('see all', { exact: true })).toHaveCount(1);
});

test('16.C25: a list with nothing in it shows what it shows with the setting off', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, lists([], setting(true), { movie: [], series: [] }));
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  await expect(page.getByText('Save titles with the + button on any movie or show.')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

test('16.C25: a row that couldn\'t load stays under its name without a count, and the other row shows', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, lists([], { ...setting(true), '/api/v1/me/watchlists/default?kind=series': { status: 502, body: { error: 'kinds_unavailable' } } }));
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  await expect(rows(page)).toHaveText(['movies · 2', 'shows']);
  await expect(page.getByText("couldn't load this list")).toHaveCount(1);
});

test('16.C25: with the setting off the lists are one row each and no list is asked for by kind', async ({ context, page, baseURL }) => {
  const asked: string[] = [];
  await serve(context, page, baseURL!, lists(asked, setting(false)));
  await page.goto('/watchlist');
  await expect(page.getByText('see all', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Show 3')).toHaveCount(1);
  await expect(rows(page)).toHaveCount(0);
  expect(asked).toEqual(['all']);
});

test('16.C25: the watchlist is drawn with the choice last known on the device, and again where the server\'s answer differs', async ({ context, page, baseURL }) => {
  const asked: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await serve(context, page, baseURL!, lists(asked, { [SETTINGS]: async () => (await gate, { body: { watchlist_by_kind: false } }) }));
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  // Not waiting for the account's choice: drawn by kind while it is read.
  await expect(rows(page)).toHaveText(['movies · 2', 'shows · 3']);
  release();
  await expect(rows(page)).toHaveCount(0);
  await expect(page.getByText('Show 3')).toHaveCount(1);
  // The answer that differs draws the lists again, asked for as one.
  await expect.poll(() => asked.slice(-1)).toEqual(['all']);
});

test('16.C25: where the server can\'t fill a list by kind, the watchlist is as with the setting off, whatever the device knew', async ({ context, page, baseURL }) => {
  const asked: string[] = [];
  await serve(context, page, baseURL!, lists(asked, { '/api/config': { body: { features: {} } }, ...setting(true) }));
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  await expect(page.getByText('Show 3')).toHaveCount(1);
  await expect(rows(page)).toHaveCount(0);
  // The answer that differs draws the lists again, asked for as one.
  await expect.poll(() => asked.slice(-1)).toEqual(['all']);
});

// The opened list: enough of each kind for three lines.
const MANY_MOVIES = films(16, 'Film');
const MANY_SHOWS = films(16, 'Show').map((s) => ({ ...s, type: 'series' }));

function manyOfEach(): Answers {
  return lists(
    [],
    { ...setting(true), ...Object.fromEntries([...MANY_MOVIES, ...MANY_SHOWS].map((t) => [`/api/v1/items/${t.id}`, { body: t }])) },
    { movie: MANY_MOVIES.map((f) => f.id), series: MANY_SHOWS.map((s) => s.id) },
  );
}

/** Which line of which kind's grid has the focus ("movies 2 of 3"); elsewhere the item's name. */
const lineOfFocus = (page: Page) =>
  page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-focused]'));
    const at = document.querySelector<HTMLElement>('[data-focused="true"]');
    for (const [kind, title] of [['movies', /Film \d/], ['shows', /Show \d/]] as const) {
      if (!at || !title.test(at.textContent ?? '')) continue;
      const tops = [...new Set(cards.filter((c) => title.test(c.textContent ?? '')).map((c) => c.offsetTop))].sort((a, b) => a - b);
      return `${kind} ${tops.indexOf(at.offsetTop) + 1} of ${tops.length}`;
    }
    return at?.getAttribute('aria-label') ?? '';
  });

/** From the first line of movies DOWN through every line of both kinds, and UP again. */
async function everyLineAndBack(page: Page): Promise<void> {
  const LINES = ['movies 1 of 3', 'movies 2 of 3', 'movies 3 of 3', 'shows 1 of 3', 'shows 2 of 3', 'shows 3 of 3'];
  await expect.poll(() => lineOfFocus(page)).toBe(LINES[0]);
  // To the line's end, past where the shorter last line of movies ends.
  await press(page, 'right', 'right', 'right', 'right', 'right');
  await expectFocused(page, /^Film 6/);
  for (const line of LINES.slice(1)) {
    await press(page, 'down');
    await expect.poll(() => lineOfFocus(page), { message: `down to ${line}` }).toBe(line);
  }
  for (const line of LINES.slice(0, -1).reverse()) {
    await press(page, 'up');
    await expect.poll(() => lineOfFocus(page), { message: `up to ${line}` }).toBe(line);
  }
}

test('16.C25: in the opened list, up and down go line by line through the movies and on into the shows', async ({ context, page, baseURL }) => {
  await stopClock(page);
  await serve(context, page, baseURL!, manyOfEach());
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  await expect(page.getByText('see all', { exact: true })).toHaveCount(2);
  await expectFocused(page, /^Watchlist/);
  await press(page, 'ok');
  await expect(page.getByText('Show 16', { exact: true })).toHaveCount(1);
  await expectFocused(page, 'Back');
  await press(page, 'down');
  await everyLineAndBack(page);
});

test('16.C25: in the opened list, up and down go line by line after a card of shows was left in the overview', async ({ context, page, baseURL }) => {
  await stopClock(page);
  await serve(context, page, baseURL!, manyOfEach());
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await page.goto('/watchlist');
  await expect(page.getByText('see all', { exact: true })).toHaveCount(2);
  await expectFocused(page, /^Watchlist/);
  await press(page, 'down');
  await expectFocused(page, /Film 1/);
  await press(page, 'down');
  await expectFocused(page, /Show 1/);
  await press(page, 'up', ...Array<'right'>(12).fill('right'));
  await expectFocused(page, 'see all');
  await press(page, 'ok');
  await expectFocused(page, 'Back');
  await press(page, 'down');
  await everyLineAndBack(page);
});
