// The players open a play session (spec/portal/people.md, A play session)
// before they ask for a stream, play with its pass, tell it they play, and end
// it as they are left. A server without sessions, and they play as before.
// Where the account may not play, or its stream was stopped, the player gives
// way to what says so (change 17.C16). AVPlay's addresses cannot be
// rewritten, so a new pass is a new start at the same place. The page is a TV
// with a stand-in for AVPlay (tests/fixtures/avplay.ts); its clock is stopped.
// The last test runs the browser's player (hls.js).
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import { back, expectFocused, openInApp, press } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film')!;
const zap = SCREENS.find((s) => s.name === 'zap')!;
const ITEM = '/api/v1/items/demo-sintel';
const MASTER = `${ITEM}/play/master.m3u8`;
const TRICKPLAY = `${ITEM}/play/trickplay/thumbnails.vtt`;
const SESSIONS = '/api/v1/play/sessions';
const MINT = '/api/v1/me/stream-token';

/** The pass a request's address carries. */
const passOf = (path: string): string => new URL(path, 'http://test').searchParams.get('stream') ?? '';

type Body = Record<string, unknown>;

interface Server {
  answers: Answers;
  /** What the openings and the beats said, and which sessions were ended. */
  openings: Body[];
  beats: { id: string; body: Body }[];
  ended: string[];
  /** Answered to the next openings and beats instead of the usual 201 and 204. */
  refuse: Answer[];
  beatAnswers: Answer[];
  /** What a master and the scrub previews answer to these passes. */
  dead: Map<string, Answer>;
  /** What the next DELETE answers instead of 204. */
  stopAnswer: Answer[];
}

/** A title with a saved position of 100 s, a subtitle and scrub previews, on a
 *  server with play sessions: sessions s1, s2, … with the passes pass-1,
 *  pass-2, …; its stream tokens are stream-1, … */
function server(sessions = true): Server {
  let opened = 0;
  let minted = 0;
  const s: Server = { answers: {}, openings: [], beats: [], ended: [], refuse: [], beatAnswers: [], dead: new Map(), stopAnswer: [] };
  const playlist = (): Answer => ({ raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' });
  const byPass =
    (answer: () => Answer) =>
    (route: Route): Answer =>
      s.dead.get(passOf(route.request().url())) ?? answer();

  s.answers = {
    ...film.answers,
    [MINT]: () => ({ body: { stream_token: `stream-${++minted}` } }),
    [`${ITEM}/progress`]: { body: { position_sec: 100 } },
    [`${ITEM}/subtitles`]: { body: { subtitles: [{ id: 'sub-de', lang: 'de', label: 'Deutsch', format: 'webvtt' }] } },
    [`${ITEM}/play/info`]: {
      body: { duration_ms: 888000, mode: 'packaged', default_quality: 'auto', qualities: [{ name: 'auto', label: 'Auto' }], audio_tracks: [], subtitle_tracks: [] },
    },
    [MASTER]: byPass(playlist),
    [TRICKPLAY]: byPass(() => ({
      raw: Buffer.from('WEBVTT\n\n00:00:00.000 --> 01:00:00.000\nsprite-1.jpg#xywh=0,0,160,90\n'),
      contentType: 'text/vtt',
    })),
  };
  if (!sessions) return s;
  s.answers[SESSIONS] = (route) => {
    s.openings.push(route.request().postDataJSON() as Body);
    const refusal = s.refuse.shift();
    if (refusal) return refusal;
    const n = ++opened;
    return { status: 201, body: { id: `s${n}`, stream: `pass-${n}`, expiresAt: '2026-12-13T00:00:00Z', beatSeconds: 30, maxHeight: 2160 } };
  };
  for (const id of ['s1', 's2', 's3', 's4', 'a', 'b']) {
    s.answers[`${SESSIONS}/${id}`] = () => {
      const answer = s.stopAnswer.shift();
      if (answer) return answer;
      s.ended.push(id);
      return { status: 204 };
    };
    s.answers[`${SESSIONS}/${id}/beat`] = (route) => {
      s.beats.push({ id, body: route.request().postDataJSON() as Body });
      return s.beatAnswers.shift() ?? { status: 204 };
    };
  }
  return s;
}

const endedBy = (by: string, name?: string): Answer => ({ status: 410, body: { error: 'session_ended', by, ...(name ? { name } : {}) } });

const opened = (page: Page, n: number): Promise<void> => expect.poll(async () => (await avplayLog(page)).opened.length).toBe(n);

/** The stream is ready, says it is where it was sent to, and plays to `ms`. */
const stream = (page: Page, ms: number): Promise<void> =>
  page.evaluate((to) => {
    const avplay = window.__avplay!;
    avplay.ready();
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

const avplayState = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as { webapis: { avplay: { getState(): string } } }).webapis.avplay.getState());

/** The TV hides the app (Home, another source), or shows it again. */
const visibility = (page: Page, now: 'hidden' | 'visible'): Promise<void> =>
  page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, now);

async function onTv(context: BrowserContext, page: Page, baseURL: string, s: Server, path = '/player/demo-sintel') {
  await installAvplay(page);
  return launch(context, page, baseURL, { answers: s.answers, path }, false);
}

/** The player on the title, playing to `ms`. */
async function playing(context: BrowserContext, page: Page, baseURL: string, s: Server, ms: number) {
  const net = await onTv(context, page, baseURL, s);
  await opened(page, 1);
  await stream(page, ms);
  await expectFocused(page, 'Pause');
  return net;
}

const stoppedScreen = (page: Page) => page.getByText('this stream was stopped', { exact: true });

test('the session is opened before the stream is asked for, and every address of the play carries its pass', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await playing(context, page, baseURL!, s, 200_000);
  expect(await lastOpened(page)).toContain('stream=pass-1');
  const at = (path: string) => net.seen.findIndex((r) => r.path.split('?')[0] === path);
  expect(at(SESSIONS)).toBeGreaterThanOrEqual(0);
  expect(at(SESSIONS)).toBeLessThan(at(`${ITEM}/play/info`));
  expect(passOf(net.seen[at(`${ITEM}/play/info`)].path)).toBe('pass-1');
  await expect.poll(() => net.seen.filter((r) => r.path.startsWith(TRICKPLAY)).map((r) => passOf(r.path))).toEqual(['pass-1']);
  expect(s.openings).toEqual([
    {
      kind: 'play',
      itemId: 'demo-sintel',
      extraId: null,
      device: { id: expect.stringMatching(/^[0-9a-f]{32}$/), name: 'Samsung TV', kind: 'tv' },
      client: 'chino-tizen',
    },
  ]);
  // The bearer travels in the header alone, and no stream token is asked for.
  const opening = net.seen[at(SESSIONS)];
  expect(opening.headers.authorization).toBe('Bearer token-viewer');
  expect(opening.path).toBe(SESSIONS);
  expect(net.seen.filter((r) => r.path === MINT)).toHaveLength(0);

  await focusSubtitles(page);
  await expect.poll(() => net.seen.filter((r) => r.path.includes('/play/subs/')).map((r) => passOf(r.path))).toEqual(['pass-1']);

  await page.clock.runFor(30_000);
  await expect.poll(() => s.beats.length).toBe(1);
  expect(s.beats[0]).toEqual({ id: 's1', body: { state: 'playing', positionSec: 200 } });
});

