// A screen that did not get its data asks again, once, when the network comes
// back - for everything it asks for as it opens - and leaves what it has
// alone. The page's network is what a browser reports, and the fake server
// answers nothing while it is lost (tests/fixtures/network.ts).
import { expect, test, type Page } from '@playwright/test';
import { asked, launch } from '../fixtures/network';
import { SCREENS, settled, type Screen } from '../fixtures/screens';
import { expectFocused, focused, press, type } from '../fixtures/remote';

const screenNamed = (name: string): Screen => {
  const found = SCREENS.find((s) => s.name === name);
  if (!found) throw new Error(`no screen called ${name}`);
  return found;
};

const TOKEN = '/api/v1/me/stream-token';
const WITH_TOKEN = { [TOKEN]: { body: { stream_token: 'stream-1' } } };

/** How often the app asked for `path` by any method (the stream token is a POST). */
const times = (seen: { method: string; path: string }[], path: string): number =>
  seen.filter((s) => s.path.split('?')[0] === path).length;

/** A screen with the stream token answered. */
const withToken = (screen: Screen): Screen => ({ ...screen, answers: { ...screen.answers, ...WITH_TOKEN } });

/** Whether a picture of the page carries the stream token. */
async function picturesHaveToken(page: Page): Promise<boolean> {
  const srcs = await page.locator('img').evaluateAll((els) => els.map((e) => (e as HTMLImageElement).src));
  return srcs.length > 0 && srcs.some((u) => u.includes('stream-1'));
}

interface Reloading {
  name: string;
  screen: Screen;
  /** What the screen asks for as it opens, and how often it asks once the network is back. */
  asks: string[];
  pictures?: boolean;
}

const home = screenNamed('home');
const RELOADING: Reloading[] = [
  { name: 'home', screen: screenNamed('home'), asks: ['/api/v1/me/continue-watching', '/api/v1/genres', TOKEN], pictures: true },
  {
    name: 'a title',
    screen: screenNamed('a film'),
    asks: ['/api/v1/items/demo-sintel', '/api/v1/items/demo-sintel/similar', '/api/v1/me/watchlists', TOKEN],
  },
  { name: 'browse', screen: screenNamed('movies'), asks: ['/api/v1/items', '/api/v1/genres', TOKEN], pictures: true },
  { name: 'a person', screen: screenNamed('a person'), asks: ['/api/v1/people/director-1', TOKEN], pictures: true },
  {
    name: 'the watchlist',
    screen: screenNamed('the watchlist'),
    asks: ['/api/v1/me/watchlists', '/api/v1/me/watchlists/default', TOKEN],
    pictures: true,
  },
  { name: 'the live switching screen', screen: screenNamed('zap'), asks: ['/api/v1/me/watched'] },
  {
    name: 'search',
    screen: {
      ...home,
      path: '/search?q=f',
      drawn: async (page) => {
        await expect(page.getByText('6 results for “f”')).toBeAttached();
      },
    },
    asks: ['/api/v1/search', TOKEN],
    pictures: true,
  },
  { name: 'notices', screen: screenNamed('notices'), asks: ['/api/v1/notices'] },
];

for (const { name, screen, asks, pictures } of RELOADING) {
  test(`${name}: opened without network, the network comes back, the data shows and was asked for once`, async ({ context, page, baseURL }) => {
    const net = await launch(context, page, baseURL!, withToken(screen), true);
    await expect(page.locator('[data-network-notice]')).toBeVisible();
    for (const path of asks) expect(times(net.seen, path), `${path} asked while lost`).toBe(0);

    await net.set(false);
    await screen.drawn(page);
    await page.waitForTimeout(500);
    for (const path of asks) expect(times(net.seen, path), `${path} asked after the return`).toBe(1);
    if (pictures) await expect.poll(() => picturesHaveToken(page)).toBe(true);
  });

  test(`${name}: a request that never answers while the network is lost does not leave it loading for ever`, async ({ context, page, baseURL }) => {
    const net = await launch(context, page, baseURL!, withToken(screen), true, { hang: true });
    await expect(page.locator('[data-network-notice]')).toBeVisible();
    // Nothing of it came, and nothing failed either.
    for (const path of asks) expect(times(net.seen, path), `${path} asked while lost`).toBe(0);

    await net.set(false);
    await screen.drawn(page);
    await page.waitForTimeout(500);
    for (const path of asks) expect(times(net.seen, path), `${path} asked after the return`).toBe(1);
  });
}

test('search: the words typed while the network is lost are searched again when it is back', async ({ context, page, baseURL }) => {
  const screen = withToken(screenNamed('home'));
  const net = await launch(context, page, baseURL!, { ...screen, path: '/search' }, true);
  await expectFocused(page, 'Search movies, shows…');
  await press(page, 'ok');
  await expectFocused(page, '1');
  await type(page, 'f');
  await page.clock.runFor(1000);
  await expect(page.getByText('Search failed')).toBeVisible();
  expect(asked(net.seen, '/api/v1/search')).toBe(0);

  await net.set(false);
  await expect(page.getByText('6 results for “f”')).toBeAttached();
  await page.waitForTimeout(500);
  expect(asked(net.seen, '/api/v1/search')).toBe(1);
  expect(net.seen.filter((s) => s.path.startsWith('/api/v1/search')).map((s) => new URL(s.path, 'http://x').searchParams.get('q'))).toEqual(['f']);
});

