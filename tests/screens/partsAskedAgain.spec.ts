// A screen that drew with a part of it missing - a row of home, what is like a
// title, a series' seasons and episodes - asks for that part again when the
// network returns, and for that part alone. What shows stays, the focus and
// its place on the screen too. An answer that says no (4xx) is not asked
// again. The page's network is what a browser reports; a lost request fails as
// it does with no network.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { films, title } from '../fixtures/library';
import { expectFocused, focused, press } from '../fixtures/remote';

declare global {
  interface Window {
    __netDown?: boolean;
  }
}

/** Which requests a part is: by the request's address. */
type Which = (url: URL) => boolean;

/** What becomes of a part's requests from now on: no answer, an answer that
 *  waits, a status, or what the server has. */
type Fate = 'lost' | 'held' | 'through' | number;

interface Part {
  /** How often it was asked for, whatever became of it. */
  asked(): number;
  set(fate: Fate): void;
  /** The held requests, oldest first: answered, or lost. */
  held: { release(): Promise<void>; lose(): Promise<void> }[];
}

/** The app at `path` with a server and an account; `parts` are the requests a
 *  test has a say in. */
async function open<K extends string>(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  path: string,
  answers: Answers,
  parts: Record<K, [Which, Fate]>,
) {
  await page.addInitScript(() => {
    // Home's hero starts on a title drawn by lot: always the same one here.
    Math.random = () => 0.5;
    window.__netDown = false;
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => !window.__netDown });
  });
  const seen = await serve(context, page, baseURL, answers);
  const of = {} as Record<K, Part>;
  const list: { which: Which; fate: Fate; asks: number; part: Part }[] = [];
  for (const name of Object.keys(parts) as K[]) {
    const [which, fate] = parts[name];
    const entry = { which, fate, asks: 0, part: undefined as unknown as Part };
    entry.part = of[name] = {
      asked: () => entry.asks,
      set: (next) => {
        entry.fate = next;
      },
      held: [],
    };
    list.push(entry);
  }
  // Registered after the fake server's, so it answers first.
  await page.route(`${new URL(baseURL).origin}/api/**`, (route: Route) => {
    const url = new URL(route.request().url());
    const entry = list.find((e) => e.which(url));
    if (!entry) return route.fallback();
    entry.asks += 1;
    if (entry.fate === 'through') return route.fallback();
    if (entry.fate === 'lost') return route.abort('internetdisconnected');
    if (entry.fate === 'held') {
      return new Promise<void>((done) => {
        entry.part.held.push({
          release: () => route.fallback().then(done),
          lose: () => route.abort('internetdisconnected').then(done),
        });
      });
    }
    return route.fulfill({ status: entry.fate, contentType: 'application/json', body: '{"error":"refused"}' });
  });
  await page.goto(path);
  const tell = (lost: boolean) =>
    page.evaluate((now) => {
      window.__netDown = now;
      window.dispatchEvent(new Event(now ? 'offline' : 'online'));
    }, lost);
  return {
    parts: of,
    seen,
    drop: () => tell(true),
    back: () => tell(false),
  };
}

/** Where the focused item's top is on the screen. */
const top = (page: Page) =>
  page.evaluate(() => Math.round(document.querySelector('[data-focused="true"]')!.getBoundingClientRect().top));

/** DOWN until what has the focus is called `name`. */
async function downTo(page: Page, name: RegExp): Promise<void> {
  for (let i = 0; i < 12 && !name.test(await focused(page)); i++) {
    await press(page, 'down');
    await page.waitForTimeout(100);
  }
  await expectFocused(page, name);
}

const heading = (page: Page, name: string) => page.getByRole('heading', { level: 2, name, exact: true });
const headings = (page: Page) => page.getByRole('heading', { level: 2 }).allTextContents();

/* ────────────────────────────────  home  ───────────────────────────────── */

const items = (q: (p: URLSearchParams) => boolean): Which => (url) => url.pathname === '/api/v1/items' && q(url.searchParams);
const at = (path: string): Which => (url) => url.pathname === path;

const NEW_MOVIES = items((p) => p.get('type') === 'movie' && p.get('sort') === 'newest');
const NEW_SHOWS = items((p) => p.get('type') === 'series');
const TOP = items((p) => p.get('rating_min') === '8');
const HERO = items((p) => p.get('rating_min') === '7');
const DRAMA = items((p) => p.get('genre') === 'Drama');
const CONTINUE = at('/api/v1/me/continue-watching');
const GENRES = at('/api/v1/genres');
const TOKEN = at('/api/v1/me/stream-token');

const HOME: Answers = {
  '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
  '/api/v1/items': (route) => {
    const q = new URL(route.request().url()).searchParams;
    const name = q.get('genre') ?? (q.get('type') === 'series' ? 'Show' : q.get('rating_min') === '8' ? 'Top' : q.get('rating_min') === '7' ? 'Hero' : 'New');
    return { body: { items: films(3, name) } };
  },
  '/api/v1/genres': { body: { genres: ['Drama'] } },
  '/api/v1/me/continue-watching': {
    body: { items: [{ id: 'cw-1', type: 'movie', title: 'Resume 1', year: 2001, position_sec: 600, duration_sec: 6000 }] },
  },
};

const ALL_ROWS = ['continue watching', 'recently added movies', 'recently added shows', 'top rated', 'Drama'];

test('home: a row that got no answer is asked again once when the network returns, shows in its place, and the focus stays where it is on the screen', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, { shows: [NEW_SHOWS, 'lost'], top: [TOP, 'through'] });
  await expect(heading(page, 'top rated')).toBeVisible();
  await expect(heading(page, 'recently added shows')).toHaveCount(0);
  await downTo(page, /^Top 1/);
  await page.waitForTimeout(400);
  const was = await top(page);

  await net.drop();
  net.parts.shows.set('through');
  await net.back();
  await expect.poll(() => headings(page)).toEqual(ALL_ROWS);
  await page.waitForTimeout(500);
  expect(net.parts.shows.asked()).toBe(2);
  expect(net.parts.top.asked(), 'what came is not asked again').toBe(1);
  expect(await focused(page)).toMatch(/^Top 1/);
  expect(Math.abs((await top(page)) - was)).toBeLessThanOrEqual(1);
});

test('home: continue watching, a genre’s row and the genres themselves come with the network', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, {
    cw: [CONTINUE, 'lost'],
    genres: [GENRES, 'lost'],
  });
  await expect(heading(page, 'top rated')).toBeVisible();
  await expect(heading(page, 'Drama')).toHaveCount(0);
  await net.drop();
  net.parts.cw.set('through');
  net.parts.genres.set('through');
  await net.back();
  await expect.poll(() => headings(page)).toEqual(ALL_ROWS);
  await page.waitForTimeout(500);
  expect(net.parts.cw.asked()).toBe(2);
  expect(net.parts.genres.asked()).toBe(2);

  const next = await context.newPage();
  const second = await open(context, next, baseURL!, '/', HOME, { drama: [DRAMA, 'lost'] });
  await expect(heading(next, 'top rated')).toBeVisible();
  await expect(heading(next, 'Drama')).toHaveCount(0);
  await second.drop();
  second.parts.drama.set('through');
  await second.back();
  await expect.poll(() => headings(next)).toEqual(ALL_ROWS);
  expect(second.parts.drama.asked()).toBe(2);
});

