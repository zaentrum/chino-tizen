// This TV among the person's devices (change 14.C17; spec/portal/people.md, A
// person's own devices): signed in, on a server that says features.devices, it
// keeps one connection, says in its beats what it plays, does what another
// device asks as the remote's keys do, and shows who asked. The server's two
// routes are the stand-in of tests/fixtures/deviceServer.ts, which keeps its
// stream open; the rest is the fake server. The page is a TV with a stand-in
// for AVPlay (tests/fixtures/avplay.ts); its clock is stopped. Every title and
// name is made up.
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import type { Answers, TestAccount } from '../fixtures/fakeServer';
import { ACCOUNT, serve } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { deviceServer, framed, type Connection, type DeviceServer } from '../fixtures/deviceServer';
import { back, expectFocused, openInApp, press, stopClock } from '../fixtures/remote';
import { SCREENS } from '../fixtures/screens';

const SESSIONS = '/api/v1/play/sessions';
const OTHER: TestAccount = { sub: 'second', name: 'Second', accessToken: 'token-second', refreshToken: 'refresh-second' };

/** Each test its own stand-in of the devices' routes. */
const test = base.extend<{ devices: DeviceServer & { url: string } }>({
  devices: async ({}, use) => {
    const server = deviceServer();
    const url = await server.listen();
    await use(Object.assign(server, { url }));
    await server.close();
  },
});

type Body = Record<string, unknown>;

interface Library {
  answers: Answers;
  beats: Body[];
  ended: string[];
  /** Answered to the next openings and beats instead of the usual. */
  openingAnswers: { status: number; body?: unknown }[];
  beatAnswers: { status: number; body?: unknown }[];
}

/** A film with two audio tracks and a subtitle, and two episodes of a series,
 *  on a server with play sessions that says features.devices. */
function library(devices: { url: string }, features: Body = { devices: true }, intro = false): Library {
  let opened = 0;
  const s: Library = { answers: {}, beats: [], ended: [], openingAnswers: [], beatAnswers: [] };
  const film = { id: 'film-1', type: 'movie', title: 'A Made-up Film', year: 2024, duration_ms: 888000 };
  const episode = (n: number) => ({
    id: `ep-${n}`,
    type: 'episode',
    parent_id: 'show-1',
    title: `Made-up Episode ${n}`,
    season_number: 1,
    episode_number: n,
    duration_ms: 888000,
  });
  s.answers = {
    '/api/config': { body: { features } },
    '/api/v1/me/devices/**': { forward: devices.url },
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    '/api/v1/series/show-1/next-episode': { body: { next: episode(2) } },
    [SESSIONS]: () => {
      const refusal = s.openingAnswers.shift();
      if (refusal) return refusal;
      const n = ++opened;
      return { status: 201, body: { id: `s${n}`, stream: `pass-${n}`, expiresAt: '2026-12-13T00:00:00Z', beatSeconds: 30 } };
    },
  };
  for (const id of ['s1', 's2', 's3']) {
    s.answers[`${SESSIONS}/${id}`] = () => {
      s.ended.push(id);
      return { status: 204 };
    };
    s.answers[`${SESSIONS}/${id}/beat`] = (route) => {
      s.beats.push(route.request().postDataJSON() as Body);
      return s.beatAnswers.shift() ?? { status: 204 };
    };
  }
  for (const item of [film, episode(1), episode(2)]) {
    const at = `/api/v1/items/${item.id}`;
    Object.assign(s.answers, {
      [at]: { body: item },
      [`${at}/progress`]: { body: { position_sec: 100 } },
      [`${at}/subtitles`]: { body: { subtitles: [{ id: 'sub-de', lang: 'de', label: 'Deutsch', format: 'webvtt' }] } },
      [`${at}/segments`]: { body: { segments: intro ? [{ kind: 'intro', start_ms: 100000, end_ms: 400000 }] : [] } },
      [`${at}/play/info`]: {
        body: {
          duration_ms: 888000,
          mode: 'packaged',
          default_quality: 'auto',
          qualities: [{ name: 'auto', label: 'Auto' }],
          audio_tracks: [
            { rendition: 'a0', language: 'en', channels: 2, label: 'English' },
            { rendition: 'a1', language: 'de', channels: 2, label: 'German' },
          ],
          subtitle_tracks: [],
        },
      },
      [`${at}/play/master.m3u8`]: { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' },
      [`${at}/play/subs/sub-de.vtt`]: { raw: Buffer.from('WEBVTT\n'), contentType: 'text/vtt' },
      [`${at}/play/trickplay/thumbnails.vtt`]: { raw: Buffer.from('WEBVTT\n'), contentType: 'text/vtt' },
    });
  }
  return s;
}

/** The app on a TV, at `path`. */
async function onTv(context: BrowserContext, page: Page, baseURL: string, s: Library, path: string, others: TestAccount[] = []) {
  await installAvplay(page);
  await stopClock(page);
  const seen = await serve(context, page, baseURL, s.answers, others);
  await page.goto(path);
  return seen;
}

/** The nth connection (from 0), once it is there. */
async function connection(devices: DeviceServer, n = 0): Promise<Connection> {
  await expect.poll(() => devices.connections.length, { message: `connection number ${n + 1}` }).toBeGreaterThan(n);
  return devices.connections[n];
}

/** The answer to the ask `id`. */
async function answerTo(devices: DeviceServer, id: string) {
  await expect.poll(() => devices.answers.find((a) => a.id === id)?.body, { message: `the answer to ${id}` }).toBeTruthy();
  return devices.answers.find((a) => a.id === id)!.body;
}

const stream = (page: Page, ms: number): Promise<void> =>
  page.evaluate((to) => {
    const avplay = window.__avplay!;
    avplay.ready();
    const sent = avplay.log.seeks[avplay.log.seeks.length - 1];
    if (sent != null) avplay.time(sent);
    avplay.time(to);
  }, ms);

const avplayState = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as { webapis: { avplay: { getState(): string } } }).webapis.avplay.getState());

