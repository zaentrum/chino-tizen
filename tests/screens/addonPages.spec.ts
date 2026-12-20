// An addon's pages, and more at the rail's foot (docs/chino, addons in the
// apps, 19.5.3 to 19.5.5 and 19.12, figures 19.10, 19.13, 19.16 and 19.18;
// change 19.C17), on the app's own screens, against what portal-api answered
// with the sample addon installed.
import { expect, test, type Page } from '@playwright/test';
import { addonServer, answerOf, held, listOf, LIST_PATH } from '../fixtures/addons';
import { serve, type Answer, type Answers, type Seen } from '../fixtures/fakeServer';
import { title } from '../fixtures/library';
import { back, expectFocused, focused, openInApp, press, still } from '../fixtures/remote';

const OF = '/api/portal/contributions/chino/sample';
const DISCOVER = `${OF}/discover`;
const KEPT = `${OF}/kept`;
const TITLE = `${OF}/title`;
const SINTEL = title({ id: 'demo-sintel', type: 'movie', title: 'Sintel', year: 2010 });
const PIONEER = title({ id: 'demo-pioneer-one', type: 'series', title: 'Pioneer One', year: 2010 });

/** A golden of a page is of the page and the rail under the bar, which another
 *  change may draw anew (the account, the bell). */
const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };

const rail = (page: Page, name: string) => page.locator('nav').getByLabel(name, { exact: true });
const asked = (seen: Seen[], path: string) => seen.filter((s) => s.path.split('?')[0] === path);

/** The pages of the sample addon, answered. */
const pages = (more: Answers = {}): Answers =>
  addonServer({ [DISCOVER]: answerOf('discover'), [KEPT]: answerOf('kept'), [TITLE]: answerOf('title-sintel'), ...SINTEL, ...PIONEER, ...more });

test('more stands over Settings while the server offers a page, and is current while it or a page shows', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages());
  await page.goto('/');
  await expect(rail(page, 'more')).toBeVisible();
  const order = await page.locator('nav [aria-label]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));
  expect(order.slice(-2)).toEqual(['more', 'Settings']);
  await expect(rail(page, 'more')).not.toHaveAttribute('aria-current', 'page');
  await expect(rail(page, 'Home')).toHaveAttribute('aria-current', 'page');
  await page.goto('/more');
  await expect(rail(page, 'more')).toHaveAttribute('aria-current', 'page');
  await page.goto('/addon/sample/discover');
  await expect(page.locator('[data-card]').first()).toBeVisible();
  await expect(rail(page, 'more')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('nav [aria-current="page"]')).toHaveCount(1);
});

test("a server whose addons offer no page has no more on the rail", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages({ [LIST_PATH]: listOf('find', 'about', 'title') }));
  await page.goto('/');
  await expect(rail(page, 'Home')).toBeVisible();
  await page.waitForTimeout(300);
  await expect(rail(page, 'more')).toHaveCount(0);
});

test("more: the pages in the list's order, each heard as its title and the addon's; OK opens one, BACK comes back to its item", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages());
  await page.goto('/more');
  await expect(page.getByRole('heading', { name: 'more', exact: true })).toBeVisible();
  await expect(page.locator('[data-more-page]')).toHaveCount(2);
  expect(await page.locator('[data-more-page]').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))).toEqual([
    'discover · Sample addon',
    'kept · Sample addon',
  ]);
  // Each with its icon of the portal's palette.
  await expect(page.locator('[data-more-page]').nth(0).locator('svg.lucide-globe')).toHaveCount(1);
  await expect(page.locator('[data-more-page]').nth(1).locator('svg.lucide-list-video')).toHaveCount(1);
  await expectFocused(page, 'discover · Sample addon');
  await expect(page).toHaveScreenshot('more-focused.png', { clip: UNDER_THE_BAR });
  await press(page, 'down');
  await expectFocused(page, 'kept · Sample addon');
  await press(page, 'down');
  await expectFocused(page, 'kept · Sample addon', 'the last keeps DOWN');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/addon\/sample\/kept$/);
  await expectFocused(page, /^Pioneer One, 2010/);
  await back(page);
  await expect(page).toHaveURL(/\/more$/);
  await expectFocused(page, 'kept · Sample addon');
});