test('home: a row the server refuses is not asked again, and stays away without a word', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, { shows: [NEW_SHOWS, 403], top: [TOP, 'lost'] });
  await expect(heading(page, 'Drama')).toBeVisible();
  await net.drop();
  net.parts.shows.set('through');
  net.parts.top.set('through');
  await net.back();
  await expect(heading(page, 'top rated')).toBeVisible();
  await page.waitForTimeout(500);
  expect(net.parts.shows.asked()).toBe(1);
  await expect(heading(page, 'recently added shows')).toHaveCount(0);
});

test('home: a second drop while a row is asked again does not lose it', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, { top: [TOP, 'lost'] });
  await expect(heading(page, 'Drama')).toBeVisible();
  await net.drop();
  net.parts.top.set('held');
  await net.back();
  await expect.poll(() => net.parts.top.held.length).toBe(1);
  // The network goes again and takes the request with it; then it is back.
  await net.drop();
  await net.parts.top.held[0].lose();
  net.parts.top.set('through');
  await net.back();
  await expect(heading(page, 'top rated')).toBeVisible();
  expect(net.parts.top.asked()).toBe(3);
});

test('home: a row whose request is open is not asked on top of it, however often the network returns', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, { top: [TOP, 'lost'] });
  await expect(heading(page, 'Drama')).toBeVisible();
  await net.drop();
  net.parts.top.set('held');
  await net.back();
  await expect.poll(() => net.parts.top.held.length).toBe(1);
  for (let i = 0; i < 10; i++) {
    await net.drop();
    await net.back();
  }
  await page.waitForTimeout(500);
  expect(net.parts.top.asked()).toBe(2);
  // The open one comes to nothing: one more, and the row is there once.
  net.parts.top.set('through');
  await net.parts.top.held[0].lose();
  await expect(heading(page, 'top rated')).toBeVisible();
  await page.waitForTimeout(500);
  expect(net.parts.top.asked()).toBe(3);
  await expect.poll(() => headings(page)).toEqual(ALL_ROWS);
  await expect(page.getByRole('heading', { level: 3, name: 'Top 1', exact: true })).toHaveCount(1);
});

test('home: the hero that got no answer comes with the network and does not take the focus', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, {
    hero: [HERO, 'lost'],
    movies: [NEW_MOVIES, 'lost'],
    shows: [NEW_SHOWS, 'lost'],
  });
  await expect(heading(page, 'Drama')).toBeVisible();
  await expect(page.getByRole('button', { name: /More Info/ })).toHaveCount(0);
  await downTo(page, /^Top 1/);
  await page.waitForTimeout(400);
  const was = await top(page);
  await net.drop();
  for (const part of [net.parts.hero, net.parts.movies, net.parts.shows]) part.set('through');
  await net.back();
  await expect(page.getByRole('button', { name: /More Info/ })).toBeVisible();
  await expect.poll(() => headings(page)).toEqual(ALL_ROWS);
  await page.waitForTimeout(500);
  expect(await focused(page)).toMatch(/^Top 1/);
  expect(Math.abs((await top(page)) - was)).toBeLessThanOrEqual(1);
});

/** Where a row's heading stands on the screen. */
const headingTop = (page: Page, name: string) => heading(page, name).evaluate((el) => Math.round(el.getBoundingClientRect().top));

/** The focused item keeps its place on the screen, and is wholly on it. */
async function staysInSight(page: Page, name: string, was: number): Promise<void> {
  expect(await focused(page)).toBe(name);
  expect(Math.abs((await top(page)) - was), `how far "${name}" moved`).toBeLessThanOrEqual(1);
  await expect(page.locator('[data-focused="true"]')).toBeInViewport({ ratio: 1 });
}

test('home: with the focus on the rail or in the top bar, what has it stays where it is on the screen as two rows come', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, { movies: [NEW_MOVIES, 'lost'], cw: [CONTINUE, 'lost'] });
  await expect(heading(page, 'Drama')).toBeVisible();
  await downTo(page, /^Top 1/);
  await press(page, 'left');
  await page.waitForTimeout(600);
  await expect(page.locator('nav [data-focused="true"]')).toHaveCount(1);
  const [rail, railAt] = [await focused(page), await top(page)];
  await net.drop();
  net.parts.movies.set('through');
  net.parts.cw.set('through');
  await net.back();
  await expect.poll(() => headings(page)).toEqual(ALL_ROWS);
  await page.waitForTimeout(500);
  await staysInSight(page, rail, railAt);

  // No banner: up from the first row is the top bar, above where rows come.
  const next = await context.newPage();
  const second = await open(context, next, baseURL!, '/', HOME, {
    hero: [HERO, 'lost'],
    movies: [NEW_MOVIES, 'lost'],
    shows: [NEW_SHOWS, 'lost'],
    cw: [CONTINUE, 'lost'],
  });
  await expect(heading(next, 'Drama')).toBeVisible();
  await expectFocused(next, /^Top 1/);
  await press(next, 'up');
  await next.waitForTimeout(600);
  await expectFocused(next, /^Search/);
  const [bar, barAt] = [await focused(next), await top(next)];
  await second.drop();
  second.parts.movies.set('through');
  second.parts.cw.set('through');
  await second.back();
  await expect.poll(() => headings(next)).toEqual(['continue watching', 'recently added movies', 'top rated', 'Drama']);
  await next.waitForTimeout(500);
  await staysInSight(next, bar, barAt);
});

test('home: with no banner, the first item has the focus and stays where it is as rows come above', async ({ context, page, baseURL }) => {
  // No banner and nothing opened yet.
  const net = await open(context, page, baseURL!, '/', HOME, {
    hero: [HERO, 'lost'],
    movies: [NEW_MOVIES, 'lost'],
    shows: [NEW_SHOWS, 'lost'],
    cw: [CONTINUE, 'lost'],
  });
  await expect(heading(page, 'Drama')).toBeVisible();
  await page.waitForTimeout(400);
  await expectFocused(page, /^Top 1/);
  const stood = await headingTop(page, 'top rated');
  await net.drop();
  const { hero, movies, shows, cw } = net.parts;
  for (const part of [hero, movies, shows, cw]) part.set('held');
  await net.back();
  // One at a time, the upper row first: what comes next goes between it, by
  // then scrolled out but for its foot, and the rows on the screen.
  for (const [part, name] of [
    [cw, 'continue watching'],
    [movies, 'recently added movies'],
    [shows, 'recently added shows'],
  ] as const) {
    await expect.poll(() => part.held.length).toBe(1);
    await part.held[0].release();
    await expect(heading(page, name)).toBeAttached();
    expect(Math.abs((await headingTop(page, 'top rated')) - stood)).toBeLessThanOrEqual(1);
  }
  await hero.held[0].release();
  await expect(page.getByRole('button', { name: /More Info/ })).toBeAttached();
  expect(Math.abs((await headingTop(page, 'top rated')) - stood)).toBeLessThanOrEqual(1);
});