const visibility = (page: Page, now: 'hidden' | 'visible'): Promise<void> =>
  page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, now);

/** Time goes by, at the TV and at the server: an ask's `until` is read on
 *  both. */
async function pass(page: Page, devices: DeviceServer, ms: number): Promise<void> {
  devices.ahead += ms;
  await page.clock.runFor(ms);
}

/** The film playing at 200 s, and the TV connected. */
async function playing(context: BrowserContext, page: Page, baseURL: string, devices: DeviceServer & { url: string }, path = '/player/film-1', intro = false) {
  const s = library(devices, { devices: true }, intro);
  const seen = await onTv(context, page, baseURL, s, path);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 200_000);
  await expectFocused(page, 'Pause');
  const c = await connection(devices);
  return { s, seen, c };
}

const line = (page: Page, text = "from Alex's phone") => page.getByText(text, { exact: true });
/** The player's controls, which fade out while it plays, with the button
 *  `name` in them. */
const controls = (page: Page, name: string) =>
  page.locator(`[aria-label="${name}"]`).locator('xpath=ancestor::div[contains(@style, "opacity")][1]');

test('it connects once signed in, as this TV, with what its player does', async ({ context, page, baseURL, devices }) => {
  await onTv(context, page, baseURL!, library(devices), '/');
  const c = await connection(devices);
  expect(c.authorization).toBe('Bearer token-viewer');
  expect(c.body).toEqual({
    device: { id: expect.stringMatching(/^[0-9a-f]{32}$/), name: 'Samsung TV', kind: 'tv' },
    client: 'chino-tizen',
    shown: true,
    can: ['play', 'pause', 'seek', 'back', 'forward', 'skip', 'next', 'audio', 'subtitles', 'stop'],
  });
  // With nothing to play, an ask is refused.
  expect(await answerTo(devices, c.ask({ do: 'pause' }))).toEqual({ done: false, reason: 'not_now' });
  expect(devices.answers[0].authorization).toBe('Bearer token-viewer');
  expect(devices.connections).toHaveLength(1);
});

test('a server without features.devices: no connection, and the beat says what it said before', async ({ context, page, baseURL, devices }) => {
  const s = library(devices, {});
  await onTv(context, page, baseURL!, s, '/player/film-1');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 200_000);
  await expectFocused(page, 'Pause');
  await page.clock.runFor(31_000);
  await expect.poll(() => s.beats).toEqual([{ state: 'playing', positionSec: 200 }]);
  await press(page, 'ok');
  await page.clock.runFor(5_000);
  expect(s.beats).toHaveLength(1);
  expect(devices.connections).toHaveLength(0);
});

