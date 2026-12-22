// A progress in what an addon adds (docs/chino, addons in the apps, 19.6,
// 19.8, 19.12 and 19.13, figure 19.21; change 19.C21), on the app's own
// screens, against what portal-api answered with the sample addon playing
// its requests (tests/fixtures/recorded/, kept-progress*, title-progress*),
// and four requests written in its shape (facts-*). The page's clock is
// stopped: a test moves it to the next read.
import { expect, test, type Page } from '@playwright/test';
import { addonServer, answerOf, recorded } from '../fixtures/addons';
import { serve, type Answer, type Answers, type Seen } from '../fixtures/fakeServer';
import { asChromium56InPlace, drawn } from '../fixtures/oldEngine';
import { back, expectFocused, hold, inView, press, still, stopClock } from '../fixtures/remote';

const OF = '/api/portal/contributions/chino/sample';
const KEPT = `${OF}/kept`;
const TITLE = `${OF}/title`;
const LIST_PAGE = '/addon/sample/kept';
const SINTEL_PAGE = '/addon/sample/title?id=3&kind=movie';
const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };
const NOW = Date.parse('2026-12-15T14:00:00Z');

const asked = (seen: Seen[], path: string) => seen.filter((s) => s.path.split('?')[0] === path).length;

/** `answers` in turn, the last again after them. */
function inTurn(...answers: Answer[]) {
  let n = 0;
  return () => answers[Math.min(n++, answers.length - 1)];
}

interface Row {
  title: string;
  open?: unknown;
  actions?: unknown[];
  progress?: Record<string, unknown>;
}

/** The recorded list `name` with its rows as `rows` makes them. */
function listWith(name: string, rows: (items: Row[]) => Row[]): Answer {
  const a = answerOf(name);
  const body = a.body as { items: Row[] };
  return { ...a, body: { ...body, items: rows(body.items) } };
}
const without = (...titles: string[]) => (items: Row[]) => items.filter((i) => titles.indexOf(i.title) < 0);

async function open(page: Page, path: string): Promise<void> {
  await stopClock(page, NOW);
  await page.goto(path);
}

const row = (page: Page, title: string) => page.locator('[data-row]').filter({ has: page.getByText(title, { exact: true }) });
const line = (page: Page, title: string) => row(page, title).locator('[data-progress-line]');
const bar = (page: Page, title: string) => row(page, title).locator('[data-progress-bar] > div');
/** DOWN to the row of `title`. */
async function downTo(page: Page, title: string): Promise<void> {
  const at = await page.locator('[data-row]').evaluateAll((els, t) => els.findIndex((el) => `${el.getAttribute('aria-label')},`.indexOf(`${t},`) === 0), title);
  for (let i = 0; i < at; i++) await press(page, 'down');
  await expectFocused(page, new RegExp(`^${title}(,|$)`));
}

/** The page is hidden, or seen again, as a TV's app is when another shows. */
async function seen(page: Page, visible: boolean): Promise<void> {
  await page.evaluate((v) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (v ? 'visible' : 'hidden') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, visible);
}

