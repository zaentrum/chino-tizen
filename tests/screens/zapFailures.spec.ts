// Zap with a channel that does not play (change 10.C18, sections 10.5 and 17
// of the specification). One that fails is skipped, at most six in a row. One
// whose stream token the server refuses (401) gets a new one, once, and plays
// without the viewer leaving Zap; where that one is refused too, the screen
// says so and offers to try again. With the network lost nothing is skipped.
// The page is a TV with a stand-in for AVPlay (tests/fixtures/avplay.ts),
// which says no status, so the app asks for the channel's master to learn
// one; the page's clock is stopped. The last tests run the browser's player
// (hls.js).
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { films } from '../fixtures/library';
import { launch } from '../fixtures/network';
import { asChromium56InPlace, drawn } from '../fixtures/oldEngine';
import { back, expectFocused, inView, openInApp, press, stopClock } from '../fixtures/remote';
import { settled } from '../fixtures/screens';

const MINT = '/api/v1/me/stream-token';
const ISSUER = '/api/issuer/token';
const COULDNT_LOAD = "couldn't load the movies and shows";
const REFUSED_SIGN_IN = "The server didn't accept your sign-in.";
/** A dot of a picture. */
const DOT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkqPgPAAGfAZ0bWnGvAAAAAElFTkSuQmCC', 'base64');

/** The stream token a request's address carries; '' for none. */
const tokenOf = (path: string): string => new URL(path, 'http://test').searchParams.get('stream') ?? '';
/** The title a master's address is of. */
const titleOf = (path: string): string => /\/items\/([^/]+)\/play\/master/.exec(path)![1];

interface Server {
  answers: Answers;
  /** The stream tokens the server refuses from now on. */
  refused: Set<string>;
  /** How many stream tokens were asked for and given. */
  minted: () => number;
  /** What a master answers to a token the server takes; 200 where not set. */
  master: { status: number; held?: Promise<Answer>; heldAsks: number };
  /** What the token's route answers instead of a token. */
  mint: { status: number | null; held?: Promise<Answer>; heldAsks: number };
  /** From now on the server refuses the bearer the app signed in with.
   *  `renews` says whether the sign-in service gives a new one. */
  bearerRunsOut(renews: boolean): void;
}

/** `count` films of ten minutes, each with a picture; stream tokens are
 *  stream-1, stream-2, … */
function server(count = 12): Server {
  let minted = 0;
  let bearer: string | null = null;
  let renews = true;
  const refused = new Set<string>();
  const master: Server['master'] = { status: 200, heldAsks: 0 };
  const mint: Server['mint'] = { status: null, heldAsks: 0 };
  const signedIn = (route: Route): boolean => !bearer || route.request().headers().authorization === `Bearer ${bearer}`;
  const items = films(count).map((f) => ({ ...f, duration_ms: 600_000, poster_url: `/api/v1/items/${f.id}/poster` }));

  const answers: Answers = {
    '/api/v1/items': { body: { items } },
    [MINT]: (route) => {
      if (mint.held) {
        mint.heldAsks += 1;
        return mint.held;
      }
      if (!signedIn(route)) return { status: 401 };
      if (mint.status) return { status: mint.status };
      return { body: { stream_token: `stream-${++minted}` } };
    },
    [ISSUER]: () =>
      renews
        ? { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } }
        : { status: 400, body: { error: 'invalid_grant' } },
  };
  for (const item of items) {
    answers[`/api/v1/items/${item.id}/play/master.m3u8`] = (route) => {
      if (master.held) {
        master.heldAsks += 1;
        return master.held;
      }
      if (refused.has(tokenOf(route.request().url()))) return { status: 401 };
      return { status: master.status, raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' };
    };
    answers[item.poster_url] = (route) =>
      refused.has(tokenOf(route.request().url())) ? { status: 401 } : { raw: DOT, contentType: 'image/png' };
  }
  return {
    answers,
    refused,
    master,
    mint,
    minted: () => minted,
    bearerRunsOut(canRenew) {
      bearer = 'token-new';
      renews = canRenew;
    },
  };
}

/** An answer that comes when `release` is called with it. */
function later(): { answer: Promise<Answer>; release: (answer: Answer) => void } {
  let release: (answer: Answer) => void = () => undefined;
  const answer = new Promise<Answer>((resolve) => {
    release = resolve;
  });
  return { answer, release };
}

/** Zap opened from the notices, so that BACK has where to go; its first
 *  channel opened. */