test('more gives the focus back to an item once: left another way after that, it starts on the first again', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages());
  await page.goto('/more');
  await expectFocused(page, 'discover · Sample addon');
  await press(page, 'down', 'ok');
  await expect(page).toHaveURL(/\/addon\/sample\/kept$/);
  await back(page);
  await expectFocused(page, 'kept · Sample addon');
  // Up to the bar's search, which opens search; and back.
  await press(page, 'up', 'up', 'ok');
  await expect(page).toHaveURL(/\/search$/);
  await back(page);
  await expect(page).toHaveURL(/\/more$/);
  await expectFocused(page, 'discover · Sample addon');
});

test('more, opened before the list is known: the rail holds the focus until its pages show', async ({ context, page, baseURL }) => {
  const list = held<Answer>();
  await serve(context, page, baseURL!, pages({ [LIST_PATH]: () => list.promise }));
  await page.goto('/more');
  await expectFocused(page, 'Home');
  list.resolve(answerOf('list'));
  await expectFocused(page, 'discover · Sample addon');
});

test('more goes one step back, once, when the list is known without a page', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages({ [LIST_PATH]: listOf('find') }));
  await page.goto('/watchlist');
  await page.goto('/more');
  await expect(page).toHaveURL(/\/watchlist$/);
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/watchlist$/);
});

test("a page of rows: the addon's name and the page's, the focus on the first card, DOWN to the next row, the last keeps DOWN", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages());
  await page.goto('/addon/sample/discover');
  await expect(page.getByRole('heading', { name: 'Sample addon · discover' })).toBeVisible();
  await expectFocused(page, 'Spring, 2019');
  await expect(page.locator('[data-picture="shown"]')).toHaveCount(8);
  await expect(page).toHaveScreenshot('page-rows-focused.png', { clip: UNDER_THE_BAR });
  await press(page, 'down');
  await expectFocused(page, /^Pioneer One/);
  await press(page, 'down');
  await expectFocused(page, /^Pioneer One/);
});

test("a page of rows: OK on a library title's card opens its screen, and BACK gives the focus back to that card", async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, pages());
  await page.goto('/addon/sample/discover');
  await expectFocused(page, 'Spring, 2019');
  await press(page, 'right', 'right', 'right', 'right');
  await expectFocused(page, 'Sintel, 2010');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  await back(page);
  await expect(page).toHaveURL(/\/addon\/sample\/discover$/);
  await expectFocused(page, 'Sintel, 2010');
  expect(asked(seen, DISCOVER), 'read again as the page shows again').toHaveLength(2);
});

test('a page gives the focus back to a card once: left another way after that, it starts on its first card again', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages());
  await page.goto('/addon/sample/discover');
  await expectFocused(page, 'Spring, 2019');
  await press(page, 'right', 'right', 'right', 'right', 'ok');
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  await back(page);
  await expectFocused(page, 'Sintel, 2010');
  // Up to the bar's bell, which opens the notices; and back.
  await press(page, 'up');
  await expectFocused(page, 'notifications');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/notices$/);
  await back(page);
  await expect(page).toHaveURL(/\/addon\/sample\/discover$/);
  await expectFocused(page, 'Spring, 2019');
});

test("a card that names a page the list doesn't have is drawn as one that opens nothing: no link, and OK stays", async ({ context, page, baseURL }) => {
  const body = JSON.parse(JSON.stringify(answerOf('discover').body)) as { rows: { items: { open: unknown }[] }[] };
  body.rows[0].items[0].open = { key: 'nope', with: {} };
  await serve(context, page, baseURL!, pages({ [DISCOVER]: { body } }));
  await page.goto('/addon/sample/discover');
  await expectFocused(page, 'Spring, 2019');
  await expect(page.locator('[data-card]').first()).toHaveAttribute('role', 'group');
  await expect(page.locator('[data-card]').nth(1)).toHaveAttribute('role', 'link');
  await press(page, 'ok');
  await page.waitForTimeout(300);
  await expect(page).toHaveURL(/\/addon\/sample\/discover$/);
});

