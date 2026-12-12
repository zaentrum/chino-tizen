// The templates of the server's addons at the TV's size (docs/chino, addons
// in the apps, 19.5, 19.6 and 19.12; change 19.C17), in the templates'
// harness (tests/harness/), driven by the remote against what portal-api
// answered with the sample addon installed. The app's own wiring: the list
// read where the server offers it, a content asked in its place with the
// account's bearer, the pictures without it, the focus engine.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { addonServer, answerOf, cardsOf, held, LIST_PATH, recorded } from '../fixtures/addons';
import { serve, type Answer, type Answers, type Seen } from '../fixtures/fakeServer';
import { expectFocused, focused, press, still, type RemoteKey } from '../fixtures/remote';

/** Two days after the sample's titles were kept. */
const NOW = Date.parse('2026-12-12T18:11:08Z');

const FIND_EL = '/api/portal/contributions/chino/sample/find?words=el';
const ABOUT = '/api/portal/contributions/chino/sample/about?title=demo-sintel';
const DISCOVER = '/api/portal/contributions/chino/sample/discover';
const KEPT = '/api/portal/contributions/chino/sample/kept';
const TITLE = '/api/portal/contributions/chino/sample/title?id=3&kind=movie';

/** The harness with the contribution `key` in `place`. */
function harness(key: string, place: string, values: Record<string, string> = {}): string {
  const q = new URLSearchParams({ addon: 'sample', key, place, values: JSON.stringify(values), now: String(NOW) });
  return `/harness/?${q.toString()}`;
}

async function open(page: Page, context: Parameters<typeof serve>[0], baseURL: string, more: Answers, url: string): Promise<Seen[]> {
  const seen = await serve(context, page, baseURL, addonServer(more));
  await page.goto(url);
  return seen;
}

/** What the harness was told: what a card or a row opened, or a page gone. */
async function said(page: Page): Promise<string> {
  return (await page.locator('[data-harness]').getAttribute('data-harness')) ?? '';
}

/** Waits until the harness was told `what`. */
async function expectSaid(page: Page, what: string): Promise<void> {
  await expect.poll(() => said(page)).toBe(what);
}

/** A name that starts with `text`. */
const startingWith = (text: string) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

const pictures = (seen: Seen[]) => seen.filter((s) => s.path.indexOf('/pictures/') >= 0);

test('a group: the heading names the addon, its cards are moved through one by one, and OK opens what a card leads to', async ({ context, page, baseURL }) => {
  const seen = await open(page, context, baseURL!, { [FIND_EL]: answerOf('find-el') }, harness('find', 'group', { words: 'el' }));
  await expect(page.getByRole('heading', { name: 'Sample addon · open titles' })).toBeVisible();
  const cards = page.locator('[data-card]');
  await expect(cards).toHaveCount(3);
  await expect(page.locator('[data-picture="shown"]')).toHaveCount(3);
  await expect(page.getByRole('link')).toHaveCount(3);
  await expectFocused(page, 'Elephants Dream, 2006');
  await press(page, 'right');
  await expectFocused(page, 'Sintel, 2010');
  await press(page, 'right', 'right');
  await expectFocused(page, 'Tears of Steel, 2012', 'the line ends at its last card');
  await press(page, 'ok');
  const last = (recorded('find-el').body as { items: { open: unknown }[] }).items[2].open;
  await expectSaid(page, `open ${JSON.stringify(last)}`);
  await press(page, 'left', 'left');
  await expect(page).toHaveScreenshot('addons-cards-focused.png');

  // The list and the content went with the account's bearer and the TV's
  // languages; the pictures without a bearer or a cookie.
  const list = seen.find((s) => s.path === LIST_PATH)!;
  const content = seen.find((s) => s.path === FIND_EL)!;
  for (const s of [list, content]) {
    expect(s.headers.authorization).toBe('Bearer token-viewer');
    expect(s.headers['accept-language']).toBeTruthy();
    expect(s.headers.cookie).toBeUndefined();
  }
  expect(pictures(seen).length).toBe(3);
  for (const p of pictures(seen)) {
    expect(p.headers.authorization, p.path).toBeUndefined();
    expect(p.headers.cookie, p.path).toBeUndefined();
    expect(p.path.indexOf('stream='), p.path).toBe(-1);
  }
});

