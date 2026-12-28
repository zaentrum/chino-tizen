// The credits with no setting of their own (16.C4): the countdown takes their
// place where auto-play next is on and an episode follows, and they play
// everywhere else, whatever an older build kept for auto-skip credits.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { serve, type Answers } from '../fixtures/fakeServer';
import { installAvplay } from '../fixtures/avplay';
import { SCREENS } from '../fixtures/screens';

const series = SCREENS.find((s) => s.name === 'a series')!;

const episode = (n: number) => ({
  id: `show-1-s1e${n}`,
  type: 'episode',
  title: `Episode ${n}`,
  season_number: 1,
  episode_number: n,
  parent_id: 'show-1',
  duration_ms: 888000,
});
const film = { id: 'demo-sintel', type: 'movie', title: 'Film 1', duration_ms: 888000 };

/** What playing `item` asks for; its credits are where the player is put. */
function playable(item: { id: string }): Answers {
  const at = `/api/v1/items/${item.id}`;
  return {
    ...series.answers,
    '/api/config': { body: { features: {} } },
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    [at]: { body: item },
    [`${at}/progress`]: { body: { position_sec: 0 } },
    [`${at}/subtitles`]: { body: { subtitles: [] } },
    [`${at}/segments`]: { body: { segments: [{ id: 'c1', kind: 'credits', start_ms: 500, end_ms: 600000 }] } },
    [`${at}/play/info`]: { body: { duration_ms: 888000, mode: 'packaged', audio_tracks: [], subtitle_tracks: [] } },
    [`${at}/play/master.m3u8`]: { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' },
    '/api/v1/series/show-1/next-episode': { body: { next: episode(2) } },
  };
}

/** `item` playing, its position inside the credits, the TV keeping `kept`. */
async function intoCredits(context: BrowserContext, page: Page, baseURL: string, item: { id: string }, kept: object): Promise<void> {
  await serve(context, page, baseURL, playable(item));
  await page.addInitScript((value) => localStorage.setItem('chino.settings', value), JSON.stringify(kept));
  await installAvplay(page);
  await page.goto('/');
  await page.evaluate((id) => {
    history.pushState({ depth: 1 }, '', `/player/${id}`);
    dispatchEvent(new PopStateEvent('popstate'));
  }, item.id);
  await expect.poll(() => page.evaluate(() => window.__avplay!.log.opened.length)).toBe(1);
  await page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(1000);
  });
}

const countdown = (page: Page) => page.getByText(/Skipping credits in/);

test('auto-play next on, an episode with a next one: the countdown takes the credits’ place, from 3 s', async ({ context, page, baseURL }) => {
  await intoCredits(context, page, baseURL!, episode(1), {});
  await expect(countdown(page)).toHaveText('Skipping credits in 3…');
});

for (const [what, item, kept] of [
  ['auto-play next off', episode(1), { autoPlayNext: false, autoSkipCredits: true }],
  ['a film, which nothing follows', film, { autoSkipCredits: true }],
] as const) {
  test(`${what}: the credits play, with no countdown, whatever was kept for auto-skip credits`, async ({ context, page, baseURL }) => {
    const answered = page.waitForResponse((r) => r.url().includes('/segments'));
    await intoCredits(context, page, baseURL!, item, kept);
    await answered;
    await page.waitForTimeout(1500);
    // Looked at once: a countdown that runs out is gone again after 3 s, which
    // a waiting check would take for none.
    expect(await countdown(page).count()).toBe(0);
    expect(await page.evaluate(() => window.__avplay!.log.opened.length), 'the title still plays').toBe(1);
  });
}
