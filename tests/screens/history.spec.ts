// The watch history's page (docs/chino, change 16.C29), opened from settings'
// account group: all, movies or shows; a heading for each year and month with
// its count; a row for each viewing. A server without dated viewings has one
// list in their place.
import { expect, test, type Page, type Route } from '@playwright/test';
import { held } from '../fixtures/addons';
import { serve, type Answers } from '../fixtures/fakeServer';
import { back, expectFocused, focused, openInApp, press, stopClock, type RemoteKey } from '../fixtures/remote';

const movie = (id: string, title: string, at: string) => ({ id, type: 'movie', title, year: 2019, watched_at: at });
const episode = (id: string, n: number, title: string, at: string) => ({
  id,
  type: 'episode',
  title,
  parent_id: 'show-1',
  season_number: 1,
  episode_number: n,
  watched_at: at,
});

const MONTHS: Record<string, unknown[]> = {
  '2026-12': [movie('m1', 'Film 1', '2026-12-07T20:00:00Z'), episode('e2', 2, 'The Second', '2026-12-05T20:00:00Z')],
  '2026-11': [movie('m2', 'Film 2', '2026-11-30T20:00:00Z')],
  '2025-03': [movie('m3', 'Film 3', '2025-03-01T20:00:00Z')],
};

/** A server with dated viewings; `asked` gets each request's path and query. */
function dated(asked: string[], months = MONTHS): Answers {
  const note = (route: Route) => {
    const url = new URL(route.request().url());
    asked.push(url.pathname.replace('/api/v1/me/', '') + url.search);
    return url;
  };
  return {
    '/api/v1/me/viewings/months': (route) => {
      const kind = note(route).searchParams.get('kind');
      const list = Object.keys(months)
        .map((month) => ({
          month,
          count: months[month].filter((i) => kind === 'all' || (i as { type: string }).type === (kind === 'movies' ? 'movie' : 'episode')).length,
        }))
        .filter((m) => m.count > 0);
      return { body: { months: list } };
    },
    '/api/v1/me/viewings': (route) => {
      const q = note(route).searchParams;
      const kind = q.get('kind');
      const items = (months[q.get('month')!] ?? []).filter((i) => kind === 'all' || (i as { type: string }).type === (kind === 'movies' ? 'movie' : 'episode'));
      return { body: { count: items.length, items } };
    },
    '/api/v1/items/show-1': { body: { id: 'show-1', type: 'series', title: 'Show 1' } },
    '/api/v1/items/m2': { body: movie('m2', 'Film 2', '2026-11-30T20:00:00Z') },
  };
}

const row = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const heading = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function reach(page: Page, name: string, key: RemoteKey = 'down'): Promise<void> {
  for (let i = 0; i < 30 && (await focused(page)) !== name; i++) {
    const now = await focused(page);
    await press(page, key);
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, name);
}

/** The history's page, on 12 December 2026. */
async function open(page: Page): Promise<void> {
  await stopClock(page);
  await page.goto('/settings/history');
}

