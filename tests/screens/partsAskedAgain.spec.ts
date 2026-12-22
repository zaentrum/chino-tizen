// A screen that drew with a part of it missing - a row of home, what is like a
// title, a series' seasons and episodes - asks for that part again when the
// network returns, and for that part alone. What shows stays, the focus and
// its place on the screen too. An answer that says no (4xx) is not asked
// again. The page's network is what a browser reports; a lost request fails as
// it does with no network.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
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
  await serve(context, page, baseURL, answers);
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

  // No banner: the first arrow lands in the top bar, above where rows come.
  const next = await context.newPage();
  const second = await open(context, next, baseURL!, '/', HOME, {
    hero: [HERO, 'lost'],
    movies: [NEW_MOVIES, 'lost'],
    shows: [NEW_SHOWS, 'lost'],
    cw: [CONTINUE, 'lost'],
  });
  await expect(heading(next, 'Drama')).toBeVisible();
  await press(next, 'down');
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

test('home: with the focus nowhere, the rows on the screen stay where they are', async ({ context, page, baseURL }) => {
  // No banner and nothing opened yet: nothing has the focus.
  const net = await open(context, page, baseURL!, '/', HOME, {
    hero: [HERO, 'lost'],
    movies: [NEW_MOVIES, 'lost'],
    shows: [NEW_SHOWS, 'lost'],
    cw: [CONTINUE, 'lost'],
  });
  await expect(heading(page, 'Drama')).toBeVisible();
  await page.waitForTimeout(400);
  await expect(page.locator('[data-focused="true"]')).toHaveCount(0);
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
  await page.clock.runFor(60_000);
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
