// A mark as watched asks for a day (change 16.C30), on the title's screen and
// on an episode's row, driven by the remote's keys against the fake server.
import { expect, test, type Page } from '@playwright/test';
import { serve, type Answers } from '../fixtures/fakeServer';
import { title } from '../fixtures/library';
import { back, expectFocused, press, stopClock } from '../fixtures/remote';

// The viewer's zone is not the server's: the day sent goes with the zone.
test.use({ timezoneId: 'Europe/Zurich' });

const SINTEL = { id: 'demo-sintel', type: 'movie', title: 'Sintel', year: 2010, description: 'A lonely woman looks for a dragon.' };
const MARKED = { ...SINTEL, watched_at: '2026-12-01T10:00:00Z' };
const PIONEER = { id: 'demo-pioneer-one', type: 'series', title: 'Pioneer One', year: 2010 };
const EPISODES = {
  body: {
    seasons: [{ season: 1, episodes: [{ id: 'pioneer-1', type: 'episode', title: 'Earthfall', season_number: 1, episode_number: 1 }] }],
  },
};
/** The stopped clock's day, on the viewer's clock. */
const TODAY = '2026-12-12';

/** What the server was sent to mark `id`, in order: the path and the body. */
type Sent = { method: string; path: string; body: string | null };
function server(sent: Sent[], mark: (n: number) => { status?: number; body?: unknown } = () => ({ status: 204 }), item: object = SINTEL, more: Answers = {}): Answers {
  let n = 0;
  return {
    ...title(item as { id: string; type: string; title: string }, { episodes: EPISODES }),
    ...more,
    [`/api/v1/me/items/${(item as { id: string }).id}/watched`]: (route) => {
      sent.push({ method: route.request().method(), path: new URL(route.request().url()).search, body: route.request().postData() });
      return mark(n++);
    },
  };
}

async function open(page: Page, context: Parameters<typeof serve>[0], baseURL: string, answers: Answers, at = '/detail/demo-sintel'): Promise<void> {
  await stopClock(page);
  await serve(context, page, baseURL, answers);
  await page.goto(at);
  await expectFocused(page, /^Play/);
}

const watchedButton = (page: Page) => page.getByLabel('Mark as watched', { exact: true });
const question = (page: Page) => page.getByRole('dialog', { name: 'When did you watch it?' });

/** Moves the focus along the title's actions to the watched one and presses OK. */
async function askFromTitle(page: Page): Promise<void> {
  await press(page, 'right', 'right');
  await expectFocused(page, 'Mark as watched');
  await press(page, 'ok');
  await expect(question(page)).toBeVisible();
}

test('16.C30: marking a title asks for a day; Today marks it as it did, with no day', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await open(page, context, baseURL!, server(sent));
  await askFromTitle(page);
  await expectFocused(page, 'Today', 'Today is the first choice and has the focus');
  expect(sent, 'nothing is sent before the answer').toEqual([]);
  await press(page, 'ok');
  await expect(question(page)).toBeHidden();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ method: 'POST', path: '', body: null });
  await expect(page.getByLabel('Mark as unwatched', { exact: true })).toBeVisible();
  await expectFocused(page, 'Mark as unwatched', 'the focus is back on the action');
});

test('16.C30: a chosen day is sent with the viewer\'s zone, and a day later than today can not be reached', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await open(page, context, baseURL!, server(sent));
  await askFromTitle(page);
  await press(page, 'down');
  await expectFocused(page, 'choose a day');
  await press(page, 'ok');
  // The day field has the focus, on today; UP stays on today, DOWN steps back.
  await press(page, 'up');
  await expect(page.getByRole('spinbutton').first()).toHaveAttribute('aria-valuetext', '12');
  await press(page, 'down', 'down');
  await expect(page.getByRole('spinbutton').first()).toHaveAttribute('aria-valuetext', '10');
  await press(page, 'right', 'down');
  await expect(page.getByRole('spinbutton').nth(1)).toHaveAttribute('aria-valuetext', '11');
  await press(page, 'right', 'right');
  await expectFocused(page, 'mark as watched');
  await press(page, 'ok');
  await expect(question(page)).toBeHidden();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ method: 'POST', path: '?tz=Europe%2FZurich', body: '{"watched_on":"2026-11-10"}' });
  await expect(page.getByLabel('Mark as unwatched', { exact: true })).toBeVisible();
});

test('16.C30: a day the server refuses as later than today is told, and the question stays', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await open(page, context, baseURL!, server(sent, (n) => (n === 0 ? { status: 400, body: { error: 'watched_on_in_future' } } : { status: 204 })));
  await askFromTitle(page);
  await press(page, 'down', 'ok', 'right', 'right', 'right');
  await expectFocused(page, 'mark as watched');
  await press(page, 'ok');
  await expect(page.getByRole('alert')).toHaveText("A day can't be later than today.");
  await expect(question(page)).toBeVisible();
  await expect(page.getByLabel('Mark as unwatched', { exact: true })).toHaveCount(0);
  await press(page, 'ok');
  await expect(question(page)).toBeHidden();
  expect(sent.map((s) => s.body)).toEqual([`{"watched_on":"${TODAY}"}`, `{"watched_on":"${TODAY}"}`]);
});