/** Picks the German subtitles. */
async function focusSubtitles(page: Page): Promise<void> {
  for (let i = 0; i < 12; i++) {
    if ((await page.locator('[data-focused="true"]').getAttribute('aria-label')) === 'Subtitles') break;
    await press(page, 'right');
  }
  await expectFocused(page, 'Subtitles');
  await press(page, 'ok');
  for (let i = 0; i < 6; i++) {
    if (/^German/.test((await page.locator('[data-focused="true"]').textContent()) ?? '')) break;
    await press(page, 'down');
  }
  await expectFocused(page, /^German/);
  await press(page, 'ok');
}

test('a server without sessions: the title plays with the stream token, and nothing more is asked', async ({ context, page, baseURL }) => {
  const s = server(false);
  const net = await playing(context, page, baseURL!, s, 200_000);
  expect(passOf(await lastOpened(page))).toBe('stream-1');
  await page.clock.runFor(300_000);
  await back(page);
  await page.waitForTimeout(300);
  expect(net.seen.filter((r) => r.path.startsWith(SESSIONS)).map((r) => `${r.method} ${r.path}`)).toEqual([`POST ${SESSIONS}`]);
});

test('BACK ends the session, once, with the bearer', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await onTv(context, page, baseURL!, s, '/settings');
  await openInApp(page, '/player/demo-sintel');
  await opened(page, 1);
  await stream(page, 200_000);
  await expectFocused(page, 'Pause');
  await back(page);
  await expect.poll(() => s.ended).toEqual(['s1']);
  await page.clock.runFor(120_000);
  const deletes = net.seen.filter((r) => r.method === 'DELETE');
  expect(deletes.map((r) => r.path)).toEqual([`${SESSIONS}/s1`]);
  expect(deletes[0].headers.authorization).toBe('Bearer token-viewer');
  expect(s.beats).toHaveLength(0);
});

test('the app hidden ends the session at once; back and playing, a new one plays on from the same place', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 200_000);
  await visibility(page, 'hidden');
  await expect.poll(() => s.ended).toEqual(['s1']);
  expect(await avplayState(page)).toBe('PAUSED');
  await page.clock.runFor(120_000);
  expect(s.beats).toHaveLength(0);
  await visibility(page, 'visible');
  await page.waitForTimeout(300);
  // Paused, it takes no place before it plays.
  expect(s.openings).toHaveLength(1);
  await press(page, 'ok');
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
  expect(await lastSeek(page)).toBe(200_000);
  await stream(page, 201_000);
  await expectFocused(page, 'Pause');
  expect(await avplayState(page)).toBe('PLAYING');
});

test('a beat that is lost is sent again, and the play goes on in its session', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 200_000);
  s.beatAnswers.push({ status: 500 });
  await page.clock.runFor(30_000);
  await expect.poll(() => s.beats.length).toBe(1);
  await page.waitForTimeout(200);
  await page.clock.runFor(5_000);
  await expect.poll(() => s.beats.length).toBe(2);
  expect(s.openings).toHaveLength(1);
  expect(s.ended).toHaveLength(0);
  expect((await avplayLog(page)).opened).toHaveLength(1);
});

test('a session that ran out is opened again without a word, and the play starts with its pass where it stood, subtitles too', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await playing(context, page, baseURL!, s, 200_000);
  await focusSubtitles(page);
  await expect.poll(() => net.seen.filter((r) => r.path.includes('/play/subs/')).length).toBe(1);
  s.beatAnswers.push(endedBy('timeout'));
  await page.clock.runFor(30_000);
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
  expect(await lastSeek(page)).toBe(200_000);
  await expect.poll(() => net.seen.filter((r) => r.path.includes('/play/subs/')).map((r) => passOf(r.path))).toEqual(['pass-1', 'pass-2']);
  await stream(page, 201_000);
  expect(await avplayState(page)).toBe('PLAYING');
  await expect(stoppedScreen(page)).toHaveCount(0);
  expect(net.seen.filter((r) => r.path === MINT)).toHaveLength(0);
});