test("a focused card's ring is whole: at both ends of a long line, and in the middle of it", async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [FIND_EL]: cardsOf('find-el', 12) }, harness('find', 'group', { words: 'el' }));
  await expectFocused(page, startingWith('Open title 1,'));
  const cut = () =>
    page.locator('[data-focused="true"]').evaluate((el) => {
      const style = getComputedStyle(el);
      const card = el.getBoundingClientRect();
      // The ring grows with the card it is around.
      const grown = card.width / (el as HTMLElement).offsetWidth;
      const ring = (parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset)) * grown;
      const line = el.parentElement!.getBoundingClientRect();
      return [line.left - (card.left - ring), card.right + ring - line.right, line.top - (card.top - ring), card.bottom + ring - line.bottom]
        .map((by) => Math.round(by * 10) / 10)
        .filter((by) => by > 0);
    });
  for (const key of [...Array<RemoteKey>(11).fill('right'), ...Array<RemoteKey>(11).fill('left')]) {
    await still(page);
    expect(await cut(), await focused(page)).toEqual([]);
    await press(page, key);
  }
  await expectFocused(page, startingWith('Open title 1,'));
  await still(page);
  expect(await cut(), 'back at the first').toEqual([]);
  // A card that hasn't grown starts where the heading does.
  await press(page, 'right');
  const left = (of: Locator) => of.evaluate((el) => Math.round(el.getBoundingClientRect().x));
  await expect.poll(() => left(page.locator('[data-card]').first())).toBe(await left(page.getByRole('heading', { level: 2 })));
});

test('a card whose picture is not sealed for the addon draws the stand-in, and nothing is asked for it', async ({ context, page, baseURL }) => {
  const body = JSON.parse(JSON.stringify(recorded('find-el').body));
  body.items[0].picture = 'https://elsewhere.example/poster.png';
  delete body.items[1].picture;
  body.items[2].line = '';
  delete body.items[2].open;
  const seen = await open(page, context, baseURL!, { [FIND_EL]: { body } }, harness('find', 'group', { words: 'el' }));
  await expect(page.locator('[data-card]')).toHaveCount(3);
  await expect(page.locator('[data-picture="stand-in"]')).toHaveCount(2);
  await expect(page.locator('[data-picture="shown"]')).toHaveCount(1);
  expect(pictures(seen).length).toBe(1);
  expect(seen.some((s) => s.path.indexOf('elsewhere') >= 0)).toBe(false);
  // A card without a line is as tall as the ones with: the height it has in
  // the layout, which the focused card's growth isn't part of.
  const heights = await page.locator('[data-card]').evaluateAll((els) => els.map((e) => (e as HTMLElement).offsetHeight));
  expect(new Set(heights).size).toBe(1);
  // A card that leads nowhere is no link, takes the focus, and opens nothing.
  await expect(page.getByRole('link')).toHaveCount(2);
  await press(page, 'right', 'right');
  await expectFocused(page, 'Tears of Steel');
  await press(page, 'ok');
  await page.waitForTimeout(100);
  expect(await said(page)).toBe('');
});

test('a section of facts takes no focus, and each fact is said as its label and its value', async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [ABOUT]: answerOf('about-sintel-kept') }, harness('about', 'section', { title: 'demo-sintel' }));
  await expect(page.getByRole('heading', { name: 'Sample addon · about this open title' })).toBeVisible();
  const facts = page.locator('[data-fact]');
  await expect(facts).toHaveCount(3);
  expect(await facts.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual([
    'year: 2010',
    'kind: film',
    'kept: 10 Dec',
  ]);
  // As the addon wrote them, on the screen too.
  expect(await facts.locator('dt').allInnerTexts()).toEqual(['year', 'kind', 'kept']);
  await press(page, 'down', 'right');
  await expect(page.locator('[data-focused="true"]')).toHaveCount(0);
});

test("a group or a section that fails, or has nothing, shows nothing at all - not even its heading", async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [FIND_EL]: answerOf('title-failed') }, harness('find', 'group', { words: 'el' }));
  await expect(page.locator('[data-known="answered"]')).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(page.getByRole('heading')).toHaveCount(0);
  await page.goto(harness('about', 'section', { title: 'demo-unknown' }));
  await expect(page.locator('[data-known="answered"]')).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(page.getByRole('heading')).toHaveCount(0);
});

