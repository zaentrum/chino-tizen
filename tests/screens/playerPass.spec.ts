// A play whose pass - the stream token in its links - the server refuses (401)
// gets a new one and goes on from its place, as the viewer had set it. Once per
// refusal: a new pass refused as well ends in the sentence for a sign-in the
// server does not take, not in another try. A failure that is no refusal asks
// for no new pass. AVPlay says no status, so the app asks for the stream's
// master itself to learn one. The page is a TV with a stand-in for AVPlay
// (tests/fixtures/avplay.ts) that the test tells what the stream does; the
// page's clock is stopped. The last tests run the browser's player (hls.js),
// which the stand-in does not take the place of.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import { back, expectFocused, focused, openInApp, press } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film');
const ITEM = '/api/v1/items/demo-sintel';
const MASTER = `${ITEM}/play/master.m3u8`;
const MINT = '/api/v1/me/stream-token';
const REFUSED_SIGN_IN = "The server didn't accept your sign-in.";

/** The stream token a request's address carries. */
const tokenOf = (path: string): string => new URL(path, 'http://test').searchParams.get('stream') ?? '';

interface Server {
  answers: Answers;
  /** The stream tokens the server refuses from now on. */
  refused: Set<string>;
  /** How many stream tokens were asked for and given. */
  minted: () => number;
  /** What the master answers to a token the server takes; with `held` it
   *  answers when that does. */
  master: { status: number; held?: Promise<Answer>; heldAsks: number };
  /** From now on the server refuses the bearer the app signed in with: its
   *  clock says it has run out, the TV's does not. `renews` says whether the
   *  sign-in service gives a new one. */
  bearerRunsOut(renews: boolean): void;
}

/** A title with a saved position of 100 s, two subtitles, a ladder of two
 *  qualities and scrub previews; its stream tokens are stream-1, stream-2, … */
function server(): Server {
  let minted = 0;
  let bearer: string | null = null;
  let renews = true;
  const refused = new Set<string>();
  const master: Server['master'] = { status: 200, heldAsks: 0 };
  const signedIn = (route: Route): boolean => !bearer || route.request().headers().authorization === `Bearer ${bearer}`;
  const behindSignIn =
    (answer: Answer) =>
    (route: Route): Answer =>
      signedIn(route) ? answer : { status: 401 };
  const byToken =
    (answer: () => Answer) =>
    (route: Route): Answer =>
      refused.has(tokenOf(route.request().url())) ? { status: 401 } : answer();

  const answers: Answers = {
    ...film?.answers,
    [MINT]: (route) => (signedIn(route) ? { body: { stream_token: `stream-${++minted}` } } : { status: 401 }),
    '/api/issuer/token': () =>
      renews
        ? { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } }
        : { status: 400, body: { error: 'invalid_grant' } },
    [ITEM]: (route) => {
      const found = film!.answers[ITEM];
      return signedIn(route) && typeof found !== 'function' ? found : { status: 401 };
    },
    [`${ITEM}/progress`]: behindSignIn({ body: { position_sec: 100 } }),
    [`${ITEM}/subtitles`]: behindSignIn({
      body: {
        subtitles: [
          { id: 'sub-en', lang: 'en', label: 'English', format: 'webvtt' },
          { id: 'sub-de', lang: 'de', label: 'Deutsch', format: 'webvtt' },
        ],
      },
    }),
    [`${ITEM}/play/info`]: behindSignIn({
      body: {
        duration_ms: 888000,
        mode: 'packaged',
        default_quality: 'auto',
        qualities: [
          { name: 'auto', label: 'Auto' },
          { name: '1080p', label: '1080p' },
        ],
        audio_tracks: [],
        subtitle_tracks: [],
      },
    }),
    [MASTER]: (route) => {
      if (master.held) {
        master.heldAsks += 1;
        return master.held;
      }
      if (refused.has(tokenOf(route.request().url()))) return { status: 401 };
      return { status: master.status, raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' };
    },
    [`${ITEM}/play/trickplay/thumbnails.vtt`]: byToken(() => ({
      raw: Buffer.from('WEBVTT\n\n00:00:00.000 --> 01:00:00.000\nsprite-1.jpg#xywh=0,0,160,90\n'),
      contentType: 'text/vtt',
    })),
  };
  return {
    answers,
    refused,
    master,
    minted: () => minted,
    bearerRunsOut(canRenew) {
      bearer = 'token-new';
      renews = canRenew;
    },
  };
}