test('a paused player whose session ran out takes no place back until it plays', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 200_000);
  await press(page, 'ok');
  await expectFocused(page, 'Play');
  s.beatAnswers.push(endedBy('timeout'));
  await page.clock.runFor(30_000);
  await expect.poll(() => s.beats.length).toBe(1);
  await page.clock.runFor(120_000);
  expect(s.openings).toHaveLength(1);
  expect((await avplayLog(page)).opened).toHaveLength(1);
  await press(page, 'ok');
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
  expect(await lastSeek(page)).toBe(200_000);
  await stream(page, 201_000);
  expect(await avplayState(page)).toBe('PLAYING');
});

test('a pass the server refuses is renewed inside the session: a new session, not a stream token', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await playing(context, page, baseURL!, s, 300_000);
  s.dead.set('pass-1', { status: 401 });
  await fail(page);
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
  expect(await lastSeek(page)).toBe(300_000);
  expect(s.openings).toHaveLength(2);
  expect(net.seen.filter((r) => r.path === MINT)).toHaveLength(0);
});

test('a stream an admin stopped, read on a failed play: the screen says so, and nothing starts it again', async ({ context, page, baseURL }) => {
  const s = server();
  await onTv(context, page, baseURL!, s, '/settings');
  await openInApp(page, '/player/demo-sintel');
  await opened(page, 1);
  await stream(page, 300_000);
  await expectFocused(page, 'Pause');
  s.dead.set('pass-1', endedBy('admin', 'Alex'));
  await fail(page);
  await expect(stoppedScreen(page)).toBeVisible();
  await expect(page.locator('[data-empty="error"]')).toHaveCount(1);
  await expect(page.getByText('Alex, an admin of this server, stopped it.')).toBeVisible();
  await expectFocused(page, 'back');
  await page.clock.runFor(300_000);
  expect(s.openings).toHaveLength(1);
  expect(s.beats).toHaveLength(0);
  expect((await avplayLog(page)).opened).toHaveLength(1);
  await press(page, 'ok');
  await expect(stoppedScreen(page)).toHaveCount(0);
  expect(s.openings).toHaveLength(1);
});

test('a stream stopped from another device, told by the beat: BACK leaves, and no next episode follows', async ({ context, page, baseURL }) => {
  const s = server();
  const found = film.answers[ITEM] as Answer;
  s.answers[ITEM] = { body: { ...(found.body as object), type: 'episode', parent_id: 'series-1' } };
  let release: (answer: Answer) => void = () => undefined;
  let asked = 0;
  s.answers['/api/v1/series/series-1/next-episode'] = () => {
    asked += 1;
    return new Promise<Answer>((resolve) => {
      release = resolve;
    });
  };
  await playing(context, page, baseURL!, s, 880_000);
  s.beatAnswers.push(endedBy('self'));
  // The title ends shortly before a beat, and the next episode is still being
  // asked for as the beat says the stream was stopped.
  await page.clock.runFor(25_000);
  await page.evaluate(() => window.__avplay!.end());
  await expect.poll(() => asked).toBe(1);
  await page.clock.runFor(5_000);
  await expect(stoppedScreen(page)).toBeVisible();
  await expect(page.getByText('It was stopped from another device of this account.')).toBeVisible();
  release({ body: { next: { id: 'ep2' } } });
  await page.waitForTimeout(400);
  await expect(stoppedScreen(page)).toBeVisible();
  expect((await avplayLog(page)).opened).toHaveLength(1);
  await back(page);
  await expect(stoppedScreen(page)).toHaveCount(0);
});

test('the next episode plays in the same session, named to it at once', async ({ context, page, baseURL }) => {
  const s = server();
  const found = film.answers[ITEM] as Answer;
  s.answers[ITEM] = { body: { ...(found.body as object), type: 'episode', parent_id: 'series-1' } };
  s.answers['/api/v1/series/series-1/next-episode'] = { body: { next: { id: 'ep2' } } };
  s.answers['/api/v1/items/ep2'] = { body: { id: 'ep2', type: 'episode', title: 'Second', parent_id: 'series-1', duration_ms: 888000 } };
  await playing(context, page, baseURL!, s, 880_000);
  await page.evaluate(() => window.__avplay!.end());
  await opened(page, 2);
  expect(await lastOpened(page)).toContain('/items/ep2/');
  expect(passOf(await lastOpened(page))).toBe('pass-1');
  await expect.poll(() => s.beats.map((b) => b.body.itemId)).toEqual(['ep2']);
  expect(s.openings).toHaveLength(1);
  expect(s.ended).toHaveLength(0);
});

test('a master the server could not check is waited for, and the play goes on', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 300_000);
  s.dead.set('pass-1', { status: 503, body: { error: 'session_unchecked' }, headers: { 'Retry-After': '1' } });
  await fail(page);
  await page.waitForTimeout(300);
  await expect(page.getByText('Playback failed')).toHaveCount(0);
  s.dead.clear();
  await page.clock.runFor(1_000);
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('pass-1');
  expect(await lastSeek(page)).toBe(300_000);
  expect(s.openings).toHaveLength(1);
});

test('a pass called ended while the session is alive: started again at once, then not before 5 s', async ({ context, page, baseURL }) => {
  const s = server();
  // The master alone: the scrub previews would ask of their own.
  s.answers[TRICKPLAY] = { status: 404 };
  await playing(context, page, baseURL!, s, 300_000);
  s.dead.set('pass-1', endedBy('timeout'));
  await fail(page);
  await opened(page, 2);
  await stream(page, 301_000);
  await fail(page);
  await expect.poll(() => s.beats.length).toBe(2);
  await page.waitForTimeout(300);
  expect((await avplayLog(page)).opened).toHaveLength(2);
  await page.clock.runFor(5_000);
  await opened(page, 3);
  expect(s.openings).toHaveLength(1);
});