test('paused from a phone: the answer, the picture, the line, the focus on Play, a beat', async ({ context, page, baseURL, devices }) => {
  const { s, c } = await playing(context, page, baseURL!, devices);
  // The controls go while it plays.
  await pass(page, devices, 10_000);
  await expect(controls(page, 'Pause')).toHaveCSS('opacity', '0');
  const before = s.beats.length;

  expect(await answerTo(devices, c.ask({ do: 'pause' }))).toEqual({ done: true, state: 'paused', positionSec: 200 });
  expect(await avplayState(page)).toBe('PAUSED');
  await expect(line(page)).toBeVisible();
  await expectFocused(page, 'Play');
  await page.clock.runFor(1_000);
  await expect.poll(() => s.beats.length).toBeGreaterThan(before);
  expect(s.beats[s.beats.length - 1]).toEqual({
    state: 'paused',
    positionSec: 200,
    durationSec: 888,
    rate: 1,
    audio: 'a0',
    subtitle: null,
    part: null,
  });
  // Paused, the controls stay, and the line with them.
  await page.clock.runFor(120_000);
  await expect(line(page)).toBeVisible();
  // A key of the TV's own: the line goes, the controls stay.
  await press(page, 'right');
  await expect(line(page)).toBeHidden();
  await expect(controls(page, 'Play')).toHaveCSS('opacity', '1');
});

test('play, back, forward and seek, as the keys do it; the controls show as after a key of the TV\'s own', async ({ context, page, baseURL, devices }) => {
  const { c } = await playing(context, page, baseURL!, devices);
  expect(await answerTo(devices, c.ask({ do: 'pause' }))).toMatchObject({ done: true });
  expect(await answerTo(devices, c.ask({ do: 'play' }))).toEqual({ done: true, state: 'playing', positionSec: 200 });
  expect(await avplayState(page)).toBe('PLAYING');
  await expect(line(page)).toBeVisible();
  await pass(page, devices, 10_000);
  await expect(line(page)).toBeHidden();
  await expect(controls(page, 'Pause')).toHaveCSS('opacity', '0');

  expect(await answerTo(devices, c.ask({ do: 'forward', from: '' }))).toMatchObject({ done: true, positionSec: 210 });
  await expect(line(page, 'from another device')).toBeVisible();
  expect(await answerTo(devices, c.ask({ do: 'back', from: null }))).toMatchObject({ done: true, positionSec: 200 });
  expect(await answerTo(devices, c.ask({ do: 'seek', positionSec: 640 }))).toMatchObject({ done: true, positionSec: 640 });
  expect((await avplayLog(page)).seeks.slice(-3)).toEqual([210_000, 200_000, 640_000]);
});

test('a long name is cut after 32 letters', async ({ context, page, baseURL, devices }) => {
  const { c } = await playing(context, page, baseURL!, devices);
  await answerTo(devices, c.ask({ do: 'pause', from: 'The tablet in the kitchen by the window' }));
  await expect(line(page, 'from The tablet in the kitchen by the…')).toBeVisible();
});

test('audio, subtitles and the part on screen, by their names', async ({ context, page, baseURL, devices }) => {
  const { s, seen, c } = await playing(context, page, baseURL!, devices, '/player/film-1', true);
  expect(await answerTo(devices, c.ask({ do: 'audio', track: 'a1' }))).toMatchObject({ done: true });
  expect((await avplayLog(page)).selected).toContainEqual(['AUDIO', 2]);
  expect(await answerTo(devices, c.ask({ do: 'subtitles', track: 'sub-de' }))).toMatchObject({ done: true });
  await expect.poll(() => seen.filter((r) => r.path.includes('/play/subs/sub-de')).length).toBeGreaterThan(0);
  await pass(page, devices, 1_000);
  await expect.poll(() => s.beats[s.beats.length - 1]).toMatchObject({ audio: 'a1', subtitle: 'sub-de', part: 'intro' });
  expect(await answerTo(devices, c.ask({ do: 'subtitles', track: null }))).toMatchObject({ done: true });
  await pass(page, devices, 1_000);
  await expect.poll(() => s.beats[s.beats.length - 1]).toMatchObject({ subtitle: null });
  expect(await answerTo(devices, c.ask({ do: 'audio', track: 'a7' }))).toEqual({ done: false, reason: 'cannot_play' });
  // What this player doesn't do.
  for (const what of ['previous', 'volume', 'start']) {
    expect(await answerTo(devices, c.ask({ do: what }))).toEqual({ done: false, reason: 'cannot_play' });
  }
  // The intro is skipped only by an ask that names it.
  expect(await answerTo(devices, c.ask({ do: 'skip', part: 'credits' }))).toEqual({ done: false, reason: 'not_now' });
  expect(await answerTo(devices, c.ask({ do: 'skip', part: 'intro' }))).toMatchObject({ done: true, positionSec: 400 });
  // As the Skip button goes: a quarter past the part's end.
  expect((await avplayLog(page)).seeks.slice(-1)).toEqual([400_250]);
});