async function zap(context: BrowserContext, page: Page, baseURL: string, s: Server) {
  await installAvplay(page);
  const net = await launch(context, page, baseURL, { answers: s.answers, path: '/notices' }, false);
  await expect(page.getByText('notifications').first()).toBeVisible();
  await openInApp(page, '/zap');
  return net;
}

const opened = (page: Page, n: number): Promise<void> =>
  expect.poll(async () => (await avplayLog(page)).opened.length).toBe(n);

const lastOpened = async (page: Page): Promise<string> => (await avplayLog(page)).opened.slice(-1)[0];
const lastSeek = async (page: Page): Promise<number> => (await avplayLog(page)).seeks.slice(-1)[0];

/** The channel is ready and plays at `ms` (its scene's second where not given). */
const plays = (page: Page, ms?: number): Promise<void> =>
  page.evaluate((to) => {
    const avplay = window.__avplay!;
    avplay.ready();
    const sent = avplay.log.seeks[avplay.log.seeks.length - 1];
    avplay.time(to ?? sent ?? 0);
  }, ms);

const fail = (page: Page): Promise<void> => page.evaluate(() => window.__avplay!.fail());
const buffers = (page: Page): Promise<void> => page.evaluate(() => window.__avplay!.buffering());

/** The title of the channel on screen. */
const channel = (page: Page): Promise<string> => page.locator('h1').innerText();

/** Real time for what would follow to follow: nothing is to. */
const nothingMore = (page: Page): Promise<void> => page.waitForTimeout(400);

/** The page is still Zap. */
const onZap = (page: Page): boolean => new URL(page.url()).pathname === '/zap';

/** How often the app asked for a master. */
const masters = (seen: { path: string }[]): string[] => seen.map((r) => r.path).filter((p) => p.includes('/play/master.m3u8'));

test('10.C18: a refused stream token gets a new one, and the same channel plays on from where it stood', async ({ context, page, baseURL }) => {
  const s = server();
  // Refused from the start: the channel's picture does not come either.
  s.refused.add('stream-1');
  await zap(context, page, baseURL!, s);
  await opened(page, 1);
  const first = await lastOpened(page);
  expect(tokenOf(first)).toBe('stream-1');
  await plays(page);
  await plays(page, 320_000);
  const title = await channel(page);
  await expect(page.locator(`img[src*="stream=stream-1"]`)).toBeHidden();

  await fail(page);
  await opened(page, 2);
  const second = await lastOpened(page);
  expect(tokenOf(second)).toBe('stream-2');
  expect(titleOf(second)).toBe(titleOf(first));
  expect(await lastSeek(page)).toBe(320_000);
  expect(await channel(page)).toBe(title);
  expect(onZap(page)).toBe(true);
  expect(s.minted()).toBe(2);
  await expect(page.getByText(COULDNT_LOAD)).toHaveCount(0);

  // The channel's picture is asked with the new token, and shows.
  await expect(page.locator(`img[src*="stream=stream-2"]`)).toBeVisible();
  await plays(page);
  await expect(page.getByText('TUNING…')).toHaveCount(0);

  // The next channel goes with the new token too.
  await press(page, 'down');
  await opened(page, 3);
  expect(tokenOf(await lastOpened(page))).toBe('stream-2');
  await nothingMore(page);
  expect(s.minted()).toBe(2);
});

test('10.C18: a new token refused too is said, with try again: no token is asked for by itself', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page);
  s.refused.add('stream-1').add('stream-2').add('stream-3');
  await fail(page);
  await opened(page, 2);
  await fail(page);

  await expect(page.getByText(COULDNT_LOAD)).toBeVisible();
  await expect(page.getByText(REFUSED_SIGN_IN)).toBeVisible();
  await expectFocused(page, 'try again');
  expect(await inView(page.getByRole('button', { name: 'try again' }))).toBe(true);
  // The channel's keys do nothing under the words, and nothing goes on by itself.
  await press(page, 'down', 'up', 'left', 'right');
  await page.clock.runFor(60_000);
  await net.set(true);
  await net.set(false);
  await nothingMore(page);
  await expectFocused(page, 'try again');
  expect(s.minted()).toBe(2);
  await opened(page, 2);

  // Try again is the viewer's: one more token, refused too, and the words again.
  await press(page, 'ok');
  await opened(page, 3);
  expect(tokenOf(await lastOpened(page))).toBe('stream-3');
  await fail(page);
  await expect(page.getByText(REFUSED_SIGN_IN)).toBeVisible();
  await nothingMore(page);
  expect(s.minted()).toBe(3);
  await opened(page, 3);

  // Once the server takes it, the channel plays.
  await press(page, 'ok');
  await opened(page, 4);
  expect(tokenOf(await lastOpened(page))).toBe('stream-4');
  await plays(page);
  await expect(page.getByText(COULDNT_LOAD)).toHaveCount(0);
  expect(onZap(page)).toBe(true);
});

