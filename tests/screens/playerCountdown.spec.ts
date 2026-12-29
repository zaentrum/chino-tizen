// The countdown before a skip stands while the title is paused (section
// 11.8.2), and goes on from the second it stood at. The page's clock is
// stopped: only the test moves the countdown. Any key of the remote cancels a
// countdown, so what pauses without one here is the app hidden, and what plays
// on without one is the TV's player itself.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import type { Answers } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import { expectFocused, press, stopClock } from '../fixtures/remote';

const series = SCREENS.find((s) => s.name === 'a series')!;
const ID = 'show-1-s1e1';
const ITEM = `/api/v1/items/${ID}`;
const SESSIONS = '/api/v1/play/sessions';
const NEXT = '/api/v1/series/show-1/next-episode';
const episode = (n: number) => ({
  id: `show-1-s1e${n}`,
  type: 'episode',
  title: `Episode ${n}`,
  season_number: 1,
  episode_number: n,
  parent_id: 'show-1',
  duration_ms: 888000,
});

// An intro from 100 s to 160 s, and credits from 600 s to the end.
const INTRO_END = 160_250;
const KEYS = { playPause: 10252, pause: 19, rewind: 412, forward: 417 };

const ANSWERS: Answers = {
  ...series.answers,
  '/api/config': { body: { features: {} } },
  '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
  [ITEM]: { body: episode(1) },
  [`${ITEM}/progress`]: { body: { position_sec: 0 } },
  [`${ITEM}/subtitles`]: { body: { subtitles: [] } },
  [`${ITEM}/segments`]: {
    body: {
      segments: [
        { id: 'i1', kind: 'intro', start_ms: 100_000, end_ms: 160_000 },
        { id: 'c1', kind: 'credits', start_ms: 600_000, end_ms: 888_000 },
      ],
    },
  },
  [`${ITEM}/play/info`]: { body: { duration_ms: 888000, mode: 'packaged', audio_tracks: [], subtitle_tracks: [] } },
  [`${ITEM}/play/master.m3u8`]: { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' },
  [NEXT]: { body: { next: episode(2) } },
  [SESSIONS]: { status: 201, body: { id: 's1', stream: 'pass-1', expiresAt: '2026-12-13T00:00:00Z', beatSeconds: 30, maxHeight: 2160 } },
  [`${SESSIONS}/s1`]: { status: 204 },
  [`${SESSIONS}/s1/beat`]: { status: 204 },
};

const card = (page: Page) => page.getByText(/^Skipping (intro|credits) in/);
const skipsIn = (page: Page, what: 'intro' | 'credits', n: number) => expect(card(page)).toHaveText(`Skipping ${what} in ${n}…`);
const seeks = async (page: Page) => (await avplayLog(page)).seeks;
/** Seconds of the page's clock go by. */
const pass = (page: Page, seconds: number) => page.clock.runFor(seconds * 1000);
const at = (page: Page, sec: number) => page.evaluate((ms) => window.__avplay!.time(ms), sec * 1000);
const resume = (page: Page) => page.evaluate(() => window.__avplay!.resume());
const key = (page: Page, name: keyof typeof KEYS) =>
  page.evaluate((keyCode) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { keyCode, bubbles: true }));
  }, KEYS[name]);
/** The TV hides the app (Home, another source), or shows it again. */
const visibility = (page: Page, now: 'hidden' | 'visible') =>
  page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }, now);

/** The episode playing at 50 s, before its intro. */
async function playing(context: BrowserContext, page: Page, baseURL: string): Promise<void> {
  await stopClock(page);
  await installAvplay(page);
  await launch(context, page, baseURL, { answers: ANSWERS, path: `/player/${ID}` }, false);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  const segments = page.waitForResponse((r) => r.url().includes('/segments')).catch(() => undefined);
  await page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(50_000);
  });
  await Promise.race([segments, page.waitForTimeout(500)]);
}