// A stream that is slow to deliver, as a TV meets it: the seek fails after
// some seconds, the player says where it was, and then the stream fails. The
// start that follows goes on where the jump went.
test('a stream that fails under a jump is started again where the jump went', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 200_000);
  await page.evaluate(() => window.__avplay!.holdSeeks());
  // The remote's fast forward, a key no keyboard has.
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 417, bubbles: true })));
  await page.clock.runFor(5_000);
  await page.evaluate(() => {
    window.__avplay!.seekFailed();
    window.__avplay!.time(200_500);
  });
  await page.clock.runFor(11_000);
  await page.evaluate(() => window.__avplay!.time(201_000));
  await fail(page);
  await opened(page, 2);
  await page.evaluate(() => window.__avplay!.ready());
  await expect.poll(() => lastSeek(page)).toBe(230_000);
});

test('a session found ended by the subtitles is looked into at once, not at the next beat', async ({ context, page, baseURL }) => {
  const s = server();
  s.answers[TRICKPLAY] = { status: 404 };
  s.answers['/api/v1/play/subs/sub-de.vtt'] = (route) =>
    passOf(route.request().url()) === 'pass-1' ? endedBy('timeout') : { raw: Buffer.from('WEBVTT\n'), contentType: 'text/vtt' };
  await playing(context, page, baseURL!, s, 200_000);
  s.beatAnswers.push(endedBy('timeout'));
  // The clock stands: no beat is due for 30 s.
  await focusSubtitles(page);
  await opened(page, 2);
  expect(s.beats).toHaveLength(1);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
  expect(await lastSeek(page)).toBe(200_000);
});

test('a session that opens late takes the play over where it stands, and no progress before that is written', async ({ context, page, baseURL }) => {
  const s = server();
  s.answers[TRICKPLAY] = { status: 404 };
  const saved: number[] = [];
  s.answers[`${ITEM}/progress`] = (route) => {
    if (route.request().method() !== 'POST') return { body: { position_sec: 100 } };
    saved.push((route.request().postDataJSON() as { position_sec: number }).position_sec);
    return { status: 204 };
  };
  await playing(context, page, baseURL!, s, 300_000);
  // The session is lost, and the opening that follows gets a server error.
  s.beatAnswers.push(endedBy('timeout'));
  s.refuse.push({ status: 500, body: {} });
  await page.clock.runFor(30_000);
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('stream-1');
  // The next try opens before that start has shown a picture.
  await page.clock.runFor(5_000);
  await opened(page, 3);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
  await stream(page, 315_000);
  expect(await lastSeek(page)).toBe(300_000);
  await page.clock.runFor(10_000);
  await expect.poll(() => saved[saved.length - 1]).toBe(315);
  expect(Math.min(...saved)).toBe(300);
});

test('the limit reached while a title plays: no dialog, the play goes on with the stream token', async ({ context, page, baseURL }) => {
  const s = server();
  s.answers[TRICKPLAY] = { status: 404 };
  await playing(context, page, baseURL!, s, 300_000);
  s.beatAnswers.push(endedBy('timeout'));
  s.refuse.push({ status: 409, body: { error: 'too_many_streams', maxStreams: 1, sessions: [] } });
  await page.clock.runFor(30_000);
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('stream-1');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await stream(page, 301_000);
  expect(await lastSeek(page)).toBe(300_000);
  expect(await avplayState(page)).toBe('PLAYING');
});

test('a title that is not there for the account: the screen says so in place of the player', async ({ context, page, baseURL }) => {
  const s = server();
  s.refuse.push({ status: 404, body: { error: 'title_not_found' } });
  await onTv(context, page, baseURL!, s);
  await expect(page.getByText("this title isn't in the library anymore", { exact: true })).toBeVisible();
  // Under the empty drawing: nothing failed.
  await expect(page.locator('[data-empty=""]')).toHaveCount(1);
  await expectFocused(page, 'back');
  expect((await avplayLog(page)).opened).toHaveLength(0);
});

const LONG_DEVICE = 'The big television in the living room on the second floor';
const LONG_TITLE = 'A very long title that goes on and on, far past the width of any dialog on a television';

function busy(rows: number): Answer {
  const sessions = [
    { id: 'a', device: { name: LONG_DEVICE, kind: 'tv' }, title: LONG_TITLE, state: 'playing', startedAt: '2026-12-12T17:42:00Z' },
    { id: 'b', device: { name: 'Phone', kind: 'phone' }, title: 'Sintel', state: 'paused', startedAt: '2026-12-12T18:03:00Z' },
  ].slice(0, rows);
  return { status: 409, body: { error: 'too_many_streams', maxStreams: rows, sessions } };
}