/** The player on the title, on a TV, playing to `ms`. */
async function playing(context: BrowserContext, page: Page, baseURL: string, s: Server, ms: number, path = '/player/demo-sintel') {
  await installAvplay(page);
  const net = await launch(context, page, baseURL, { answers: s.answers, path }, false);
  await opened(page, 1);
  await stream(page, ms);
  await expectFocused(page, 'Pause');
  return net;
}

const opened = (page: Page, n: number): Promise<void> =>
  expect.poll(async () => (await avplayLog(page)).opened.length).toBe(n);

/** The stream is ready, says it is where it was sent to, and plays to `ms`. */
const stream = (page: Page, ms: number): Promise<void> =>
  page.evaluate((to) => {
    const avplay = window.__avplay!;
    avplay.ready();
    // The page's clock stands: until the stream says its seek landed, the
    // player takes the playhead to be on the way there.
    const sent = avplay.log.seeks[avplay.log.seeks.length - 1];
    if (sent != null) avplay.time(sent);
    avplay.time(to);
  }, ms);

const fail = (page: Page): Promise<void> => page.evaluate(() => window.__avplay!.fail());

async function lastOpened(page: Page): Promise<string> {
  const all = (await avplayLog(page)).opened;
  return all[all.length - 1];
}

async function lastSeek(page: Page): Promise<number> {
  const all = (await avplayLog(page)).seeks;
  return all[all.length - 1];
}

async function focusControl(page: Page, label: string): Promise<void> {
  for (let i = 0; i < 12 && (await focused(page)) !== label; i++) await press(page, 'right');
  await expectFocused(page, label);
}

async function pick(page: Page, button: string, row: string | RegExp): Promise<void> {
  const is = async (): Promise<boolean> => {
    const at = await focused(page);
    return typeof row === 'string' ? at === row : row.test(at);
  };
  await focusControl(page, button);
  await press(page, 'ok');
  for (let i = 0; i < 6 && !(await is()); i++) await press(page, 'down');
  await expectFocused(page, row);
  await press(page, 'ok');
}

test('a refused stream token gets a new one and the play goes on from its place, with the audio, subtitles and quality the viewer chose', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await playing(context, page, baseURL!, s, 200_000);
  await pick(page, 'Audio track', /^German/);
  await pick(page, 'Subtitles', 'German');
  await pick(page, 'Quality', '1080p');
  await opened(page, 2);
  await stream(page, 210_000);
  const asked = net.seen.length;

  s.refused.add('stream-1');
  await fail(page);
  await opened(page, 3);
  expect(tokenOf(await lastOpened(page))).toBe('stream-2');
  expect(await lastOpened(page)).toContain('q=1080p');
  expect(await lastSeek(page)).toBe(210_000);
  expect(s.minted()).toBe(2);
  await stream(page, 211_000);
  await expectFocused(page, 'Pause');
  await expect(page.getByText('Playback failed')).toHaveCount(0);
  await expect(page.getByText("couldn't play this title")).toHaveCount(0);

  // The scrub previews and the subtitles are asked for with the new token.
  const paths = (): string[] => net.seen.slice(asked).map((r) => r.path);
  await expect.poll(() => paths().filter((p) => p.includes('/play/trickplay/thumbnails.vtt'))).toEqual([`${ITEM}/play/trickplay/thumbnails.vtt?stream=stream-2`]);
  await expect.poll(() => paths().filter((p) => p.includes('/play/subs/'))).toEqual(['/api/v1/play/subs/sub-de.vtt?stream=stream-2']);
  await expect(page.locator('[style*="sprite-1.jpg"]')).toHaveAttribute('style', /stream=stream-2/);

  // The audio the viewer picked goes on the new stream, the subtitle is the one checked.
  await expect.poll(async () => (await avplayLog(page)).selected.filter(([type, i]) => type === 'AUDIO' && i === 2).length).toBeGreaterThan(1);
  await focusControl(page, 'Subtitles');
  await press(page, 'ok');
  await expect(page.locator('[data-focusable]', { hasText: 'German' }).locator('svg')).toHaveCount(1);
});

