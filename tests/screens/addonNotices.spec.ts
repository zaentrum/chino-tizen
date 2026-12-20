// A notice that opens a page of its addon's (docs/chino, addons in the apps,
// 19.5.6 and 19.13; change 19.C17, stage 5): "open page" under it, OK reads
// it and opens the page in the app, BACK comes back to it; a title still
// comes first, and a page the server no longer offers is only read.
import { expect, test, type Page } from '@playwright/test';
import { addonServer, answerOf } from '../fixtures/addons';
import { serve, type Answer, type Answers, type Seen } from '../fixtures/fakeServer';
import { title } from '../fixtures/library';
import { back, expectFocused, focused, press, stopClock } from '../fixtures/remote';

const OF = '/api/portal/contributions/chino/sample';
const TITLE = `${OF}/title`;
const SINTEL = title({ id: 'demo-sintel', type: 'movie', title: 'Sintel', year: 2010 });
const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };

const notice = (id: string, title: string, more: Record<string, unknown>) => ({
  id,
  addon: 'sample',
  addonTitle: 'Sample addon',
  addonIcon: 'puzzle',
  title,
  body: '',
  link: '',
  itemId: '',
  createdAt: '2026-12-12T18:01:08Z',
  readAt: null,
  ...more,
});

/** Notices, newest first. */
const NOTICES = [
  notice('00000000-0000-4000-8000-000000000001', 'A page no longer offered', {
    body: 'Its addon took the page away.',
    open: { key: 'gone', with: {} },
  }),
  notice('00000000-0000-4000-8000-000000000002', 'Sintel, an open film', {
    body: 'Keep it on its page.',
    open: { key: 'title', with: { id: '3', kind: 'movie' } },
  }),
  notice('00000000-0000-4000-8000-000000000003', 'Sintel is in the library', {
    itemId: 'demo-sintel',
    open: { key: 'title', with: { id: '3', kind: 'movie' } },
  }),
];

const notices = (more: Answers = {}): Answers =>
  addonServer({
    '/api/v1/notices': { body: { available: true, notices: NOTICES, unread: NOTICES.length } },
    [TITLE]: answerOf('title-sintel'),
    ...SINTEL,
    ...more,
  });

const row = (page: Page, title: string) => page.locator('[data-focused]').filter({ hasText: title }).first();
const leads = (page: Page, title: string) => row(page, title).locator('[data-leads]');
const reads = (seen: Seen[]) => seen.filter((s) => s.method === 'POST' && /\/api\/v1\/notices\/[^/]+\/read$/.test(s.path)).map((s) => s.path);

test("a notice that names its addon's page says open page; OK reads it and opens the page, and BACK comes back to it", async ({ context, page, baseURL }) => {
  // The notices' ages are drawn: one clock wherever it runs.
  await stopClock(page);
  const seen = await serve(context, page, baseURL!, notices());
  await page.goto('/notices');
  await expect(leads(page, 'Sintel, an open film')).toHaveText('open page');
  await expect(leads(page, 'Sintel is in the library')).toHaveText('open title');
  await expect(leads(page, 'A page no longer offered')).toHaveCount(0);
  await expectFocused(page, /A page no longer offered/);
  await press(page, 'down');
  await expectFocused(page, /Sintel, an open film/);
  await expect(page).toHaveScreenshot('notice-open-page-focused.png', { clip: UNDER_THE_BAR });
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/addon\/sample\/title\?id=3&kind=movie$/);
  await expectFocused(page, 'keep');
  expect(reads(seen)).toEqual(['/api/v1/notices/00000000-0000-4000-8000-000000000002/read']);
  await back(page);
  await expect(page).toHaveURL(/\/notices$/);
  await expectFocused(page, /Sintel, an open film/);
});

test('a notice whose page the server no longer offers is only read: OK stays', async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, notices());
  await page.goto('/notices');
  await expectFocused(page, /A page no longer offered/);
  await press(page, 'ok');
  await expect.poll(() => reads(seen)).toEqual(['/api/v1/notices/00000000-0000-4000-8000-000000000001/read']);
  await expect(page).toHaveURL(/\/notices$/);
  expect(await focused(page)).toMatch(/A page no longer offered/);
});