test('16.C29: a year and a month with their counts, the current month open, a row for each viewing with its day', async ({ context, page, baseURL }) => {
  const asked: string[] = [];
  await serve(context, page, baseURL!, dated(asked));
  await open(page);
  await expectFocused(page, 'all');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('watch history');
  await expect(page.locator('[data-history-chips] [role="button"]')).toHaveText(['all', 'movies', 'shows']);
  await expect(page.getByRole('button', { name: 'all', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(heading(page, '2026 (3)')).toHaveAttribute('aria-expanded', 'true');
  await expect(heading(page, '2025 (1)')).toHaveAttribute('aria-expanded', 'false');
  await expect(heading(page, 'December 2026, 2')).toHaveAttribute('aria-expanded', 'true');
  await expect(heading(page, 'November 2026, 1')).toHaveAttribute('aria-expanded', 'false');
  await expect(row(page, '7, Film 1, 2019')).toBeVisible();
  await expect(row(page, '5, Show 1, S01E02, The Second')).toBeVisible();
  // Only the open month is read, in the TV's time zone.
  expect(asked).toEqual(['viewings/months?kind=all&tz=UTC', 'viewings?month=2026-12&kind=all&tz=UTC&limit=60&offset=0']);

  // A month opens and closes under the remote.
  await reach(page, 'November 2026, 1');
  await press(page, 'ok');
  await expect(row(page, '30, Film 2, 2019')).toBeVisible();
  await press(page, 'ok');
  await expect(row(page, '30, Film 2, 2019')).toHaveCount(0);
  await expectFocused(page, 'November 2026, 1');
});

test('16.C29: the choice of movies or shows counts and lists only those', async ({ context, page, baseURL }) => {
  const asked: string[] = [];
  await serve(context, page, baseURL!, dated(asked));
  await open(page);
  await expectFocused(page, 'all');
  await press(page, 'right');
  await expectFocused(page, 'movies');
  await press(page, 'right');
  await expectFocused(page, 'shows');
  await press(page, 'right');
  await expectFocused(page, 'shows');
  await press(page, 'ok');
  await expect(heading(page, '2026 (1)')).toBeVisible();
  await expect(row(page, '5, Show 1, S01E02, The Second')).toBeVisible();
  await expect(row(page, '7, Film 1, 2019')).toHaveCount(0);
  await expectFocused(page, 'shows');
  expect(asked.slice(-1)).toEqual(['viewings?month=2026-12&kind=shows&tz=UTC&limit=60&offset=0']);
  await press(page, 'left', 'left', 'left');
  await expectFocused(page, 'Settings');
});

test('BACK from a title gives the history back as it was left, on its row; BACK from the history, settings on its row', async ({ context, page, baseURL }) => {
  const asked: string[] = [];
  await serve(context, page, baseURL!, dated(asked));
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  await press(page, 'down');
  await expectFocused(page, 'watch history');
  await press(page, 'ok');
  await expectFocused(page, 'all');
  await expect(heading(page, 'November 2026, 1')).toBeVisible();
  await reach(page, 'November 2026, 1');
  await press(page, 'ok');
  await expect(row(page, '30, Film 2, 2019')).toBeVisible();
  await reach(page, '30, Film 2, 2019');
  const read = asked.length;
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/m2$/);
  await back(page);
  await expect(page).toHaveURL(/\/settings\/history$/);
  await expectFocused(page, '30, Film 2, 2019');
  await expect(heading(page, 'November 2026, 1')).toHaveAttribute('aria-expanded', 'true');
  expect(asked.length).toBe(read);
  await back(page);
  await expect(page).toHaveURL(/\/settings$/);
  await expectFocused(page, 'watch history');
});

test('a month that couldn\'t be read says so, and try again reads it', async ({ context, page, baseURL }) => {
  let fails = true;
  const answers = dated([]);
  const month = answers['/api/v1/me/viewings'] as (route: Route) => { body: unknown };
  answers['/api/v1/me/viewings'] = (route) => (fails ? { status: 500, body: { error: 'down' } } : month(route));
  await serve(context, page, baseURL!, answers);
  await open(page);
  await expect(page.getByText("couldn't load this month")).toBeVisible();
  await reach(page, 'try again');
  fails = false;
  await press(page, 'ok');
  await expect(row(page, '7, Film 1, 2019')).toBeVisible();
  await expect(page.getByText("couldn't load this month")).toHaveCount(0);
  await expectFocused(page, 'December 2026, 2');
});

test('nothing watched yet, and nothing matching a choice, say so', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, dated([], { '2026-12': [movie('m1', 'Film 1', '2026-12-07T20:00:00Z')] }));
  await open(page);
  await expectFocused(page, 'all');
  await press(page, 'right', 'right', 'ok');
  await expect(page.getByText('nothing matches this choice')).toBeVisible();
  await expectFocused(page, 'shows');

  const next = await context.newPage();
  await serve(context, next, baseURL!, dated([], {}));
  await open(next);
  await expect(next.getByText('nothing watched yet')).toBeVisible();
  await expectFocused(next, 'all');
});

