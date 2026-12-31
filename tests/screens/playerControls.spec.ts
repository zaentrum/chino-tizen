// The player's control bar and the remote: DOWN with the bar hidden shows it,
// as UP does, and moves nothing; with the bar shown it moves the focus. The
// page is a TV with a stand-in for AVPlay (tests/fixtures/avplay.ts); its
// clock is stopped, and the seconds until the bar hides are run by hand.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import { expectFocused, press } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film');
const ITEM = '/api/v1/items/demo-sintel';

const ANSWERS = {
  ...film?.answers,
  '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
  [`${ITEM}/progress`]: { body: { position_sec: 0 } },
  [`${ITEM}/segments`]: { body: { segments: [{ kind: 'intro', start_ms: 40_000, end_ms: 120_000 }] } },
};

/** The control bar, which fades out and in. */
const bar = (page: Page) => page.getByRole('heading', { name: 'Sintel' }).locator('xpath=ancestor::div[contains(@style, "opacity")][1]');

/** The player on the title, playing to `ms`, with `settings` kept on the TV. */
async function playing(context: BrowserContext, page: Page, baseURL: string, ms: number, settings?: object): Promise<void> {
  await installAvplay(page);
  await launch(context, page, baseURL, { answers: ANSWERS, path: '/player/demo-sintel' }, false);
  if (settings) {
    // The app reads its settings as it starts: kept, and started again.
    await page.evaluate((kept) => localStorage.setItem('chino.settings', kept), JSON.stringify(settings));
    await page.reload();
  }
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBeGreaterThan(0);
  await page.evaluate((to) => {
    window.__avplay!.ready();
    window.__avplay!.time(to);
  }, ms);
  await expectFocused(page, 'Pause');
}

async function hide(page: Page): Promise<void> {
  await page.clock.runFor(4000);
  await expect(bar(page)).toHaveCSS('opacity', '0');
}

test('DOWN with the control bar hidden shows the bar and leaves the focus where it was', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!, 10_000);
  await hide(page);
  await press(page, 'down');
  await expect(bar(page)).toHaveCSS('opacity', '1');
  await expectFocused(page, 'Pause');
});

test('DOWN that shows a hidden bar does not move the focus it could move', async ({ context, page, baseURL }) => {
  // From the skip button above the bar, DOWN has somewhere to go.
  await playing(context, page, baseURL!, 50_000, { autoSkipIntro: false });
  await expect(page.getByText('Skip Intro')).toBeVisible();
  await press(page, 'up');
  await expectFocused(page, 'Skip Intro');
  await hide(page);
  await press(page, 'down');
  await expect(bar(page)).toHaveCSS('opacity', '1');
  await expectFocused(page, 'Skip Intro');
});

test('DOWN with the control bar shown moves the focus', async ({ context, page, baseURL }) => {
  // Without auto-skip the intro is a button above the bar.
  await playing(context, page, baseURL!, 50_000, { autoSkipIntro: false });
  await expect(page.getByText('Skip Intro')).toBeVisible();
  await press(page, 'up');
  await expectFocused(page, 'Skip Intro');
  await press(page, 'down');
  await expect(page.locator('[data-focused="true"]')).toHaveAttribute('aria-label', /.+/);
  await expect(bar(page)).toHaveCSS('opacity', '1');
});

/** The remote's fast forward, a key no keyboard has. */
const forward = (page: Page) => page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 417, bubbles: true })));

// The TV's player takes no seek while one is under way (the stand-in refuses
// it, as AVPlay does): a second press is not to be lost in it.
test('a fast forward pressed while a seek is under way is made after it', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!, 200_000);
  await page.evaluate(() => window.__avplay!.holdSeeks());
  await forward(page);
  await forward(page);
  await expect.poll(async () => (await avplayLog(page)).seeks).toEqual([230_000]);
  await page.evaluate(() => window.__avplay!.seeked());
  await expect.poll(async () => (await avplayLog(page)).seeks).toEqual([230_000, 260_000]);
});

// A stream that is slow to deliver: the seek is under way for longer than the
// app waits for its answer.
test('a fast forward pressed during a seek slower than 20 s is made once that is done', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!, 200_000);
  await page.evaluate(() => window.__avplay!.holdSeeks());
  await forward(page);
  await page.clock.runFor(1_000);
  await forward(page);
  await page.clock.runFor(20_000);
  expect((await avplayLog(page)).seeks).toEqual([230_000]);
  await page.evaluate(() => window.__avplay!.seeked());
  await expect.poll(async () => (await avplayLog(page)).seeks).toEqual([230_000, 260_000]);
});