/** Notes every text the live region of the progress ever holds. */
async function listen(page: Page): Promise<() => Promise<string[]>> {
  await page.evaluate(() => {
    const region = document.querySelector('[data-said="progress"]')!;
    const heard: string[] = [];
    (window as unknown as { heard: string[] }).heard = heard;
    new MutationObserver(() => heard.push(region.textContent ?? '')).observe(region, { childList: true, characterData: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { heard: string[] }).heard.filter((t) => t !== ''));
}

const server = (more: Answers = {}): Answers => addonServer({ [KEPT]: answerOf('kept-progress'), [TITLE]: answerOf('title-progress-sintel'), ...more });

test("19.C21: a list's rows draw the bar and the value line in their state, and the small loader where the share isn't known", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, server());
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Spring,/);
  await expect(line(page, 'Sintel')).toHaveText('2% · 0.1 of 2.2 GB · 12 MB/s · about 3 minutes left');
  await expect(line(page, 'Pioneer One')).toHaveText('50% · 3 of 6 episodes');
  await expect(line(page, 'Elephants Dream')).toHaveText('62% · 1.0 of 1.6 GB · waiting for a source');
  await expect(line(page, 'Tears of Steel')).toHaveText('38% · 0.8 of 2.1 GB · the copy broke off');
  await expect(line(page, 'Big Buck Bunny')).toHaveText('30 MB · 6 MB/s');
  await expect(bar(page, 'Sintel')).toHaveAttribute('style', 'width: 2%;');
  await expect(bar(page, 'Sintel')).toHaveCSS('background-color', 'rgb(88, 166, 255)');
  await expect(bar(page, 'Elephants Dream')).toHaveCSS('background-color', 'rgb(174, 184, 194)');
  await expect(bar(page, 'Tears of Steel')).toHaveCSS('background-color', 'rgb(248, 81, 73)');
  await expect(bar(page, 'Big Buck Bunny')).toHaveCount(0);
  await expect(row(page, 'Big Buck Bunny').locator('[data-progress-loader]')).toHaveCount(1);
  await expect(page.locator('[data-progress-loader]')).toHaveCount(1);
  await expect(row(page, 'Spring').locator('[data-progress], progress')).toHaveCount(0);
  // For a screen reader: the platform's progress control, named by the
  // row's title, with its value in words; the row says it too.
  const control = page.getByRole('progressbar', { name: 'Sintel', exact: true, includeHidden: true });
  await expect(control).toHaveAttribute('aria-valuetext', '2%, 0.1 of 2.2 GB');
  await expect(control).toHaveAttribute('value', '2');
  await expect(row(page, 'Big Buck Bunny').locator('progress')).not.toHaveAttribute('value', /.*/);
  await expect(row(page, 'Sintel')).toHaveAttribute('aria-label', /^Sintel, 2010, .*on its way, .*, 2%, 0\.1 of 2\.2 GB$/);
  // The bar takes no focus: DOWN goes from row to row.
  await downTo(page, 'Sintel');
  await expect(page).toHaveScreenshot('progress-list-focused.png', { clip: UNDER_THE_BAR });
});

test('19.C21: the page reads again every 5 seconds while one moves, every 30 while all wait, and no more once none is on its way', async ({ context, page, baseURL }) => {
  const seenBy = await serve(
    context,
    page,
    baseURL!,
    server({ [KEPT]: inTurn(answerOf('kept-progress'), answerOf('kept-progress-moving'), answerOf('kept-progress-waiting'), answerOf('kept')) }),
  );
  await open(page, LIST_PAGE);
  await expect(line(page, 'Sintel')).toContainText('2%');
  await page.clock.runFor(4_900);
  expect(asked(seenBy, KEPT)).toBe(1);
  await page.clock.runFor(200);
  await expect(line(page, 'Sintel')).toContainText('10% · 0.2 of 2.2 GB');
  await expect(page.locator('[data-state="blocks"]')).toHaveCount(0);
  await page.clock.runFor(5_100);
  await expect(line(page, 'Sintel')).toHaveCount(0);
  expect(asked(seenBy, KEPT)).toBe(3);
  await page.clock.runFor(29_000);
  expect(asked(seenBy, KEPT)).toBe(3);
  await page.clock.runFor(1_100);
  await expect(page.locator('[data-progress]')).toHaveCount(0);
  expect(asked(seenBy, KEPT)).toBe(4);
  await page.clock.runFor(120_000);
  expect(asked(seenBy, KEPT)).toBe(4);
});

test('19.C21: hidden, the app reads nothing; seen again, it reads at once', async ({ context, page, baseURL }) => {
  const seenBy = await serve(context, page, baseURL!, server({ [KEPT]: inTurn(answerOf('kept-progress'), answerOf('kept-progress-moving')) }));
  await open(page, LIST_PAGE);
  await expect(line(page, 'Sintel')).toContainText('2%');
  await seen(page, false);
  await page.clock.runFor(120_000);
  expect(asked(seenBy, KEPT)).toBe(1);
  await seen(page, true);
  await expect(line(page, 'Sintel')).toContainText('10%');
  expect(asked(seenBy, KEPT)).toBe(2);
});

