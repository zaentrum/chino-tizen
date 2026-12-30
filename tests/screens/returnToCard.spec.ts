// BACK from a title's page opened from a card gives that card the focus again,
// its row in view (zaentrum/chino-tizen#112): on home, in the movies and
// series grids and in the watchlist. The screen is drawn anew and asks for its
// rows again, so what was there may have moved or gone meanwhile.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { title } from '../fixtures/library';
import { launch } from '../fixtures/network';
import { back, expectFocused, focused, inView, press, still } from '../fixtures/remote';

/** `n` titles "<name> 1", "<name> 2", ... with nothing on a card but that. */
const cards = (n: number, name: string, type = 'movie') =>
  Array.from({ length: n }, (_, i) => ({ id: `${name.toLowerCase()}-${i + 1}`, type, title: `${name} ${i + 1}` }));
type Card = ReturnType<typeof cards>[number];

/** The title pages of `items`. */
const pages = (items: Card[]): Answers => Object.assign({}, ...items.map((item) => title(item))) as Answers;

/** A page of GET /api/v1/items out of `all`. */
function listed(route: Route, all: Card[]): Answer {
  const q = new URL(route.request().url()).searchParams;
  const offset = Number(q.get('offset') ?? 0);
  return { body: { items: all.slice(offset, offset + Number(q.get('limit') ?? 20)) } };
}

/** Home's rows: recently added movies and shows, top rated, one genre's. What a
 *  test takes out of `home` is gone when home asks again. */
function library() {
  const home = {
    recent: cards(8, 'Film'),
    shows: cards(8, 'Show', 'series'),
    top: cards(8, 'Top'),
    hero: cards(3, 'Hero'),
    drama: cards(8, 'Drama'),
  };
  const answers: Answers = {
    ...pages([...home.recent, ...home.top, ...home.hero, ...home.drama]),
    '/api/v1/genres': { body: { genres: ['Drama'] } },
    '/api/v1/items': (route) => {
      const q = new URL(route.request().url()).searchParams;
      if (q.get('genre')) return listed(route, home.drama);
      if (q.get('rating_min') === '7') return listed(route, home.hero);
      if (q.get('rating_min') === '8') return listed(route, home.top);
      return listed(route, q.get('type') === 'series' ? home.shows : home.recent);
    },
  };
  return { home, answers };
}

/** Down to the row whose cards are called as `name` is, then along it. */
async function walkTo(page: Page, name: string): Promise<void> {
  const [, kind, n] = /^(.*) (\d+)$/.exec(name)!;
  const there = new RegExp(`^${kind} (\\d+)$`);
  // The card is drawn and the screen has given its first focus: an arrow sent
  // before that goes to the rail.
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await expect.poll(() => focused(page)).not.toBe('');
  for (let i = 0; i < 12 && !there.test(await focused(page)); i++) {
    await press(page, 'down');
    await still(page);
  }
  for (let i = 0; i < 12; i++) {
    const at = there.exec(await focused(page));
    if (!at || at[1] === n) break;
    await press(page, Number(at[1]) < Number(n) ? 'right' : 'left');
    await still(page);
  }
  await expectFocused(page, name);
}