test('a group waits 3 s for its answer and no longer: one that comes later shows nowhere', async ({ context, page, baseURL }) => {
  await page.clock.install({ time: NOW });
  await page.clock.pauseAt(NOW + 1000);
  const late = held<Answer>();
  await open(page, context, baseURL!, { [FIND_EL]: () => late.promise }, harness('find', 'group', { words: 'el' }));
  await expect(page.locator('[data-known="answered"]')).toHaveCount(1);
  await page.clock.runFor(3000);
  late.resolve(answerOf('find-el'));
  await page.clock.runFor(1000);
  await page.waitForTimeout(300);
  await expect(page.locator('[data-card]')).toHaveCount(0);
});

test('a page of rows: the focus starts on the first card of the first row, DOWN goes to the next row', async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [DISCOVER]: answerOf('discover') }, harness('discover', 'page'));
  await expect(page.getByRole('heading', { name: 'Sample addon · discover' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'short films' })).toBeVisible();
  await expect(page.locator('[data-card]')).toHaveCount(8);
  const rows = (recorded('discover').body as { rows: { items: { title: string }[] }[] }).rows;
  await expectFocused(page, startingWith(rows[0].items[0].title));
  await expect(page).toHaveScreenshot('addons-rows-focused.png');
  await press(page, 'down');
  await expectFocused(page, startingWith(rows[1].items[0].title));
});

test("a page of a list: one row is one stop, said whole; OK opens what it leads to", async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [KEPT]: answerOf('kept') }, harness('kept', 'page'));
  await expect(page.locator('[data-row]')).toHaveCount(3);
  await expectFocused(page, /^Pioneer One, 2010, A capsule falls from the sky.*, kept, 2d$/);
  await expect(page).toHaveScreenshot('addons-list-focused.png');
  await press(page, 'down');
  await expectFocused(page, startingWith('Tears of Steel, 2012, In a future Amsterdam'));
  await press(page, 'ok');
  await expectSaid(page, 'open {"key":"title","with":{"id":"4","kind":"movie"}}');
  await press(page, 'down', 'down');
  await expectFocused(page, startingWith('Sintel'), 'DOWN stays on the last row');
  await press(page, 'ok');
  await expectSaid(page, 'open {"item":"demo-sintel"}');
});

test('a page for one thing: its focus starts on its first action, and its sections follow', async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [TITLE]: answerOf('title-sintel') }, harness('title', 'page', { kind: 'movie', id: '3' }));
  await expect(page.getByRole('heading', { name: 'Sintel', exact: true })).toBeVisible();
  await expectFocused(page, 'keep');
  await expect(page.locator('[data-look="emphasized"]')).toHaveCount(1);
  await expect(page.locator('[data-facts]')).toHaveText('2010 · film');
  await expect(page).toHaveScreenshot('addons-detail-focused.png');
  await press(page, 'down');
  await expect(page.locator('[data-focused="true"][data-card]')).toHaveCount(1);
});

test('a page for one thing: a status and an action that is marked dangerous look so, and its facts are said whole', async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [TITLE]: answerOf('title-sintel-kept') }, harness('title', 'page', { kind: 'movie', id: '3' }));
  await expectFocused(page, 'let go');
  await expect(page.locator('[data-look]')).toHaveCount(1);
  await expect(page.locator('[data-look="danger"]')).toHaveText('let go');
  await expect(page.locator('[data-state="success"]')).toHaveText('kept');
  await expect(page.locator('[data-state="success"]')).toHaveAttribute('aria-label', 'kept');
  const facts = await page.locator('[data-facts]').getAttribute('aria-label');
  expect(facts).toMatch(/^year: 2010, kind: film/);
});

