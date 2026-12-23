// Marking a whole show marks its episodes (change 6.C28): the show's screen
// shows what the server then answers, driven by the remote's keys against the
// fake server.
import { expect, test, type Page } from '@playwright/test';
import { serve, type Answers } from '../fixtures/fakeServer';
import { title } from '../fixtures/library';
import { expectFocused, press, stopClock } from '../fixtures/remote';

const SHOW = { id: 'show-teapots', type: 'series', title: 'Quibbleton Teapots' };

/** A show of two episodes. A mark the server takes is the show's and the
 *  episodes'; with `down` it answers 502 and writes nothing. */
function server(state: { marked: boolean; down: boolean; sent: string[] }): Answers {
  const stamp = () => (state.marked ? '2026-12-01T10:00:00Z' : null);
  const episodes = () =>
    [1, 2].map((n) => ({ id: `teapot-${n}`, type: 'episode', title: `Part ${n}`, season_number: 1, episode_number: n, watched_at: stamp() }));
  return {
    ...title(SHOW, {}),
    [`/api/v1/items/${SHOW.id}`]: () => ({ body: { ...SHOW, watched_at: stamp() } }),
    [`/api/v1/series/${SHOW.id}/episodes`]: () => ({ body: { seasons: [{ season: 1, episodes: episodes() }] } }),
    [`/api/v1/me/items/${SHOW.id}/watched`]: (route) => {
      state.sent.push(route.request().method());
      if (state.down) return { status: 502 };
      state.marked = route.request().method() === 'POST';
      return { status: 204 };
    },
  };
}

async function open(page: Page, context: Parameters<typeof serve>[0], baseURL: string, state: Parameters<typeof server>[0]) {
  await stopClock(page);
  const seen = await serve(context, page, baseURL, server(state));
  await page.goto(`/detail/${SHOW.id}`);
  await expectFocused(page, /^Play/);
  await expect(page.getByLabel(/^Mark episode as/)).toHaveCount(2);
  return () => seen.filter((r) => r.path.includes('/episodes')).length;
}

const checked = (page: Page) => page.getByLabel('Mark episode as unwatched', { exact: true });
const unchecked = (page: Page) => page.getByLabel('Mark episode as watched', { exact: true });
const marked = (page: Page) => page.getByLabel('Mark as unwatched', { exact: true });
const unmarked = (page: Page) => page.getByLabel('Mark as watched', { exact: true });

test('6.C28: a show’s mark, mark again and unmark show on its episode rows and Play', async ({ context, page, baseURL }) => {
  const state = { marked: false, down: false, sent: [] as string[] };
  const reads = await open(page, context, baseURL!, state);
  await expectFocused(page, 'Play S01E01');
  await press(page, 'right', 'right', 'ok', 'ok'); // mark as watched, Today
  await expect(checked(page)).toHaveCount(2);
  await expect(marked(page)).toBeVisible();

  const before = reads();
  await press(page, 'right');
  await expectFocused(page, 'mark again');
  await press(page, 'ok', 'ok');
  await expect.poll(reads).toBeGreaterThan(before);
  await expect(checked(page)).toHaveCount(2);

  await press(page, 'left', 'ok'); // take the mark off
  await expect(unchecked(page)).toHaveCount(2);
  await expect(unmarked(page)).toBeVisible();
  expect(state.sent).toEqual(['POST', 'POST', 'DELETE']);
});

test('6.C28: a show marked for a chosen day shows on its episode rows', async ({ context, page, baseURL }) => {
  const state = { marked: false, down: false, sent: [] as string[] };
  await open(page, context, baseURL!, state);
  await press(page, 'right', 'right', 'ok'); // ask
  await press(page, 'down', 'ok', 'right', 'right', 'right');
  await expectFocused(page, 'mark as watched');
  await press(page, 'ok');
  await expect(checked(page)).toHaveCount(2);
});

test('6.C28: a show’s mark or unmark that answers 502 leaves it as it was', async ({ context, page, baseURL }) => {
  const state = { marked: false, down: true, sent: [] as string[] };
  await open(page, context, baseURL!, state);
  await press(page, 'right', 'right', 'ok', 'ok');
  await expect.poll(() => state.sent.length).toBe(1);
  await page.waitForLoadState('networkidle');
  await expect(unmarked(page)).toBeVisible();
  await expect(marked(page)).toHaveCount(0);
  await expect(unchecked(page)).toHaveCount(2);

  state.down = false;
  await press(page, 'ok', 'ok');
  await expect(checked(page)).toHaveCount(2);
  state.down = true;
  await press(page, 'ok'); // take the mark off
  await expect.poll(() => state.sent.length).toBe(3);
  await expect(marked(page)).toBeVisible();
  await expect(checked(page)).toHaveCount(2);
});