test('10.C18: BACK leaves Zap from the words of a refused token', async ({ context, page, baseURL }) => {
  const s = server();
  await zap(context, page, baseURL!, s);
  await opened(page, 1);
  s.refused.add('stream-1').add('stream-2');
  await fail(page);
  await opened(page, 2);
  await fail(page);
  await expectFocused(page, 'try again');
  await back(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe('/notices');
});

test('10.C18: a sign-in the server holds run out is renewed once, and the channel plays', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page);
  s.bearerRunsOut(true);
  s.refused.add('stream-1');
  await fail(page);
  await opened(page, 2);
  expect(tokenOf(await lastOpened(page))).toBe('stream-2');
  expect(net.seen.filter((r) => r.path === ISSUER)).toHaveLength(1);
  await expect(page.getByText(COULDNT_LOAD)).toHaveCount(0);
});

test('10.C18: a sign-in the server does not renew is said, and asked once', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page);
  s.bearerRunsOut(false);
  s.refused.add('stream-1');
  await fail(page);
  await expect(page.getByText(REFUSED_SIGN_IN)).toBeVisible();
  await expectFocused(page, 'try again');
  await page.clock.runFor(60_000);
  await nothingMore(page);
  expect(s.minted()).toBe(1);
  await opened(page, 1);
  expect(net.seen.filter((r) => r.path === MINT)).toHaveLength(2);
});

test("10.C18: a token the server fails to give is the server's problem, asked again as the network is back", async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page, 300_000);
  s.mint.status = 503;
  s.refused.add('stream-1');
  await fail(page);
  await expect(page.getByText('The server ran into a problem.')).toBeVisible();
  await expectFocused(page, 'try again');
  await page.clock.runFor(60_000);
  await nothingMore(page);
  await opened(page, 1);

  s.mint.status = null;
  await net.set(true);
  await net.set(false);
  await opened(page, 2);
  expect(tokenOf(await lastOpened(page))).toBe('stream-2');
  expect(await lastSeek(page)).toBe(300_000);
  await expect(page.getByText(COULDNT_LOAD)).toHaveCount(0);
});

test('10.C18: with no token at the start no address goes out without one, and try again asks', async ({ context, page, baseURL }) => {
  const s = server();
  s.mint.status = 500;
  const net = await zap(context, page, baseURL!, s);
  await expect(page.getByText('The server ran into a problem.')).toBeVisible();
  await expectFocused(page, 'try again');
  await nothingMore(page);
  await opened(page, 0);
  expect(masters(net.seen)).toEqual([]);

  s.mint.status = null;
  await press(page, 'ok');
  await opened(page, 1);
  expect(tokenOf(await lastOpened(page))).toBe('stream-1');
});

test('10.C18: a channel that does not play is skipped, six in a row and no more', async ({ context, page, baseURL }) => {
  const s = server();
  await zap(context, page, baseURL!, s);
  await opened(page, 1);
  s.master.status = 404;
  const titles = [await channel(page)];
  for (let n = 2; n <= 7; n++) {
    await fail(page);
    await opened(page, n);
    titles.push(await channel(page));
  }
  expect(new Set(titles).size).toBe(7);
  await fail(page);
  await nothingMore(page);
  await opened(page, 7);
  expect(await channel(page)).toBe(titles[6]);
  expect(s.minted()).toBe(1);
  expect(onZap(page)).toBe(true);
  await expect(page.getByText(COULDNT_LOAD)).toHaveCount(0);

  // The person moves on: the next channel, and back to the one before.
  await press(page, 'up');
  await expect(page.getByText('OK Watch from here')).toBeVisible();
  await press(page, 'down');
  await opened(page, 8);
  await fail(page);
  await nothingMore(page);
  await opened(page, 8);
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 428 })));
  await opened(page, 9);
  expect(await channel(page)).toBe(titles[6]);

  // A channel that plays ends the row: the next that fails is skipped again.
  await plays(page);
  await press(page, 'down');
  await opened(page, 10);
  await fail(page);
  await opened(page, 11);

  await back(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe('/notices');
});