test('playing elsewhere: the focus starts on cancel, a stop that fails says so, and one that works plays', async ({ context, page, baseURL }) => {
  const s = server();
  s.refuse.push(busy(2));
  await onTv(context, page, baseURL!, s);
  await expect(page.getByRole('heading', { name: 'playing elsewhere' })).toBeVisible();
  await expect(page.getByText('This account plays on 2 devices at once, and both are playing.')).toBeVisible();
  await expect(page.getByText('since 17:42')).toBeVisible();
  await expect(page.getByText('paused since 18:03')).toBeVisible();
  await expectFocused(page, 'cancel');
  expect((await avplayLog(page)).opened).toHaveLength(0);
  // Each stop has its own name, and the long ones stay inside the card.
  await expect(page.getByRole('button', { name: `stop, ${LONG_DEVICE}, ${LONG_TITLE}`, exact: true })).toBeVisible();
  const second = page.getByRole('button', { name: 'stop, Phone, Sintel', exact: true });
  await expect(second).toBeVisible();
  const card = await page.getByRole('dialog').locator('> div').boundingBox();
  const button = await second.boundingBox();
  expect(button!.x + button!.width).toBeLessThanOrEqual(card!.x + card!.width);

  await press(page, 'up');
  await expectFocused(page, 'stop, Phone, Sintel');
  s.stopAnswer.push({ status: 500 });
  await press(page, 'ok');
  await expect(page.getByRole('alert')).toContainText("Couldn't stop that stream.");
  await expectFocused(page, 'stop, Phone, Sintel');
  expect(s.openings).toHaveLength(1);

  await press(page, 'ok');
  await opened(page, 1);
  expect(s.ended).toEqual(['b']);
  expect(passOf(await lastOpened(page))).toBe('pass-1');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('playing elsewhere: a row that goes puts the focus on cancel, and BACK leaves without a stop', async ({ context, page, baseURL }) => {
  const s = server();
  s.refuse.push(busy(2), busy(1));
  await onTv(context, page, baseURL!, s, '/settings');
  await openInApp(page, '/player/demo-sintel');
  await expectFocused(page, 'cancel');
  await press(page, 'up');
  await expectFocused(page, 'stop, Phone, Sintel');
  await press(page, 'ok');
  await expect(page.getByRole('button', { name: /^stop, / })).toHaveCount(1);
  await expectFocused(page, 'cancel');
  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(s.ended).toEqual(['b']);
  expect((await avplayLog(page)).opened).toHaveLength(0);
});

/** Zap on the made-up library, each channel's master answered by its pass. */
function zapServer(): Server {
  const s = server();
  s.answers = { ...zap.answers, ...s.answers };
  return s;
}

/** Zap whose channels have masters, each answering what `master.answer` says
 *  (null: a playlist). */
function zapChannels(master: { answer: Answer | null }): Server {
  const s = zapServer();
  for (let i = 1; i <= 8; i++) {
    s.answers[`/api/v1/items/film-${i}/play/master.m3u8`] = () =>
      master.answer ?? { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' };
  }
  return s;
}

/** The channel of the address loaded last. */
const channel = async (page: Page): Promise<string> => new URL(await lastOpened(page), 'http://test').pathname.split('/')[4];

test('Zap: a pass the server refuses is renewed once, not without end', async ({ context, page, baseURL }) => {
  const master: { answer: Answer | null } = { answer: null };
  const s = zapChannels(master);
  await onTv(context, page, baseURL!, s, '/zap');
  await opened(page, 1);
  master.answer = { status: 401 };
  await fail(page);
  await opened(page, 2);
  expect(s.openings).toHaveLength(2);
  const first = await channel(page);
  // The new pass is refused as well: the channel is given up, and the next.
  await fail(page);
  await opened(page, 3);
  expect(await channel(page)).not.toBe(first);
  for (let n = 4; n <= 6; n++) {
    await fail(page);
    await opened(page, n);
  }
  expect(s.openings).toHaveLength(2);
});

test('Zap at the limit: nothing of Zap lies over the dialog', async ({ context, page, baseURL }) => {
  const s = zapChannels({ answer: null });
  s.refuse.push(busy(2));
  await onTv(context, page, baseURL!, s, '/zap');
  await expect(page.getByRole('heading', { name: 'playing elsewhere' })).toBeVisible();
  await expect(page.getByText('TUNING…')).toBeAttached();
  // What is painted on top where the dialog's words and buttons stand,
  // whether it takes the pointer or not.
  const covered = await page.evaluate(() => {
    const style = document.createElement('style');
    style.textContent = '* { pointer-events: auto !important }';
    document.head.appendChild(style);
    const dialog = document.querySelector('[role="dialog"]')!;
    const out = Array.from(dialog.querySelectorAll('[role="button"], p, h2')).filter((el) => {
      const r = el.getBoundingClientRect();
      return [r.left + 2, r.left + r.width / 2, r.right - 2].some(
        (x) => !dialog.contains(document.elementFromPoint(x, r.top + r.height / 2)),
      );
    });
    style.remove();
    return out.map((el) => el.textContent);
  });
  expect(covered).toEqual([]);
});

test('Zap outside a session, the app hidden and shown again: the channel plays on', async ({ context, page, baseURL }) => {
  const s = zapChannels({ answer: null });
  await onTv(context, page, baseURL!, s, '/zap');
  await opened(page, 1);
  await stream(page, 200_000);
  // The session is lost, and no opening is answered: Zap plays with its stream token.
  s.beatAnswers.push(endedBy('timeout'));
  for (let i = 0; i < 10; i++) s.refuse.push({ status: 500, body: {} });
  await page.clock.runFor(30_000);
  await opened(page, 2);
  await stream(page, 201_000);
  expect(await avplayState(page)).toBe('PLAYING');
  await visibility(page, 'hidden');
  await page.waitForTimeout(300);
  expect(await avplayState(page)).toBe('PAUSED');
  await visibility(page, 'visible');
  await expect.poll(() => avplayState(page)).toBe('PLAYING');
});

test('a visit to Zap is one session: its channels carry the pass, and each is named at once', async ({ context, page, baseURL }) => {
  const s = zapServer();
  await onTv(context, page, baseURL!, s, '/zap');
  await opened(page, 1);
  expect(passOf(await lastOpened(page))).toBe('pass-1');
  expect(s.openings).toHaveLength(1);
  expect(s.openings[0].kind).toBe('zap');
  await stream(page, 200_000);
  await press(page, 'down');
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('pass-1');
  await expect.poll(() => s.beats.map((b) => typeof b.body.itemId)).toEqual(['string']);
  expect(s.openings).toHaveLength(1);

  // Home and back: Zap plays by itself, so it opens again at once.
  await visibility(page, 'hidden');
  await expect.poll(() => s.ended).toEqual(['s1']);
  await visibility(page, 'visible');
  await opened(page, 3);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
});

test('a stopped stream stops Zap: the screen says so, and no channel follows', async ({ context, page, baseURL }) => {
  const s = zapServer();
  await onTv(context, page, baseURL!, s, '/zap');
  await opened(page, 1);
  await stream(page, 200_000);
  s.beatAnswers.push(endedBy('admin'));
  await page.clock.runFor(30_000);
  await expect(stoppedScreen(page)).toBeVisible();
  await expect(page.getByText('An admin of this server stopped it.')).toBeVisible();
  await expectFocused(page, 'back');
  expect(await avplayState(page)).toBe('NONE');
  await press(page, 'down');
  await page.waitForTimeout(300);
  expect((await avplayLog(page)).opened).toHaveLength(1);
  expect(s.openings).toHaveLength(1);
});

test('a bug report about a stream carries no pass', async ({ context, page, baseURL }) => {
  const s = server();
  const reports: string[] = [];
  s.answers['/api/v1/feedback'] = (route) => {
    reports.push(route.request().postData() ?? '');
    return { status: 201, body: { id: 1 } };
  };
  // Settings sets the reporter up.
  await onTv(context, page, baseURL!, s, '/settings');
  await expect(page.getByText('watch history', { exact: true })).toBeVisible();
  await openInApp(page, '/player/demo-sintel');
  await opened(page, 1);
  await page.evaluate(() => {
    const message = 'No answer from https://media.example/play/master.m3u8?stream=pass-1';
    window.dispatchEvent(new ErrorEvent('error', { message, error: new Error(message) }));
  });
  await expect.poll(() => reports.length).toBe(1);
  expect(reports[0]).toContain('master.m3u8?stream=…');
  expect(reports[0]).not.toContain('pass-1');
});

test('Try again works after the network came back while the app was hidden', async ({ context, page, baseURL }) => {
  const s = server();
  const net = await playing(context, page, baseURL!, s, 300_000);
  await net.set(true);
  await fail(page);
  await expect(page.getByText('Try again')).toBeVisible();
  // Hidden, the session is let go; the network returns while nothing may open.
  await visibility(page, 'hidden');
  await page.waitForTimeout(300);
  await net.set(false);
  await page.waitForTimeout(300);
  await visibility(page, 'visible');
  await page.waitForTimeout(300);
  expect((await avplayLog(page)).opened).toHaveLength(1);
  await press(page, 'right');
  await expectFocused(page, 'Try again');
  await press(page, 'ok');
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
});

test('the app hidden while the title loads: nothing plays unseen, and it starts once the app is back', async ({ context, page, baseURL }) => {
  const s = server();
  const found = s.answers[ITEM] as Answer;
  let release: (a: Answer) => void = () => undefined;
  let asked = 0;
  // The first ask is held back; the ones of a later start are answered.
  s.answers[ITEM] = () => (asked++ ? found : new Promise<Answer>((resolve) => (release = resolve)));
  await onTv(context, page, baseURL!, s);
  await expect.poll(() => s.openings.length).toBe(1);
  await page.waitForTimeout(300);
  await visibility(page, 'hidden');
  await expect.poll(() => s.ended).toEqual(['s1']);
  release(found);
  await page.waitForTimeout(500);
  expect((await avplayLog(page)).opened).toHaveLength(0);
  await visibility(page, 'visible');
  await opened(page, 1);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
  await stream(page, 100_000);
  expect(await avplayState(page)).toBe('PLAYING');
});

test('the app hidden while the next episode is asked for: no session and no stream until it is back', async ({ context, page, baseURL }) => {
  const s = server();
  const found = film.answers[ITEM] as Answer;
  s.answers[ITEM] = { body: { ...(found.body as object), type: 'episode', parent_id: 'series-1' } };
  let release: (a: Answer) => void = () => undefined;
  s.answers['/api/v1/series/series-1/next-episode'] = () => new Promise<Answer>((resolve) => (release = resolve));
  s.answers['/api/v1/items/ep2'] = { body: { id: 'ep2', type: 'episode', title: 'Second', parent_id: 'series-1', duration_ms: 888000 } };
  await playing(context, page, baseURL!, s, 880_000);
  await page.evaluate(() => window.__avplay!.end());
  await page.waitForTimeout(200);
  await visibility(page, 'hidden');
  await expect.poll(() => s.ended).toEqual(['s1']);
  release({ body: { next: { id: 'ep2' } } });
  await page.waitForTimeout(800);
  await page.clock.runFor(60_000);
  expect(s.openings).toHaveLength(1);
  expect((await avplayLog(page)).opened).toHaveLength(1);
  await visibility(page, 'visible');
  await opened(page, 2);
  expect(s.openings.map((o) => o.itemId)).toEqual(['demo-sintel', 'ep2']);
});

test('the app hidden while a stop is under way in the dialog: nothing opens until it is back', async ({ context, page, baseURL }) => {
  const s = server();
  s.refuse.push(busy(1));
  let release: (a: Answer) => void = () => undefined;
  s.answers[`${SESSIONS}/a`] = () => new Promise<Answer>((resolve) => (release = resolve));
  await onTv(context, page, baseURL!, s);
  await expectFocused(page, 'cancel');
  await press(page, 'up');
  await press(page, 'ok');
  await page.waitForTimeout(200);
  await visibility(page, 'hidden');
  release({ status: 204 });
  await page.waitForTimeout(800);
  await page.clock.runFor(60_000);
  expect(s.openings).toHaveLength(1);
  expect(s.beats).toHaveLength(0);
  expect((await avplayLog(page)).opened).toHaveLength(0);
  await visibility(page, 'visible');
  await opened(page, 1);
  expect(s.openings).toHaveLength(2);
});

test('a paused play stays paused through two starts for a master the server cannot check', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 300_000);
  await press(page, 'ok');
  await expectFocused(page, 'Play');
  s.dead.set('pass-1', { status: 503, body: { error: 'session_unchecked' }, headers: { 'Retry-After': '1' } });
  // The second start fails too, before it has shown a picture.
  for (const n of [2, 3]) {
    await fail(page);
    await page.waitForTimeout(300);
    await page.clock.runFor(2_000);
    await opened(page, n);
  }
  s.dead.clear();
  await stream(page, 300_000);
  expect(await avplayState(page)).toBe('PAUSED');
});

const unchecked: Answer = { status: 503, body: { error: 'session_unchecked' }, headers: { 'Retry-After': '1' } };

test('a master the server keeps failing to check is waited for about a minute, then the play fails', async ({ context, page, baseURL }) => {
  const s = server();
  s.answers[TRICKPLAY] = { status: 404 };
  await playing(context, page, baseURL!, s, 300_000);
  s.dead.set('pass-1', unchecked);
  for (const [i, seconds] of [1, 2, 4, 8, 16, 16, 13].entries()) {
    await fail(page);
    await page.waitForTimeout(200);
    await page.clock.runFor(seconds * 1000);
    await opened(page, i + 2);
    await expect(page.getByText('Playback failed', { exact: true })).toHaveCount(0);
  }
  await fail(page);
  await expect(page.getByText('Playback failed', { exact: true })).toBeVisible();
  // The viewer's own try has its minute again.
  await press(page, 'right');
  await expectFocused(page, 'Try again');
  await press(page, 'ok');
  await opened(page, 9);
  await fail(page);
  await page.waitForTimeout(200);
  await page.clock.runFor(1_000);
  await opened(page, 10);
});

test('Zap: a channel the server cannot check is waited for once, then skipped', async ({ context, page, baseURL }) => {
  const master: { answer: Answer | null } = { answer: null };
  const s = zapChannels(master);
  await onTv(context, page, baseURL!, s, '/zap');
  await opened(page, 1);
  const first = await channel(page);
  master.answer = unchecked;
  await fail(page);
  await page.waitForTimeout(200);
  await page.clock.runFor(1_000);
  await opened(page, 2);
  expect(await channel(page)).toBe(first);
  await fail(page);
  await opened(page, 3);
  const second = await channel(page);
  expect(second).not.toBe(first);
  // The next channel has its own wait.
  await fail(page);
  await page.waitForTimeout(200);
  await page.clock.runFor(1_000);
  await opened(page, 4);
  expect(await channel(page)).toBe(second);
  expect(s.openings).toHaveLength(1);
});

test('Zap: a master that says an admin stopped the stream says so, and no channel follows', async ({ context, page, baseURL }) => {
  const master: { answer: Answer | null } = { answer: null };
  const s = zapChannels(master);
  await onTv(context, page, baseURL!, s, '/zap');
  await opened(page, 1);
  master.answer = endedBy('admin');
  await fail(page);
  await expect(stoppedScreen(page)).toBeVisible();
  expect((await avplayLog(page)).opened).toHaveLength(1);
  expect(s.openings).toHaveLength(1);
});

test('in the browser, a request the server could not check is asked again after its wait, and nothing fails', async ({ context, page, baseURL }) => {
  const s = server();
  const masters: string[] = [];
  let variants = 0;
  s.answers[MASTER] = (route) => {
    masters.push(passOf(route.request().url()));
    if (masters.length === 1) return { status: 503, body: { error: 'session_unchecked' }, headers: { 'Retry-After': '1' } };
    return {
      raw: Buffer.from('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nv.m3u8?stream=pass-1\n'),
      contentType: 'application/vnd.apple.mpegurl',
    };
  };
  // The variant is asked for and never answered: the play waits on it.
  s.answers[`${ITEM}/play/v.m3u8`] = () => {
    variants += 1;
    return new Promise<never>(() => undefined);
  };
  await serve(context, page, baseURL!, s.answers);
  await page.goto('/player/demo-sintel');
  await expect.poll(() => variants, { timeout: 15_000 }).toBe(1);
  expect(masters).toEqual(['pass-1', 'pass-1']);
  await expect(page.getByText('Playback failed')).toHaveCount(0);
});

const elsewhere = (page: Page) => page.getByRole('heading', { name: 'playing elsewhere' });

test('hidden before the first picture, the limit reached meanwhile: the dialog as the app is back', async ({ context, page, baseURL }) => {
  const s = server();
  await onTv(context, page, baseURL!, s);
  await opened(page, 1);
  await visibility(page, 'hidden');
  await expect.poll(() => s.ended).toEqual(['s1']);
  s.refuse.push(busy(1));
  await visibility(page, 'visible');
  await expect(elsewhere(page)).toBeVisible();
  expect((await avplayLog(page)).opened).toHaveLength(1);
});

test('Zap hidden before its first picture, the limit reached meanwhile: the dialog as the app is back', async ({ context, page, baseURL }) => {
  const s = zapChannels({ answer: null });
  await onTv(context, page, baseURL!, s, '/zap');
  await opened(page, 1);
  await visibility(page, 'hidden');
  await expect.poll(() => s.ended).toEqual(['s1']);
  s.refuse.push(busy(1));
  await visibility(page, 'visible');
  await expect(elsewhere(page)).toBeVisible();
});

test('a title that has played, hidden as it starts anew: it goes on without the dialog', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 300_000);
  // A failure with the master there: one start again, not yet at its picture.
  await fail(page);
  await opened(page, 2);
  await visibility(page, 'hidden');
  await expect.poll(() => s.ended).toEqual(['s1']);
  s.refuse.push(busy(1));
  await visibility(page, 'visible');
  await opened(page, 3);
  expect(passOf(await lastOpened(page))).toMatch(/^stream-/);
  await expect(elsewhere(page)).toHaveCount(0);
});