test('a quality picked with a token that is refused plays at that quality with a new one', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 300_000);
  s.refused.add('stream-1');
  await pick(page, 'Quality', '1080p');
  await opened(page, 2);
  expect(tokenOf(await lastOpened(page))).toBe('stream-1');
  await fail(page);
  await opened(page, 3);
  expect(tokenOf(await lastOpened(page))).toBe('stream-2');
  expect(await lastOpened(page)).toContain('q=1080p');
  expect(await lastSeek(page)).toBe(300_000);
});

test('a new token refused as well ends in the sentence for the sign-in, and no third is asked for by itself', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 300_000);
  s.refused.add('stream-1').add('stream-2');
  await fail(page);
  await opened(page, 2);
  await fail(page);
  await expect(page.getByText(REFUSED_SIGN_IN)).toBeVisible();
  await expect(page.getByText("couldn't play this title")).toBeVisible();
  await expect(page.getByText('Try again')).toBeVisible();
  await page.waitForTimeout(500);
  expect(s.minted()).toBe(2);
  expect((await avplayLog(page)).opened).toHaveLength(2);

  // Try again is the viewer's: a new token, and the play goes on from its place.
  await press(page, 'right');
  await expectFocused(page, 'Try again');
  await press(page, 'ok');
  await opened(page, 3);
  expect(tokenOf(await lastOpened(page))).toBe('stream-3');
  expect(await lastSeek(page)).toBe(300_000);
});

test('a token refused again much later is renewed again', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 200_000);
  s.refused.add('stream-1');
  await fail(page);
  await opened(page, 2);
  await stream(page, 201_000);
  await expectFocused(page, 'Pause');

  await page.clock.fastForward('11:00');
  await stream(page, 400_000);
  s.refused.add('stream-2');
  await fail(page);
  await opened(page, 3);
  expect(tokenOf(await lastOpened(page))).toBe('stream-3');
  expect(await lastSeek(page)).toBe(400_000);
});

test('a paused play whose token is refused stays paused at its place', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 500_000);
  await press(page, 'ok');
  await expectFocused(page, 'Play');
  s.refused.add('stream-1');
  await fail(page);
  await opened(page, 2);
  await stream(page, 500_000);
  await expectFocused(page, 'Play');
  expect(await page.evaluate(() => (window as unknown as { webapis: { avplay: { getState(): string } } }).webapis.avplay.getState())).toBe('PAUSED');
});

test("a sign-in service that gives no answer is a server that can't be reached, not a sign-in refused", async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 600_000);
  await page.route('**/api/issuer/token', (route) => route.fulfill({ status: 503 }));
  s.bearerRunsOut(true);
  s.refused.add('stream-1');
  await fail(page);
  await expect(page.getByText("Can't reach the server.")).toBeVisible();
  await expect(page.getByText('Try again')).toBeVisible();
  await expect(page.getByText(REFUSED_SIGN_IN)).toHaveCount(0);
});

test('a bearer the server holds run out while the TV does not is renewed, and the play goes on', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await playing(context, page, baseURL!, s, 600_000);
  s.bearerRunsOut(true);
  s.refused.add('stream-1');
  await fail(page);
  await opened(page, 2);
  expect(tokenOf(await lastOpened(page))).toBe('stream-2');
  expect(await lastSeek(page)).toBe(600_000);
  expect(net.seen.filter((r) => r.path === '/api/issuer/token')).toHaveLength(1);
});

test('3.C20: a sign-in the sign-in service has ended leaves the film for the sign-in, and nothing plays again', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 600_000);
  s.bearerRunsOut(false);
  s.refused.add('stream-1');
  await fail(page);
  await expect(page.getByRole('heading', { name: /^sign in to / })).toBeVisible();
  expect(s.minted()).toBe(1);
  expect((await avplayLog(page)).opened).toHaveLength(1);
});