test('a notice about a title that also names a page opens the title first', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, notices());
  await page.goto('/notices');
  await expectFocused(page, /A page no longer offered/);
  await press(page, 'down', 'down', 'ok');
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
});

test("where the list doesn't name the page, or isn't known, a notice says nothing of it and OK only reads it", async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, notices({ '/api/portal/contributions/chino?schema=1': { status: 502, body: {} } }));
  await page.goto('/notices');
  await expectFocused(page, /A page no longer offered/);
  await press(page, 'down');
  await expectFocused(page, /Sintel, an open film/);
  await expect(leads(page, 'Sintel, an open film')).toHaveCount(0);
  await press(page, 'ok');
  await expect.poll(() => reads(seen).length).toBe(1);
  await expect(page).toHaveURL(/\/notices$/);
});

test('a held OK on a notice opens its page once, and presses nothing there', async ({ context, page, baseURL }) => {
  // The page with no action: its first card has the focus there.
  const detail = answerOf('title-sintel');
  const noActions: Answer = { ...detail, body: { ...(detail.body as object), actions: [] } };
  await serve(context, page, baseURL!, notices({ [TITLE]: noActions }));
  await page.goto('/notices');
  await expectFocused(page, /A page no longer offered/);
  await press(page, 'down');
  await expectFocused(page, /Sintel, an open film/);
  await page.keyboard.down('Enter');
  await expect(page).toHaveURL(/\/addon\/sample\/title\?id=3&kind=movie$/);
  await expectFocused(page, /^Big Buck Bunny/);
  for (let i = 0; i < 10; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page).toHaveURL(/\/addon\/sample\/title\?id=3&kind=movie$/);
  expect(await focused(page)).toMatch(/^Big Buck Bunny/);
  // One step back is the notices: the page was opened once.
  await back(page);
  await expect(page).toHaveURL(/\/notices$/);
});

for (const [what, from, opens, after, lands] of [
  ['its page, with others listed: the next notice', 'Sintel, an open film', /\/addon\/sample\/title/, [NOTICES[0], NOTICES[2]], /Sintel is in the library/],
  ['its title, the last listed: the one before', 'Sintel is in the library', /\/detail\/demo-sintel$/, [NOTICES[0], NOTICES[1]], /Sintel, an open film/],
  ['its page, and the list is empty: the bell', 'Sintel, an open film', /\/addon\/sample\/title/, [], /notifications/],
] as [string, string, RegExp, unknown[], RegExp][]) {
  test(`a notice that went while it was open: BACK lands as after a delete, on ${what}`, async ({ context, page, baseURL }) => {
    const flag = { gone: false };
    await serve(
      context,
      page,
      baseURL!,
      notices({
        '/api/v1/notices': () => ({ body: { available: true, notices: flag.gone ? after : NOTICES, unread: flag.gone ? after.length : NOTICES.length } }),
      }),
    );
    await page.goto('/notices');
    await expectFocused(page, /A page no longer offered/);
    for (let i = 0; i < 3 && !(await focused(page)).includes(from); i++) await press(page, 'down');
    await expectFocused(page, new RegExp(from));
    await press(page, 'ok');
    await expect(page).toHaveURL(opens);
    flag.gone = true;
    await back(page);
    await expect(page).toHaveURL(/\/notices$/);
    await expect(row(page, from)).toHaveCount(0);
    await expectFocused(page, lands);
  });
}

test('back to notices a second time, by another way, the focus is on the newest again, not on the notice that opened a page before', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, notices());
  await page.goto('/notices');
  await expectFocused(page, /A page no longer offered/);
  await press(page, 'down', 'ok');
  await expect(page).toHaveURL(/\/addon\/sample\/title/);
  await back(page);
  await expect(page).toHaveURL(/\/notices$/);
  await expectFocused(page, /Sintel, an open film/);
  // Up to the bar's search, which opens search; and back.
  for (let i = 0; i < 4 && (await focused(page)) !== 'Search movies, shows…'; i++) await press(page, 'up');
  await expectFocused(page, 'Search movies, shows…');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/search$/);
  await back(page);
  await expect(page).toHaveURL(/\/notices$/);
  await expectFocused(page, /A page no longer offered/);
});