test("a page of a list: the focus on its first row; OK opens what the row leads to, and BACK comes back to the row", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages());
  await page.goto('/addon/sample/kept');
  await expectFocused(page, /^Pioneer One, 2010/);
  await press(page, 'down', 'down');
  await expectFocused(page, /^Sintel, 2010/);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  await back(page);
  await expectFocused(page, /^Sintel, 2010/);
});

test("a card that names a page for one thing opens it with its values: the addon's name over it, the focus on its first action", async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, pages());
  await page.goto('/addon/sample/discover');
  await expectFocused(page, 'Spring, 2019');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/addon\/sample\/title\?id=7&kind=movie$/);
  await expectFocused(page, 'keep');
  expect(asked(seen, TITLE).map((s) => new URL(s.path, 'http://server').search)).toEqual(['?id=7&kind=movie']);
  // Named by what it shows: no heading of the page's own over it.
  await expect(page.getByRole('heading', { name: /^Sample addon · / })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Sintel', level: 1 })).toBeVisible();
  await expect(rail(page, 'more')).toHaveAttribute('aria-current', 'page');
  await back(page);
  await expectFocused(page, 'Spring, 2019');
});

test("while the list is asked for, a page waits as a page loads, and the rail holds the focus; then its first card has it", async ({ context, page, baseURL }) => {
  const list = held<Answer>();
  await serve(context, page, baseURL!, pages({ [LIST_PATH]: () => list.promise }));
  await page.goto('/addon/sample/discover');
  await expectFocused(page, 'Home', 'more is not on the rail yet: Home holds it');
  await expect(page.locator('[data-state="blocks"]')).toHaveCount(1);
  list.resolve(answerOf('list'));
  await expectFocused(page, 'Spring, 2019');
});

test('a page for one thing whose list is asked for waits in the shape of a page for one thing', async ({ context, page, baseURL }) => {
  const list = held<Answer>();
  await serve(context, page, baseURL!, pages({ [LIST_PATH]: () => list.promise }));
  await page.goto('/addon/sample/title?id=3&kind=movie');
  await expect(page.locator('[data-state="blocks"]')).toHaveCount(1);
  // A poster, its title, a line, two lines of text and a button; a row's
  // title and a line of posters (as the template's own blocks).
  await expect(page.locator('[data-state="blocks"] div:not(:has(*))')).toHaveCount(6 + 1 + 8 * 3);
  list.resolve(answerOf('list'));
  await expectFocused(page, 'keep');
});

test("a list that couldn't be read: couldn't load this page, chapter 17's sentence, and try again asks for the list again", async ({ context, page, baseURL }) => {
  let reads = 0;
  const seen = await serve(context, page, baseURL!, pages({ [LIST_PATH]: () => (reads++ === 0 ? { status: 502, body: {} } : answerOf('list')) }));
  await page.goto('/addon/sample/discover');
  await expect(page.locator('[data-state="failed"]')).toBeVisible();
  await expect(page.getByText('The server ran into a problem.')).toBeVisible();
  await expectFocused(page, 'try again');
  await press(page, 'ok');
  await expectFocused(page, 'Spring, 2019');
  expect(asked(seen, '/api/portal/contributions/chino').length).toBe(2);
});

test('a list that fails once the person moved the focus: try again shows, and the focus stays where they moved it', async ({ context, page, baseURL }) => {
  const list = held<Answer>();
  await serve(context, page, baseURL!, pages({ [LIST_PATH]: () => list.promise }));
  await page.goto('/addon/sample/discover');
  await expectFocused(page, 'Home');
  await press(page, 'down');
  await expectFocused(page, 'Movies');
  list.resolve({ status: 502, body: {} });
  await expect(page.locator('[data-state="failed"]')).toBeVisible();
  await page.waitForTimeout(300);
  expect(await focused(page)).toBe('Movies');
});