test('a play that fails with its token still taken asks for no new one and offers Try again', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 300_000);
  await fail(page);
  await expect(page.getByText('Playback failed. This title could not be played.')).toBeVisible();
  await expect(page.getByText('Try again')).toBeVisible();
  expect(s.minted()).toBe(1);
  await press(page, 'right');
  await expectFocused(page, 'Try again');
  await press(page, 'ok');
  await opened(page, 2);
  expect(await lastSeek(page)).toBe(300_000);
});

for (const status of [403, 404, 410]) {
  test(`a stream answered ${status} asks for no new token and offers no Try again`, async ({ context, page, baseURL }) => {
    const s = server();
    await playing(context, page, baseURL!, s, 300_000);
    s.master.status = status;
    await fail(page);
    await expect(page.getByText('Playback failed. This title could not be played.')).toBeVisible();
    await expect(page.getByText('Try again')).toHaveCount(0);
    expect(s.minted()).toBe(1);
    expect((await avplayLog(page)).opened).toHaveLength(1);
  });
}

test('a play that fails with the network lost is the network, not the token, and goes on when it is back', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await playing(context, page, baseURL!, s, 300_000);
  await net.set(true);
  await fail(page);
  await expect(page.getByText('not connected')).toHaveCount(1);
  await expect(page.getByText(REFUSED_SIGN_IN)).toHaveCount(0);
  expect(s.minted()).toBe(1);
  await net.set(false);
  await opened(page, 2);
  expect(await lastSeek(page)).toBe(300_000);
});

test('a trailer whose master is refused before it plays gets a new token', async ({ context, page, baseURL }) => {
  const s = server();
  const found = film!.answers[ITEM] as Answer;
  s.answers[ITEM] = {
    body: {
      ...(found.body as object),
      extras: [{ id: 'x1', kind: 'trailer', title: 'Trailer', local: true, play_path: '/api/v1/play/extras/x1/master.m3u8' }],
    },
  };
  s.answers['/api/v1/play/extras/x1/master.m3u8'] = (route) =>
    tokenOf(route.request().url()) === 'stream-1' ? { status: 401 } : { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' };
  await installAvplay(page);
  await launch(context, page, baseURL!, { answers: s.answers, path: '/trailer/demo-sintel/x1' }, false);
  await opened(page, 1);
  expect(tokenOf(await lastOpened(page))).toBe('stream-2');
  expect(s.minted()).toBe(2);
});

/** An answer that comes when `release` is called with it. */
function later(): { answer: Promise<Answer>; release: (answer: Answer) => void } {
  let release: (answer: Answer) => void = () => undefined;
  const answer = new Promise<Answer>((resolve) => {
    release = resolve;
  });
  return { answer, release };
}

/** From now on the title's master is held until `release` is called. */
function holdMaster(s: Server): { asked: () => number; release: (answer: Answer) => void } {
  const { answer, release } = later();
  s.master.held = answer;
  return { asked: () => s.master.heldAsks, release };
}

const avplayState = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as { webapis: { avplay: { getState(): string } } }).webapis.avplay.getState());

test('a pause and a seek made while the stream is checked are kept by the play that goes on', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 500_000);
  const master = holdMaster(s);
  await fail(page);
  await expect.poll(master.asked).toBe(1);
  await press(page, 'ok');
  await expectFocused(page, 'Play');
  await press(page, 'left');
  await expectFocused(page, 'Rewind 10 seconds');
  await press(page, 'ok');
  master.release({ status: 401 });
  await opened(page, 2);
  await stream(page, 490_000);
  expect(await lastSeek(page)).toBe(490_000);
  expect(await avplayState(page)).toBe('PAUSED');
});

/** The saved position cannot be read the first time it is asked for, or can be throughout. */
function unreadableAtFirst(s: Server, unreadable: boolean): void {
  let asks = 0;
  s.answers[`${ITEM}/progress`] = (route) => {
    if (route.request().method() !== 'GET') return { status: 204 };
    asks += 1;
    return unreadable && asks === 1 ? { status: 500 } : { body: { position_sec: 100 } };
  };
}

type Net = Awaited<ReturnType<typeof launch>>;