test('a page for one thing without an action starts on its first card; a warning and a badge are said', async ({ context, page, baseURL }) => {
  const body = JSON.parse(JSON.stringify(recorded('title-sintel').body));
  body.actions = [];
  body.status = { text: 'waiting', state: 'warning' };
  body.sections[0].items[0].badge = { text: 'asked for', tone: 'amber' };
  await open(page, context, baseURL!, { [TITLE]: { body } }, harness('title', 'page', { kind: 'movie', id: '3' }));
  const first = body.sections[0].items[0] as { title: string; line: string };
  await expectFocused(page, `${first.title}, ${first.line}, asked for`);
  await expect(page.locator('[data-card]').first().locator('[data-tone="amber"]')).toHaveText('asked for');
  await expect(page.locator('[data-state="warning"]')).toHaveAttribute('aria-label', 'warning: waiting');
  await expect(page.locator('[data-state="warning"]')).toHaveText('waiting');
  await expect(page.locator('[data-look]')).toHaveCount(0);
});

for (const [what, key, values, shape] of [
  // Two titles; two lines of eight posters, running past the screen's edge,
  // each with a bar for its title and one for its line.
  ['rows: two titles and two lines of posters, each with its title and its line', 'discover', {}, 2 + 2 * 8 * 3],
  // Four tiles, each with its picture and three lines.
  ['a list: four rows, each with its picture and three lines', 'kept', {}, 4 * 4],
  // A poster, its title, a line, two lines of text and a button; a row's
  // title and a line of posters.
  ['one thing: a poster and its lines, a button, then a row', 'title', { kind: 'movie', id: '3' }, 6 + 1 + 8 * 3],
] as [string, string, Record<string, string>, number][]) {
  test(`the grey blocks have the shape of what loads - ${what}`, async ({ context, page, baseURL }) => {
    await open(page, context, baseURL!, { [`/api/portal/contributions/chino/sample/${key}`]: () => held<Answer>().promise }, harness(key, 'page', values));
    await expect(page.locator('[data-state="blocks"]')).toHaveCount(1);
    await expect(page.locator('[data-state="blocks"] div:not(:has(*))')).toHaveCount(shape);
  });
}

test('a page: nothing for 0.4 s, then grey blocks, then its content', async ({ context, page, baseURL }) => {
  // The page's clock stands still but where the test moves it.
  await page.clock.install({ time: NOW });
  await page.clock.pauseAt(NOW + 1000);
  const late = held<Answer>();
  await open(page, context, baseURL!, { [DISCOVER]: () => late.promise }, harness('discover', 'page'));
  await expect(page.getByRole('heading', { name: 'Sample addon · discover' })).toBeVisible();
  await expect(page.locator('[data-state="blocks"]')).toHaveCount(0);
  await page.clock.runFor(399);
  await expect(page.locator('[data-state="blocks"]')).toHaveCount(0);
  await page.clock.runFor(1);
  await expect(page.locator('[data-state="blocks"]')).toHaveCount(1);
  await expect(page.getByRole('status', { name: 'Loading' })).toBeVisible();
  late.resolve(answerOf('discover'));
  await expect(page.locator('[data-card]')).toHaveCount(8);
  await expect(page.locator('[data-state="blocks"]')).toHaveCount(0);
});

test("a page that couldn't load says why, with try again focused; OK asks again", async ({ context, page, baseURL }) => {
  let asked = 0;
  const seen = await open(
    page,
    context,
    baseURL!,
    { [DISCOVER]: () => (++asked === 1 ? answerOf('title-failed') : answerOf('discover')) },
    harness('discover', 'page'),
  );
  await expect(page.getByText("couldn't load this page")).toBeVisible();
  await expect(page.getByText("Sample addon didn't answer.")).toBeVisible();
  await expectFocused(page, 'try again');
  await expect(page).toHaveScreenshot('addons-failed.png');
  await press(page, 'ok');
  await expect(page.locator('[data-card]')).toHaveCount(8);
  expect(seen.filter((s) => s.path === DISCOVER).length).toBe(2);
});

test('a page with nothing in it says "nothing here yet" and the addon\'s sentence; a page gone goes back', async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [KEPT]: answerOf('kept-empty') }, harness('kept', 'page'));
  await expect(page.getByText('nothing here yet')).toBeVisible();
  await expect(page.getByText('Keep a title on its page, and it is listed here.')).toBeVisible();
  await page.goto(harness('discover', 'page'));
  await expectSaid(page, 'gone');
  await page.waitForTimeout(200);
  await expect(page.locator('[data-gone="1"]'), 'one step back, not two').toHaveCount(1);
});

