// A play the lost network stopped goes on, when the network is back, with
// what it was: the second it had reached, the audio, the subtitles and the
// quality the viewer chose. A play the viewer paused is not stopped by the
// network. The page is a TV with a stand-in for AVPlay (tests/fixtures/avplay.ts)
// that the test tells what the stream does; the page's clock is stopped, and
// the six seconds a stall takes are run by hand.
import { expect, test, type Page, type Route } from '@playwright/test';
import type { Answers } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import { expectFocused, focused, press } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film');
const ITEM = '/api/v1/items/demo-sintel';

/** A title with a saved position of 100 s, two subtitles and a ladder of two qualities. */
const ANSWERS = {
  ...film?.answers,
  '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
  [`${ITEM}/progress`]: { body: { position_sec: 100 } },
  [`${ITEM}/subtitles`]: {
    body: {
      subtitles: [
        { id: 'sub-en', lang: 'en', label: 'English', format: 'webvtt' },
        { id: 'sub-de', lang: 'de', label: 'Deutsch', format: 'webvtt' },
      ],
    },
  },
  [`${ITEM}/play/info`]: {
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
  },
};

/** Opens the player on the title, plays it, and says it plays to `ms`. */
async function play(page: Page, ms: number): Promise<void> {
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBeGreaterThan(0);
  await page.evaluate((to) => {
    window.__avplay!.ready();
    window.__avplay!.time(to);
  }, ms);
}

/** The stream waits for data, the network is lost, and the six seconds of a stall pass: the play stopped. */
async function stall(page: Page, set: (lost: boolean) => Promise<void>): Promise<void> {
  await page.evaluate(() => window.__avplay!.buffering());
  await set(true);
  await page.clock.runFor(7000);
  await expect(page.getByText('Try again')).toBeVisible();
  await expect(page.getByText('not connected')).toHaveCount(1);
}

/** Moves the focus along the control bar to `label`. */
async function focusControl(page: Page, label: string): Promise<void> {
  for (let i = 0; i < 12 && (await focused(page)) !== label; i++) await press(page, 'right');
  await expectFocused(page, label);
}

/** Opens the menu of `button` and picks the row called `row`. */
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

test('a play that reached a second goes on at that second when the network is back, not at the saved position', async ({ context, page, baseURL }) => {
  await installAvplay(page);
  const net = await launch(context, page, baseURL!, { answers: ANSWERS, path: '/player/demo-sintel' }, false);
  await play(page, 1234_500);
  // The play started at the saved position.
  expect((await avplayLog(page)).seeks).toEqual([100_000]);

  await stall(page, net.set);
  await net.set(false);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  expect((await avplayLog(page)).seeks).toEqual([100_000, 1234_000]);
});

test('a play started over that reached 1 second goes on at that second, not at the saved position', async ({ context, page, baseURL }) => {
  await installAvplay(page);
  const net = await launch(context, page, baseURL!, { answers: ANSWERS, path: '/player/demo-sintel?startover=1' }, false);
  await play(page, 1_400);
  // From the head: no seek.
  expect((await avplayLog(page)).seeks).toEqual([]);

  await stall(page, net.set);
  await net.set(false);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  // Second 1 is not worth a seek, and the saved position of 100 s is not where it goes.
  expect((await avplayLog(page)).seeks).toEqual([]);
});

test('a play started over that stalled before it played goes on from the head, not at the saved position', async ({ context, page, baseURL }) => {
  await installAvplay(page);
  const net = await launch(context, page, baseURL!, { answers: ANSWERS, path: '/player/demo-sintel?startover=1' }, false);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await page.evaluate(() => window.__avplay!.buffering());
  await net.set(true);
  await page.clock.runFor(7000);
  await expect(page.getByText('Try again')).toBeVisible();
  await net.set(false);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  expect((await avplayLog(page)).seeks).toEqual([]);
});

test('a play goes on with the audio, the subtitles and the quality the viewer chose', async ({ context, page, baseURL }) => {
  await installAvplay(page);
  const net = await launch(context, page, baseURL!, { answers: ANSWERS, path: '/player/demo-sintel' }, false);
  await play(page, 200_000);
  await expectFocused(page, 'Pause');
  await pick(page, 'Audio track', /^German/);
  await pick(page, 'Subtitles', 'German');
  await pick(page, 'Quality', '1080p');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  const before = await avplayLog(page);
  expect(before.opened[1]).toContain('q=1080p');
  expect(before.selected.filter(([type, index]) => type === 'AUDIO' && index === 2)).toHaveLength(1);

  // The reloaded stream plays again, to where it got.
  await page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(210_000);
  });
  await stall(page, net.set);
  await net.set(false);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(3);
  const after = await avplayLog(page);
  // The quality it asked for with.
  expect(after.opened[2]).toContain('q=1080p');
  expect(after.opened[2]).not.toContain('q=auto');
  // The audio the viewer picked goes on as the stream plays.
  const audioPicks = async (): Promise<number> =>
    (await avplayLog(page)).selected.filter(([type, index]) => type === 'AUDIO' && index === 2).length;
  const picksBefore = await audioPicks();
  await page.evaluate(() => window.__avplay!.ready());
  await expect.poll(audioPicks).toBe(picksBefore + 1);

  // The subtitle the viewer picked is the one checked in the menu.
  await page.evaluate(() => window.__avplay!.time(211_000));
  await focusControl(page, 'Subtitles');
  await press(page, 'ok');
  await expect(page.locator('[data-focusable]', { hasText: 'German' }).locator('svg')).toHaveCount(1);
  await expect(page.locator('[data-focusable]', { hasText: 'English' }).locator('svg')).toHaveCount(0);
});