const WAYS_IN: [string, (page: Page, s: Server, net: Net) => Promise<void>][] = [
  [
    'Try again',
    async (page) => {
      await fail(page);
      await expect(page.getByText('Try again')).toBeVisible();
      await press(page, 'right');
      await expectFocused(page, 'Try again');
      await press(page, 'ok');
    },
  ],
  [
    'a new token',
    async (page, s) => {
      s.refused.add('stream-1');
      await fail(page);
    },
  ],
  [
    "the network's return",
    async (page, _s, net) => {
      await page.evaluate(() => window.__avplay!.buffering());
      await net.set(true);
      await page.clock.runFor(7000);
      await expect(page.getByText('Try again')).toBeVisible();
      await net.set(false);
    },
  ],
];

for (const [way, goOn] of WAYS_IN) {
  for (const unreadable of [true, false]) {
    test(`a play that goes on by ${way}, its saved position ${unreadable ? 'not read at first, writes none' : 'read, writes its own'}`, async ({ context, page, baseURL }) => {
      const s = server();
      unreadableAtFirst(s, unreadable);
      const net = await playing(context, page, baseURL!, s, 9_000);
      const writes = (): number => net.seen.filter((r) => r.method === 'POST' && r.path.startsWith(`${ITEM}/progress`)).length;
      await goOn(page, s, net);
      await opened(page, 2);
      await stream(page, 12_000);
      await expectFocused(page, 'Pause');
      const before = writes();
      await page.clock.runFor(11_000);
      if (unreadable) {
        await page.waitForTimeout(300);
        expect(writes()).toBe(0);
      } else {
        await expect.poll(writes).toBeGreaterThan(before);
      }
    });
  }
}

test('a master that does not answer the check holds the error back for seconds, not half a minute', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 300_000);
  const master = holdMaster(s);
  await fail(page);
  await expect.poll(master.asked).toBe(1);
  await page.clock.runFor(6000);
  await expect(page.getByText('Playback failed. This title could not be played.')).toBeVisible();
  await expect(page.getByText('Try again')).toBeVisible();
});

test('an error after the title ended does not start it again', async ({ context, page, baseURL }) => {
  const s = server();
  const found = film!.answers[ITEM] as Answer;
  s.answers[ITEM] = { body: { ...(found.body as object), type: 'episode', parent_id: 'series-1' } };
  // The next episode is still being asked for.
  s.answers['/api/v1/series/series-1/next-episode'] = () => new Promise<never>(() => undefined);
  const net = await playing(context, page, baseURL!, s, 880_000);
  s.refused.add('stream-1');
  await page.evaluate(() => window.__avplay!.end());
  await expect.poll(() => net.seen.filter((r) => r.path.includes('/next-episode')).length).toBe(1);
  await fail(page);
  await page.waitForTimeout(500);
  expect(s.minted()).toBe(1);
  expect((await avplayLog(page)).opened).toHaveLength(1);
});

for (const [way, goOn] of WAYS_IN.slice(1)) {
  test(`a cancelled auto-skip stays cancelled in the play that goes on by ${way}`, async ({ context, page, baseURL }) => {
    const s = server();
    s.answers[`${ITEM}/segments`] = { body: { segments: [{ kind: 'intro', start_ms: 40_000, end_ms: 200_000 }] } };
    const net = await playing(context, page, baseURL!, s, 100_000);
    await expect(page.getByText('Press any key to cancel')).toBeVisible();
    await press(page, 'up');
    await expect(page.getByText('Press any key to cancel')).toHaveCount(0);
    await goOn(page, s, net);
    await opened(page, 2);
    await stream(page, 101_000);
    await expect(page.getByText('Skip Intro')).toBeVisible();
    await page.clock.runFor(8000);
    await expect(page.getByText('Press any key to cancel')).toHaveCount(0);
    expect(await lastSeek(page)).toBe(100_000);
  });
}

test('leaving while the master is asked about a failed stream starts nothing', async ({ context, page, baseURL }) => {
  const s = server();
  await installAvplay(page);
  // From Settings, which asks for no stream token of its own.
  await launch(context, page, baseURL!, { answers: s.answers, path: '/settings' }, false);
  await openInApp(page, '/player/demo-sintel');
  await opened(page, 1);
  await stream(page, 300_000);
  await expectFocused(page, 'Pause');
  const master = holdMaster(s);
  await fail(page);
  await expect.poll(master.asked).toBe(1);
  await back(page);
  await expect(page.getByRole('heading', { name: 'Sintel' })).toHaveCount(0);
  master.release({ status: 401 });
  await page.waitForTimeout(500);
  expect(s.minted()).toBe(1);
  expect((await avplayLog(page)).opened).toHaveLength(1);
});