test('a server without dated viewings: one list of what was watched, each row with its date, no choice', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {
    '/api/v1/me/watched': { body: { items: [movie('m1', 'Film 1', '2026-11-05T20:00:00Z')] } },
  });
  await open(page);
  await expectFocused(page, '5 Nov 2026, Film 1, 2019');
  await expect(page.locator('[data-history-chips]')).toHaveCount(0);
  await press(page, 'left');
  await expectFocused(page, 'Settings');
});

/** A December with `total` films, served a page at a time. `offsets` gets each
 *  page's start; while `waits` gives a promise for a start, that page waits. */
function paged(total: number, offsets: number[], waits: (offset: number) => Promise<void> | null = () => null): Answers {
  const films = Array.from({ length: total }, (_, i) => movie(`f${i + 1}`, `Film ${i + 1}`, '2026-12-07T20:00:00Z'));
  return {
    '/api/v1/me/viewings/months': { body: { months: [{ month: '2026-12', count: total }] } },
    '/api/v1/me/viewings': async (route) => {
      const offset = Number(new URL(route.request().url()).searchParams.get('offset'));
      offsets.push(offset);
      await waits(offset);
      return { body: { count: total, items: films.slice(offset, offset + 60) } };
    },
    ...Object.fromEntries(films.map((f) => [`/api/v1/items/${f.id}`, { body: f }])),
  };
}

/** DOWN from the choice to the row of `Film to`, a press at a time: the year's
 *  and the month's headings, then the films in their order. */
async function downToFilm(page: Page, to: number): Promise<void> {
  await expectFocused(page, 'all');
  await press(page, 'down');
  await expectFocused(page, /^2026 \(/);
  await press(page, 'down');
  await expectFocused(page, /^December 2026, /);
  for (let n = 1; n <= to; n++) {
    await press(page, 'down');
    await expectFocused(page, `7, Film ${n}, 2019`);
  }
}

test('16.C29: the next page is read as the focus nears the end of what was read, from where that ends', async ({ context, page, baseURL }) => {
  const offsets: number[] = [];
  await serve(context, page, baseURL!, paged(70, offsets));
  await open(page);
  await downToFilm(page, 55);
  await page.waitForTimeout(300);
  expect(offsets).toEqual([0]);
  // The fifth row from the last one read asks for the next page.
  await press(page, 'down');
  await expect(row(page, '7, Film 61, 2019')).toBeVisible();
  await expect(row(page, '7, Film 70, 2019')).toBeVisible();
  expect(offsets).toEqual([0, 60]);
  await expectFocused(page, '7, Film 56, 2019');
});

test('a title opened while the month loads its next page: BACK keeps the rows read, the focus on its row, and the rest is read', async ({ context, page, baseURL }) => {
  const offsets: number[] = [];
  let holding = true;
  await serve(context, page, baseURL!, paged(70, offsets, (offset) => (offset > 0 && holding ? new Promise<void>(() => undefined) : null)));
  await open(page);
  await downToFilm(page, 57);
  await expect.poll(() => offsets).toEqual([0, 60]);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/f57$/);
  holding = false;
  await back(page);
  await expectFocused(page, '7, Film 57, 2019');
  await expect(row(page, '7, Film 1, 2019')).toBeVisible();
  // The page that never came is asked for again, from the same start.
  await expect(row(page, '7, Film 70, 2019')).toBeVisible();
  expect(offsets).toEqual([0, 60, 60]);
});

