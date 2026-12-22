// The browser's player (hls.js) and a title whose master playlist cannot be
// loaded: once hls.js's own tries are over, the error screen shows, by what the
// master answers. A playlist or a segment that fails with the master loaded is
// still asked for again. The page's clock is run by the test, past the waits
// between hls.js's tries.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { SCREENS } from '../fixtures/screens';
import { expectFocused, press } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film');
const ITEM = '/api/v1/items/demo-sintel';
const MASTER = `${ITEM}/play/master.m3u8`;
const PLAYLIST = `${ITEM}/play/v.m3u8`;
const SEGMENT = `${ITEM}/play/s0.ts`;
const FAILED = 'Playback failed. This title could not be played.';

const playlist = (text: string): Answer => ({ raw: Buffer.from(text), contentType: 'application/vnd.apple.mpegurl' });

/** The title on the player, with these answers for its stream. */
async function open(context: BrowserContext, page: Page, baseURL: string, stream: Answers) {
  await page.clock.install();
  const seen = await serve(context, page, baseURL, {
    ...film?.answers,
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    ...stream,
  });
  await page.goto('/player/demo-sintel');
  const asked = (path: string): number => seen.filter((r) => r.path.split('?')[0] === path).length;
  return { asked };
}

/** Runs the page's clock on until `done`, past the waits between tries. */
const runUntil = (page: Page, done: () => boolean | Promise<boolean>): Promise<void> =>
  expect
    .poll(
      async () => {
        await page.clock.runFor(2000);
        return done();
      },
      { timeout: 20_000, intervals: [100] },
    )
    .toBe(true);

test('a master answered 404 shows the error screen, with no Try again', async ({ context, page, baseURL }) => {
  await open(context, page, baseURL!, { [MASTER]: { status: 404 } });
  await runUntil(page, () => page.getByText(FAILED).isVisible());
  await expect(page.getByText('Try again')).toHaveCount(0);
  await expect(page.getByText('Preparing your title…')).toHaveCount(0);
  await expect(page.getByText('Buffering…')).toHaveCount(0);
});

test('a master answered 500 shows the error screen after the tries, and Try again asks for it again', async ({ context, page, baseURL }) => {
  const { asked } = await open(context, page, baseURL!, { [MASTER]: { status: 500 } });
  await runUntil(page, () => page.getByText(FAILED).isVisible());
  await expect(page.getByText('Try again')).toBeVisible();
  await expect(page.getByText('Buffering…')).toHaveCount(0);
  // The player's own tries, then the screen's one question.
  const before = asked(MASTER);
  expect(before).toBeGreaterThan(2);
  await press(page, 'right');
  await expectFocused(page, 'Try again');
  await press(page, 'ok');
  await runUntil(page, () => asked(MASTER) > before);
});

test('a master that is no playlist shows the error screen', async ({ context, page, baseURL }) => {
  await open(context, page, baseURL!, { [MASTER]: playlist('not a playlist') });
  await runUntil(page, () => page.getByText(FAILED).isVisible());
  await expect(page.getByText('Try again')).toBeVisible();
});

const MASTER_OK = playlist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nv.m3u8\n');
const PLAYLIST_OK = playlist('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\ns0.ts\n#EXT-X-ENDLIST\n');

// More asks than hls.js makes by itself: the last ones are the player's, after
// hls.js has given up.
for (const [what, path, tries, stream] of [
  ['playlist', PLAYLIST, 5, { [PLAYLIST]: { status: 500 } }],
  ['segment', SEGMENT, 7, { [PLAYLIST]: PLAYLIST_OK, [SEGMENT]: { status: 500 } }],
] as const) {
  test(`a ${what} that fails with the master loaded is asked for again, with no error screen`, async ({ context, page, baseURL }) => {
    const { asked } = await open(context, page, baseURL!, { [MASTER]: MASTER_OK, ...stream });
    await runUntil(page, () => asked(path) > tries);
    await expect(page.getByText('Playback failed')).toHaveCount(0);
    expect(asked(MASTER)).toBe(1);
  });
}