test('a play the viewer paused does not fail when the network is lost', async ({ context, page, baseURL }) => {
  await installAvplay(page);
  const net = await launch(context, page, baseURL!, { answers: ANSWERS, path: '/player/demo-sintel' }, false);
  await play(page, 300_000);
  // The stream waits for data, and the viewer pauses meanwhile.
  await page.evaluate(() => window.__avplay!.buffering());
  await expectFocused(page, 'Pause');
  await press(page, 'ok');
  await expectFocused(page, 'Play');

  await net.set(true);
  await page.clock.runFor(12_000);
  await expect(page.locator('[data-network-notice]')).toBeVisible();
  await expect(page.getByText('Try again')).toHaveCount(0);
  await expect(page.getByText('Playback failed')).toHaveCount(0);
  expect((await avplayLog(page)).opened).toHaveLength(1);
});

/** The title's own answer, held (never answered) for its asks that `hold` says. */
function itemAnswers(hold: (ask: number) => boolean): Answers {
  const original = film!.answers[ITEM];
  let asks = 0;
  return {
    ...ANSWERS,
    [ITEM]: async (route: Route) => {
      asks += 1;
      if (hold(asks)) return new Promise<never>(() => undefined);
      return typeof original === 'function' ? original(route) : original;
    },
  };
}

test('a start that fails again goes on with the second, the subtitles and the quality of the play before it', async ({ context, page, baseURL }) => {
  await installAvplay(page);
  // The second start's own load never answers; the third is as any.
  const answers = itemAnswers((ask) => ask === 2);
  const net = await launch(context, page, baseURL!, { answers, path: '/player/demo-sintel' }, false);
  await play(page, 200_000);
  await expectFocused(page, 'Pause');
  await pick(page, 'Subtitles', 'German');
  await pick(page, 'Quality', '1080p');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  await page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(1234_500);
  });

  // The network is lost, and the play stops; it is back, and the start that goes on waits for its load.
  await stall(page, net.set);
  await net.set(false);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  // Lost again before that load answers: the start stops too.
  await net.set(true);
  await page.clock.runFor(7000);
  await expect(page.getByText('Try again')).toBeVisible();
  await expect(page.getByText('not connected')).toHaveCount(1);

  await net.set(false);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(3);
  const log = await avplayLog(page);
  expect(log.opened[2]).toContain('q=1080p');
  expect(log.seeks[log.seeks.length - 1]).toBe(1234_000);
  await page.evaluate(() => window.__avplay!.ready());
  await page.evaluate(() => window.__avplay!.time(1235_000));
  await focusControl(page, 'Subtitles');
  await press(page, 'ok');
  await expect(page.locator('[data-focusable]', { hasText: 'German' }).locator('svg')).toHaveCount(1);
  await expect(page.locator('[data-focusable]', { hasText: 'English' }).locator('svg')).toHaveCount(0);
});

test('a play that reached less than a second and was no start over goes on from there, not at the saved position', async ({ context, page, baseURL }) => {
  await installAvplay(page);
  // The saved position cannot be read the first time: the play starts at the head.
  let progressAsks = 0;
  const answers: Answers = {
    ...ANSWERS,
    [`${ITEM}/progress`]: () => {
      progressAsks += 1;
      return progressAsks === 1 ? { status: 500 } : { body: { position_sec: 100 } };
    },
  };
  const net = await launch(context, page, baseURL!, { answers, path: '/player/demo-sintel' }, false);
  await play(page, 600);
  expect((await avplayLog(page)).seeks).toEqual([]);

  await stall(page, net.set);
  await net.set(false);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  // Second 0 is where it got to: the saved 100 s, which the second start can read, is not.
  expect(progressAsks).toBe(2);
  expect((await avplayLog(page)).seeks).toEqual([]);
});

test('Try again pressed while the start that the network\'s return made is under way starts one load', async ({ context, page, baseURL }) => {
  await installAvplay(page);
  const net = await launch(context, page, baseURL!, { answers: ANSWERS, path: '/player/demo-sintel' }, false);
  await play(page, 300_000);
  // Lost as the page's own events say it (the fake server goes on answering), so the page can say it back in one moment with a key.
  await page.evaluate(() => window.__avplay!.buffering());
  await page.evaluate(() => {
    window.__netDown = true;
    window.dispatchEvent(new Event('offline'));
  });
  await page.clock.runFor(7000);
  await expect(page.getByText('Try again')).toBeVisible();
  const asksOf = (): number => net.seen.filter((s) => s.method === 'GET' && s.path.split('?')[0] === ITEM).length;
  expect(asksOf()).toBe(1);
  await expectFocused(page, 'Back');
  await press(page, 'left');
  if ((await focused(page)) !== 'Try again') await press(page, 'right');
  await expectFocused(page, 'Try again');

  // The network is back and the viewer presses Try again in the same moment.
  await page.evaluate(() => {
    window.__netDown = false;
    window.dispatchEvent(new Event('online'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
  });
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  await page.waitForTimeout(500);
  expect(asksOf()).toBe(2);
  expect((await avplayLog(page)).opened).toHaveLength(2);
});