test('19.C21: a read keeps the focus on its row while rows before it leave; where its row leaves, on the row in its place', async ({ context, page, baseURL }) => {
  await serve(
    context,
    page,
    baseURL!,
    server({
      [KEPT]: inTurn(
        answerOf('kept-progress'),
        listWith('kept-progress-moving', without('Spring', 'HERO')),
        listWith('kept-progress-moving', without('Spring', 'HERO', 'Tears of Steel')),
      ),
    }),
  );
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Spring,/);
  await downTo(page, 'Tears of Steel');
  await page.clock.runFor(5_100);
  await expect(page.locator('[data-row]')).toHaveCount(6);
  await expectFocused(page, /^Tears of Steel,/);
  await page.clock.runFor(5_100);
  await expect(page.locator('[data-row]')).toHaveCount(5);
  // The row that took its place, not the first.
  await expectFocused(page, /^Elephants Dream,/);
  await press(page, 'up');
  await expectFocused(page, /^Pioneer One,/);
});

/** The recorded list `name`, the row of `title` offering `actions`. */
const offering = (name: string, title: string, actions: unknown[]) =>
  listWith(name, (items) => items.map((i) => (i.title === title ? { ...i, actions } : i)));

/** A held OK on the row of `title`, which opens its actions. */
async function openActions(page: Page, title: string) {
  await downTo(page, title);
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  const menu = page.getByRole('dialog', { name: `actions for ${title}` });
  await expect(menu).toBeVisible();
  return menu;
}

test("19.C21: a row's actions open stay open while the page reads again, and keep and send what they held when opened", async ({ context, page, baseURL }) => {
  const sent: string[] = [];
  const changed = [{ key: 'start-over', label: 'start over', with: { id: 99 } }];
  await serve(
    context,
    page,
    baseURL!,
    server({
      [KEPT]: inTurn(answerOf('kept-progress'), offering('kept-progress-moving', 'Tears of Steel', changed)),
      [`${KEPT}/actions/start-over`]: (route) => {
        sent.push(route.request().postData() ?? '');
        return { body: { done: { toast: 'Started over.' } } };
      },
    }),
  );
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Spring,/);
  const menu = await openActions(page, 'Tears of Steel');
  await expectFocused(page, 'let go');
  await page.clock.runFor(5_100);
  await expect(menu.getByRole('menuitem')).toHaveText(['let go']);
  await expectFocused(page, 'let go');
  await press(page, 'ok');
  // It asks first, and the row offers it no more: nothing is sent.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectFocused(page, /^Tears of Steel,/);
  expect(sent).toEqual([]);
});

test("19.C21: a row's actions close once a read takes them all away, the focus on their row", async ({ context, page, baseURL }) => {
  await serve(
    context,
    page,
    baseURL!,
    server({
      [KEPT]: inTurn(answerOf('kept-progress'), offering('kept-progress-moving', 'Tears of Steel', [])),
    }),
  );
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Spring,/);
  await openActions(page, 'Tears of Steel');
  await page.clock.runFor(5_100);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectFocused(page, /^Tears of Steel,/);
});

test("19.C21: a row that leaves while its actions are open closes them, the focus on the row in its place", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, server({ [KEPT]: inTurn(answerOf('kept-progress'), listWith('kept-progress-moving', without('Tears of Steel'))) }));
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Spring,/);
  await openActions(page, 'Tears of Steel');
  await page.clock.runFor(5_100);
  await expect(page.locator('[data-row]')).toHaveCount(7);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectFocused(page, /^Elephants Dream,/);
});

test("19.C21: a screen reader is told a row's step and a progress's end, once, never a number", async ({ context, page, baseURL }) => {
  await serve(
    context,
    page,
    baseURL!,
    server({ [KEPT]: inTurn(answerOf('kept-progress'), answerOf('kept-progress-moving'), answerOf('kept-progress-sintel-ready')) }),
  );
  await open(page, LIST_PAGE);
  await expect(line(page, 'Sintel')).toContainText('2%');
  const said = await listen(page);
  await expect(page.locator('[data-said="progress"]')).toHaveAttribute('aria-live', 'polite');
  await page.clock.runFor(5_100);
  await expect(line(page, 'Sintel')).toContainText('10%');
  expect(await said()).toEqual([]);
  await page.clock.runFor(5_100);
  await expect(line(page, 'Sintel')).toHaveCount(0);
  await expect.poll(said).toEqual(['Sintel, kept']);
  await page.clock.runFor(10_200);
  expect(await said()).toEqual(['Sintel, kept']);
});