test('two asks at once are done one after the other; stop leaves the player, and one right behind it is not_now', async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  await onTv(context, page, baseURL!, s, '/settings');
  const c = await connection(devices);
  await openInApp(page, '/player/film-1');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 200_000);
  await expectFocused(page, 'Pause');
  // Both in one piece.
  const at = (id: string, what: string) => framed('ask', { id, from: null, until: devices.now() + 3000, do: what });
  c.write(at('two-1', 'forward') + at('two-2', 'pause'));
  expect(await answerTo(devices, 'two-1')).toMatchObject({ done: true, positionSec: 210 });
  expect(await answerTo(devices, 'two-2')).toEqual({ done: true, state: 'paused', positionSec: 210 });

  c.write(at('end-1', 'stop') + at('end-2', 'play'));
  expect(await answerTo(devices, 'end-1')).toEqual({ done: true, positionSec: 210 });
  expect(await answerTo(devices, 'end-2')).toEqual({ done: false, reason: 'not_now' });
  await expect.poll(() => page.url()).toContain('/settings');
  await expect.poll(() => s.ended).toEqual(['s1']);
  expect(await answerTo(devices, c.ask({ do: 'play' }))).toEqual({ done: false, reason: 'not_now' });
  // The connection is the app's, not the player's.
  expect(devices.connections).toHaveLength(1);
});

test('next opens the next episode in the same session, and its player says who asked', async ({ context, page, baseURL, devices }) => {
  const { s, c } = await playing(context, page, baseURL!, devices, '/player/ep-1');
  expect(await answerTo(devices, c.ask({ do: 'next' }))).toEqual({ done: true, state: 'loading', positionSec: 0 });
  await expect.poll(() => page.url()).toContain('/player/ep-2');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  await stream(page, 1_000);
  await expect(line(page)).toBeVisible();
  expect(s.ended).toHaveLength(0);
});

test('an ask read after its until is neither done nor answered', async ({ context, page, baseURL, devices }) => {
  const { c } = await playing(context, page, baseURL!, devices);
  // 30 seconds go by at the TV, the ask was sent in the first of them.
  const sentIn = devices.now();
  await page.clock.runFor(30_000);
  c.ask({ do: 'pause', until: sentIn + 3000 });
  const after = c.ask({ do: 'forward', until: devices.now() + 60_000 });
  await answerTo(devices, after);
  expect(devices.answers.map((a) => a.id)).toEqual([after]);
  expect(await avplayState(page)).toBe('PLAYING');
});

test('a stream an admin stopped, and a title that is not there: the ask is told why', async ({ context, page, baseURL, devices }) => {
  const { s, c } = await playing(context, page, baseURL!, devices);
  s.beatAnswers.push({ status: 410, body: { error: 'session_ended', by: 'admin' } });
  // The beat of the start goes now; further on, a real request's time would be
  // out before it answered.
  await pass(page, devices, 1_000);
  await expect(page.getByText('this stream was stopped', { exact: true })).toBeVisible();
  const opened = (await avplayLog(page)).opened.length;
  expect(await answerTo(devices, c.ask({ do: 'play' }))).toEqual({ done: false, reason: 'session_ended' });
  s.openingAnswers.push({ status: 404, body: { error: 'title_not_found' } });
  await openInApp(page, '/player/ep-1');
  await expect.poll(async () => (await answerTo(devices, c.ask({ do: 'play' }))).reason).toBeTruthy();
  await expect.poll(async () => (await answerTo(devices, c.ask({ do: 'seek', positionSec: 1 }))).reason).toBe('title_not_found');
  expect((await avplayLog(page)).opened.length).toBe(opened);
});

test('at the limit of streams an ask starts nothing', async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  s.openingAnswers.push({ status: 409, body: { error: 'too_many_streams', maxStreams: 1, sessions: [{ id: 'other' }] } });
  await onTv(context, page, baseURL!, s, '/player/film-1');
  const c = await connection(devices);
  await expect(page.getByRole('button', { name: /stop/i }).first()).toBeVisible();
  for (const what of ['play', 'next']) {
    expect(await answerTo(devices, c.ask({ do: what }))).toEqual({ done: false, reason: 'too_many_streams' });
  }
  expect((await avplayLog(page)).opened).toHaveLength(0);
});

test('put away, its connection is closed; back, it connects anew', async ({ context, page, baseURL, devices }) => {
  const { c } = await playing(context, page, baseURL!, devices);
  await visibility(page, 'hidden');
  await expect.poll(() => c.closed).toBe(true);
  await page.clock.runFor(120_000);
  expect(devices.connections).toHaveLength(1);
  await visibility(page, 'visible');
  const next = await connection(devices, 1);
  // Paused by being put away: play goes on, as OK does.
  expect(await answerTo(devices, next.ask({ do: 'play' }))).toMatchObject({ done: true });
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
});

