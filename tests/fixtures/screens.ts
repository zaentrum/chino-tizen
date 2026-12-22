// The app's screens with something on each, for the tests that look at all of
// them at once (oldEngineScreens.spec.ts): what the fake server answers, where
// the app is opened, what shows once the screen is drawn, and what the remote
// does there first.
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { ANNA, SAM, whoHeading } from './accounts';
import { ACCOUNT, serve, type Answers, type TestAccount } from './fakeServer';
import { films, people, title } from './library';
import { expectFocused, focused, hold, press, stopClock, type } from './remote';

export interface Screen {
  name: string;
  answers: Answers;
  path: string;
  /** What the screen shows once it is drawn. */
  drawn: (page: Page) => Promise<void>;
  /** The TV without a server added, or with one and no account signed in. */
  start?: 'no server' | 'signed out';
  /** More accounts on the TV: with them the app starts on who's watching. */
  others?: TestAccount[];
}

/** Who's watching, drawn: the account used last has the focus. */
const whoIsWatching = async (page: Page): Promise<void> => {
  await expect(whoHeading(page)).toBeVisible();
  await expectFocused(page, ACCOUNT.name);
};

const named = (role: string, name: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ person_id: `${name.toLowerCase()}-${i + 1}`, name: `${name} ${i + 1}`, role }));

/** Titles with what a card shows: a year and a rating. */
const rated = (n: number, name = 'Film') => films(n, name).map((f, i) => ({ ...f, rating: 6 + (i % 4) / 2 }));

const SINTEL = {
  id: 'demo-sintel',
  type: 'movie',
  title: 'Sintel',
  year: 2010,
  rating: 7.5,
  duration_ms: 888000,
  tagline: 'A lonely young woman looks for her dragon.',
  description: 'A young woman searches for the baby dragon she once nursed back to health.',
  genres: ['Animation', 'Fantasy'],
  cast: [...named('actor', 'Actor', 6), ...named('director', 'Director', 1), ...named('writer', 'Writer', 5), ...named('producer', 'Producer', 2), ...named('composer', 'Composer', 1)],
};

const SHOW = { id: 'show-1', type: 'series', title: 'Show 1', year: 2015, rating: 8, description: 'Made-up episodes of a made-up show.', genres: ['Drama'] };
const EPISODES = {
  body: {
    series_id: SHOW.id,
    seasons: [1, 2].map((season) => ({
      season,
      episodes: Array.from({ length: 4 }, (_, i) => ({
        id: `show-1-s${season}e${i + 1}`,
        type: 'episode',
        title: `Episode ${i + 1}`,
        season_number: season,
        episode_number: i + 1,
        parent_id: SHOW.id,
        duration_ms: 1500000,
        description: 'What happens in this one.',
      })),
    })),
    count: 8,
  },
};

const NOW = Date.parse('2026-12-12T18:11:08Z');
const NOTICES = {
  body: {
    available: true,
    unread: 1,
    notices: [
      { id: 'n1', addon: 'sample', addonTitle: 'Sample', addonIcon: 'bell', title: 'A title you asked for is here', body: 'Film 1 can be watched now.', link: '', itemId: 'film-1', createdAt: new Date(NOW - 3600_000).toISOString(), readAt: null },
      { id: 'n2', addon: 'sample', addonTitle: 'Sample', addonIcon: 'bell', title: 'Maintenance tonight', body: 'The server restarts at midnight.', link: '', itemId: '', createdAt: new Date(NOW - 3 * 86400_000).toISOString(), readAt: new Date(NOW - 86400_000).toISOString() },
    ],
  },
};

const LIBRARY: Answers = {
  '/api/v1/items': { body: { items: rated(8), total: 8, limit: 20, offset: 0 } },
  '/api/v1/genres': { body: { genres: ['Animation', 'Drama', 'Fantasy'] } },
  '/api/v1/me/continue-watching': {
    body: { items: [{ ...EPISODES.body.seasons[0].episodes[1], series_title: SHOW.title, progress_ms: 600000 }] },
  },
  '/api/v1/me/watchlists': {
    body: {
      lists: [
        { id: 'default', name: 'Watchlist', isDefault: true, itemCount: 2 },
        { id: 'later', name: 'Later', itemCount: 0 },
      ],
    },
  },
  '/api/v1/me/watchlists/default': { body: { id: 'default', name: 'Watchlist', isDefault: true, items: ['demo-sintel', 'show-1'] } },
  '/api/v1/me/watchlists/later': { body: { id: 'later', name: 'Later', items: [] } },
  '/api/v1/notices': NOTICES,
  '/api/v1/search': { body: { items: rated(6), people: people(3) } },
  ...title(SINTEL, { similar: rated(4) }),
  ...title(SHOW, { similar: rated(3), episodes: EPISODES }),
  '/api/v1/people/director-1': {
    body: {
      id: 'director-1',
      name: 'Director 1',
      birth_date: '1970-01-01',
      birthplace: 'Somewhere',
      known_for_department: 'Directing',
      biography: 'Made-up films, made up for the tests.',
      items: rated(6).map((f) => ({ ...f, roles: ['director'] })),
    },
  },
};

/** From a key of the keyboard's letters to done, under them, and OK on it. */
async function done(page: Page): Promise<void> {
  const under = /^(space|delete|done)$/;
  for (let i = 0; i < 6 && !under.test(await focused(page)); i++) await press(page, 'down');
  for (let i = 0; i < 3 && (await focused(page)) !== 'done'; i++) await press(page, 'right');
  await expectFocused(page, 'done');
  await press(page, 'ok');
  await expect(page.locator('[data-focus-layer]')).toHaveCount(0);
}

