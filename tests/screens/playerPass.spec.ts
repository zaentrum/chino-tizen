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
import { expectFocused, focused, press } from '../fixtures/remote';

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
  /** What the master answers to a token the server takes. */
  master: { status: number };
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
  const master = { status: 200 };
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
    [MASTER]: byToken(() => ({ status: master.status, raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' })),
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

test('a sign-in the server does not renew ends in the sentence for it', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 600_000);
  s.bearerRunsOut(false);
  s.refused.add('stream-1');
  await fail(page);
  await expect(page.getByText(REFUSED_SIGN_IN)).toBeVisible();
  await expect(page.getByText('Try again')).toBeVisible();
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