test('home: with the hero query answered empty, a recent title stands in once its row comes, and takes no focus', async ({ context, page, baseURL }) => {
  const answers: Answers = {
    ...HOME,
    '/api/v1/items': (route) => {
      const q = new URL(route.request().url()).searchParams;
      if (q.get('rating_min') === '7') return { body: { items: [] } };
      return (HOME['/api/v1/items'] as (r: Route) => Answer)(route);
    },
  };
  const banner = (of: Page) => of.getByRole('button', { name: /More Info/ });

  // Answered empty at the load; the recent rows were lost.
  const net = await open(context, page, baseURL!, '/', answers, { movies: [NEW_MOVIES, 'lost'], shows: [NEW_SHOWS, 'lost'] });
  await expect(heading(page, 'Drama')).toBeVisible();
  await expect(banner(page)).toHaveCount(0);
  await downTo(page, /^Top 1/);
  await net.drop();
  net.parts.movies.set('through');
  net.parts.shows.set('through');
  await net.back();
  await expect(banner(page)).toBeVisible();
  await page.waitForTimeout(500);
  expect(await focused(page)).toMatch(/^Top 1/);

  // Lost at the load, and answered empty only after the rows have come.
  const next = await context.newPage();
  const second = await open(context, next, baseURL!, '/', answers, {
    hero: [HERO, 'lost'],
    movies: [NEW_MOVIES, 'lost'],
    shows: [NEW_SHOWS, 'lost'],
  });
  await expect(heading(next, 'Drama')).toBeVisible();
  await second.drop();
  second.parts.hero.set('held');
  second.parts.movies.set('through');
  second.parts.shows.set('through');
  await second.back();
  await expect(heading(next, 'recently added movies')).toBeVisible();
  await expect(banner(next)).toHaveCount(0);
  await second.parts.hero.held[0].release();
  await expect(banner(next)).toBeVisible();
});

test('home: the stream token that got no answer comes with the network, and the pictures carry it', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, { token: [TOKEN, 'lost'] });
  await expect(heading(page, 'Drama')).toBeVisible();
  const withToken = () => page.locator('img[src*="stream-1"]').count();
  expect(await withToken()).toBe(0);
  await net.drop();
  net.parts.token.set('through');
  await net.back();
  await expect.poll(withToken).toBeGreaterThan(0);
  expect(net.parts.token.asked()).toBe(2);
});

/* ──────────────────────────  what is asked, and not  ────────────────────── */

/** Another screen, as a link or BACK would show it. */
const show = (page: Page, path: string) =>
  page.evaluate((to) => {
    history.pushState({ depth: 1 }, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);

test('home: genre rows that come one after another stand in their order, not in that of their answers', async ({ context, page, baseURL }) => {
  const answers: Answers = { ...HOME, '/api/v1/genres': { body: { genres: ['Drama', 'Comedy', 'Horror'] } } };
  const genre = (name: string): [Which, Fate] => [items((p) => p.get('genre') === name), 'lost'];
  const net = await open(context, page, baseURL!, '/', answers, {
    drama: genre('Drama'),
    comedy: genre('Comedy'),
    horror: genre('Horror'),
  });
  await expect(heading(page, 'top rated')).toBeVisible();
  await net.drop();
  const parts = [net.parts.horror, net.parts.comedy, net.parts.drama];
  for (const part of parts) part.set('held');
  await net.back();
  await expect.poll(() => parts.map((part) => part.held.length)).toEqual([1, 1, 1]);
  for (const [i, name] of ['Horror', 'Comedy', 'Drama'].entries()) {
    await parts[i].held[0].release();
    await expect(heading(page, name)).toBeVisible();
  }
  expect((await headings(page)).slice(-3)).toEqual(['Drama', 'Comedy', 'Horror']);
});

test('home: a hero pool that was lost is not asked again once a recent title stands in for it', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, { hero: [HERO, 'lost'] });
  await expect(page.getByRole('button', { name: /More Info/ })).toBeVisible();
  await net.drop();
  net.parts.hero.set('through');
  await net.back();
  await page.waitForTimeout(500);
  expect(net.parts.hero.asked()).toBe(1);
});

test('home: with nothing to show, the whole of it is asked again, and no part a second time on its own', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, {
    cw: [CONTINUE, 'lost'],
    movies: [NEW_MOVIES, 'lost'],
    shows: [NEW_SHOWS, 'lost'],
    top: [TOP, 'lost'],
    hero: [HERO, 'lost'],
    genres: [GENRES, 'lost'],
  });
  await expect(page.getByText('Couldn’t load the library')).toBeVisible();
  await net.drop();
  const parts = Object.values(net.parts);
  for (const part of parts) part.set('through');
  await net.back();
  await expect.poll(() => headings(page)).toEqual(ALL_ROWS);
  await page.waitForTimeout(500);
  expect(parts.map((part) => part.asked())).toEqual(parts.map(() => 2));
});

test('home, left: a request that was open then is not followed by another', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HOME, { top: [TOP, 'lost'] });
  await expect(heading(page, 'Drama')).toBeVisible();
  await net.drop();
  net.parts.top.set('held');
  await net.back();
  await expect.poll(() => net.parts.top.held.length).toBe(1);
  // The network went and came back again: home would ask anew, were it shown.
  await net.drop();
  await net.back();
  await show(page, '/settings');
  await expect(heading(page, 'Drama')).toHaveCount(0);
  await net.parts.top.held[0].lose();
  await page.waitForTimeout(500);
  expect(net.parts.top.asked()).toBe(2);
});

/* ─────────────────────────────  a renewed sign-in  ─────────────────────── */

test('home: a row refused while the renewal is not accepted comes once the sign-in is renewed, with no loss of the network', async ({ context, page, baseURL }) => {
  let accepted = false;
  const answers: Answers = {
    ...HOME,
    '/api/issuer/token': () =>
      accepted
        ? { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } }
        : { status: 400, body: { error: 'invalid_request' } },
  };
  await page.clock.install();
  const net = await open(context, page, baseURL!, '/', answers, { top: [TOP, 'lost'] });
  await expect(heading(page, 'Drama')).toBeVisible();
  // Asked again when the network is back, and answered 401: the renewal that
  // follows is not accepted.
  await net.drop();
  net.parts.top.set(401);
  await net.back();
  await expect.poll(() => net.parts.top.asked()).toBe(2);
  await page.waitForTimeout(500);
  // The renewal is tried again by itself, and accepted now.
  accepted = true;
  net.parts.top.set('through');
  // The clock goes to that try (the first pause, @/lib/renewal) and no
  // further: the renewal and the row take real time, and a jump past a
  // request's 30 s would give the row up as unanswered.
  await page.clock.runFor(5_000);
  await expect(heading(page, 'top rated')).toBeVisible();
  expect(net.parts.top.asked()).toBe(3);
});

/* ────────────────────────────  a title, a series  ──────────────────────── */

const CAST = Array.from({ length: 4 }, (_, i) => ({ person_id: `person-${i + 1}`, name: `Person ${i + 1}`, role: 'actor' }));
const FILM = { id: 'film-a', type: 'movie', title: 'A Film', year: 2010, description: 'Made up.', cast: CAST };
const SHOW = { id: 'show-a', type: 'series', title: 'A Show', year: 2015, description: 'Made up.', cast: CAST };
const EPISODES = {
  body: {
    seasons: [
      {
        season: 1,
        episodes: Array.from({ length: 4 }, (_, i) => ({
          id: `show-a-e${i + 1}`,
          type: 'episode',
          title: `Episode ${i + 1}`,
          season_number: 1,
          episode_number: i + 1,
        })),
      },
    ],
  },
};
const TITLES: Answers = {
  '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
  ...title(FILM, { similar: films(3, 'Like') }),
  ...title(SHOW, { similar: films(3, 'Like'), episodes: EPISODES }),
};

const FILM_SIMILAR = at('/api/v1/items/film-a/similar');
const SHOW_SIMILAR = at('/api/v1/items/show-a/similar');
const SHOW_EPISODES = at('/api/v1/series/show-a/episodes');