const sees = (text: string | RegExp) => async (page: Page) => {
  await expect(page.getByText(text).first()).toBeVisible();
};

export const SCREENS: Screen[] = [
  { name: 'home', answers: LIBRARY, path: '/', drawn: sees('Film 1') },
  { name: 'movies', answers: LIBRARY, path: '/browse/movie', drawn: sees('Film 8') },
  {
    name: 'a film',
    answers: LIBRARY,
    path: '/detail/demo-sintel',
    drawn: async (page) => {
      await expectFocused(page, 'Play');
      await expect(page.getByText('Composer 1')).toBeVisible();
    },
  },
  {
    name: 'a series',
    answers: LIBRARY,
    path: '/detail/show-1',
    drawn: async (page) => {
      await expect(page.getByText('Episode 4').first()).toBeVisible();
    },
  },
  { name: 'a person', answers: LIBRARY, path: '/person/director-1', drawn: sees('Made-up films, made up for the tests.') },
  {
    name: 'search, its keyboard',
    answers: LIBRARY,
    path: '/search',
    drawn: async (page) => {
      await expectFocused(page, 'Search movies, shows…');
      await press(page, 'ok');
      await expectFocused(page, '1');
      await type(page, 'f');
      // Search asks once the typing has paused: the clock moves on for it.
      await page.clock.runFor(1000);
      await expect(page.getByText('6 results for “f”')).toBeAttached();
    },
  },
  {
    name: 'search, what it found',
    answers: LIBRARY,
    path: '/search',
    drawn: async (page) => {
      await expectFocused(page, 'Search movies, shows…');
      await press(page, 'ok');
      await expectFocused(page, '1');
      await type(page, 'f');
      await page.clock.runFor(1000);
      await done(page);
      await expect(page.getByText('Person 3')).toBeVisible();
      // Done hands the focus to the first title found (9.C16: titles stand before the people), which then
      // wears the focus as a title card does: the ring (outline) of the focus colour, not a border.
      await expectFocused(page, /^Film 1/);
      const ring = page.locator('[data-focused="true"]');
      await expect(ring).toHaveCSS('outline-style', 'solid');
      await expect(ring).toHaveCSS('outline-color', 'rgb(88, 166, 255)');
    },
  },
  { name: 'the watchlist', answers: LIBRARY, path: '/watchlist', drawn: sees('Show 1') },
  { name: 'notices', answers: LIBRARY, path: '/notices', drawn: sees('Maintenance tonight') },
  { name: 'settings', answers: LIBRARY, path: '/settings', drawn: sees(/sign out/i) },
  { name: 'deleting the account', answers: LIBRARY, path: '/settings/delete-account', drawn: sees(/delete/i) },
  { name: 'privacy', answers: LIBRARY, path: '/privacy', drawn: sees('Privacy policy for the chino apps') },
  { name: 'zap', answers: LIBRARY, path: '/zap', drawn: sees(/^Film \d$/) },
  { name: 'adding a server', answers: {}, path: '/', start: 'no server', drawn: sees('connect to a server') },
  {
    name: 'the sign-in code',
    answers: {
      '/api/issuer/device': {
        body: { device_code: 'device-1', user_code: 'ABCD-EFGH', verification_uri: 'https://example.org/device', expires_in: 600, interval: 5 },
      },
      '/api/issuer/token': { status: 400, body: { error: 'authorization_pending' } },
    },
    path: '/',
    start: 'signed out',
    drawn: sees('ABCD-EFGH'),
  },
  { name: "who's watching", answers: {}, path: '/', others: [ANNA, SAM], drawn: whoIsWatching },
  {
    name: 'the question before an account is removed',
    answers: {},
    path: '/',
    others: [ANNA],
    drawn: async (page) => {
      await whoIsWatching(page);
      await hold(page, 'ok', 700);
      await expectFocused(page, 'cancel');
    },
  },
  {
    name: "an account's code",
    answers: {
      '/api/v1/me': (route) => {
        const anna = route.request().headers().authorization === `Bearer ${ANNA.accessToken}`;
        return { body: { sub: anna ? ANNA.sub : ACCOUNT.sub, lock: { set: true } } };
      },
    },
    path: '/',
    others: [ANNA],
    drawn: async (page) => {
      await whoIsWatching(page);
      await press(page, 'ok');
      await expectFocused(page, '1');
    },
  },
];

/** Waits until nothing on the page moves any more: what grows or fades has
 *  ended. Asked from here, not in the page, whose clock is stopped. */
export async function settled(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((a) => a.playState === 'running' && a.effect && a.effect.getComputedTiming().endTime !== Infinity).length,
      ),
    )
    .toBe(0);
}

/** Opens `screen` on a TV with a server and one account, its clock stopped:
 *  Home's hero doesn't turn to the next title meanwhile. */
export async function open(context: BrowserContext, page: Page, baseURL: string, screen: Screen): Promise<void> {
  await stopClock(page);
  // Home's hero starts on a title drawn by lot: always the same one here.
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  await serve(context, page, baseURL, screen.answers, screen.others);
  if (screen.start) {
    // After the server's seeding, which runs first: what this TV lacks.
    await page.addInitScript((start) => {
      if (sessionStorage.getItem('test:start')) return;
      sessionStorage.setItem('test:start', '1');
      localStorage.removeItem(start === 'no server' ? 'chino.serverConfig' : 'chino.auth.accounts.v1');
    }, screen.start);
  }
  await page.goto(screen.path);
  await screen.drawn(page);
  await settled(page);
}