test('16.C30: cancel and BACK send nothing; BACK from the day control returns to the question', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await open(page, context, baseURL!, server(sent));
  await askFromTitle(page);
  await press(page, 'down', 'down');
  await expectFocused(page, 'cancel');
  await press(page, 'ok');
  await expect(question(page)).toBeHidden();
  await expectFocused(page, 'Mark as watched');
  await press(page, 'ok');
  await press(page, 'down', 'ok');
  await back(page);
  await expectFocused(page, 'Today');
  await back(page);
  await expect(question(page)).toBeHidden();
  await expect(watchedButton(page)).toBeVisible();
  expect(sent).toEqual([]);
});

test('16.C30: taking the mark off asks nothing and is one action', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await open(page, context, baseURL!, server(sent, () => ({ status: 204 }), MARKED));
  await press(page, 'right', 'right');
  await expectFocused(page, 'Mark as unwatched');
  await press(page, 'ok');
  await expect(watchedButton(page)).toBeVisible();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].method).toBe('DELETE');
  await expect(question(page)).toHaveCount(0);
});

test('16.C30: an episode row asks, and sends the day it is given for that episode', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const answers = server(sent, () => ({ status: 204 }), PIONEER, {});
  // The server's route is by the episode's id.
  answers['/api/v1/me/items/pioneer-1/watched'] = answers['/api/v1/me/items/demo-pioneer-one/watched'];
  await open(page, context, baseURL!, answers, '/detail/demo-pioneer-one');
  const toggle = page.getByLabel('Mark episode as watched', { exact: true });
  await expect(toggle).toBeVisible();
  await toggle.focus();
  await press(page, 'down', 'right');
  await expectFocused(page, 'Mark episode as watched');
  await press(page, 'ok');
  await expect(question(page)).toBeVisible();
  await press(page, 'down', 'ok', 'down');
  await press(page, 'right', 'right', 'right');
  await expectFocused(page, 'mark as watched');
  await press(page, 'ok');
  await expect(question(page)).toBeHidden();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ method: 'POST', path: '?tz=Europe%2FZurich', body: '{"watched_on":"2026-12-11"}' });
  await expect(page.getByLabel('Mark episode as unwatched', { exact: true })).toBeVisible();
});

const againButton = (page: Page) => page.getByLabel('mark again', { exact: true });

test('16C30: mark again is shown only on a marked title, asks the same question and sends the same call; the mark stays', async ({ context, page, baseURL }) => {
  const unmarked: Sent[] = [];
  await open(page, context, baseURL!, server(unmarked));
  await expect(againButton(page)).toHaveCount(0);

  const sent: Sent[] = [];
  await serve(context, page, baseURL!, server(sent, () => ({ status: 204 }), MARKED));
  await page.goto('/detail/demo-sintel');
  await expectFocused(page, 'Play');
  await expect(againButton(page)).toBeVisible();
  await press(page, 'right', 'right', 'right');
  await expectFocused(page, 'mark again');
  await press(page, 'ok');
  await expect(question(page)).toBeVisible();
  await expectFocused(page, 'Today');
  expect(sent, 'nothing is sent before the answer').toEqual([]);
  await press(page, 'down', 'ok', 'right', 'right', 'right');
  await expectFocused(page, 'mark as watched');
  await press(page, 'ok');
  await expect(question(page)).toBeHidden();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ method: 'POST', path: '?tz=Europe%2FZurich', body: `{"watched_on":"${TODAY}"}` });
  // The mark stays on and the action stays offered.
  await expect(page.getByLabel('Mark as unwatched', { exact: true })).toBeVisible();
  await expect(againButton(page)).toBeVisible();
  await expectFocused(page, 'mark again');
});

test('16C30: mark again with Today sends the plain call; cancel changes nothing', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await open(page, context, baseURL!, server(sent, () => ({ status: 204 }), MARKED));
  await press(page, 'right', 'right', 'right', 'ok');
  await press(page, 'down', 'down');
  await expectFocused(page, 'cancel');
  await press(page, 'ok');
  await expect(question(page)).toBeHidden();
  expect(sent).toEqual([]);
  await expect(page.getByLabel('Mark as unwatched', { exact: true })).toBeVisible();
  await press(page, 'ok');
  await press(page, 'ok');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ method: 'POST', path: '', body: null });
  await expect(page.getByLabel('Mark as unwatched', { exact: true })).toBeVisible();
});

test('16C30: an episode row offers mark again only once marked, and asks for that episode', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const answers = server(sent, () => ({ status: 204 }), PIONEER, {});
  answers['/api/v1/me/items/pioneer-1/watched'] = answers['/api/v1/me/items/demo-pioneer-one/watched'];
  await open(page, context, baseURL!, answers, '/detail/demo-pioneer-one');
  await expect(againButton(page)).toHaveCount(0);
  await page.getByLabel('Mark episode as watched', { exact: true }).focus();
  await press(page, 'down', 'right');
  await expectFocused(page, 'Mark episode as watched');
  await press(page, 'ok');
  await expect(question(page)).toBeVisible();
  await press(page, 'ok');
  await expect(page.getByLabel('Mark episode as unwatched', { exact: true })).toBeVisible();
  await expect(againButton(page)).toBeVisible();
  await expect.poll(() => sent.length).toBe(1);
  await press(page, 'right');
  await expectFocused(page, 'mark again');
  await press(page, 'ok');
  await expect(question(page)).toBeVisible();
  await press(page, 'ok');
  await expect(question(page)).toBeHidden();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]).toEqual({ method: 'POST', path: '', body: null });
  await expect(page.getByLabel('Mark episode as unwatched', { exact: true })).toBeVisible();
  await expectFocused(page, 'mark again');
});