test('a title: similar titles that got no answer are asked again once when the network returns, and the focus stays', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/film-a', TITLES, { similar: [FILM_SIMILAR, 'lost'] });
  await expectFocused(page, 'Play');
  await expect(heading(page, 'More like this')).toHaveCount(0);
  await downTo(page, /Person \d/);
  await page.waitForTimeout(400);
  const [on, was] = [await focused(page), await top(page)];
  await net.drop();
  net.parts.similar.set('through');
  await net.back();
  await expect(heading(page, 'More like this')).toBeVisible();
  await page.waitForTimeout(500);
  expect(net.parts.similar.asked()).toBe(2);
  expect(await focused(page)).toBe(on);
  expect(Math.abs((await top(page)) - was)).toBeLessThanOrEqual(1);
});

test('a title: similar titles the server refuses are not asked again', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/film-a', TITLES, { similar: [FILM_SIMILAR, 404] });
  await expectFocused(page, 'Play');
  await net.drop();
  net.parts.similar.set('through');
  await net.back();
  await page.waitForTimeout(500);
  expect(net.parts.similar.asked()).toBe(1);
  await expect(heading(page, 'More like this')).toHaveCount(0);
});

test('a title: what was open for the title before never shows on the next', async ({ context, page, baseURL }) => {
  const other = { ...FILM, id: 'film-b', title: 'B Film' };
  const answers: Answers = { ...TITLES, ...title(other, { similar: films(3, 'Other') }) };
  const net = await open(context, page, baseURL!, '/detail/film-a', answers, { similar: [FILM_SIMILAR, 'lost'] });
  await expectFocused(page, 'Play');
  await net.drop();
  net.parts.similar.set('held');
  await net.back();
  await expect.poll(() => net.parts.similar.held.length).toBe(1);
  await show(page, '/detail/film-b');
  await expect(page.getByRole('heading', { level: 1, name: 'B Film' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: /^Other/ })).toHaveCount(3);
  await net.parts.similar.held[0].release();
  await page.waitForTimeout(500);
  await expect(page.getByRole('heading', { level: 3, name: /^Like/ })).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 3, name: /^Other/ })).toHaveCount(3);
});

test('a series: its seasons and episodes come with the network above the focused similar title, which stays where it is on the screen', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', TITLES, {
    episodes: [SHOW_EPISODES, 'lost'],
    similar: [SHOW_SIMILAR, 'through'],
  });
  await expectFocused(page, 'Play');
  await expect(heading(page, 'Episodes')).toHaveCount(0);
  await downTo(page, /Like \d/);
  await page.waitForTimeout(400);
  const [on, was] = [await focused(page), await top(page)];
  const asked = net.parts.episodes.asked();

  await net.drop();
  net.parts.episodes.set('through');
  await net.back();
  await expect(page.getByText('Episode 4')).toBeAttached();
  await page.waitForTimeout(500);
  expect(net.parts.episodes.asked()).toBe(asked + 1);
  expect(net.parts.similar.asked()).toBe(1);
  expect(await focused(page)).toBe(on);
  expect(Math.abs((await top(page)) - was)).toBeLessThanOrEqual(1);
});

test('a series: a second drop while its parts are asked again loses neither, and neither is doubled', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', TITLES, {
    episodes: [SHOW_EPISODES, 'lost'],
    similar: [SHOW_SIMILAR, 'lost'],
  });
  await expectFocused(page, 'Play');
  await net.drop();
  net.parts.episodes.set('held');
  net.parts.similar.set('held');
  await net.back();
  await expect.poll(() => [net.parts.episodes.held.length, net.parts.similar.held.length]).toEqual([1, 1]);
  await net.drop();
  await net.parts.episodes.held[0].lose();
  await net.parts.similar.held[0].lose();
  net.parts.episodes.set('through');
  net.parts.similar.set('through');
  await net.back();
  await expect(heading(page, 'Episodes')).toHaveCount(1);
  await expect(heading(page, 'More like this')).toHaveCount(1);
  await expect(page.getByText('Episode 4')).toHaveCount(1);
  await expectFocused(page, /^Play/);
});

/* ─────────────────────  home: "empty", and the hero's text  ─────────────── */

const EMPTY_LIBRARY = /Your library is empty/;

/** HOME, the recent rows and continue watching answered with nothing. */
const NOTHING_RECENT: Answers = {
  ...HOME,
  '/api/v1/items': (route) => {
    const q = new URL(route.request().url()).searchParams;
    if (q.get('sort') === 'newest') return { body: { items: [] } };
    return (HOME['/api/v1/items'] as (r: Route) => Answer)(route);
  },
  '/api/v1/me/continue-watching': { body: { items: [] } },
};

test('home: recent rows and continue watching lost are not an empty library; answered with nothing, they are', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', NOTHING_RECENT, {
    movies: [NEW_MOVIES, 'lost'],
    shows: [NEW_SHOWS, 'lost'],
    cw: [CONTINUE, 'lost'],
  });
  await expect(heading(page, 'top rated')).toBeVisible();
  await expect(page.getByText(EMPTY_LIBRARY)).toHaveCount(0);
  const { movies, shows, cw } = net.parts;
  await net.drop();
  // One of the three still not said: still no word of an empty library.
  movies.set('through');
  shows.set('through');
  await net.back();
  await expect.poll(() => [movies.asked(), shows.asked(), cw.asked()]).toEqual([2, 2, 2]);
  await page.waitForTimeout(500);
  await expect(page.getByText(EMPTY_LIBRARY)).toHaveCount(0);
  await net.drop();
  cw.set('through');
  await net.back();
  await expect(page.getByText(EMPTY_LIBRARY)).toBeVisible();
});

test('home: a part of "empty" the server refuses is no word that the library is empty', async ({ context, page, baseURL }) => {
  await open(context, page, baseURL!, '/', NOTHING_RECENT, { cw: [CONTINUE, 403] });
  await expect(heading(page, 'top rated')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(page.getByText(EMPTY_LIBRARY)).toHaveCount(0);
});

/** A hero title's own screen; not its pictures. */
const HERO_TITLES: Which = (url) => /^\/api\/v1\/items\/hero-\d+$/.test(url.pathname);
const HERO_TEXT: Answers = {
  ...HOME,
  ...Object.fromEntries(
    films(3, 'Hero').map((f) => [`/api/v1/items/${f.id}`, { body: { ...f, description: `About ${f.title}` } }]),
  ),
};

test("home: the hero's description that got no answer comes with the network, and the focus stays", async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/', HERO_TEXT, { details: [HERO_TITLES, 'lost'] });
  await expect(heading(page, 'Drama')).toBeVisible();
  await expectFocused(page, 'Play');
  await expect(page.getByText(/^About Hero/)).toHaveCount(0);
  await press(page, 'right');
  await expectFocused(page, 'More Info');
  const was = await top(page);
  await net.drop();
  net.parts.details.set('through');
  await net.back();
  await expect(page.getByText(/^About Hero/)).toBeVisible();
  await page.waitForTimeout(500);
  expect(net.parts.details.asked()).toBe(6);
  await staysInSight(page, 'More Info', was);
});

/* ───────────────────────  a title: where Play resumes  ──────────────────── */

const PROGRESS = at('/api/v1/items/film-a/progress');
const RESUMED: Answers = { ...TITLES, '/api/v1/items/film-a/progress': { body: { position_sec: 600 } } };

/** RIGHT until what has the focus is called `name`. */
async function rightTo(page: Page, name: string): Promise<void> {
  for (let i = 0; i < 6 && (await focused(page)) !== name; i++) await press(page, 'right');
  await expectFocused(page, name);
}