/** An AVPlay that is still preparing until the test says it is ready. */
async function slowPrepare(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { webapis: { avplay: { prepareAsync(ok: () => void): void } }; __prepared?: () => void };
    const real = w.webapis.avplay.prepareAsync;
    w.webapis.avplay.prepareAsync = (ok) => {
      w.__prepared = () => real(ok);
    };
  });
}

/** Prepared, and AVPlay says it plays. */
const prepared = (page: Page): Promise<void> =>
  page.evaluate(() => {
    (window as unknown as { __prepared?: () => void }).__prepared?.();
    window.__avplay!.ready();
  });

for (const sessions of [true, false]) {
  test(`Zap ${sessions ? 'in' : 'outside'} a session, hidden while a channel is tuning: nothing plays on unseen, and it plays once back`, async ({ context, page, baseURL }) => {
    const s = zapChannels({ answer: null });
    if (!sessions) s.answers[SESSIONS] = { status: 404 };
    await installAvplay(page);
    await slowPrepare(page);
    await launch(context, page, baseURL!, { answers: s.answers, path: '/zap' }, false);
    await opened(page, 1);
    await visibility(page, 'hidden');
    if (sessions) await expect.poll(() => s.ended).toEqual(['s1']);
    else await page.waitForTimeout(300);
    await prepared(page);
    expect(await avplayState(page)).toBe('PAUSED');
    await visibility(page, 'visible');
    // In a session the channel starts again with the new pass.
    if (sessions) {
      await opened(page, 2);
      await prepared(page);
    }
    await expect.poll(() => avplayState(page)).toBe('PLAYING');
  });
}