test('19.C21: a page for one thing draws its progress under the status, reads again, and drops the bar once the title is ready', async ({ context, page, baseURL }) => {
  const seenBy = await serve(
    context,
    page,
    baseURL!,
    server({ [TITLE]: inTurn(answerOf('title-progress-sintel'), answerOf('title-progress-sintel-moving'), answerOf('title-progress-sintel-ready')) }),
  );
  await open(page, SINTEL_PAGE);
  await expectFocused(page, 'let go');
  const lineOf = page.locator('[data-progress-line]');
  await expect(lineOf).toHaveText('2% · 0.1 of 2.2 GB · 12 MB/s · about 3 minutes left');
  const control = page.getByRole('progressbar', { name: 'Sintel', exact: true, includeHidden: true });
  await expect(control).toHaveAttribute('aria-valuetext', '2%, 0.1 of 2.2 GB');
  const status = (await page.locator('[data-state="information"]').boundingBox())!;
  const track = (await page.locator('[data-progress-bar]').boundingBox())!;
  const button = (await page.locator('[data-look]').boundingBox())!;
  expect(track.y).toBeGreaterThan(status.y + status.height);
  expect(button.y).toBeGreaterThan(track.y + track.height);
  await expect(page).toHaveScreenshot('progress-detail.png', { clip: UNDER_THE_BAR });
  const said = await listen(page);
  await page.clock.runFor(5_100);
  await expect(lineOf).toContainText('10%');
  await expectFocused(page, 'let go');
  await page.clock.runFor(5_100);
  await expect(page.locator('[data-progress], progress')).toHaveCount(0);
  await expect.poll(said).toEqual(['Sintel, kept']);
  await expectFocused(page, 'let go');
  await page.clock.runFor(120_000);
  expect(asked(seenBy, TITLE)).toBe(3);
});

test('19.C21: how many failed, the last report and how many more, each a fact with its label; 0 stays 0', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, server({ [KEPT]: answerOf('facts-admin-list') }));
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Example Series,/);
  const facts = (title: string) => row(page, title).locator('[data-progress-fact]');
  await expect(facts('Example Series')).toHaveText(['more3', 'failed1']);
  await expect(facts('Example Film')).toHaveText(['more0', 'last report21m']);
  await expect(facts('Another Example Series')).toHaveText(['more2', 'failed0']);
  await expect(facts('Example Short')).toHaveText(['more0']);
  await expect(row(page, 'Example Film').locator('time')).toHaveAttribute('datetime', recordedLastReport());
  await expect(row(page, 'Example Series')).toHaveAttribute('aria-label', /, more: 3, .*, 37%, 3 of 8 episodes, some failed, failed: 1$/);
  await expect(row(page, 'Example Film')).toHaveAttribute('aria-label', /, last report: 21m$/);
  await expect(page).toHaveScreenshot('progress-facts.png', { clip: UNDER_THE_BAR });
});

function recordedLastReport(): string {
  const body = recorded('facts-admin-list').body as { items: { progress?: { lastReport?: string } }[] };
  return body.items.map((i) => i.progress?.lastReport).filter(Boolean)[0]!;
}

test('19.C21: a progress is laid out the same where the engine knows no gap, aspect-ratio or grid', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, server({ [KEPT]: answerOf('facts-admin-list') }));
  await page.goto(LIST_PAGE);
  await expectFocused(page, /^Example Series,/);
  await expect(page.locator('[data-progress-bar]')).toHaveCount(3);
  await still(page);
  const before = await drawn(page);
  await asChromium56InPlace(page);
  await still(page);
  expect(await drawn(page)).toEqual(before);
});

test('19.C21: a held OK still opens the actions of a row with a progress', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, server());
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Spring,/);
  await downTo(page, 'Sintel');
  await page.clock.resume();
  await hold(page, 'ok', 800);
  await expect(page.getByRole('dialog', { name: 'actions for Sintel' })).toBeVisible();
});

// ─── a row followed, and where the focus may go ──────────────────────────────

