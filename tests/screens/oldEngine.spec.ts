// The addons' templates on the engine of an older TV (change 19.C17): they
// look as they do on a new one, and the focus shows
// (tests/fixtures/oldEngine.ts).
import { expect, test, type Page } from '@playwright/test';
import { addonServer, answerOf, held } from '../fixtures/addons';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { asOldEngine, oldEngine } from '../fixtures/oldEngine';
import { still } from '../fixtures/remote';

const NOW = Date.parse('2026-12-12T18:11:08Z');
const of = (key: string, query = '') => `/api/portal/contributions/chino/sample/${key}${query}`;

interface Drawn {
  what: string;
  key: string;
  place: string;
  values?: Record<string, string>;
  answers: Answers;
  /** What is there once it is drawn. */
  there: string;
  /** Nothing on it takes the focus. */
  noFocus?: true;
}

const PLACES: Drawn[] = [
  { what: 'cards', key: 'find', place: 'group', values: { words: 'el' }, answers: { [of('find')]: answerOf('find-el') }, there: '[data-picture="shown"] >> nth=2' },
  { what: 'facts', key: 'about', place: 'section', values: { title: 'demo-sintel' }, answers: { [of('about')]: answerOf('about-sintel-kept') }, there: '[data-fact]', noFocus: true },
  { what: 'rows', key: 'discover', place: 'page', answers: { [of('discover')]: answerOf('discover') }, there: '[data-picture="shown"] >> nth=7' },
  { what: 'a list', key: 'kept', place: 'page', answers: { [of('kept')]: answerOf('kept') }, there: '[data-picture="shown"] >> nth=2' },
  {
    what: 'a page for one thing',
    key: 'title',
    place: 'page',
    values: { id: '3', kind: 'movie' },
    answers: { [of('title')]: manyActions() },
    there: '[data-look] >> nth=2',
  },
  { what: 'a page that failed', key: 'discover', place: 'page', answers: { [of('discover')]: answerOf('title-failed') }, there: '[data-state="failed"]' },
  ...(['discover', 'kept', 'title'] as const).map((key) => ({
    what: `the blocks of "${key}"`,
    key,
    place: 'page',
    values: key === 'title' ? { id: '3', kind: 'movie' } : undefined,
    answers: { [of(key)]: () => held<Answer>().promise },
    there: '[data-state="blocks"]',
    noFocus: true as const,
  })),
];

/** The page for one thing with three actions and a status. */
function manyActions(): Answer {
  const answer = answerOf('title-sintel');
  const body = JSON.parse(JSON.stringify(answer.body)) as { actions: { key: string; label: string }[]; status?: unknown };
  body.actions = ['keep', 'drop', 'ask'].map((key) => ({ ...body.actions[0], key, label: key }));
  body.status = { text: 'waiting', state: 'warning' };
  return { ...answer, body };
}

/** Every box on the page: what it is, and where it stands. */
const boxes = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll('#root *')).map((el) => {
      const r = el.getBoundingClientRect();
      return `${el.tagName.toLowerCase()} ${[r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(' ')}`;
    }),
  );

const ring = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-focused="true"]');
    if (!el) return null;
    const style = getComputedStyle(el);
    return `${style.outlineStyle} ${style.outlineWidth}`;
  });

async function draw(page: Page, drawn: Drawn): Promise<{ boxes: string[]; ring: string | null }> {
  const q = new URLSearchParams({ addon: 'sample', key: drawn.key, place: drawn.place, values: JSON.stringify(drawn.values ?? {}), now: String(NOW) });
  await page.goto(`/harness/?${q.toString()}`);
  await expect(page.locator(drawn.there).first()).toBeVisible();
  await expect(page.locator('[data-picture="stand-in"]')).toHaveCount(0);
  // The focus is taken in an effect after that, and the focused card grows.
  if (!drawn.noFocus) await expect(page.locator('[data-focused="true"]')).toBeVisible();
  await still(page);
  return { boxes: await boxes(page), ring: await ring(page) };
}

for (const drawn of PLACES) {
  test(`${drawn.what} on an older engine: every box where a new one has it, and the focus shows`, async ({ context, page, baseURL }) => {
    await serve(context, page, baseURL!, addonServer(drawn.answers));
    const now = await draw(page, drawn);
    const sheets = await oldEngine(page);
    const old = await draw(page, drawn);
    expect(sheets()).toBeGreaterThan(0);
    expect(now.boxes.length).toBeGreaterThan(3);
    expect(old.boxes).toEqual(now.boxes);
    expect([now.ring, old.ring]).toEqual(drawn.noFocus ? [null, null] : ['solid 3px', 'solid 3px']);
  });
}

test("the app's focus shows on an older engine", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { '/api/config': { body: { features: {} } } });
  await oldEngine(page);
  await page.goto('/search');
  await expect.poll(() => ring(page)).toBe('solid 3px');
});

test('what an older engine leaves out of a stylesheet', () => {
  expect(asOldEngine('a{gap:1rem;color:red}b{display:flex;gap:1rem}c{color:red;row-gap:1px;column-gap:1px;margin:0}')).toBe(
    'a{color:red}b{display:flex;}c{color:red;margin:0}',
  );
  expect(asOldEngine('a{aspect-ratio:2/3}[data-focused=true],:focus-visible{outline:1px}d{top:0}')).toBe('a{}d{top:0}');
});