for (const [what, sec, jumped] of [
  ['intro', 100, [INTRO_END]],
  ['credits', 600, [888_000]],
] as const) {
  test(`${what}: the app hidden with one second left, a minute passes, and nothing is skipped`, async ({ context, page, baseURL }) => {
    await playing(context, page, baseURL!);
    await at(page, sec);
    await skipsIn(page, what, 3);
    await pass(page, 2);
    await skipsIn(page, what, 1);
    await visibility(page, 'hidden');
    await pass(page, 60);
    await visibility(page, 'visible');
    await pass(page, 5);
    await skipsIn(page, what, 1);
    expect(await seeks(page)).toEqual([]);
    // The TV's player plays on: from the second it stood at.
    await resume(page);
    await pass(page, 1);
    await expect.poll(() => seeks(page)).toEqual(jumped);
  });
}

test('paused twice, the countdown goes on each time from where it stood', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!);
  await at(page, 100);
  await skipsIn(page, 'intro', 3);
  for (const stood of [2, 1]) {
    await pass(page, 1);
    await skipsIn(page, 'intro', stood);
    await visibility(page, 'hidden');
    await pass(page, 60);
    await visibility(page, 'visible');
    await skipsIn(page, 'intro', stood);
    await resume(page);
  }
  expect(await seeks(page)).toEqual([]);
  await pass(page, 1);
  await expect.poll(() => seeks(page)).toEqual([INTRO_END]);
});

test('a title that waits for its stream is not paused: the countdown goes on', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!);
  await at(page, 100);
  await skipsIn(page, 'intro', 3);
  await page.evaluate(() => window.__avplay!.buffering());
  await pass(page, 3);
  await expect.poll(() => seeks(page)).toEqual([INTRO_END]);
});

test('a jump into the intro while paused brings the card, standing, also once the seek has buffered', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!);
  await at(page, 95);
  await key(page, 'pause');
  await key(page, 'forward');
  await skipsIn(page, 'intro', 3);
  // AVPlay buffers for the seek and is done, still paused.
  await page.evaluate(() => {
    window.__avplay!.buffering();
    window.__avplay!.ready();
  });
  await pass(page, 60);
  await skipsIn(page, 'intro', 3);
  expect(await seeks(page)).toEqual([125_000]);
});

test('a jump out of the part takes the card away, a jump back brings it from the full number', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!);
  await at(page, 100);
  await pass(page, 2);
  await skipsIn(page, 'intro', 1);
  await visibility(page, 'hidden');
  await at(page, 50);
  await expect(card(page)).toHaveCount(0);
  await pass(page, 60);
  await at(page, 100);
  await skipsIn(page, 'intro', 3);
  expect(await seeks(page)).toEqual([]);
  await resume(page);
  await at(page, 50);
  await pass(page, 5);
  expect(await seeks(page)).toEqual([]);
});

test('a key while the countdown stands cancels it, and skip intro still skips, paused', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!);
  await at(page, 95);
  await key(page, 'pause');
  await key(page, 'forward');
  await skipsIn(page, 'intro', 3);
  await press(page, 'up');
  await expect(card(page)).toHaveCount(0);
  await press(page, 'up');
  await expectFocused(page, 'Skip Intro');
  await press(page, 'ok');
  await expect.poll(() => seeks(page)).toEqual([125_000, INTRO_END]);
});

test('cancelled, then paused and played: nothing is skipped', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!);
  await at(page, 100);
  await skipsIn(page, 'intro', 3);
  // The remote's pause cancels it, as any key does.
  await key(page, 'pause');
  await expect(card(page)).toHaveCount(0);
  await key(page, 'playPause');
  await pass(page, 10);
  await at(page, 50);
  await at(page, 101);
  await pass(page, 10);
  await expect(card(page)).toHaveCount(0);
  expect(await seeks(page)).toEqual([]);
});