const address = (page: Page) => {
  const url = new URL(page.url());
  return url.pathname + url.search;
};

test('a title: the resume position that got no answer comes with the network, and the focus stays', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/film-a', RESUMED, { position: [PROGRESS, 'lost'] });
  await expectFocused(page, 'Play');
  await rightTo(page, 'Add to watchlist');
  await net.drop();
  net.parts.position.set('through');
  await net.back();
  await expect(page.getByText('Resume 10:00', { exact: true })).toBeVisible();
  await expect(page.getByText('Start over', { exact: true })).toBeVisible();
  await page.waitForTimeout(300);
  expect(await focused(page)).toBe('Add to watchlist');
  await expect(page.locator('[data-focused="true"]')).toBeInViewport({ ratio: 1 });
});

// The player reads a movie's position itself, so a wait here would change
// nothing.
test('a title: a movie’s Play does not wait for a saved position that got no answer', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/film-a', RESUMED, { position: [PROGRESS, 'lost'] });
  await expectFocused(page, 'Play');
  net.parts.position.set('held');
  await press(page, 'ok');
  await expect.poll(() => address(page), { timeout: 1000 }).toBe('/player/film-a');
});

const EPISODE_3 = {
  body: {
    items: [{ id: 'show-a-e3', type: 'episode', title: 'Episode 3', parent_id: 'show-a', season_number: 1, episode_number: 3, position_sec: 600, duration_sec: 1500 }],
  },
};
const SERIES_RESUMED: Answers = { ...TITLES, '/api/v1/me/continue-watching': EPISODE_3 };

test('a series: where Play goes on comes with the network', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', SERIES_RESUMED, { cw: [CONTINUE, 'lost'] });
  await expectFocused(page, 'Play S01E01');
  await net.drop();
  net.parts.cw.set('through');
  await net.back();
  await expectFocused(page, 'Resume S01E03');
});

test('a series: Play before where it goes on is in waits for it, and starts that episode', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', SERIES_RESUMED, { cw: [CONTINUE, 'lost'] });
  await expectFocused(page, 'Play S01E01');
  net.parts.cw.set('held');
  await press(page, 'ok');
  await expect.poll(() => net.parts.cw.held.length).toBe(1);
  await net.parts.cw.held[0].release();
  await expect.poll(() => address(page), { timeout: 1500 }).toBe('/player/show-a-e3');
});

test('a series: Play before its episode was first found never starts it over', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', SERIES_RESUMED, { cw: [CONTINUE, 'held'] });
  await expectFocused(page, 'Play');
  await expect(page.getByText('Episode 4')).toBeAttached();
  await press(page, 'ok');
  await expect.poll(() => net.parts.cw.held.length).toBe(2);
  for (const held of net.parts.cw.held) await held.release();
  await expect.poll(() => address(page)).toBe('/player/show-a-e3');
});

test('a series: Play waits 2 s for where it goes on, no longer, and asks once', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', SERIES_RESUMED, { cw: [CONTINUE, 'lost'] });
  await expectFocused(page, 'Play S01E01');
  net.parts.cw.set('held');
  const from = Date.now();
  await press(page, 'ok');
  await expect.poll(() => net.parts.cw.asked()).toBe(2);
  await page.waitForTimeout(1000);
  expect(address(page), 'still waiting').toBe('/detail/show-a');
  // Pressed again meanwhile: nothing more is asked.
  await press(page, 'ok');
  await expect.poll(() => address(page), { timeout: 4000 }).toBe('/player/show-a-e1');
  expect(Date.now() - from).toBeGreaterThanOrEqual(2000);
  expect(net.parts.cw.asked()).toBe(2);
});

test('a series left while Play waits is not followed by the player', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', SERIES_RESUMED, { cw: [CONTINUE, 'lost'] });
  await expectFocused(page, 'Play S01E01');
  net.parts.cw.set('held');
  await press(page, 'ok');
  await expect.poll(() => net.parts.cw.held.length).toBe(1);
  await show(page, '/settings');
  await page.waitForTimeout(2500);
  expect(address(page)).toBe('/settings');
});

test('a series left while its Play finds the episode is not followed by the player', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', SERIES_RESUMED, { cw: [CONTINUE, 'held'] });
  await expectFocused(page, 'Play');
  await expect(page.getByText('Episode 4')).toBeAttached();
  await press(page, 'ok');
  await expect.poll(() => net.parts.cw.held.length).toBe(2);
  await show(page, '/settings');
  for (const held of net.parts.cw.held) await held.release();
  await page.waitForTimeout(800);
  expect(address(page)).toBe('/settings');
});

/* ─────────────────────  a series: a poorer later answer  ────────────────── */

const NEXT = at('/api/v1/series/show-a/next-episode');
const AFTER_E3 = { body: { next: { id: 'show-a-e4' }, anchor: 'show-a-e3' } };
/** The viewer is in the middle of episode 3, as both asks say. */
const IN_E3: Answers = { ...SERIES_RESUMED, '/api/v1/series/show-a/next-episode': AFTER_E3 };

for (const [what, fate] of [
  ['get no answer', 'lost'],
  ['are answered 503', 503],
  ['are refused', 403],
] as const) {
  test(`a series: asks that ${what} at the press do not trade the episode on the button for another`, async ({ context, page, baseURL }) => {
    const net = await open(context, page, baseURL!, '/detail/show-a', IN_E3, { cw: [CONTINUE, 'through'], next: [NEXT, 'lost'] });
    await expectFocused(page, 'Resume S01E03');
    await page.waitForTimeout(300);
    net.parts.cw.set(fate);
    net.parts.next.set(fate);
    await press(page, 'ok');
    await expect.poll(() => address(page), { timeout: 5000 }).toBe('/player/show-a-e3');
  });
}

test('a series: returns of the network that bring less leave the episode on the button, and the focus on "Start over"', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', IN_E3, { cw: [CONTINUE, 'through'], next: [NEXT, 'lost'] });
  await expectFocused(page, 'Resume S01E03');
  await rightTo(page, 'Start over');
  await net.drop();
  net.parts.cw.set('lost');
  net.parts.next.set('through');
  await net.back();
  await expect.poll(() => net.parts.cw.asked()).toBeGreaterThan(1);
  await page.waitForTimeout(500);
  await net.drop();
  net.parts.next.set('lost');
  await net.back();
  await page.waitForTimeout(800);
  expect(await focused(page)).toBe('Start over');
  await expect(page.getByText('Resume S01E03', { exact: true })).toBeVisible();
  await press(page, 'left', 'ok');
  await expect.poll(() => address(page)).toBe('/player/show-a-e3');
});

test('a series: "Start over" that goes with the focus on it hands it to Play, the answer still short of one', async ({ context, page, baseURL }) => {
  const answers: Answers = { ...IN_E3, '/api/v1/items/show-a-e3/progress': { body: { position_sec: 0 } } };
  await page.clock.install();
  const net = await open(context, page, baseURL!, '/detail/show-a', answers, { cw: [CONTINUE, 'through'], next: [NEXT, 'lost'] });
  await expectFocused(page, 'Resume S01E03');
  await rightTo(page, 'Start over');
  // Past the title's first seconds, in which its sections would give Play the
  // focus in any case.
  await page.clock.runFor(10_000);
  await net.drop();
  net.parts.cw.set('lost');
  net.parts.next.set('through');
  await net.back();
  await expect(page.getByText('Start over', { exact: true })).toHaveCount(0);
  await expectFocused(page, 'Play S01E03');
});

