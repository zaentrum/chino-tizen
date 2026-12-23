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
type State = {
  marked: boolean;
  down: boolean;
  sent: string[];
  /** A mark's answer, or the next read of the episodes, waits for this. */
  markWaits?: Promise<void>;
  readWaits?: Promise<void>;
  /** The episodes can't be read: 503. */
  readsFail?: boolean;
};

function server(state: State): Answers {
  const stamp = () => (state.marked ? '2026-12-01T10:00:00Z' : null);
  const episodes = () =>
    [1, 2].map((n) => ({ id: `teapot-${n}`, type: 'episode', title: `Part ${n}`, season_number: 1, episode_number: n, watched_at: stamp() }));
  return {
    ...title(SHOW, {}),
    [`/api/v1/items/${SHOW.id}`]: () => ({ body: { ...SHOW, watched_at: stamp() } }),
    // As the server had them when asked, however late the answer.
    [`/api/v1/series/${SHOW.id}/episodes`]: async () => {
      const answer = { body: { seasons: [{ season: 1, episodes: episodes() }] } };
      const wait = state.readWaits;
      state.readWaits = undefined;
      await wait;
      return state.readsFail ? { status: 503 } : answer;
    },
    [`/api/v1/me/items/${SHOW.id}/watched`]: async (route) => {
      state.sent.push(route.request().method());
      await state.markWaits;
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

/** A promise and what keeps it. */
function gate() {
  let open = () => {};
  const waits = new Promise<void>((resolve) => (open = resolve));
  return { waits, open };
}

/** The response of the next request like this, read to its end and drawn. */
function answered(page: Page, method: string, path: string) {
  const response = page.waitForResponse((r) => r.request().method() === method && r.url().endsWith(path));
  return async () => {
    await (await response).finished();
    // Two turns of the page's task queue, for what React does with it: the
    // clock is stopped, so no timer or frame.
    for (let turn = 0; turn < 2; turn++) {
      await page.evaluate(
        () =>
          new Promise((done) => {
            const channel = new MessageChannel();
            channel.port1.onmessage = done;
            channel.port2.postMessage(null);
          }),
      );
    }
  };
}

test('6.C28: a show’s mark or unmark that answers 502 leaves it as it was', async ({ context, page, baseURL }) => {
  const state: State = { marked: false, down: true, sent: [] };
  await open(page, context, baseURL!, state);
  const mark = gate();
  state.markWaits = mark.waits;
  const refused = answered(page, 'POST', '/watched');
  await press(page, 'right', 'right', 'ok', 'ok');
  await expectFocused(page, 'Mark as watched');
  mark.open();
  await refused();
  await expect(unmarked(page)).toBeVisible();
  await expect(marked(page)).toHaveCount(0);
  await expect(unchecked(page)).toHaveCount(2);

  state.down = false;
  await press(page, 'ok', 'ok');
  await expect(checked(page)).toHaveCount(2);

  state.down = true;
  const unmark = gate();
  state.markWaits = unmark.waits;
  const stillMarked = answered(page, 'DELETE', '/watched');
  await press(page, 'ok'); // take the mark off
  await expect(unmarked(page)).toBeVisible();
  unmark.open();
  await stillMarked();
  await expect(marked(page)).toBeVisible();
  await expect(checked(page)).toHaveCount(2);
});

test('6.C28: a late answer of an older episode read does not win', async ({ context, page, baseURL }) => {
  const state: State = { marked: false, down: false, sent: [] };
  const reads = await open(page, context, baseURL!, state);
  const older = gate();
  state.readWaits = older.waits;
  const before = reads();
  await press(page, 'right', 'right', 'ok', 'ok'); // mark: its read waits
  await expect.poll(reads).toBeGreaterThan(before);
  await expect(marked(page)).toBeVisible();
  const newer = answered(page, 'GET', '/episodes');
  await press(page, 'ok'); // take the mark off: its read answers at once
  await newer();
  const late = answered(page, 'GET', '/episodes');
  older.open();
  await late();
  await expect(unchecked(page)).toHaveCount(2);
  await expect(checked(page)).toHaveCount(0);
});

test('6.C28: episodes that couldn’t be read after a show’s mark are read when the network returns', async ({ context, page, baseURL }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => !(window as { __netDown?: boolean }).__netDown });
  });
  const state: State = { marked: false, down: false, sent: [] };
  await open(page, context, baseURL!, state);
  state.readsFail = true;
  const failed = answered(page, 'GET', '/episodes');
  await press(page, 'right', 'right', 'ok', 'ok');
  await failed();
  await expect(unchecked(page)).toHaveCount(2);

  state.readsFail = false;
  for (const down of [true, false]) {
    await page.evaluate((now) => {
      (window as { __netDown?: boolean }).__netDown = now;
      window.dispatchEvent(new Event(now ? 'offline' : 'online'));
    }, down);
  }
  await expect(checked(page)).toHaveCount(2);
});

test('6.C28: a marked show plays S01E01 from its start, whatever position is saved', async ({ context, page, baseURL }) => {
  const state: State = { marked: true, down: false, sent: [] };
  await stopClock(page);
  await serve(context, page, baseURL!, {
    ...server(state),
    // What the server has for a show marked whole: the episode after the last
    // one played is next up, and the positions saved are still there.
    '/api/v1/me/continue-watching': {
      body: { items: [{ id: 'teapot-2', type: 'episode', title: 'Part 2', parent_id: SHOW.id, position_sec: 0, duration_sec: 0, up_next: true }] },
    },
    '/api/v1/items/teapot-1/progress': { body: { position_sec: 600 } },
    '/api/v1/items/teapot-2/progress': { body: { position_sec: 600 } },
  });
  await page.goto(`/detail/${SHOW.id}`);
  await expectFocused(page, 'Play S01E01');
  await expect(page.getByText('Start over')).toHaveCount(0);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/player\/teapot-1\?startover=1$/);
});
