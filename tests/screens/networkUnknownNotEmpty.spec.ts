// A screen whose load failed never says it is empty: it says it could not
// load, while the load that repeats it runs or hangs it is loading, and only a
// load that answered with nothing says "empty". For home, the live switching
// screen (Zap) and the watchlist.
import { expect, test, type Page } from '@playwright/test';
import { launch } from '../fixtures/network';
import { SCREENS, type Screen } from '../fixtures/screens';

const named = (name: string): Screen => {
  const found = SCREENS.find((s) => s.name === name);
  if (!found) throw new Error(`no screen called ${name}`);
  return found;
};

const TOKEN = { '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } } };

interface Case {
  name: string;
  path: string;
  /** What the screen says when its load failed. */
  failed: string;
  /** What it says while the load that repeats it runs or hangs. */
  loading: string;
  /** What it says when the server answered with nothing. */
  empty: string | RegExp;
}

const CASES: Case[] = [
  {
    name: 'home',
    path: '/',
    failed: 'Couldn’t load the library',
    loading: 'Loading library…',
    empty: 'Your library is empty. Add titles on your server to see them here.',
  },
  {
    name: 'zap',
    path: '/zap',
    failed: 'Couldn’t load Zap',
    loading: 'Tuning in…',
    empty: 'Nothing left to zap. Come back later.',
  },
  {
    name: 'the watchlist',
    path: '/watchlist',
    failed: "couldn't load your watchlists",
    loading: 'Loading your lists…',
    empty: 'nothing in your Watchlist yet',
  },
];

/** Every line a screen can say about its data: only the one that is true is there. */
async function onlyThe(page: Page, c: Case, which: 'failed' | 'loading' | 'empty'): Promise<void> {
  const says = (what: string | RegExp) => page.getByText(what);
  const lines: [string, string | RegExp][] = [
    ['failed', c.failed],
    ['loading', c.loading],
    ['empty', c.empty],
  ];
  for (const [key, what] of lines) {
    if (key === which) await expect(says(what).first()).toBeVisible();
    else await expect(says(what)).toHaveCount(0);
  }
}

for (const c of CASES) {
  const screen = (): Screen => ({ ...named(c.name), answers: { ...TOKEN } });

  test(`${c.name}: a load that failed says it could not load, not that it is empty`, async ({ context, page, baseURL }) => {
    await launch(context, page, baseURL!, screen(), true);
    await onlyThe(page, c, 'failed');
  });

  test(`${c.name}: while the load that repeats a failed one hangs it is loading, not empty`, async ({ context, page, baseURL }) => {
    const net = await launch(context, page, baseURL!, screen(), true);
    await onlyThe(page, c, 'failed');
    // The network is back, and the server answers nothing.
    net.hold(true);
    await net.set(false);
    await onlyThe(page, c, 'loading');
  });

  test(`${c.name}: an answer with nothing in it says it is empty`, async ({ context, page, baseURL }) => {
    await launch(context, page, baseURL!, screen(), false);
    await onlyThe(page, c, 'empty');
  });
}