test('a month still waiting for its first page when a title was opened is read anew on the way back', async ({ context, page, baseURL }) => {
  const asked: string[] = [];
  const answers = dated(asked);
  const month = answers['/api/v1/me/viewings'] as (route: Route) => { body: unknown };
  let holding = true;
  answers['/api/v1/me/viewings'] = async (route) => {
    const answer = month(route);
    if (holding && route.request().url().indexOf('month=2026-11') >= 0) await new Promise<void>(() => undefined);
    return answer;
  };
  answers['/api/v1/items/m1'] = { body: movie('m1', 'Film 1', '2026-12-07T20:00:00Z') };
  await serve(context, page, baseURL!, answers);
  await open(page);
  await expectFocused(page, 'all');
  await expect(row(page, '7, Film 1, 2019')).toBeVisible();
  await reach(page, 'November 2026, 1');
  await press(page, 'ok');
  await expect(page.locator('[data-grey]')).toHaveCount(2);
  await reach(page, '7, Film 1, 2019', 'up');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/m1$/);
  holding = false;
  await back(page);
  await expectFocused(page, '7, Film 1, 2019');
  await expect(row(page, '30, Film 2, 2019')).toBeVisible();
});

test('a month whose titles are gone shows grey rows while it is read, and none after', async ({ context, page, baseURL }) => {
  const rows = held<{ body: unknown }>();
  await serve(context, page, baseURL!, {
    '/api/v1/me/viewings/months': { body: { months: [{ month: '2026-12', count: 2 }] } },
    '/api/v1/me/viewings': () => rows.promise,
  });
  await open(page);
  await expect(heading(page, 'December 2026, 2')).toBeVisible();
  await expect(page.locator('[data-grey]')).toHaveCount(2);
  rows.resolve({ body: { count: 0, items: [] } });
  await expect(page.locator('[data-grey]')).toHaveCount(0);
  await expect(heading(page, 'December 2026, 2')).toHaveAttribute('aria-expanded', 'true');
});

test('the current month opens, also where a newer one is listed', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, dated([], { '2027-01': [movie('m9', 'Film 9', '2027-01-02T20:00:00Z')], ...MONTHS }));
  await open(page);
  await expect(heading(page, 'December 2026, 2')).toHaveAttribute('aria-expanded', 'true');
  await expect(row(page, '7, Film 1, 2019')).toBeVisible();
  await expect(heading(page, '2027 (1)')).toHaveAttribute('aria-expanded', 'false');
});

test.describe('on a TV in another time zone', () => {
  test.use({ timezoneId: 'Pacific/Auckland' });

  test('16.C29: the months and their rows are asked for in the TV’s zone', async ({ context, page, baseURL }) => {
    const asked: string[] = [];
    await serve(context, page, baseURL!, dated(asked));
    await open(page);
    await expect(row(page, '7, Film 1, 2019')).toBeVisible();
    expect(asked).toEqual([
      'viewings/months?kind=all&tz=Pacific%2FAuckland',
      'viewings?month=2026-12&kind=all&tz=Pacific%2FAuckland&limit=60&offset=0',
    ]);
  });
});

test('another account on the way back from a title gets its own history, not the one left', async ({ context, page, baseURL }) => {
  const of = (title: string) => [movie('m1', title, '2026-12-07T20:00:00Z')];
  const bens = (route: Route) => route.request().headers().authorization === 'Bearer token-ben';
  await serve(
    context,
    page,
    baseURL!,
    {
      '/api/v1/me/viewings/months': { body: { months: [{ month: '2026-12', count: 1 }] } },
      '/api/v1/me/viewings': (route) => ({ body: { count: 1, items: of(bens(route) ? 'Film of Ben' : 'Film of Viewer') } }),
      '/api/v1/items/m1': { body: of('Film of Viewer')[0] },
    },
    [{ sub: 'ben', name: 'Ben', accessToken: 'token-ben' }],
  );
  await open(page);
  await reach(page, '7, Film of Viewer, 2019');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/m1$/);
  // The account changes over the title's screen, the history still behind it.
  await openInApp(page, '/settings/account');
  await expectFocused(page, 'sign out');
  await reach(page, 'switch account', 'right');
  await press(page, 'ok');
  await reach(page, 'Ben');
  await press(page, 'ok');
  await expectFocused(page, 'switch account');
  await back(page);
  await expect(page).toHaveURL(/\/detail\/m1$/);
  await back(page);
  await expect(page).toHaveURL(/\/settings\/history$/);
  await expect(row(page, '7, Film of Ben, 2019')).toBeVisible();
  await expect(page.getByText('Film of Viewer')).toHaveCount(0);
});