test('10.C18: a mute holds through a skipped channel', async ({ context, page, baseURL }) => {
  await page.addInitScript(() => {
    const said: boolean[] = [];
    Object.assign(window, { __mutes: said, tizen: { tvaudiocontrol: { setMute: (m: boolean) => said.push(m) } } });
  });
  const mutes = () => page.evaluate(() => (window as unknown as { __mutes: boolean[] }).__mutes);
  const s = server();
  await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await press(page, 'left');
  await expect.poll(async () => (await mutes()).slice(-1)[0]).toBe(true);
  s.master.status = 404;
  await fail(page);
  await opened(page, 2);
  expect((await mutes()).slice(-1)[0]).toBe(true);

  // Muted while a new token is on its way: the channel it starts stays muted.
  await press(page, 'left');
  await expect.poll(async () => (await mutes()).slice(-1)[0]).toBe(false);
  s.master.status = 200;
  const token = later();
  s.mint.held = token.answer;
  s.refused.add('stream-1');
  await fail(page);
  await expect.poll(() => s.mint.heldAsks).toBe(1);
  await press(page, 'left');
  await expect.poll(async () => (await mutes()).slice(-1)[0]).toBe(true);
  token.release({ body: { stream_token: 'stream-9' } });
  await opened(page, 3);
  expect((await mutes()).slice(-1)[0]).toBe(true);
});

test('10.C18: with the network lost nothing is skipped, and the channel is loaded again as it is back', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page, 300_000);
  const first = titleOf(await lastOpened(page));
  const asked = masters(net.seen).length;
  await net.set(true);
  await fail(page);
  await expect(page.locator('[data-network-notice]')).toBeVisible();
  await page.clock.runFor(60_000);
  await nothingMore(page);
  await opened(page, 1);
  expect(masters(net.seen)).toHaveLength(asked);
  expect(s.minted()).toBe(1);

  await net.set(false);
  await opened(page, 2);
  expect(titleOf(await lastOpened(page))).toBe(first);
  expect(await lastSeek(page)).toBe(300_000);
  expect(s.minted()).toBe(1);
});

test('10.C18: a channel turned to while the network is lost waits for it too', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page);
  await net.set(true);
  await press(page, 'down');
  await opened(page, 2);
  const second = titleOf(await lastOpened(page));
  await fail(page);
  await nothingMore(page);
  await opened(page, 2);
  await net.set(false);
  await opened(page, 3);
  expect(titleOf(await lastOpened(page))).toBe(second);
});

test('10.C18: a network lost while the channel is checked skips nothing', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page);
  const check = later();
  s.master.held = check.answer;
  await fail(page);
  await expect.poll(() => s.master.heldAsks).toBe(1);
  await net.set(true);
  check.release({ status: 404 });
  await nothingMore(page);
  await opened(page, 1);
});

test('10.C18: a channel waiting for data when the network is back is loaded again, one that plays is left alone', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page, 300_000);
  await net.set(true);
  await net.set(false);
  await nothingMore(page);
  await opened(page, 1);

  await plays(page, 310_000);
  await net.set(true);
  await buffers(page);
  await net.set(false);
  await opened(page, 2);
  expect(await lastSeek(page)).toBe(310_000);
});

test('10.C18: the answer for a channel already left changes nothing', async ({ context, page, baseURL }) => {
  const s = server();
  await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page);
  const check = later();
  s.master.held = check.answer;
  await fail(page);
  await expect.poll(() => s.master.heldAsks).toBe(1);
  await press(page, 'down');
  await opened(page, 2);
  check.release({ status: 404 });
  await nothingMore(page);
  await opened(page, 2);
  expect(s.minted()).toBe(1);
});

test('10.C18: a channel turned while the token is on its way waits for it: the refused one is not sent again', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page);
  const token = later();
  s.mint.held = token.answer;
  s.refused.add('stream-1');
  await fail(page);
  await expect.poll(() => s.mint.heldAsks).toBe(1);
  const asked = masters(net.seen).length;
  await press(page, 'down');
  await nothingMore(page);
  await opened(page, 1);
  expect(masters(net.seen)).toHaveLength(asked);
  const title = await channel(page);
  token.release({ body: { stream_token: 'stream-9' } });
  await opened(page, 2);
  expect(tokenOf(await lastOpened(page))).toBe('stream-9');
  expect(await channel(page)).toBe(title);
  expect(s.mint.heldAsks).toBe(1);
});