test('after ": replaced" it stays away until the app was put away and comes back', async ({ context, page, baseURL, devices }) => {
  await onTv(context, page, baseURL!, library(devices), '/settings');
  const c = await connection(devices);
  c.comment('replaced');
  await expect.poll(() => c.closed).toBe(true);
  await page.clock.runFor(600_000);
  expect(devices.connections).toHaveLength(1);
  await visibility(page, 'hidden');
  await visibility(page, 'visible');
  await connection(devices, 1);
});

test('a new bearer before the old one runs out: the next connection goes with it', async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  s.answers['/api/issuer/token'] = { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } };
  await installAvplay(page);
  await stopClock(page);
  await serve(context, page, baseURL!, s.answers);
  // The sign-in runs out 100 s from the start, to be renewed in its last
  // minute: set after the fake server has put the account on the TV.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test:short')) return;
    sessionStorage.setItem('test:short', '1');
    const blob = JSON.parse(localStorage.getItem('chino.auth.accounts.v1')!) as { accounts: { expiresAt: number }[] };
    blob.accounts[0].expiresAt = Date.now() + 100_000;
    localStorage.setItem('chino.auth.accounts.v1', JSON.stringify(blob));
  });
  await page.goto('/settings');
  const first = await connection(devices);
  expect(first.authorization).toBe('Bearer token-viewer');
  // Heard from meanwhile, so that it is not given up for silence.
  for (let i = 0; i < 3; i++) {
    await pass(page, devices, 20_000);
    first.comment('hb');
  }
  const second = await connection(devices, 1);
  expect(second.authorization).toBe('Bearer token-new');
  await expect.poll(() => first.closed).toBe(true);
});

test('another account: its own connection with its own sign-in, the one before closed', async ({ context, page, baseURL, devices }) => {
  await onTv(context, page, baseURL!, library(devices), '/settings/account', [OTHER]);
  const first = await connection(devices);
  expect(first.authorization).toBe(`Bearer ${ACCOUNT.accessToken}`);
  await expectFocused(page, 'sign out');
  await press(page, 'right', 'right');
  await expectFocused(page, 'switch account');
  await press(page, 'ok');
  await expectFocused(page, /^Viewer/);
  await press(page, 'down');
  await press(page, 'ok');
  const second = await connection(devices, 1);
  expect(second.authorization).toBe(`Bearer ${OTHER.accessToken}`);
  await expect.poll(() => first.closed).toBe(true);
  expect(second.body.device.id).toBe(first.body.device.id);
});

test('the switch: Show on my other devices, on at first, kept on the TV, told to the server', async ({ context, page, baseURL, devices }) => {
  await onTv(context, page, baseURL!, library(devices), '/settings');
  const c = await connection(devices);
  expect(c.body.shown).toBe(true);
  const row = page.getByRole('switch', { name: 'Show on my other devices' });
  await expect(row).toHaveAttribute('aria-checked', 'true');
  for (let i = 0; i < 12 && (await page.locator('[data-focused="true"]').getAttribute('aria-label')) !== 'Show on my other devices'; i++) {
    await press(page, 'down');
  }
  await expectFocused(page, 'Show on my other devices');
  await press(page, 'ok');
  await expect(row).toHaveAttribute('aria-checked', 'false');
  const hidden = await connection(devices, 1);
  expect(hidden.body.shown).toBe(false);
  await expect.poll(() => c.closed).toBe(true);
  await page.reload();
  expect((await connection(devices, 2)).body.shown).toBe(false);
  await expect(row).toHaveAttribute('aria-checked', 'false');
});