test('a series: "Start over" that goes with the focus on it hands it to Play, the answer complete', async ({ context, page, baseURL }) => {
  let elsewhere = false;
  const answers: Answers = {
    ...TITLES,
    '/api/v1/me/continue-watching': () => (elsewhere ? { body: { items: [] } } : EPISODE_3),
    '/api/v1/series/show-a/next-episode': { body: {} },
    '/api/v1/items/show-a-e1/progress': { body: { position_sec: 0 } },
  };
  await page.clock.install();
  const net = await open(context, page, baseURL!, '/detail/show-a', answers, { next: [NEXT, 'lost'] });
  await expectFocused(page, 'Resume S01E03');
  await rightTo(page, 'Start over');
  await page.clock.runFor(10_000);
  elsewhere = true;
  await net.drop();
  net.parts.next.set('through');
  await net.back();
  await expect(page.getByText('Start over', { exact: true })).toHaveCount(0);
  await expectFocused(page, 'Play S01E01');
});

/* ───────────────────  a series: after a mark (6.C28, 16.C30)  ──────────── */

const WATCHED_AT = '2026-12-01T10:00:00Z';
/** Show A's episodes, those numbered in `watched` marked as watched. */
const watchedEpisodes = (watched: number[]) => ({
  body: {
    seasons: [
      {
        season: 1,
        episodes: EPISODES.body.seasons[0].episodes.map((e) => ({
          ...e,
          watched_at: watched.includes(e.episode_number) ? WATCHED_AT : null,
        })),
      },
    ],
  },
});

test('a series: after the show is marked, the choice from before does not stay though the new one misses an ask', async ({ context, page, baseURL }) => {
  let marked = false;
  const answers: Answers = {
    ...SERIES_RESUMED,
    '/api/v1/series/show-a/episodes': () => watchedEpisodes(marked ? [1, 2, 3, 4] : []),
    '/api/v1/me/items/show-a/watched': () => {
      marked = true;
      return { status: 204 };
    },
  };
  const net = await open(context, page, baseURL!, '/detail/show-a', answers, { cw: [CONTINUE, 'through'] });
  await expectFocused(page, 'Resume S01E03');
  await rightTo(page, 'Mark as watched');
  net.parts.cw.set('lost');
  await press(page, 'ok', 'ok'); // Today
  await expect(page.getByText('Play S01E01', { exact: true })).toBeVisible();
  await press(page, 'left', 'left');
  await expectFocused(page, 'Play S01E01');
  await press(page, 'ok');
  await expect.poll(() => address(page), { timeout: 5000 }).toBe('/player/show-a-e1?startover=1');
});

test('a series: after an episode is marked, the choice from before does not stay though the new one misses an ask', async ({ context, page, baseURL }) => {
  const answers: Answers = { ...IN_E3, '/api/v1/me/items/show-a-e3/watched': { status: 204 } };
  const net = await open(context, page, baseURL!, '/detail/show-a', answers, { cw: [CONTINUE, 'through'] });
  await expectFocused(page, 'Resume S01E03');
  await downTo(page, /Episode 3/);
  await press(page, 'right');
  await expectFocused(page, 'Mark episode as watched');
  net.parts.cw.set('lost');
  await press(page, 'ok', 'ok'); // Today
  await expect(page.getByText('Play S01E04', { exact: true })).toBeAttached();
  await expect(page.getByText('Resume S01E03', { exact: true })).toHaveCount(0);
});

test('a series: a watched episode chosen without an answer is asked again', async ({ context, page, baseURL }) => {
  const answers: Answers = { ...SERIES_RESUMED, '/api/v1/series/show-a/episodes': watchedEpisodes([1, 2, 3, 4]) };
  const net = await open(context, page, baseURL!, '/detail/show-a', answers, { cw: [CONTINUE, 'lost'] });
  await expectFocused(page, 'Play S01E01');
  await net.drop();
  net.parts.cw.set('through');
  await net.back();
  // The third is being watched again: its row is what says so.
  await expectFocused(page, 'Resume S01E03');
});

/* ─────────────────────  a series without its episode list  ──────────────── */

/** The viewer is in the middle of episode 3, beyond what the feed lists. */
const BEYOND: Answers = {
  ...TITLES,
  '/api/v1/series/show-a/next-episode': AFTER_E3,
  '/api/v1/items/show-a-e3/progress': { body: { position_sec: 600 } },
  '/api/v1/items/show-a-e3': { body: { id: 'show-a-e3', type: 'episode', title: 'Episode 3', watched_at: null } },
};

test('a series without its list: a watched episode’s saved position does not bring it back', async ({ context, page, baseURL }) => {
  const answers: Answers = {
    ...BEYOND,
    '/api/v1/items/show-a-e3': { body: { id: 'show-a-e3', type: 'episode', title: 'Episode 3', watched_at: WATCHED_AT } },
  };
  const net = await open(context, page, baseURL!, '/detail/show-a', answers, { list: [SHOW_EPISODES, 'lost'] });
  await expectFocused(page, 'Play');
  await page.waitForTimeout(300);
  net.parts.list.set('held');
  await press(page, 'ok');
  await expect.poll(() => address(page), { timeout: 5000 }).toBe('/player/show-a-e4');
});

test('a series whose episode list got no answer: Play goes on where the saved position is', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', BEYOND, { list: [SHOW_EPISODES, 'lost'] });
  await expectFocused(page, 'Resume');
  await page.waitForTimeout(300);
  const was = net.parts.list.asked();
  await press(page, 'ok');
  await expect.poll(() => address(page), { timeout: 5000 }).toBe('/player/show-a-e3');
  expect(net.parts.list.asked(), 'the list, asked again by the press').toBe(was + 1);
});

test('a series whose episode list still does not come at the press: 2 s, then the saved position’s episode', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', BEYOND, { list: [SHOW_EPISODES, 'lost'] });
  await expectFocused(page, 'Resume');
  await page.waitForTimeout(300);
  net.parts.list.set('held');
  const from = Date.now();
  await press(page, 'ok');
  await expect.poll(() => address(page), { timeout: 5000 }).toBe('/player/show-a-e3');
  expect(Date.now() - from).toBeGreaterThanOrEqual(2000);
});

test('a series without its list: asks all refused at the press keep the episode', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', BEYOND, {
    list: [SHOW_EPISODES, 'lost'],
    cw: [CONTINUE, 'through'],
    next: [NEXT, 'through'],
  });
  await expectFocused(page, 'Resume');
  await page.waitForTimeout(300);
  for (const part of [net.parts.list, net.parts.cw, net.parts.next]) part.set(403);
  await press(page, 'ok');
  await expect.poll(() => address(page), { timeout: 5000 }).toBe('/player/show-a-e3');
});

test('a series whose episode list comes with the press: Play chooses with it', async ({ context, page, baseURL }) => {
  // No saved position: without the list the server's next one stands.
  const answers: Answers = { ...BEYOND, '/api/v1/items/show-a-e3/progress': { body: { position_sec: 0 } } };
  const net = await open(context, page, baseURL!, '/detail/show-a', answers, { list: [SHOW_EPISODES, 'lost'] });
  await expectFocused(page, 'Play');
  await page.waitForTimeout(300);
  net.parts.list.set('held');
  await press(page, 'ok');
  await expect.poll(() => net.parts.list.held.length).toBe(1);
  await net.parts.list.held[0].release();
  await expect.poll(() => address(page), { timeout: 1500 }).toBe('/player/show-a-e3');
});