test('an empty history on a server without dated viewings: the rail’s Settings has the focus, and no press lands in the search', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { '/api/v1/me/watched': { body: { items: [] } } });
  await open(page);
  await expect(page.getByText('nothing watched yet')).toBeVisible();
  await expectFocused(page, 'Settings');
  for (const key of ['down', 'right'] as const) {
    await press(page, key);
    await page.waitForTimeout(300);
    await expectFocused(page, 'Settings');
  }
});

test('the list without months: a file that holds two episodes is one row, named for both', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {
    '/api/v1/me/watched': {
      body: {
        items: [
          { ...episode('e2', 2, 'The Second', '2026-11-05T20:00:00Z'), coveredBy: 'e1' },
          { ...episode('e1', 1, 'The First', '2026-11-05T20:00:00Z'), covers: ['e2'], episode_end: 2 },
          movie('m1', 'Film 1', '2026-11-04T20:00:00Z'),
        ],
      },
    },
    '/api/v1/items/show-1': { body: { id: 'show-1', type: 'series', title: 'Show 1' } },
  });
  await open(page);
  await expectFocused(page, '5 Nov 2026, Show 1, S01E01–02, The First');
  await expect(page.locator('.tv-history-entry')).toHaveCount(2);
});

test('a long name ends in an ellipsis inside its row, the year and the date still shown', async ({ context, page, baseURL }) => {
  const long = 'A very long made up title that goes on and on, past the end of its row, further than the page is wide, and then some more words after that';
  await serve(context, page, baseURL!, {
    '/api/v1/me/watched': {
      body: {
        items: [
          movie('m1', long, '2026-11-05T20:00:00Z'),
          { ...episode('e2', 2, long, '2026-11-04T20:00:00Z') },
        ],
      },
    },
    '/api/v1/items/show-1': { body: { id: 'show-1', type: 'series', title: 'Show 1' } },
  });
  await open(page);
  await expect(page.locator('.tv-history-entry')).toHaveCount(2);
  await expect(page.locator('.tv-history-episode')).toContainText('S01E02');
  const names = await page.locator('.tv-history-name').evaluateAll((all) =>
    all.map((el) => {
      const row = el.closest('.tv-history-entry')!.getBoundingClientRect();
      const beside = el.closest('.tv-history-entry')!.querySelector('.tv-history-date')!.getBoundingClientRect();
      return {
        cut: el.scrollWidth > el.clientWidth,
        ends: getComputedStyle(el).textOverflow,
        inside: el.getBoundingClientRect().right <= beside.left && beside.right <= row.right,
      };
    }),
  );
  // The film's name and the episode's; the show's is short enough.
  expect(names.filter((n) => n.cut)).toEqual([
    { cut: true, ends: 'ellipsis', inside: true },
    { cut: true, ends: 'ellipsis', inside: true },
  ]);
  const year = await page.locator('.tv-history-year').boundingBox();
  const date = await page.locator('.tv-history-date').first().boundingBox();
  expect(year!.width).toBeGreaterThan(20);
  expect(year!.x + year!.width).toBeLessThanOrEqual(date!.x);
});

test('a history that couldn\'t be read says why and offers to try again', async ({ context, page, baseURL }) => {
  let fails = true;
  const answers = dated([]);
  const months = answers['/api/v1/me/viewings/months'] as (route: Route) => { body: unknown };
  answers['/api/v1/me/viewings/months'] = (route) => (fails ? { status: 500, body: { error: 'down' } } : months(route));
  await serve(context, page, baseURL!, answers);
  await open(page);
  await expect(page.getByText("couldn't load your watch history")).toBeVisible();
  await reach(page, 'try again');
  fails = false;
  await press(page, 'ok');
  await expect(row(page, '7, Film 1, 2019')).toBeVisible();
});