test('a focus the person moved while the list was asked for stays there while the page is read, and once it is drawn', async ({ context, page, baseURL }) => {
  const list = held<Answer>();
  const content = held<Answer>();
  const seen = await serve(context, page, baseURL!, pages({ [LIST_PATH]: () => list.promise, [DISCOVER]: () => content.promise }));
  await page.goto('/addon/sample/discover');
  await expectFocused(page, 'Home');
  await press(page, 'down');
  await expectFocused(page, 'Movies');
  list.resolve(answerOf('list'));
  // The list is known; the page's own read is under way, and the rail is
  // not taken back from the person.
  await expect.poll(() => asked(seen, DISCOVER).length).toBe(1);
  await expect(rail(page, 'more')).toBeVisible();
  await still(page);
  expect(await focused(page)).toBe('Movies');
  content.resolve(answerOf('discover'));
  await expect(page.locator('[data-card]').first()).toBeVisible();
  await still(page);
  expect(await focused(page)).toBe('Movies');
});

for (const [what, moves, lands] of [
  ['unmoved, try again takes the focus', [], 'try again'],
  ['the person moved meanwhile: the focus stays where they moved it', ['up'], 'Zap'],
] as [string, ('up' | 'down')[], string][]) {
  test(`a page whose own read fails: ${what}`, async ({ context, page, baseURL }) => {
    const content = held<Answer>();
    await serve(context, page, baseURL!, pages({ [DISCOVER]: () => content.promise }));
    await page.goto('/addon/sample/discover');
    await expectFocused(page, 'more');
    await press(page, ...moves);
    content.resolve({ status: 502, body: { error: 'addon_failed' } });
    await expect(page.locator('[data-state="failed"]')).toBeVisible();
    await page.waitForTimeout(300);
    await expectFocused(page, lands);
  });
}

for (const [what, more] of [
  ['the list is known without it', { [LIST_PATH]: listOf('find', 'kept') }],
  ['its read answers that it is gone', { [DISCOVER]: { status: 404, body: { error: 'not_found' } } }],
] as [string, Answers][]) {
  test(`a page goes one step back, once, when ${what}, and the list is asked for again`, async ({ context, page, baseURL }) => {
    const seen = await serve(context, page, baseURL!, pages(more));
    await page.goto('/watchlist');
    await expect(rail(page, 'Watchlist')).toHaveAttribute('aria-current', 'page');
    await openInApp(page, '/addon/sample/discover');
    await expect(page).toHaveURL(/\/watchlist$/);
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/watchlist$/);
    expect(asked(seen, '/api/portal/contributions/chino').length).toBeGreaterThanOrEqual(2);
  });
}

test("a page that more opened and that is gone goes back to more, where the app's own navigation left an entry behind it", async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, pages({ [DISCOVER]: { status: 404, body: { error: 'not_found' } } }));
  await page.goto('/more');
  await expectFocused(page, 'discover · Sample addon');
  await press(page, 'ok');
  // The page was opened and read, and answered that it is gone.
  await expect.poll(() => asked(seen, DISCOVER).length).toBe(1);
  await expect(page).toHaveURL(/\/more$/);
  await expectFocused(page, 'discover · Sample addon');
});

for (const [what, more] of [
  ['the list is known without it', { [LIST_PATH]: listOf('find', 'kept') }],
  ['its read answers that it is gone', { [DISCOVER]: { status: 404, body: { error: 'not_found' } } }],
] as [string, Answers][]) {
  test(`the app started on a page that is gone, with nothing behind it, goes Home when ${what}`, async ({ context, page, baseURL }) => {
    await serve(context, page, baseURL!, pages(more));
    await page.goto('/addon/sample/discover');
    await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/$/);
    await expect(rail(page, 'Home')).toHaveAttribute('aria-current', 'page');
    // Home in the page's place, not one entry on: BACK from Home doesn't
    // come back to the page that went.
    expect(await page.evaluate(() => (history.state as { depth?: number }).depth)).toBe(0);
  });
}