test('without features.devices settings have no group devices', async ({ context, page, baseURL, devices }) => {
  await onTv(context, page, baseURL!, library(devices, {}), '/settings');
  await expect(page.getByText('server', { exact: true })).toBeVisible();
  await expect(page.getByText('devices', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Show on my other devices')).toHaveCount(0);
});

test('45 seconds without a word: the connection is given up and opened anew', async ({ context, page, baseURL, devices }) => {
  await onTv(context, page, baseURL!, library(devices), '/settings');
  const c = await connection(devices);
  await answerTo(devices, c.ask({ do: 'pause' }));
  await pass(page, devices, 40_000);
  expect(c.closed).toBe(false);
  await pass(page, devices, 7_000);
  await expect.poll(() => c.closed).toBe(true);
  await connection(devices, 1);
});

test('a trailer obeys as a title does, and has no next', async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  const item = s.answers['/api/v1/items/film-1'] as { body: Body };
  item.body.extras = [{ id: 'x1', kind: 'trailer', title: 'Trailer', local: true, play_path: '/api/v1/play/extras/x1/master.m3u8' }];
  s.answers['/api/v1/play/extras/x1/master.m3u8'] = { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' };
  await onTv(context, page, baseURL!, s, '/trailer/film-1/x1');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 30_000);
  await expectFocused(page, 'Pause');
  const c = await connection(devices);
  expect(await answerTo(devices, c.ask({ do: 'pause' }))).toEqual({ done: true, state: 'paused', positionSec: 30 });
  await expect(line(page)).toBeVisible();
  expect(await answerTo(devices, c.ask({ do: 'next' }))).toEqual({ done: false, reason: 'not_now' });
});

test('Zap takes no asks, and its beat says what it said before', async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  s.answers = { ...SCREENS.find((screen) => screen.name === 'zap')!.answers, ...s.answers };
  for (let i = 2; i <= 8; i++) {
    s.answers[`/api/v1/items/film-${i}/play/master.m3u8`] = { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' };
  }
  await onTv(context, page, baseURL!, s, '/zap');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 30_000);
  const c = await connection(devices);
  for (const what of ['pause', 'stop', 'next']) {
    expect(await answerTo(devices, c.ask({ do: what }))).toEqual({ done: false, reason: 'not_now' });
  }
  expect(await avplayState(page)).toBe('PLAYING');
  await pass(page, devices, 30_000);
  await expect.poll(() => s.beats.length).toBeGreaterThan(0);
  expect(Object.keys(s.beats[0]).filter((key) => !['state', 'positionSec', 'height', 'itemId', 'extraId'].includes(key))).toEqual([]);
});

/** The countdown before an auto-skip. */
const counting = (page: Page, what = 'intro') => page.getByText(new RegExp(`Skipping ${what} in`));

/** 30 seconds go by and the player skips nowhere. */
async function stays(page: Page, devices: DeviceServer) {
  const before = (await avplayLog(page)).seeks.length;
  await pass(page, devices, 30_000);
  expect((await avplayLog(page)).seeks).toHaveLength(before);
}

// As a key of the remote does it: the viewer goes on watching.
for (const [name, ...asks] of [
  ['back', { do: 'back' }],
  ['forward', { do: 'forward' }],
  ['seek', { do: 'seek', positionSec: 150 }],
  ['pause and play', { do: 'pause' }, { do: 'play' }],
  ['audio', { do: 'audio', track: 'a1' }],
  ['subtitles', { do: 'subtitles', track: null }],
] as const) {
  test(`an asked ${name} ends the intro's countdown`, async ({ context, page, baseURL, devices }) => {
    const { c } = await playing(context, page, baseURL!, devices, '/player/film-1', true);
    await expect(counting(page)).toBeVisible();
    for (const ask of asks) expect(await answerTo(devices, c.ask(ask))).toMatchObject({ done: true });
    await expect(counting(page)).toBeHidden();
    await stays(page, devices);
  });
}

test("an asked pause and play in the credits: the countdown doesn't go to the next episode", async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  s.answers['/api/v1/items/ep-1/segments'] = { body: { segments: [{ kind: 'credits', start_ms: 150000, end_ms: 888000 }] } };
  await onTv(context, page, baseURL!, s, '/player/ep-1');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 200_000);
  const c = await connection(devices);
  await expect(counting(page, 'credits')).toBeVisible();
  for (const what of ['pause', 'play']) expect(await answerTo(devices, c.ask({ do: what }))).toMatchObject({ done: true });
  await stays(page, devices);
  expect(page.url()).toContain('/player/ep-1');
});

test('an ask that is refused leaves the countdown', async ({ context, page, baseURL, devices }) => {
  const { c } = await playing(context, page, baseURL!, devices, '/player/film-1', true);
  await expect(counting(page)).toBeVisible();
  for (const ask of [{ do: 'skip', part: 'credits' }, { do: 'audio', track: 'a7' }, { do: 'volume' }]) {
    expect(await answerTo(devices, c.ask(ask))).toMatchObject({ done: false });
  }
  await expect(counting(page)).toBeVisible();
  await pass(page, devices, 30_000);
  expect((await avplayLog(page)).seeks.slice(-1)).toEqual([400_250]);
});