const PAGE_OF_SERIES = { key: 'title', with: { id: '8', kind: 'series' } };
const cancel = (id: string) => ({ key: 'cancel', label: 'cancel', with: { id }, danger: true });
const ON_ITS_WAY = { state: 'active', share: 10 };
const episode = (title: string, id: string) => ({ title, open: PAGE_OF_SERIES, actions: [cancel(id)], progress: ON_ITS_WAY });

/** A list of `items` in the recorded list's place. */
const listOfRows = (items: unknown[]) => listWith('kept-progress', () => items as Row[]);

test("19.C21: of two rows opening one page, the first leaving takes its menu along: the second's action is never offered in its place", async ({ context, page, baseURL }) => {
  const sent: string[] = [];
  await serve(
    context,
    page,
    baseURL!,
    server({
      [KEPT]: inTurn(listOfRows([episode('Episode 1', 'ep-1'), episode('Episode 2', 'ep-2')]), listOfRows([episode('Episode 2', 'ep-2')])),
      [`${KEPT}/actions/cancel`]: (route) => {
        sent.push(route.request().postData() ?? '');
        return { body: { done: { toast: 'Cancelled.' } } };
      },
    }),
  );
  // Both on their way, so the page reads again.
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Episode 1/);
  await openActions(page, 'Episode 1');
  await page.clock.runFor(5_100);
  await expect(page.locator('[data-row]')).toHaveCount(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectFocused(page, /^Episode 2/);
  expect(sent).toEqual([]);
});

test('19.C21: a row that opens nothing stays the same row when its actions change and others move: its menu stays', async ({ context, page, baseURL }) => {
  const plain = (title: string, id: string, label: string) => ({ title, actions: [{ key: label, label, with: { id } }], progress: ON_ITS_WAY });
  await serve(
    context,
    page,
    baseURL!,
    server({
      [KEPT]: inTurn(
        listOfRows([plain('First', '1', 'cancel'), plain('Second', '2', 'cancel')]),
        listOfRows([plain('Second', '9', 'retry'), plain('First', '1', 'cancel')]),
      ),
    }),
  );
  await open(page, LIST_PAGE);
  await expectFocused(page, /^First/);
  const menu = await openActions(page, 'Second');
  await page.clock.runFor(5_100);
  await expect(page.locator('[data-row]').first()).toHaveAttribute('aria-label', /^Second/);
  await expect(menu.getByRole('menuitem')).toHaveText(['cancel']);
  await back(page);
  await expectFocused(page, /^Second/);
});

test('19.C21: back from what a row opened, the row having left meanwhile: the focus on the row that took its place', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, server({ [KEPT]: inTurn(answerOf('kept-progress'), listWith('kept-progress-moving', without('Tears of Steel'))) }));
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Spring,/);
  await downTo(page, 'Tears of Steel');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/addon\/sample\/title/);
  await back(page);
  await expect(page.locator('[data-row]')).toHaveCount(7);
  await expectFocused(page, /^Elephants Dream,/);
});

test('19.C21: the focused row stays in view when rows come in above it', async ({ context, page, baseURL }) => {
  const more = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `New ${i + 1}` }));
  await serve(context, page, baseURL!, server({ [KEPT]: inTurn(answerOf('kept-progress'), listWith('kept-progress-moving', (items) => [...more(6), ...items])) }));
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Spring,/);
  await downTo(page, 'Sintel');
  // As in an engine that doesn't hold the scroll by itself as rows come in.
  await page.addStyleTag({ content: '* { overflow-anchor: none !important }' });
  await page.clock.runFor(5_100);
  await expect(page.locator('[data-row]')).toHaveCount(14);
  await expectFocused(page, /^Sintel,/);
  await expect.poll(() => inView(row(page, 'Sintel'))).toBe(true);
});

/** The page for one thing with `actions` in place of its own. */
function detailWith(name: string, actions: unknown[]): Answer {
  const a = answerOf(name);
  return { ...a, body: { ...(a.body as object), actions } };
}