/* ───────────────────────  what a title keeps to itself  ─────────────────── */

const SHOW_B = { id: 'show-b', type: 'series', title: 'B Show', year: 2016, description: 'Made up.' };
const FILM_B = { id: 'film-b', type: 'movie', title: 'B Film', year: 2011, description: 'Made up.' };

test('a series: the episode chosen for the one before is not the next one’s', async ({ context, page, baseURL }) => {
  const episodes = { body: { seasons: [{ season: 1, episodes: [{ id: 'show-b-e1', type: 'episode', title: 'B One', season_number: 1, episode_number: 1 }] }] } };
  const net = await open(context, page, baseURL!, '/detail/show-a', { ...IN_E3, ...title(SHOW_B, { episodes }) }, { cw: [CONTINUE, 'through'] });
  await expectFocused(page, 'Resume S01E03');
  net.parts.cw.set('held');
  await show(page, '/detail/show-b');
  await expect(page.getByText('B One')).toBeAttached();
  await expectFocused(page, 'Play');
  await press(page, 'ok');
  await expect.poll(() => net.parts.cw.held.length).toBe(2);
  expect(address(page)).toBe('/detail/show-b');
  for (const held of net.parts.cw.held) await held.release();
  await expect.poll(() => address(page)).toBe('/player/show-b-e1');
});

test('a title: "Loading…" of the one before does not stand on the next', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/show-a', SERIES_RESUMED, { cw: [CONTINUE, 'held'] });
  await expectFocused(page, 'Play');
  await expect(page.getByText('Episode 4')).toBeAttached();
  await press(page, 'ok');
  await expectFocused(page, 'Loading…');
  await expect.poll(() => net.parts.cw.held.length).toBe(2);
  await show(page, '/detail/film-a');
  await expectFocused(page, 'Play');
  await press(page, 'ok');
  await expect.poll(() => address(page)).toBe('/player/film-a');
});

test('a series with nothing chosen for want of an answer is asked again', async ({ context, page, baseURL }) => {
  const answers: Answers = {
    ...TITLES,
    '/api/v1/series/show-a/episodes': { body: { seasons: [] } },
    '/api/v1/series/show-a/next-episode': { body: { next: { id: 'show-a-e1' } } },
  };
  const net = await open(context, page, baseURL!, '/detail/show-a', answers, { next: [NEXT, 'lost'] });
  await expectFocused(page, 'Play');
  await expect.poll(() => net.parts.next.asked()).toBe(1);
  await page.waitForTimeout(300);
  await net.drop();
  net.parts.next.set('through');
  await net.back();
  await expect.poll(() => net.parts.next.asked()).toBe(2);
  await page.waitForTimeout(300);
  await press(page, 'ok');
  await expect.poll(() => address(page)).toBe('/player/show-a-e1');
  expect(net.parts.next.asked()).toBe(2);
});

/* ─────────────────────  a title: the watchlist's "+"  ───────────────────── */

const LISTS = at('/api/v1/me/watchlists');
const MEMBERSHIPS = at('/api/v1/me/watchlists/memberships');

/** The titles, with a default list; `saved` says film-a is in it. */
const listed = (saved: boolean): Answers => ({
  ...TITLES,
  '/api/v1/me/watchlists': { body: { lists: [{ id: 'default', name: 'Watchlist', isDefault: true }] } },
  '/api/v1/me/watchlists/memberships': { body: { memberships: saved ? { 'film-a': ['default'] } : {} } },
  '/api/v1/me/watchlists/default/items/film-a': { status: 204 },
});

const writes = (seen: { method: string; path: string }[]) =>
  seen.filter((s) => s.method !== 'GET' && s.path.startsWith('/api/v1/me/watchlists')).map((s) => s.method);

for (const [what, which] of [
  ['the lists', LISTS],
  ['what holds the title', MEMBERSHIPS],
] as const) {
  test(`a title: ${what} lost comes with the network, and "+" shows the title as saved`, async ({ context, page, baseURL }) => {
    const net = await open(context, page, baseURL!, '/detail/film-a', listed(true), { state: [which, 'lost'] });
    await expectFocused(page, 'Play');
    await rightTo(page, 'Add to watchlist');
    await net.drop();
    net.parts.state.set('through');
    await net.back();
    await expectFocused(page, 'Remove from watchlist');
    expect(writes(net.seen)).toEqual([]);
  });
}

test('a title: "+" before the state is known asks for it first, and leaves a saved title saved', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/film-a', listed(true), { state: [MEMBERSHIPS, 'lost'] });
  await expectFocused(page, 'Play');
  await rightTo(page, 'Add to watchlist');
  net.parts.state.set('held');
  await press(page, 'ok');
  await expect.poll(() => net.parts.state.held.length).toBe(1);
  await net.parts.state.held[0].release();
  await expectFocused(page, 'Remove from watchlist');
  await page.waitForTimeout(500);
  expect(writes(net.seen)).toEqual([]);
});

test('a title: "+" pressed twice before the state is known adds the title once', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/film-a', listed(false), { state: [LISTS, 'lost'] });
  await expectFocused(page, 'Play');
  await rightTo(page, 'Add to watchlist');
  net.parts.state.set('held');
  await press(page, 'ok', 'ok');
  await expect.poll(() => net.parts.state.held.length).toBe(1);
  await net.parts.state.held[0].release();
  await expectFocused(page, 'Remove from watchlist');
  await page.waitForTimeout(500);
  expect(net.parts.state.asked()).toBe(2);
  expect(writes(net.seen)).toEqual(['PUT']);
});

test('a title: "+" while the first ask for the state is on its way waits for that one', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/film-a', listed(false), { state: [LISTS, 'held'] });
  await expectFocused(page, 'Play');
  await rightTo(page, 'Add to watchlist');
  await press(page, 'ok');
  await page.waitForTimeout(300);
  expect(writes(net.seen)).toEqual([]);
  await net.parts.state.held[0].release();
  await expectFocused(page, 'Remove from watchlist');
  await expect.poll(() => writes(net.seen)).toEqual(['PUT']);
  expect(net.parts.state.asked()).toBe(1);
});

test('a title: "+" whose ask brings nothing writes nothing', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/film-a', listed(false), { state: [LISTS, 'lost'] });
  await expectFocused(page, 'Play');
  await rightTo(page, 'Add to watchlist');
  await press(page, 'ok');
  await expect.poll(() => net.parts.state.asked()).toBe(2);
  await page.waitForTimeout(300);
  net.parts.state.set('through');
  await net.drop();
  await net.back();
  // The state comes with the network; the press from before is not made up for.
  await expect.poll(() => net.parts.state.asked()).toBe(3);
  await page.waitForTimeout(500);
  expect(writes(net.seen)).toEqual([]);
  await press(page, 'ok');
  await expectFocused(page, 'Remove from watchlist');
  await expect.poll(() => writes(net.seen)).toEqual(['PUT']);
});

test('a title: "+" after "+" takes the title off again', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/detail/film-a', listed(false), {});
  await expectFocused(page, 'Play');
  await rightTo(page, 'Add to watchlist');
  await press(page, 'ok');
  await expectFocused(page, 'Remove from watchlist');
  await press(page, 'ok');
  await expectFocused(page, 'Add to watchlist');
  await expect.poll(() => writes(net.seen)).toEqual(['PUT', 'DELETE']);
});