test('Home during the wait for a server that cannot check: no endless wait on return, and the play goes on', async ({ context, page, baseURL }) => {
  const s = server();
  await playing(context, page, baseURL!, s, 300_000);
  s.dead.set('pass-1', unchecked);
  await fail(page);
  await page.waitForTimeout(300);
  await visibility(page, 'hidden');
  await expect.poll(() => s.ended).toEqual(['s1']);
  await page.clock.runFor(2_000);
  await visibility(page, 'visible');
  await page.waitForTimeout(300);
  await expect(page.getByText('Preparing your title…')).toHaveCount(0);
  expect((await avplayLog(page)).opened).toHaveLength(1);
  // As after any Home: the viewer plays on.
  await expectFocused(page, 'Play');
  await press(page, 'ok');
  await opened(page, 2);
  expect(passOf(await lastOpened(page))).toBe('pass-2');
  await stream(page, 300_000);
  expect(await avplayState(page)).toBe('PLAYING');
});

const TOKEN = '/api/issuer/token';
const NEW_TOKENS: Answer = { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } };
const bearer = (route: Route): string => route.request().headers().authorization ?? '';

test("two refusals at the start of a play, the title's and the pass's, lead to one renewal of the sign-in", async ({ context, page, baseURL }) => {
  const s = server(false);
  let renewals = 0;
  let renewed: () => void = () => undefined;
  const done = new Promise<void>((resolve) => (renewed = resolve));
  s.answers[TOKEN] = () => {
    renewals += 1;
    // The new tokens are kept by then.
    setTimeout(renewed, 500);
    return NEW_TOKENS;
  };
  const found = s.answers[ITEM] as Answer;
  s.answers[ITEM] = (route) => (bearer(route) === 'Bearer token-new' ? found : { status: 401 });
  const mint = s.answers[MINT] as (route: Route) => Answer;
  s.answers[MINT] = async (route) => {
    if (bearer(route) === 'Bearer token-new') return mint(route);
    // Refused only once the title's refusal has been renewed for.
    await done;
    return { status: 401 };
  };
  await onTv(context, page, baseURL!, s);
  await opened(page, 1);
  expect(renewals).toBe(1);
});

for (const [name, path] of [
  ['the player', '/player/demo-sintel'],
  ['Zap', '/zap'],
]) {
  test(`${name}: an opening whose renewal the sign-in service does not accept says so, and nothing plays`, async ({ context, page, baseURL }) => {
    const s = path === '/zap' ? zapChannels({ answer: null }) : server();
    const open = s.answers[SESSIONS] as (route: Route) => Answer;
    let accepted = false;
    s.answers[SESSIONS] = (route) => (accepted ? open(route) : { status: 401 });
    s.answers[TOKEN] = () => (accepted ? NEW_TOKENS : { status: 400, body: { error: 'invalid_client' } });
    await onTv(context, page, baseURL!, s, path);
    await expect(page.getByText("The server didn't accept the request. Check for an app update.")).toBeVisible();
    expect((await avplayLog(page)).opened).toHaveLength(0);
    if (path === '/zap') return;
    accepted = true;
    await press(page, 'right');
    await expectFocused(page, 'Try again');
    await press(page, 'ok');
    await opened(page, 1);
  });
}