test('19.C21: a button read away never leaves the focus on one that destroys without asking', async ({ context, page, baseURL }) => {
  const keep = { key: 'keep', label: 'keep', with: { id: 3 } };
  const remove = { key: 'remove', label: 'remove', with: { id: 3 }, danger: true };
  await serve(
    context,
    page,
    baseURL!,
    server({ [TITLE]: inTurn(detailWith('title-progress-sintel', [keep]), detailWith('title-progress-sintel-moving', [remove])) }),
  );
  await open(page, SINTEL_PAGE);
  await expectFocused(page, 'keep');
  await page.clock.runFor(5_100);
  await expect(page.locator('[data-look="danger"]')).toHaveText('remove');
  await expectFocused(page, /^Big Buck Bunny/);
});

for (const asks of [false, true]) {
  test(`19.C21: an open menu never sends what replaced its row's action${asks ? ', and one that asks first sends nothing' : ''}`, async ({ context, page, baseURL }) => {
    const sent: string[] = [];
    const of = (id: string) => ({
      title: 'Episode',
      actions: [{ ...cancel(id), confirm: asks ? 'Cancel it?' : '', danger: false }],
      progress: ON_ITS_WAY,
    });
    const other = { title: 'Other', progress: ON_ITS_WAY };
    await serve(
      context,
      page,
      baseURL!,
      server({
        [KEPT]: inTurn(listOfRows([of('ep-1')]), listOfRows([of('ep-2'), other])),
        [`${KEPT}/actions/cancel`]: (route) => {
          sent.push(route.request().postData() ?? '');
          return { body: { done: { toast: 'Cancelled.' } } };
        },
      }),
    );
    await open(page, LIST_PAGE);
    await expectFocused(page, /^Episode/);
    await openActions(page, 'Episode');
    await page.clock.runFor(5_100);
    await expect(page.locator('[data-row]')).toHaveCount(2);
    await press(page, 'ok');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expectFocused(page, /^Episode/);
    await expect.poll(() => sent).toEqual(asks ? [] : ['{"id":"ep-1"}']);
  });
}

// ─── a question, once its action is gone ─────────────────────────────────────

const ASKS = { key: 'remove', label: 'remove', with: { id: 3 }, danger: true, confirm: 'Remove it?' };

test('19.C21: the question of a row closes once a read takes its action away, and nothing is sent', async ({ context, page, baseURL }) => {
  const seenBy = await serve(
    context,
    page,
    baseURL!,
    server({ [KEPT]: inTurn(offering('kept-progress', 'Sintel', [ASKS]), offering('kept-progress-moving', 'Sintel', [{ ...ASKS, with: { id: 4 } }])) }),
  );
  await open(page, LIST_PAGE);
  await expectFocused(page, /^Spring,/);
  await openActions(page, 'Sintel');
  await press(page, 'ok');
  await expect(page.getByRole('dialog', { name: 'remove' })).toBeVisible();
  await page.clock.runFor(5_100);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectFocused(page, /^Sintel,/);
  expect(seenBy.filter((s) => s.method === 'POST')).toHaveLength(0);
});

test("19.C21: a page's question closes once its action is gone, the focus not on what destroys without asking", async ({ context, page, baseURL }) => {
  const unasked = { ...ASKS, with: { id: 4 }, confirm: '' };
  const seenBy = await serve(
    context,
    page,
    baseURL!,
    server({ [TITLE]: inTurn(detailWith('title-progress-sintel', [ASKS]), detailWith('title-progress-sintel-moving', [unasked])) }),
  );
  await open(page, SINTEL_PAGE);
  await expectFocused(page, 'remove');
  await press(page, 'ok');
  await expect(page.getByRole('dialog', { name: 'remove' })).toBeVisible();
  await page.clock.runFor(5_100);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectFocused(page, /^Big Buck Bunny/);
  expect(seenBy.filter((s) => s.method === 'POST')).toHaveLength(0);
});

test("19.C21: a page without a title names its progress by the addon's name", async ({ context, page, baseURL }) => {
  const a = answerOf('title-progress-sintel');
  await serve(context, page, baseURL!, server({ [TITLE]: { ...a, body: { ...(a.body as object), title: '' } } }));
  await open(page, SINTEL_PAGE);
  await expect(page.getByRole('progressbar', { name: 'Sample addon', exact: true, includeHidden: true })).toHaveCount(1);
});
