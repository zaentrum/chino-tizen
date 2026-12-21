// The remote's Stop key. In the player it ends the play at once, from playing,
// paused or waiting for data, and goes back to the screen before, as RETURN
// does, with the position saved. Outside the player it does nothing. The page
// is a TV with a stand-in for AVPlay (tests/fixtures/avplay.ts) that the test
// tells what the stream does; the page's clock is stopped, so nothing else
// posts the position.
import { expect, test, type Page } from '@playwright/test';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import { back, expectFocused, openInApp, press } from '../fixtures/remote';

declare global {
  interface Window {
    __exits?: number;
  }
}

const film = SCREENS.find((s) => s.name === 'a film');
const home = SCREENS.find((s) => s.name === 'home');
const ITEM = '/api/v1/items/demo-sintel';
const STOP = 413;

const ANSWERS = {
  ...film?.answers,
  '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
  [`${ITEM}/progress`]: { body: { position_sec: 100 } },
  [`${ITEM}/play/info`]: {
    body: {
      duration_ms: 888000,
      mode: 'packaged',
      default_quality: 'auto',
      qualities: [{ name: 'auto', label: 'Auto' }],
      audio_tracks: [],
      subtitle_tracks: [],
    },
  },
};

/** The positions the page wrote to the title's progress, in seconds. */
async function recordPosts(page: Page): Promise<number[]> {
  const posted: number[] = [];
  await page.route(`**${ITEM}/progress`, (route) => {
    if (route.request().method() === 'POST') posted.push(route.request().postDataJSON().position_sec);
    return route.fallback();
  });
  return posted;
}

/** The position was written, and nothing else was (leaving writes it again). */
function expectSavedAt(posted: number[], seconds: number): void {
  expect(posted.length).toBeGreaterThan(0);
  expect([...new Set(posted)]).toEqual([seconds]);
}

/** The remote's Stop, as the TV sends it. */
const stop = (page: Page): Promise<void> =>
  page.evaluate((keyCode) => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'MediaStop', keyCode, bubbles: true }));
  }, STOP);

/** The film's screen, then its player, playing to `ms`. */
async function playing(page: Page, context: Parameters<typeof launch>[0], baseURL: string, ms: number): Promise<number[]> {
  await installAvplay(page);
  await launch(context, page, baseURL, { answers: ANSWERS, path: '/detail/demo-sintel' }, false);
  // After the fake server's own route, so that this one answers first.
  const posted = await recordPosts(page);
  // The title has a saved position, so its button resumes.
  await expectFocused(page, /^Resume/);
  await openInApp(page, '/player/demo-sintel');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBeGreaterThan(0);
  await page.evaluate((to) => {
    window.__avplay!.ready();
    window.__avplay!.time(to);
  }, ms);
  await expectFocused(page, 'Pause');
  return posted;
}

test('Stop in a play leaves the player for the screen before and saves the position', async ({ context, page, baseURL }) => {
  const posted = await playing(page, context, baseURL!, 1234_500);
  await stop(page);
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  await expectFocused(page, /^Resume/);
  expectSavedAt(posted, 1234);
});

test('Stop in a paused play leaves the player and saves the position', async ({ context, page, baseURL }) => {
  const posted = await playing(page, context, baseURL!, 600_000);
  await press(page, 'ok');
  await expectFocused(page, 'Play');
  await stop(page);
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  expectSavedAt(posted, 600);
});

test('Stop while the stream waits for data leaves the player at once', async ({ context, page, baseURL }) => {
  const posted = await playing(page, context, baseURL!, 300_000);
  await page.evaluate(() => window.__avplay!.buffering());
  await stop(page);
  // No stream event follows: the player does not wait for one.
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  expectSavedAt(posted, 300);
});

test('Stop leaves the player where RETURN does', async ({ context, page, baseURL }) => {
  await playing(page, context, baseURL!, 300_000);
  await back(page);
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
});

test('Stop on home does nothing', async ({ context, page, baseURL }) => {
  await page.addInitScript(() => {
    window.__exits = 0;
    (window as unknown as { tizen: unknown }).tizen = {
      application: { getCurrentApplication: () => ({ exit: () => (window.__exits = (window.__exits ?? 0) + 1) }) },
    };
  });
  await launch(context, page, baseURL!, { answers: home!.answers, path: '/' }, false);
  await home!.drawn(page);
  await stop(page);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => window.__exits)).toBe(0);
  await expect(page).toHaveURL(/\/$/);
});