test('home: what it has is left alone when the network goes and comes back, with its focus', async ({ context, page, baseURL }) => {
  const screen = screenNamed('home');
  const net = await launch(context, page, baseURL!, withToken(screen), false);
  await screen.drawn(page);
  await settled(page);
  await press(page, 'down');
  const at = await focused(page);
  expect(at).not.toBe('');
  await net.set(true);
  await net.set(false);
  await page.waitForTimeout(500);
  expect(asked(net.seen, '/api/v1/me/continue-watching')).toBe(1);
  expect(await focused(page)).toBe(at);
});

test('the watchlist: an older load that fails late does not replace the newer, good one', async ({ context, page, baseURL }) => {
  const screen = withToken(screenNamed('the watchlist'));
  const lists = screen.answers['/api/v1/me/watchlists'];
  let calls = 0;
  const answers = {
    ...screen.answers,
    '/api/v1/me/watchlists': async () => {
      calls += 1;
      // The first load answers late, and with a failure; the one after the return answers at once.
      if (calls === 1) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
        return { status: 503, body: { error: 'down' } };
      }
      return typeof lists === 'function' ? undefined : lists;
    },
  };
  const net = await launch(context, page, baseURL!, { ...screen, answers }, false, { stopped: false });
  await expect.poll(() => calls).toBe(1);
  await net.set(true);
  await net.set(false);
  await expect(page.getByText('Show 1').first()).toBeVisible();
  // The first load fails now: the lists stay.
  await expect.poll(() => calls).toBe(2);
  await page.waitForTimeout(3500);
  await expect(page.getByText("couldn't load your watchlists")).toHaveCount(0);
  await expect(page.getByText('Show 1').first()).toBeVisible();
});

test('the watchlist by kind: a row that did not come loads again once when the network is back', async ({ context, page, baseURL }) => {
  const asks: string[] = [];
  let down = true;
  const film = { id: 'film-1', type: 'movie', title: 'Film 1', year: 2001 };
  const show = { id: 'show-1', type: 'series', title: 'Show 1', year: 2011 };
  const net = await launch(
    context,
    page,
    baseURL!,
    {
      path: '/watchlist',
      answers: {
        ...WITH_TOKEN,
        '/api/config': { body: { features: { watchlist_kinds: true } } },
        '/api/v1/me/settings': { body: { watchlist_by_kind: true } },
        '/api/v1/me/watchlists': { body: { lists: [{ id: 'default', name: 'Watchlist', isDefault: true, itemCount: 2 }] } },
        '/api/v1/me/watchlists/default': (route) => {
          const kind = new URL(route.request().url()).searchParams.get('kind');
          asks.push(kind ?? 'all');
          if (kind === 'series' && down) return { status: 503, body: { error: 'down' } };
          const items = kind === 'movie' ? [film.id] : kind === 'series' ? [show.id] : [film.id, show.id];
          return { body: { id: 'default', name: 'Watchlist', isDefault: true, items } };
        },
        '/api/v1/items/film-1': { body: film },
        '/api/v1/items/show-1': { body: show },
      },
    },
    false,
    { stopped: false },
  );
  const of = (kind: string): number => asks.filter((k) => k === kind).length;
  const shows = page.getByText(/^shows( · \d+)?$/);
  // The choice is known once the server's answer is read: both rows are drawn, the shows' without a count.
  await expect(page.getByText("couldn't load this list", { exact: true })).toHaveCount(1);
  await expect(shows).toHaveText('shows');
  await expect(page.getByText('movies · 1', { exact: true })).toBeVisible();
  const before = of('series');

  down = false;
  await net.set(true);
  await net.set(false);
  await expect(shows).toHaveText('shows · 1');
  expect(of('series')).toBe(before + 1);

  // Both rows are there: another return asks for nothing.
  await net.set(true);
  await net.set(false);
  await page.waitForTimeout(500);
  expect(of('series')).toBe(before + 1);
});

test('a title: "+" on a title opened without network does not make a list, it adds to the one the viewer has', async ({ context, page, baseURL }) => {
  const screen = withToken(screenNamed('a film'));
  const net = await launch(context, page, baseURL!, screen, true);
  await expect(page.locator('[data-network-notice]')).toBeVisible();
  await net.set(false);
  await screen.drawn(page);
  await settled(page);
  await focusAction(page, 'Add to watchlist');
  await press(page, 'ok');
  await expect.poll(() => net.seen.some((s) => s.method === 'PUT')).toBe(true);
  expect(net.seen.filter((s) => s.method === 'POST' && s.path === '/api/v1/me/watchlists')).toEqual([]);
  expect(net.seen.filter((s) => s.method === 'PUT').map((s) => s.path)).toEqual(['/api/v1/me/watchlists/default/items/demo-sintel']);
});

test('a title: "+" writes nothing while the viewer\'s lists are not known', async ({ context, page, baseURL }) => {
  const base = withToken(screenNamed('a film'));
  // The lists never come: the server fails them.
  const screen = { ...base, answers: { ...base.answers, '/api/v1/me/watchlists': { status: 503, body: { error: 'down' } } } };
  const net = await launch(context, page, baseURL!, screen, false);
  await screen.drawn(page);
  await settled(page);
  await focusAction(page, 'Add to watchlist');
  await press(page, 'ok');
  await page.waitForTimeout(500);
  expect(net.seen.filter((s) => ['POST', 'PUT', 'DELETE'].includes(s.method) && s.path !== TOKEN)).toEqual([]);
  // And the button did not turn into a check that was never saved.
  expect(await focused(page)).toBe('Add to watchlist');
});

/** Moves the focus along the title's actions to the one called `label`. */
async function focusAction(page: Page, label: string): Promise<void> {
  for (let i = 0; i < 8 && (await focused(page)) !== label; i++) await press(page, 'right');
  await expectFocused(page, label);
}
