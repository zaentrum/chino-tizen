// The watch history's page (docs/chino, change 16.C29), opened from settings'
// account group: all, movies or shows; a heading for each year and month with
// its count; a row for each viewing. A server without dated viewings has one
// list in their place.
import { expect, test, type Page, type Route } from '@playwright/test';
import { serve, type Answers } from '../fixtures/fakeServer';
import { back, expectFocused, focused, press, stopClock, type RemoteKey } from '../fixtures/remote';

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