test('a server that does not say features.extensions is asked nothing of its addons', async ({ context, page, baseURL }) => {
  const seen = await open(page, context, baseURL!, { '/api/config': { body: { features: {} } } }, harness('find', 'group', { words: 'el' }));
  await expect(page.locator('[data-known="off"]')).toHaveCount(1);
  expect(seen.filter((s) => s.path.indexOf('/api/portal/') === 0)).toEqual([]);
});

// ─── 19.C20: an addon's cards are one size ───────────────────────────────────

/** Every card: its height, whether it keeps its line's place, and what its
 *  badge's place holds - 'shown', 'kept' empty, or 'none'. */
const cardsMeasured = (page: Page) =>
  page.locator('[data-card]').evaluateAll((els) =>
    els.map((el) => ({
      height: (el as HTMLElement).offsetHeight,
      line: el.querySelector('[data-card-line]') !== null,
      badge: el.querySelector('[data-card-badge]')?.getAttribute('data-card-badge') ?? 'none',
    })),
  );

test('19.C20: a line of cards with and without a line and a badge: one size, each keeping both places', async ({ context, page, baseURL }) => {
  const body = JSON.parse(JSON.stringify(cardsOf('find-el', 4).body)) as { items: { line: string; badge?: unknown }[] };
  body.items[0].badge = { text: 'asked for', tone: 'blue' };
  body.items[1].line = '';
  body.items[3].line = '';
  for (const item of body.items.slice(1)) delete item.badge;
  await open(page, context, baseURL!, { [FIND_EL]: { body } }, harness('find', 'group', { words: 'el' }));
  await expect(page.locator('[data-card]')).toHaveCount(4);
  await still(page);
  const cards = await cardsMeasured(page);
  expect(cards.map((c) => [c.line, c.badge])).toEqual([
    [true, 'shown'],
    [true, 'kept'],
    [true, 'kept'],
    [true, 'kept'],
  ]);
  expect(new Set(cards.map((c) => c.height)).size, 'every card one size').toBe(1);
});

test("19.C20: a page whose only badge is in another row: every card of every row keeps a badge's place", async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [DISCOVER]: answerOf('discover') }, harness('discover', 'page'));
  await expect(page.locator('[data-card]')).toHaveCount(8);
  await still(page);
  const cards = await cardsMeasured(page);
  expect(cards.map((c) => c.badge)).toEqual([...Array<string>(7).fill('kept'), 'shown']);
  expect(new Set(cards.map((c) => c.height)).size, 'one size across the rows').toBe(1);
});

test("19.C20: a page for one thing's sections count as one: a badge in the second keeps a place in the first", async ({ context, page, baseURL }) => {
  const body = JSON.parse(JSON.stringify(recorded('title-sintel').body)) as { sections: { title: string; items: { badge?: unknown }[] }[] };
  for (const item of body.sections[0].items) delete item.badge;
  const again = JSON.parse(JSON.stringify(body.sections[0])) as { title: string; items: { badge?: unknown }[] };
  again.title = 'again';
  again.items = again.items.slice(0, 2);
  again.items[1].badge = { text: 'asked for', tone: 'amber' };
  body.sections = [body.sections[0], again];
  await open(page, context, baseURL!, { [TITLE]: { body } }, harness('title', 'page', { kind: 'movie', id: '3' }));
  await expect(page.locator('[data-card]')).toHaveCount(body.sections[0].items.length + 2);
  const cards = await cardsMeasured(page);
  expect(cards.filter((c) => c.badge === 'shown')).toHaveLength(1);
  expect(cards.filter((c) => c.badge === 'none')).toHaveLength(0);
  expect(new Set(cards.map((c) => c.height)).size).toBe(1);
});

test("19.C20: a content without any badge keeps no badge's place", async ({ context, page, baseURL }) => {
  await open(page, context, baseURL!, { [FIND_EL]: answerOf('find-el') }, harness('find', 'group', { words: 'el' }));
  await expect(page.locator('[data-card]')).toHaveCount(3);
  const cards = await cardsMeasured(page);
  expect(cards.map((c) => c.badge)).toEqual(['none', 'none', 'none']);
  expect(new Set(cards.map((c) => c.height)).size).toBe(1);
});