test('without AbortController, a connect request without an answer: the beat and the playlist get through', async ({ context, page, baseURL, devices }) => {
  devices.mute = true;
  // As Chromium 56 is: nothing ends a request that has no answer.
  await page.addInitScript(() => {
    delete (window as { AbortController?: unknown }).AbortController;
  });
  const s = library(devices);
  // Over the network, to the server the connection goes to: an engine has six
  // requests to it at a time.
  const master = '/api/v1/items/film-1/play/master.m3u8';
  s.answers[`${SESSIONS}/s1/beat`] = { forward: devices.url };
  s.answers[master] = { forward: devices.url };
  await onTv(context, page, baseURL!, s, '/player/film-1');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 200_000);
  await connection(devices);
  // Ten minutes, in which the silence gives up try after try.
  for (let i = 0; i < 12; i++) await pass(page, devices, 50_000);
  const beats = () => devices.rest.filter((path) => path.endsWith('/beat')).length;
  const before = beats();
  await pass(page, devices, 31_000);
  await expect.poll(beats).toBeGreaterThan(before);
  let status = 0;
  void page.evaluate((path) => fetch(path).then((res) => res.status), master).then(
    (got) => (status = got),
    () => undefined,
  );
  await expect.poll(() => status, { message: 'the playlist' }).toBe(200);
  expect(devices.connections).toHaveLength(1);
  // It answers at last: let go, and the next try follows.
  devices.mute = false;
  devices.connections[0].answer();
  await connection(devices, 1);
  await expect.poll(() => devices.connections[0].closed).toBe(true);
});

test('an answer refused with 401 is sent again with a new sign-in', async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  s.answers['/api/issuer/token'] = { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } };
  await onTv(context, page, baseURL!, s, '/settings');
  const c = await connection(devices);
  devices.answerRefusals.push(401);
  const id = c.ask({ do: 'pause' });
  await expect
    .poll(() => devices.answers.filter((a) => a.id === id).map((a) => a.authorization))
    .toEqual(['Bearer token-viewer', 'Bearer token-new']);
});

test('a server that did not say what it offers is asked again, and then connected to', async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  let up = false;
  s.answers['/api/config'] = () => (up ? { body: { features: { devices: true } } } : { status: 503 });
  await onTv(context, page, baseURL!, s, '/settings');
  for (let i = 0; i < 5; i++) await pass(page, devices, 1_000);
  expect(devices.connections).toHaveLength(0);
  up = true;
  for (let i = 0; i < 70 && devices.connections.length === 0; i++) await pass(page, devices, 1_000);
  await connection(devices);
});

/** An answer of the server's that waits until the test gives it. */
function held<T>(answer: T): { answers: () => Promise<T>; give(): void; asked: () => number } {
  let give!: () => void;
  const given = new Promise<void>((resolve) => (give = resolve));
  let asked = 0;
  return {
    answers: async () => {
      asked++;
      await given;
      return answer;
    },
    give: () => give(),
    asked: () => asked,
  };
}

test('while the title that ended looks for the next one, an ask is not taken', async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  const next = held({ body: { next: null } });
  s.answers['/api/v1/series/show-1/next-episode'] = next.answers;
  await onTv(context, page, baseURL!, s, '/player/ep-1');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 200_000);
  const c = await connection(devices);
  await page.evaluate(() => window.__avplay!.end());
  await expect.poll(next.asked).toBe(1);
  expect(await answerTo(devices, c.ask({ do: 'forward' }))).toEqual({ done: false, reason: 'not_now' });
  next.give();
});

test('BACK while an asked next is looked for: nothing opens', async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  const next = held({ body: { next: { id: 'ep-2', type: 'episode', parent_id: 'show-1', title: 'Made-up Episode 2' } } });
  s.answers['/api/v1/series/show-1/next-episode'] = next.answers;
  await onTv(context, page, baseURL!, s, '/settings');
  const c = await connection(devices);
  await openInApp(page, '/player/ep-1');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 200_000);
  await expectFocused(page, 'Pause');
  const id = c.ask({ do: 'next' });
  await expect.poll(next.asked).toBe(1);
  await back(page);
  await expect.poll(() => page.url()).toContain('/settings');
  next.give();
  expect(await answerTo(devices, id)).toEqual({ done: false, reason: 'not_now' });
  await pass(page, devices, 1_000);
  expect(page.url()).toContain('/settings');
});

test('waiting for data, the beat and an answer say loading', async ({ context, page, baseURL, devices }) => {
  const { s, c } = await playing(context, page, baseURL!, devices);
  await pass(page, devices, 1_000);
  await page.evaluate(() => window.__avplay!.buffering());
  await pass(page, devices, 1_000);
  await expect.poll(() => s.beats[s.beats.length - 1]).toMatchObject({ state: 'loading' });
  expect(await answerTo(devices, c.ask({ do: 'audio', track: 'a1' }))).toMatchObject({ done: true, state: 'loading' });
});

const focused = (page: Page) =>
  page.locator('[data-focused="true"]').evaluate((el) => (el.getAttribute('aria-label') || el.textContent || '').trim());