const EXTRA_MASTER = '/api/v1/play/extras/x1/master.m3u8';

/** The title with a trailer of its own. */
function withTrailer(s: Server): void {
  const found = film!.answers[ITEM] as Answer;
  s.answers[ITEM] = {
    body: {
      ...(found.body as object),
      extras: [{ id: 'x1', kind: 'trailer', title: 'Trailer', local: true, play_path: EXTRA_MASTER }],
    },
  };
}

test('leaving while a trailer\'s master is asked before it plays starts nothing', async ({ context, page, baseURL }) => {
  const s = server();
  withTrailer(s);
  const { answer, release } = later();
  let asks = 0;
  s.answers[EXTRA_MASTER] = () => {
    asks += 1;
    return answer;
  };
  await installAvplay(page);
  await launch(context, page, baseURL!, { answers: s.answers, path: '/settings' }, false);
  await openInApp(page, '/trailer/demo-sintel/x1');
  await expect.poll(() => asks).toBe(1);
  await back(page);
  await expect(page.getByText('Preparing the trailer…')).toHaveCount(0);
  release({ status: 401 });
  await page.waitForTimeout(500);
  expect(s.minted()).toBe(1);
  expect((await avplayLog(page)).opened).toHaveLength(0);
});

test('a trailer answered 403 before it plays offers no Try again', async ({ context, page, baseURL }) => {
  const s = server();
  withTrailer(s);
  s.answers[EXTRA_MASTER] = { status: 403 };
  await installAvplay(page);
  await launch(context, page, baseURL!, { answers: s.answers, path: '/trailer/demo-sintel/x1' }, false);
  await expect(page.getByText("Couldn't play the trailer")).toBeVisible();
  await expect(page.getByText('This trailer could not be played.')).toBeVisible();
  await expect(page.getByText('Try again')).toHaveCount(0);
});

test('a trailer that fails and is answered 403 offers no Try again', async ({ context, page, baseURL }) => {
  const s = server();
  withTrailer(s);
  let status = 200;
  s.answers[EXTRA_MASTER] = () => ({ status, raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' });
  await installAvplay(page);
  await launch(context, page, baseURL!, { answers: s.answers, path: '/trailer/demo-sintel/x1' }, false);
  await opened(page, 1);
  status = 403;
  await fail(page);
  await expect(page.getByText("Couldn't play the trailer")).toBeVisible();
  await expect(page.getByText('Try again')).toHaveCount(0);
});

/** The browser's player on a master that names one variant; the variant is
 *  refused, and the token it came with is refused from then on. */
function browserServer(masterToo: boolean): Server {
  const s = server();
  s.answers[MASTER] = (route) => {
    const token = tokenOf(route.request().url());
    if (masterToo || s.refused.has(token)) return { status: 401 };
    return {
      raw: Buffer.from(`#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nv.m3u8?stream=${token}\n`),
      contentType: 'application/vnd.apple.mpegurl',
    };
  };
  s.answers[`${ITEM}/play/v.m3u8`] = (route) => {
    s.refused.add(tokenOf(route.request().url()));
    return { status: 401 };
  };
  return s;
}

for (const [what, masterToo] of [
  ['its playlist', false],
  ['its master', true],
] as const) {
  test(`in the browser, a token refused on ${what} is renewed once, and then the sentence for the sign-in`, async ({ context, page, baseURL }) => {
    const s = browserServer(masterToo);
    const seen = await serve(context, page, baseURL!, s.answers);
    await page.goto('/player/demo-sintel');
    await expect(page.getByText(REFUSED_SIGN_IN)).toBeVisible();
    await page.waitForTimeout(1000);
    expect(s.minted()).toBe(2);
    const masters = seen.filter((r) => r.path.startsWith(MASTER)).map((r) => tokenOf(r.path));
    expect([...new Set(masters)]).toEqual(['stream-1', 'stream-2']);
  });
}