test('10.C18: nothing is asked for a Zap that was left while its sign-in was renewed', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page);
  const renewal = later();
  // The sign-in service answers when the test says, not as the server does.
  await page.route('**/api/issuer/token', async (route) => {
    const answer = await renewal.answer;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(answer.body) });
  });
  s.bearerRunsOut(true);
  s.refused.add('stream-1');
  await fail(page);
  await expect.poll(() => net.seen.filter((r) => r.path === MINT).length).toBe(2);
  await nothingMore(page);
  await back(page);
  await expect.poll(() => new URL(page.url()).pathname).toBe('/notices');
  renewal.release({ body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } });
  await nothingMore(page);
  expect(net.seen.filter((r) => r.path === MINT)).toHaveLength(2);
});

test('10.C18: no address and no token reaches the console, a report or what is kept', async ({ context, page, baseURL }) => {
  const said: string[] = [];
  page.on('console', (m) => said.push(m.text()));
  page.on('pageerror', (e) => said.push(`pageerror ${e.message}`));
  const s = server();
  const net = await zap(context, page, baseURL!, s);
  await opened(page, 1);
  await plays(page);
  s.refused.add('stream-1').add('stream-2');
  await fail(page);
  await opened(page, 2);
  await fail(page);
  await expectFocused(page, 'try again');
  // Nothing of them in the words on the screen either.
  expect(await page.locator('body').innerText()).not.toMatch(/stream-\d|\/api\/|https?:/);
  s.refused.clear();
  await press(page, 'ok');
  await opened(page, 3);
  s.master.status = 404;
  await fail(page);
  await opened(page, 4);
  await nothingMore(page);

  expect(said.filter((line) => /stream-\d|\/api\/|master\.m3u8|pageerror/.test(line))).toEqual([]);
  expect(net.seen.filter((r) => r.path.startsWith('/api/v1/feedback'))).toEqual([]);
  const kept = await page.evaluate(() => Object.keys(localStorage).map((k) => localStorage.getItem(k)).join('\n'));
  expect(kept).not.toMatch(/stream-\d|master\.m3u8/);
});

test('10.C18: 2018: the words of a refused token look the same without what Chromium 56 doesn\'t know', async ({ context, page, baseURL }) => {
  const s = server();
  await zap(context, page, baseURL!, s);
  await opened(page, 1);
  s.refused.add('stream-1').add('stream-2');
  await fail(page);
  await opened(page, 2);
  await fail(page);
  await expectFocused(page, 'try again');
  await page.clock.runFor(1000);
  await settled(page);
  const before = await drawn(page);
  expect(await asChromium56InPlace(page), 'the stylesheets were read').toBeGreaterThan(0);
  await settled(page);
  expect(await drawn(page)).toEqual(before);
});

/** Zap in the browser's player (hls.js), which the stand-in for AVPlay does
 *  not take the place of. */
async function browserZap(context: BrowserContext, page: Page, baseURL: string, s: Server) {
  await stopClock(page);
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  const seen = await serve(context, page, baseURL, s.answers);
  await page.goto('/zap');
  return seen;
}

test("10.C18: the browser's player: a master refused gets a new token for the same channel", async ({ context, page, baseURL }) => {
  const s = server();
  s.refused.add('stream-1');
  const seen = await browserZap(context, page, baseURL!, s);
  const renewed = (): string[] => masters(seen).filter((p) => tokenOf(p) === 'stream-2');
  await expect.poll(() => renewed().length).toBeGreaterThan(0);
  // The new token goes first to the channel whose old one was refused. (What
  // the server answers here is no playable master, so the channel is skipped
  // after it.)
  expect(titleOf(renewed()[0])).toBe(titleOf(masters(seen)[0]));
  expect(s.minted()).toBe(2);
});

test("10.C18: the browser's player: a channel whose master is gone is skipped, six in a row and no more", async ({ context, page, baseURL }) => {
  const s = server();
  s.master.status = 404;
  const seen = await browserZap(context, page, baseURL!, s);
  const channels = (): number => new Set(masters(seen).map(titleOf)).size;
  // hls.js tries a master again after pauses: the clock moves on for them.
  await expect
    .poll(async () => {
      await page.clock.runFor(5_000);
      return channels();
    }, { timeout: 20_000 })
    .toBe(7);
  for (let i = 0; i < 5; i++) await page.clock.runFor(5_000);
  await nothingMore(page);
  expect(channels()).toBe(7);
  expect(s.minted()).toBe(1);
});