test('a title: the lists of the one before, answered late, do not mark the next', async ({ context, page, baseURL }) => {
  const answers: Answers = {
    ...listed(true),
    ...title(FILM_B),
    '/api/v1/me/watchlists/memberships?ids=film-b': { body: { memberships: {} } },
  };
  const first: Which = (url) => url.pathname.endsWith('/memberships') && url.search === '?ids=film-a';
  const net = await open(context, page, baseURL!, '/detail/film-a', answers, { state: [first, 'held'] });
  await expectFocused(page, 'Play');
  await show(page, '/detail/film-b');
  await expect(page.getByRole('heading', { level: 1, name: 'B Film' })).toBeVisible();
  await page.waitForTimeout(300);
  await net.parts.state.held[0].release();
  await page.waitForTimeout(500);
  await rightTo(page, 'Add to watchlist');
});

test('a title left after "+": the answer that comes late writes nothing', async ({ context, page, baseURL }) => {
  const answers: Answers = { ...listed(false), ...title(FILM_B) };
  const net = await open(context, page, baseURL!, '/detail/film-a', answers, { state: [LISTS, 'lost'] });
  await expectFocused(page, 'Play');
  await rightTo(page, 'Add to watchlist');
  net.parts.state.set('held');
  await press(page, 'ok');
  await expect.poll(() => net.parts.state.held.length).toBe(1);
  net.parts.state.set('through');
  await show(page, '/detail/film-b');
  await expect(page.getByRole('heading', { level: 1, name: 'B Film' })).toBeVisible();
  await page.waitForTimeout(300);
  await net.parts.state.held[0].release();
  await page.waitForTimeout(500);
  expect(writes(net.seen)).toEqual([]);
});

test('a title: the position refused while the renewal is not accepted comes once the sign-in is renewed', async ({ context, page, baseURL }) => {
  let accepted = false;
  const answers: Answers = {
    ...RESUMED,
    '/api/issuer/token': () =>
      accepted
        ? { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } }
        : { status: 400, body: { error: 'invalid_request' } },
  };
  await page.clock.install();
  const net = await open(context, page, baseURL!, '/detail/film-a', answers, { position: [PROGRESS, 401] });
  await expectFocused(page, 'Play');
  accepted = true;
  net.parts.position.set('through');
  // To the renewal's next try and no further, as for home's row above.
  await page.clock.runFor(5_000);
  await expectFocused(page, 'Resume 10:00');
});

/* ──────────────────────────  browse and a person  ───────────────────────── */

const MANY = films(60);
const CATALOGUE_GENRES = [
  'Action',
  'Comedy',
  ...Array.from({ length: 30 }, (_, i) => `Genre number ${i + 1}`),
  'Thriller',
];
const BROWSE: Answers = {
  '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
  '/api/v1/items': { body: { items: MANY } },
  '/api/v1/genres': { body: { genres: CATALOGUE_GENRES } },
};
const chip = (page: Page, name: string) => page.locator('[aria-pressed]').filter({ hasText: new RegExp(`^${name}$`) });

test('browse: genres that got no answer come with the network, and the focused card stays where it is', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/browse/movie', BROWSE, { genres: [GENRES, 'lost'] });
  await expectFocused(page, /^Film 1/);
  await expect(chip(page, 'Genre number 30')).toHaveCount(0);
  await page.waitForTimeout(400);
  const [on, was] = [await focused(page), await top(page)];
  await net.drop();
  net.parts.genres.set('through');
  await net.back();
  await expect(chip(page, 'Genre number 30')).toBeVisible();
  await page.waitForTimeout(500);
  expect(net.parts.genres.asked()).toBe(2);
  expect(await focused(page)).toBe(on);
  expect(Math.abs((await top(page)) - was), 'how far the card moved').toBeLessThanOrEqual(1);
  // Not 1: the focused card is scaled, and the browser rounds a hair off.
  await expect(page.locator('[data-focused="true"]')).toBeInViewport({ ratio: 0.99 });
});

test('browse: the genre chip with the focus, and the one chosen, stay when the genres come without them', async ({ context, page, baseURL }) => {
  const net = await open(context, page, baseURL!, '/browse/movie', BROWSE, { genres: [GENRES, 'lost'] });
  await expectFocused(page, /^Film 1/);
  await press(page, 'up', 'up');
  for (let i = 0; i < 12 && (await focused(page)) !== 'Drama'; i++) await press(page, 'right');
  await expectFocused(page, 'Drama');
  await press(page, 'ok');
  await expectFocused(page, /^Film 1/);
  await press(page, 'up', 'up');
  for (let i = 0; i < 12 && (await focused(page)) !== 'Documentary'; i++) await press(page, 'right');
  await expectFocused(page, 'Documentary');
  await net.drop();
  net.parts.genres.set('through');
  await net.back();
  await expect(chip(page, 'Genre number 30')).toBeVisible();
  await page.waitForTimeout(500);
  expect(await focused(page)).toBe('Documentary');
  await expect(page.locator('[data-focused="true"]')).toBeInViewport({ ratio: 1 });
  await expect(chip(page, 'Drama')).toHaveAttribute('aria-pressed', 'true');
});

/** Posters and portraits, answered only with the stream token; every ask kept. */
function pictures(of: string[]): { answers: Answers; asked: string[] } {
  const asked: string[] = [];
  const png = readFileSync(new URL('../fixtures/recorded/pictures/06950b9817d28342.png', import.meta.url));
  const answer = (route: Route): Answer => {
    const url = new URL(route.request().url());
    asked.push(url.pathname + url.search);
    return url.searchParams.get('stream') ? { raw: png, contentType: 'image/png' } : { status: 401 };
  };
  return { asked, answers: Object.fromEntries(of.map((path) => [path, answer])) };
}

/** How many of the page's pictures show, and how many are there. */
const showing = (page: Page) =>
  page.evaluate(() => {
    const all = Array.from(document.images);
    return [all.filter((i) => i.complete && i.naturalWidth > 0).length, all.length];
  });

const WHO = {
  id: 'actor-1',
  name: 'Actor 1',
  has_profile: true,
  profile_url: '/api/v1/people/actor-1/profile',
  items: films(3),
};

for (const [screen, path, answers, shown, count] of [
  ['browse', '/browse/movie', { '/api/v1/items': { body: { items: films(3) } } }, [], 3],
  ['a person', '/person/actor-1', { '/api/v1/people/actor-1': { body: WHO } }, ['/api/v1/people/actor-1/profile'], 4],
] as const) {
  test(`${screen}: the pictures load once the stream token comes with the network, and are not loaded again`, async ({ context, page, baseURL }) => {
    const pics = pictures([...shown, ...films(3).map((f) => `/api/v1/items/${f.id}/poster`)]);
    const net = await open(context, page, baseURL!, path, { ...BROWSE, ...answers, ...pics.answers }, { token: [TOKEN, 'lost'] });
    await expectFocused(page, /^Film 1/);
    await page.waitForTimeout(300);
    expect((await showing(page))[0]).toBe(0);
    await net.drop();
    net.parts.token.set('through');
    await net.back();
    await expect.poll(() => showing(page)).toEqual([count, count]);
    await net.drop();
    await net.back();
    await page.waitForTimeout(500);
    expect(net.parts.token.asked()).toBe(2);
    const withToken = pics.asked.filter((a) => a.includes('stream=stream-1'));
    expect(withToken.length).toBe(count);
    expect(await focused(page)).toMatch(/^Film 1/);
  });
}