/** `key` until `name` has the focus, each press once the one before has
 *  moved it. */
async function walk(page: Page, key: 'right' | 'down', name: string) {
  for (let i = 0; i < 10; i++) {
    const at = await focused(page);
    if (at === name) break;
    await press(page, key);
    await expect.poll(() => focused(page)).not.toBe(at);
  }
  await expectFocused(page, name);
}

/** RIGHT along the player's buttons to `name`, and OK: its menu. */
async function openMenu(page: Page, name: string) {
  await walk(page, 'right', name);
  await press(page, 'ok');
  await expect.poll(() => focused(page)).not.toBe(name);
}

test('an ask leaves the focus in an open menu', async ({ context, page, baseURL, devices }) => {
  const { c } = await playing(context, page, baseURL!, devices);
  await openMenu(page, 'Subtitles');
  const at = await focused(page);
  expect(await answerTo(devices, c.ask({ do: 'pause' }))).toMatchObject({ done: true, state: 'paused' });
  await expect(line(page)).toBeVisible();
  await page.clock.runFor(1_000);
  expect(await focused(page)).toBe(at);
});

test("on the fly, another quality: the tracks go by that quality's names, or by none", async ({ context, page, baseURL, devices }) => {
  const s = library(devices);
  const info = (folder: string) => ({
    duration_ms: 888000,
    mode: 'transcode',
    default_quality: 'auto',
    qualities: ['auto', '720p', '480p'].map((name) => ({ name, label: name })),
    audio_tracks: [
      { rendition: `${folder}0`, language: 'en', channels: 2, label: 'English' },
      { rendition: `${folder}1`, language: 'de', channels: 2, label: 'German' },
    ],
    subtitle_tracks: [],
  });
  s.answers['/api/v1/items/film-1/play/info'] = (route) => {
    const q = new URL(route.request().url()).searchParams.get('q');
    // The names of 480p can't be had.
    return q === '480p' ? { status: 500 } : { body: info(q === '720p' ? 'b' : 'a') };
  };
  await onTv(context, page, baseURL!, s, '/player/film-1');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await stream(page, 200_000);
  await expectFocused(page, 'Pause');
  const c = await connection(devices);
  const beat = () => s.beats[s.beats.length - 1];
  // The names come with a request of their own: a beat follows them.
  const later = async () => {
    await pass(page, devices, 1_000);
    return beat();
  };
  const pick = async (quality: string, opened: number) => {
    await openMenu(page, 'Quality');
    await walk(page, 'down', quality);
    await press(page, 'ok');
    await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(opened);
    expect((await avplayLog(page)).opened[opened - 1]).toContain(`q=${quality}`);
    await stream(page, 200_000);
    await pass(page, devices, 1_000);
  };
  await pick('720p', 2);
  await expect.poll(later).toMatchObject({ audio: 'b0' });
  expect(await answerTo(devices, c.ask({ do: 'audio', track: 'b1' }))).toMatchObject({ done: true });
  await pick('480p', 3);
  // Longer than a beat's pause: what is said now is what stays said.
  await pass(page, devices, 31_000);
  await expect.poll(later).toMatchObject({ state: 'playing' });
  expect(beat()).not.toHaveProperty('audio');
  expect(await answerTo(devices, c.ask({ do: 'audio', track: 'a1' }))).toEqual({ done: false, reason: 'cannot_play' });
});

/** The page's JavaScript heap in use, after the engine collected. */
async function heap(page: Page): Promise<number> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.collectGarbage');
  await cdp.send('HeapProfiler.collectGarbage');
  const { usedSize } = await cdp.send('Runtime.getHeapUsage');
  await cdp.detach();
  return usedSize;
}

test('what has come down the connection is not kept: 12 MB later the memory is what it was', async ({ context, page, baseURL, devices }) => {
  test.slow();
  await onTv(context, page, baseURL!, library(devices), '/settings');
  const c = await connection(devices);
  const said = framed('device', { ref: 'd_other', name: 'Another device', kind: 'phone', connected: true, playing: { title: 'x'.repeat(900) } });
  const send = async (mb: number) => {
    for (let i = 0; i < mb; i++) {
      c.write(said.repeat(Math.ceil(1_000_000 / said.length)));
      // Read before more is sent: an ask behind it is answered.
      await answerTo(devices, c.ask({ do: 'pause', until: devices.now() + 60_000 }));
    }
  };
  await send(1);
  const before = await heap(page);
  await send(12);
  const grown = (await heap(page)) - before;
  expect(grown, `the heap grew by ${grown} bytes`).toBeLessThan(2_000_000);
  expect(devices.connections).toHaveLength(1);
});