/** OK on the card that has the focus: its title's page. */
async function openCard(page: Page, id: string, name: string): Promise<void> {
  await press(page, 'ok');
  await expect(page).toHaveURL(new RegExp(`/detail/${id}$`));
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

/** The focus is on the card called `name`, and its row is on the screen: the
 *  card's top and its title. (The card that has the focus grows past its row
 *  by a few pixels, so at the screen's edge not all of it need be.) */
async function onCard(page: Page, name: string): Promise<void> {
  await expectFocused(page, name);
  await still(page);
  const card = page.locator('[data-focused="true"]');
  await expect.poll(() => inView(card.getByRole('heading', { name, exact: true }))).toBe(true);
  expect((await card.boundingBox())!.y).toBeGreaterThanOrEqual(0);
}

async function start(context: BrowserContext, page: Page, baseURL: string, answers: Answers, path: string): Promise<void> {
  await serve(context, page, baseURL, answers);
  await page.goto(path);
}

for (const name of ['Show 3', 'Top 4', 'Drama 6']) {
  test(`home: back from the title of "${name}" is back on its card`, async ({ context, page, baseURL }) => {
    const { home, answers } = library();
    await start(context, page, baseURL!, { ...answers, ...pages(home.shows) }, '/');
    await expectFocused(page, 'Play');
    await walkTo(page, name);
    await openCard(page, name.toLowerCase().replace(' ', '-'), name);
    await back(page);
    await expect(page).toHaveURL(/\/$/);
    await onCard(page, name);
  });
}

test('home: a card gone meanwhile hands the focus to the one at its place', async ({ context, page, baseURL }) => {
  const { home, answers } = library();
  await start(context, page, baseURL!, answers, '/');
  await expectFocused(page, 'Play');
  await walkTo(page, 'Top 4');
  await openCard(page, 'top-4', 'Top 4');
  home.top.splice(3, 1);
  await back(page);
  await onCard(page, 'Top 5');
});

test('home: a row gone meanwhile leaves the focus on the banner', async ({ context, page, baseURL }) => {
  const { home, answers } = library();
  await start(context, page, baseURL!, answers, '/');
  await expectFocused(page, 'Play');
  await walkTo(page, 'Top 4');
  await openCard(page, 'top-4', 'Top 4');
  home.top.length = 0;
  await back(page);
  await expectFocused(page, 'Play');
});

test('home: the card has the focus again where the rows come only with the network', async ({ context, page, baseURL }) => {
  const { answers } = library();
  const net = await launch(context, page, baseURL!, { answers, path: '/' }, false, { stopped: false });
  await expectFocused(page, 'Play');
  await walkTo(page, 'Top 4');
  await openCard(page, 'top-4', 'Top 4');
  await net.set(true);
  await back(page);
  await expect(page.getByText('Couldn’t load the library')).toBeVisible();
  await net.set(false);
  await onCard(page, 'Top 4');
});

test('home: opened from the banner, back is on the banner, which stays as it is', async ({ context, page, baseURL }) => {
  const { answers } = library();
  await launch(context, page, baseURL!, { answers, path: '/' }, false);
  await expectFocused(page, 'Play');
  await press(page, 'right');
  await expectFocused(page, 'More Info');
  await openCard(page, 'hero-2', 'Hero 2');
  await back(page);
  await expectFocused(page, 'More Info');
  // The banner turns every 12 s, but not under one of its buttons.
  const shown = page.getByRole('heading', { level: 1 });
  await expect(shown).toHaveText('Hero 2');
  await page.clock.runFor(13_000);
  await expectFocused(page, 'More Info');
  await expect(shown).toHaveText('Hero 2');
});

const pressed = (page: Page, chip: string) => expect(page.locator('[aria-pressed="true"]', { hasText: chip })).toBeVisible();

/** A grid of `all`, sorted by "Newest", with the focus on a card `past` or
 *  further, and its title opened. */
async function fromGrid(context: BrowserContext, page: Page, baseURL: string, answers: Answers, past: number): Promise<string> {
  await start(context, page, baseURL, answers, '/browse/movie');
  await expectFocused(page, 'Film 1');
  await press(page, 'up');
  await expectFocused(page, /Recommended|Newest|A–Z/);
  for (let i = 0; i < 3 && (await focused(page)) !== 'Newest'; i++) {
    await press(page, (await focused(page)) === 'Recommended' ? 'right' : 'left');
    await still(page);
  }
  await press(page, 'ok');
  await pressed(page, 'Newest');
  await expect(page.getByText('Film 1', { exact: true })).toBeVisible();
  const at = async () => Number(/^Film (\d+)$/.exec(await focused(page))?.[1] ?? 0);
  for (let i = 0; i < 20 && (await at()) < past; i++) {
    await press(page, 'down');
    await still(page);
  }
  expect(await at()).toBeGreaterThanOrEqual(past);
  const name = await focused(page);
  await openCard(page, name.toLowerCase().replace(' ', '-'), name);
  return name;
}

/** The movies, 150 of them; `later` answers the pages after the first. */
function movies(later?: () => Promise<void>): { all: Card[]; answers: Answers } {
  const all = cards(150, 'Film');
  return {
    all,
    answers: {
      ...pages(all),
      '/api/v1/items': async (route) => {
        if (new URL(route.request().url()).searchParams.get('offset')) await later?.();
        return listed(route, all);
      },
    },
  };
}

for (const [where, past] of [['in the first rows', 12], ['past the first page', 70]] as const) {
  test(`movies: back to a card ${where}, with the sort as it was left`, async ({ context, page, baseURL }) => {
    const name = await fromGrid(context, page, baseURL!, movies().answers, past);
    await back(page);
    await onCard(page, name);
    await pressed(page, 'Newest');
  });
}

test('movies: the focus moved while the card\'s page is loaded again stays where it was moved', async ({ context, page, baseURL }) => {
  let held: Promise<void> | undefined;
  let release = () => {};
  const { answers } = movies(() => held ?? Promise.resolve());
  const name = await fromGrid(context, page, baseURL!, answers, 70);
  held = new Promise((done) => (release = done));
  await back(page);
  // The last card there is stands in for it.
  await expectFocused(page, 'Film 60');
  await press(page, 'left');
  await expectFocused(page, 'Film 59');
  release();
  await expect(page.getByText(name, { exact: true })).toBeAttached();
  await still(page);
  await expectFocused(page, 'Film 59');
});

test('series: a card gone meanwhile hands the focus to the one at its place', async ({ context, page, baseURL }) => {
  const all = cards(30, 'Show', 'series');
  await start(context, page, baseURL!, { ...pages(all), '/api/v1/items': (route) => listed(route, all) }, '/browse/series');
  await expectFocused(page, 'Show 1');
  await press(page, 'right');
  await press(page, 'right');
  await expectFocused(page, 'Show 3');
  await openCard(page, 'show-3', 'Show 3');
  all.splice(2, 1);
  await back(page);
  await onCard(page, 'Show 4');
});

/** The watchlist and a list "Later", six films in each. */
function lists() {
  const first = cards(6, 'First');
  const later = cards(6, 'Later');
  const of = (id: string, name: string, items: Card[]): Answer => ({
    body: { id, name, isDefault: id === 'default', items: items.map((item) => item.id) },
  });
  const answers: Answers = {
    ...pages([...first, ...later]),
    '/api/v1/me/watchlists': {
      body: {
        lists: [
          { id: 'default', name: 'Watchlist', isDefault: true, itemCount: 6 },
          { id: 'later', name: 'Later list', itemCount: 6 },
        ],
      },
    },
    '/api/v1/me/watchlists/default': () => of('default', 'Watchlist', first),
    '/api/v1/me/watchlists/later': () => of('later', 'Later list', later),
  };
  return { later, answers };
}

test('watchlist: back from a title is back on its card', async ({ context, page, baseURL }) => {
  await start(context, page, baseURL!, lists().answers, '/watchlist');
  await walkTo(page, 'Later 3');
  await openCard(page, 'later-3', 'Later 3');
  await back(page);
  await onCard(page, 'Later 3');
});

test('watchlist: a card gone meanwhile hands the focus to the one at its place', async ({ context, page, baseURL }) => {
  const { later, answers } = lists();
  await start(context, page, baseURL!, answers, '/watchlist');
  await walkTo(page, 'Later 3');
  await openCard(page, 'later-3', 'Later 3');
  later.splice(2, 1);
  await back(page);
  await onCard(page, 'Later 4');
});

test('watchlist: back from a title opened in a list is back in that list, on its card', async ({ context, page, baseURL }) => {
  await start(context, page, baseURL!, lists().answers, '/watchlist');
  // The second list's name, and OK on it: the list opened.
  await walkTo(page, 'Later 1');
  await press(page, 'up');
  await press(page, 'ok');
  await expectFocused(page, 'Back');
  await walkTo(page, 'Later 4');
  await openCard(page, 'later-4', 'Later 4');
  await back(page);
  await onCard(page, 'Later 4');
  await expect(page.getByRole('heading', { name: 'Later list', level: 1 })).toBeVisible();
  // BACK again closes the list, as before.
  await back(page);
  await expect(page.getByRole('heading', { name: 'watchlist', level: 1 })).toBeVisible();
});

test('watchlist, movies and shows apart: back is on the card of its row', async ({ context, page, baseURL }) => {
  const films = cards(5, 'Film');
  const shows = cards(5, 'Show', 'series');
  const of = (items: Card[]): Answer => ({ body: { id: 'default', name: 'Watchlist', isDefault: true, items: items.map((item) => item.id) } });
  await page.addInitScript(() => localStorage.setItem('chino.watchlistByKind.viewer', 'true'));
  await start(
    context,
    page,
    baseURL!,
    {
      ...pages([...films, ...shows]),
      '/api/config': { body: { features: { watchlist_kinds: true } } },
      '/api/v1/me/settings': { body: { watchlist_by_kind: true } },
      '/api/v1/me/watchlists': { body: { lists: [{ id: 'default', name: 'Watchlist', isDefault: true, itemCount: 10 }] } },
      '/api/v1/me/watchlists/default?kind=movie': of(films),
      '/api/v1/me/watchlists/default?kind=series': of(shows),
    },
    '/watchlist',
  );
  await walkTo(page, 'Show 3');
  await openCard(page, 'show-3', 'Show 3');
  await back(page);
  await onCard(page, 'Show 3');
});