test('a page whose read answers that it is gone asks for the list again as it goes, so that it leaves more', async ({ context, page, baseURL }) => {
  const reads = { atContent: -1 };
  const seen: Seen[] = await serve(
    context,
    page,
    baseURL!,
    pages({
      [DISCOVER]: () => {
        reads.atContent = asked(seen, '/api/portal/contributions/chino').length;
        return { status: 404, body: { error: 'not_found' } };
      },
    }),
  );
  await page.goto('/watchlist');
  await expect.poll(() => asked(seen, '/api/portal/contributions/chino').length).toBe(1);
  // Opened inside the app, as a card opens it: BACK loads nothing anew.
  await openInApp(page, '/addon/sample/discover');
  await expect(page).toHaveURL(/\/watchlist$/);
  expect(reads.atContent).toBe(1);
  await expect.poll(() => asked(seen, '/api/portal/contributions/chino').length).toBe(reads.atContent + 1);
});

for (const [what, moves, lands] of [
  ['the card takes it once the page is drawn', [], 'Sintel, 2010'],
  ['a focus the person moved meanwhile stays', ['up'], 'Zap'],
] as [string, ('up' | 'down')[], string][]) {
  test(`back to a page that takes its time, something has the focus at every moment; ${what}`, async ({ context, page, baseURL }) => {
    const again = held<Answer>();
    let reads = 0;
    await serve(context, page, baseURL!, pages({ [DISCOVER]: () => (reads++ === 0 ? answerOf('discover') : again.promise) }));
    await page.goto('/addon/sample/discover');
    await expectFocused(page, 'Spring, 2019');
    await press(page, 'right', 'right', 'right', 'right', 'ok');
    await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
    await back(page);
    await expect(page).toHaveURL(/\/addon\/sample\/discover$/);
    for (let i = 0; i < 5; i++) {
      expect(await focused(page), 'the rail holds it while the page loads').toBe('more');
      await page.waitForTimeout(60);
    }
    await press(page, ...moves);
    again.resolve(answerOf('discover'));
    await expect(page.locator('[data-card]')).toHaveCount(8);
    await still(page);
    await expectFocused(page, lands);
  });
}

test("where more isn't on the rail, Home holds the focus while a page loads", async ({ context, page, baseURL }) => {
  const content = held<Answer>();
  await serve(context, page, baseURL!, pages({ [LIST_PATH]: listOf('find', 'title'), [TITLE]: () => content.promise }));
  await page.goto('/addon/sample/title?id=3&kind=movie');
  await expectFocused(page, 'Home');
  await expect(rail(page, 'more')).toHaveCount(0);
  content.resolve(answerOf('title-sintel'));
  await expectFocused(page, 'keep');
});

test('a page whose icon is the download glyph draws it on more', async ({ context, page, baseURL }) => {
  const list = JSON.parse(JSON.stringify(answerOf('list').body)) as { contributions: { key: string; icon?: string }[] };
  for (const c of list.contributions) if (c.key === 'discover') c.icon = 'download';
  await serve(context, page, baseURL!, pages({ [LIST_PATH]: { body: list } }));
  await page.goto('/more');
  await expect(page.locator('[data-more-page]').nth(0).locator('svg.lucide-download')).toHaveCount(1);
});

test("a held OK that opens a page presses nothing on it: its repeats and its release are the screen's it went down on", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages());
  await page.goto('/more');
  await expectFocused(page, 'discover · Sample addon');
  await page.keyboard.down('Enter');
  await expect(page).toHaveURL(/\/addon\/sample\/discover$/);
  await expectFocused(page, 'Spring, 2019');
  // The key held on, repeating, then let go.
  for (let i = 0; i < 10; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page).toHaveURL(/\/addon\/sample\/discover$/);
  expect(await focused(page)).toBe('Spring, 2019');
  // The next press is the page's own.
  await press(page, 'right', 'right', 'right', 'right', 'ok');
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
});
