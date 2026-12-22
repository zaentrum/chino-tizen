// An addon's actions on its pages (docs/chino, addons in the apps, 19.7, 19.12
// and 19.13, figures 19.19 and 19.20; change 19.C17, stage 4): a page for one
// thing's buttons, a list row's actions on a held OK, the question before
// one, the resting button, the toast and the banner - on the app's own
// screens, against what portal-api answered with the sample addon installed.
import { expect, test, type Page, type Route } from '@playwright/test';
import { addonServer, answerOf, held, recorded, LIST_PATH } from '../fixtures/addons';
import { serve, type Answer, type Answers, type Seen } from '../fixtures/fakeServer';
import { title } from '../fixtures/library';
import { back, expectFocused, focused, hold, openInApp, press, still, stopClock } from '../fixtures/remote';

const OF = '/api/portal/contributions/chino/sample';
const KEPT = `${OF}/kept`;
const TITLE = `${OF}/title`;
const DETAIL = '/addon/sample/title?id=3&kind=movie';
const SINTEL = title({ id: 'demo-sintel', type: 'movie', title: 'Sintel', year: 2010 });
const PIONEER = title({ id: 'demo-pioneer-one', type: 'series', title: 'Pioneer One', year: 2010 });
const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };

const asked = (seen: Seen[], path: string) => seen.filter((s) => s.method === 'GET' && s.path.split('?')[0] === path);

/** Each request in turn gets the next answer; the last one stays. */
function inTurn(...answers: (Answer | (() => Promise<Answer>))[]) {
  let n = 0;
  return () => {
    const next = answers[Math.min(n++, answers.length - 1)];
    return typeof next === 'function' ? next() : next;
  };
}

/** What an action was sent with. */
interface Sent {
  method: string;
  body: string;
  bearer: string;
}

/** An action's route: notes what each request was sent with, then answers
 *  the next of `answers`, the last one for every request after it. */
function action(sent: Sent[], ...answers: (Answer | (() => Promise<Answer>))[]) {
  const next = inTurn(...answers);
  return (route: Route) => {
    const r = route.request();
    sent.push({ method: r.method(), body: r.postData() ?? '', bearer: r.headers().authorization ?? '' });
    return next();
  };
}

const done = (toast: string): Answer => ({ body: { done: { toast } } });

/** How often `words` stand in a page's accessibility tree (its ARIA snapshot). */
const heard = (tree: string, words: string): number => tree.split(words).length - 1;

/** The page for one thing with `actions` in place of its own. */
function detailWith(actions: unknown[]): Answer {
  const a = answerOf('title-sintel');
  return { ...a, body: { ...(a.body as object), actions } };
}

const KEEP = { key: 'keep', label: 'keep', with: { id: 3 } };
const LET_GO = (recorded('title-sintel-kept').body as { actions: { confirm: string; label: string; danger: boolean }[] }).actions[0];

/** The kept list with its rows as `rows` makes them. */
function keptWith(rows: (items: { title: string; open?: unknown }[]) => unknown[]): Answer {
  const a = answerOf('kept');
  const body = a.body as { items: { title: string }[] };
  return { ...a, body: { ...body, items: rows(body.items) } };
}

const pages = (more: Answers = {}): Answers =>
  addonServer({ [KEPT]: answerOf('kept'), [TITLE]: answerOf('title-sintel'), ...SINTEL, ...PIONEER, ...more });

const question = (page: Page) => page.getByRole('dialog', { name: 'let go' });
const inQuestion = (page: Page) => page.locator('[data-question] [data-focused="true"]');
const button = (page: Page, label: string) => page.locator(`main [data-look][aria-label="${label}"]`);

/** Notes every text the live region `said` ever holds. */
async function listen(page: Page, said: string): Promise<() => Promise<string[]>> {
  await page.evaluate((name) => {
    const region = document.querySelector(`[data-said="${name}"]`)!;
    const heard: string[] = [];
    (window as unknown as Record<string, string[]>)[`heard-${name}`] = heard;
    new MutationObserver(() => heard.push(region.textContent ?? '')).observe(region, { childList: true, characterData: true, subtree: true });
  }, said);
  return () => page.evaluate((name) => (window as unknown as Record<string, string[]>)[`heard-${name}`].filter((t, i, all) => i === 0 || t !== all[i - 1]), said);
}

// ─── a page for one thing ────────────────────────────────────────────────────

test("an action is sent once, with its values and the account's bearer; its button rests meanwhile and keeps the focus", async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const answer = held<Answer>();
  const seen = await serve(
    context,
    page,
    baseURL!,
    pages({ [TITLE]: inTurn(answerOf('title-sintel'), answerOf('title-sintel-kept')), [`${TITLE}/actions/keep`]: action(sent, () => answer.promise) }),
  );
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  await press(page, 'ok');
  await expect(button(page, 'keep')).toHaveAttribute('aria-busy', 'true');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({ method: 'POST', body: '{"id":3}', bearer: 'Bearer token-viewer' });
  expect(seen.filter((s) => s.method === 'POST').map((s) => s.path)).toEqual([`${TITLE}/actions/keep`]);
  await expect(button(page, 'keep').locator('.animate-spin')).toHaveCount(1);
  await expectFocused(page, 'keep');
  await still(page);
  await expect(page).toHaveScreenshot('action-resting-focused.png', { clip: UNDER_THE_BAR });
  // A press while it rests sends nothing: it would have gone before the
  // answer below.
  await press(page, 'ok', 'ok');
  answer.resolve(done('Kept Sintel.'));
  await expect(page.locator('[data-toast]')).toHaveText('Kept Sintel.');
  expect(sent).toHaveLength(1);
});

test('taken: the toast at the foot of the screen, the page read again with what is true now, and the focus on its first', async ({ context, page, baseURL }) => {
  await stopClock(page);
  const sent: Sent[] = [];
  const seen = await serve(
    context,
    page,
    baseURL!,
    pages({
      [TITLE]: inTurn(answerOf('title-sintel'), answerOf('title-sintel-kept')),
      [`${TITLE}/actions/keep`]: action(sent, done('Kept Sintel.')),
    }),
  );
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  const said = await listen(page, 'toast');
  await expect(page.locator('[data-said="toast"]')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('[data-said="toast"]')).toHaveAttribute('role', 'status');
  await press(page, 'ok');
  await expect(page.locator('[data-toast]')).toHaveText('Kept Sintel.');
  // What showed stayed until the new answer was in: no blocks between.
  await expect(button(page, 'let go')).toBeVisible();
  await expect(button(page, 'keep')).toHaveCount(0);
  expect(asked(seen, TITLE)).toHaveLength(2);
  await expect(page.locator('[data-state="blocks"]')).toHaveCount(0);
  // The button the addon took away had the focus: the page's first has it.
  await expectFocused(page, 'let go');
  const box = await page.locator('[data-toast]').boundingBox();
  expect(box!.y + box!.height).toBeGreaterThan(960);
  expect(Math.abs(box!.x + box!.width / 2 - 960)).toBeLessThan(2);
  expect(await said()).toEqual(['Kept Sintel.']);
  // A screen reader hears the toast from its region alone, not twice.
  expect(heard(await page.locator('body').ariaSnapshot(), 'Kept Sintel.')).toBe(1);
  // The clock stands still, and with it what moves: nothing to wait for.
  await expect(page).toHaveScreenshot('action-done-toast.png', { clip: UNDER_THE_BAR });
  await page.clock.runFor(5000);
  await expect(page.locator('[data-toast]')).toHaveCount(0);
});

test('the toasts: three at the most, the newest last, each heard once as it comes', async ({ context, page, baseURL }) => {
  await stopClock(page);
  const sent: Sent[] = [];
  await serve(
    context,
    page,
    baseURL!,
    pages({ [`${TITLE}/actions/keep`]: action(sent, done('one'), done('two'), done('three'), done('four')) }),
  );
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  const said = await listen(page, 'toast');
  for (const n of [1, 2, 3, 4]) {
    await press(page, 'ok');
    await expect(page.locator('[data-toast]').last()).toHaveText(['one', 'two', 'three', 'four'][n - 1]);
  }
  await expect(page.locator('[data-toast]')).toHaveText(['two', 'three', 'four']);
  expect(await said()).toEqual(['one', 'two', 'three', 'four']);
  await page.clock.runFor(5000);
  await expect(page.locator('[data-toast]')).toHaveCount(0);
});

test('an action with a question asks it first: the focus on cancel and kept there; BACK and cancel send nothing and give the focus back', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await serve(context, page, baseURL!, pages({ [TITLE]: answerOf('title-sintel-kept'), [`${TITLE}/actions/let-go`]: action(sent, done('Let go.')) }));
  await page.goto(DETAIL);
  await expectFocused(page, 'let go');
  await press(page, 'ok');
  await expect(question(page)).toBeVisible();
  await expect(question(page).getByRole('heading', { name: 'let go' })).toBeVisible();
  await expect(question(page)).toContainText(LET_GO.confirm);
  await expect(question(page).getByRole('button')).toHaveText(['cancel', 'let go']);
  await expect(question(page).getByRole('button', { name: 'let go' })).toHaveAttribute('data-look', 'danger');
  await expect(inQuestion(page)).toHaveText('cancel');
  await still(page);
  await expect(page).toHaveScreenshot('question-focused.png', { clip: UNDER_THE_BAR });
  // The focus stays in it, whichever way.
  await press(page, 'left', 'up', 'down');
  await expect(inQuestion(page)).toHaveText('cancel');
  await press(page, 'right', 'right', 'up', 'down');
  await expect(inQuestion(page)).toHaveText('let go');
  await back(page);
  await expect(question(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/addon\/sample\/title\?/);
  await expectFocused(page, 'let go');
  await expect(button(page, 'let go')).toHaveAttribute('data-focused', 'true');
  await press(page, 'ok');
  await expect(inQuestion(page)).toHaveText('cancel');
  await press(page, 'ok');
  await expect(question(page)).toHaveCount(0);
  await expect(button(page, 'let go')).toHaveAttribute('data-focused', 'true');
  expect(sent).toHaveLength(0);
});

test('confirmed, the action is sent once; its button rests with the focus, and once the page is read again its first has it', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const answer = held<Answer>();
  await serve(
    context,
    page,
    baseURL!,
    pages({
      [TITLE]: inTurn(answerOf('title-sintel-kept'), answerOf('title-sintel')),
      [`${TITLE}/actions/let-go`]: action(sent, () => answer.promise),
    }),
  );
  await page.goto(DETAIL);
  await expectFocused(page, 'let go');
  await press(page, 'ok', 'right', 'ok');
  await expect(question(page)).toHaveCount(0);
  await expect(button(page, 'let go')).toHaveAttribute('aria-busy', 'true');
  await expect(button(page, 'let go')).toHaveAttribute('data-focused', 'true');
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0].body).toBe('{"id":3}');
  // Resting, it takes no press: no question opens.
  await press(page, 'ok');
  await expect(question(page)).toHaveCount(0);
  await expect(button(page, 'let go')).toHaveAttribute('data-focused', 'true');
  answer.resolve(done('Let go of Sintel.'));
  await expect(page.locator('[data-toast]')).toHaveText('Let go of Sintel.');
  await expectFocused(page, 'keep');
  expect(sent).toHaveLength(1);
});

test("a question whose action takes nothing away confirms with the emphasized button", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages({ [TITLE]: detailWith([{ ...LET_GO, danger: false }]) }));
  await page.goto(DETAIL);
  await expectFocused(page, 'let go');
  await press(page, 'ok');
  await expect(question(page).getByRole('button', { name: 'let go' })).toHaveAttribute('data-look', 'emphasized');
  await still(page);
  await expect(page.locator('[data-question]')).toHaveScreenshot('question-emphasized.png');
});

test('a held OK opens the question once: its repeats neither cancel nor confirm it, and a fresh press answers it', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await serve(context, page, baseURL!, pages({ [TITLE]: answerOf('title-sintel-kept'), [`${TITLE}/actions/let-go`]: action(sent, done('Let go.')) }));
  await page.goto(DETAIL);
  await expectFocused(page, 'let go');
  expect(await hold(page, 'ok', 1200)).toBeGreaterThan(5);
  await expect(question(page)).toBeVisible();
  await expect(inQuestion(page)).toHaveText('cancel');
  await press(page, 'right');
  expect(await hold(page, 'ok', 50)).toBe(0);
  await expect(question(page)).toHaveCount(0);
  await expect.poll(() => sent.length).toBe(1);
});

test('a held OK on an action without a question sends it once, and presses nothing the page puts in its place', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const seen = await serve(
    context,
    page,
    baseURL!,
    pages({
      [TITLE]: inTurn(answerOf('title-sintel'), answerOf('title-sintel-kept')),
      [`${TITLE}/actions/keep`]: action(sent, done('Kept Sintel.')),
    }),
  );
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  // Held until the page was read again, and on after that.
  await page.keyboard.down('Enter');
  await expect.poll(() => asked(seen, TITLE).length).toBe(2);
  await expectFocused(page, 'let go');
  for (let i = 0; i < 10; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page.locator('[data-toast]')).toHaveText('Kept Sintel.');
  await expect(question(page)).toHaveCount(0);
  expect(sent).toHaveLength(1);
});

test("refused: the warning banner under the addon's name, no toast, nothing read again; it stands until an action works", async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const seen = await serve(
    context,
    page,
    baseURL!,
    pages({
      [`${TITLE}/actions/keep`]: action(
        sent,
        { status: 409, body: { code: 'addon_refused' } },
        { status: 409, body: { code: 'addon_refused' } },
        { status: 502, body: { code: 'addon_failed' } },
        done('Kept Sintel.'),
      ),
    }),
  );
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  const said = await listen(page, 'warning');
  await expect(page.locator('[data-said="warning"]')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('[data-said="warning"]')).toHaveAttribute('role', 'status');
  await press(page, 'ok');
  const banner = page.locator('[data-warning]');
  await expect(banner).toHaveText("That didn't work: Sample addon refused it.");
  await expect(page.locator('[data-toast]')).toHaveCount(0);
  expect(asked(seen, TITLE)).toHaveLength(1);
  // A screen reader hears the banner from its region alone, not twice.
  expect(heard(await page.locator('body').ariaSnapshot(), "That didn't work: Sample addon refused it.")).toBe(1);
  await expectFocused(page, 'keep');
  // Under the addon's name, over the page's picture.
  const name = await page.getByText('Sample addon', { exact: true }).boundingBox();
  const at = await banner.boundingBox();
  const picture = await page.locator('main [data-picture]').first().boundingBox();
  expect(at!.y).toBeGreaterThan(name!.y + name!.height - 1);
  expect(at!.y + at!.height).toBeLessThan(picture!.y);
  await still(page);
  await expect(page).toHaveScreenshot('action-failed-focused.png', { clip: UNDER_THE_BAR });
  // The same words again are heard again.
  await press(page, 'ok');
  await expect.poll(() => said()).toEqual([
    "warning: That didn't work: Sample addon refused it.",
    '',
    "warning: That didn't work: Sample addon refused it.",
  ]);
  await press(page, 'ok');
  await expect(banner).toHaveText("That didn't work: Sample addon didn't answer.");
  await press(page, 'ok');
  await expect(page.locator('[data-toast]')).toHaveText('Kept Sintel.');
  await expect(banner).toHaveCount(0);
  expect(sent).toHaveLength(4);
});

test('an action answered 404 asks for the list again, which says whether the page is gone', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const seen = await serve(context, page, baseURL!, pages({ [`${TITLE}/actions/keep`]: action(sent, { status: 404, body: { code: 'no_such_contribution' } }) }));
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  const lists = seen.filter((s) => s.path === LIST_PATH).length;
  await press(page, 'ok');
  await expect(page.locator('[data-warning]')).toHaveText("That didn't work: Sample addon refused it.");
  await expect.poll(() => seen.filter((s) => s.path === LIST_PATH).length).toBe(lists + 1);
});

test("a refused bearer is renewed once and the action sent once more; refused again, it isn't sent a third time", async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const seen = await serve(
    context,
    page,
    baseURL!,
    pages({
      '/api/issuer/token': { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } },
      [`${TITLE}/actions/keep`]: action(sent, { status: 401 }, done('Kept Sintel.'), { status: 401 }, { status: 401 }, done('third')),
    }),
  );
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  await press(page, 'ok');
  await expect(page.locator('[data-toast]')).toHaveText('Kept Sintel.');
  expect(sent.map((s) => [s.body, s.bearer])).toEqual([
    ['{"id":3}', 'Bearer token-viewer'],
    ['{"id":3}', 'Bearer token-new'],
  ]);
  await press(page, 'ok');
  await expect(page.locator('[data-warning]')).toHaveText("That didn't work: Sample addon refused it.");
  expect(sent).toHaveLength(4);
  expect(seen.filter((s) => s.path === '/api/issuer/token')).toHaveLength(2);
  await expect(page.locator('[data-toast]')).toHaveText(['Kept Sintel.']);
});

test("an action not answered in 15 seconds: didn't answer, the button rests no more, and what comes later changes nothing", async ({ context, page, baseURL }) => {
  await stopClock(page);
  const sent: Sent[] = [];
  const late = held<Answer>();
  const seen = await serve(context, page, baseURL!, pages({ [`${TITLE}/actions/keep`]: action(sent, () => late.promise) }));
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  await press(page, 'ok');
  await expect(button(page, 'keep')).toHaveAttribute('aria-busy', 'true');
  await page.clock.runFor(14_999);
  await expect(button(page, 'keep')).toHaveAttribute('aria-busy', 'true');
  // Its time over, the request is stopped.
  const stopped = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/actions/keep'));
  await page.clock.runFor(1);
  await stopped;
  await expect(page.locator('[data-warning]')).toHaveText("That didn't work: Sample addon didn't answer.");
  await expect(button(page, 'keep')).toHaveAttribute('aria-busy', 'false');
  late.resolve(done('late'));
  await expect(page.locator('[data-toast]')).toHaveCount(0);
  await expectFocused(page, 'keep');
  expect(sent).toHaveLength(1);
  expect(asked(seen, TITLE)).toHaveLength(1);
});

// ─── a list's rows ───────────────────────────────────────────────────────────

const ROW = /^Pioneer One, 2010/;
const actionsOf = (page: Page) => page.getByRole('dialog', { name: 'actions for Pioneer One' });

test("a held OK on a row opens its actions, named for the row; the key still held picks nothing; a fresh press does", async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await serve(context, page, baseURL!, pages({ [`${KEPT}/actions/let-go`]: action(sent, done('Let go.')) }));
  // The rows say how long ago: the day is held, or the golden says another one.
  await page.clock.setFixedTime(Date.parse('2026-12-12T18:11:08Z'));
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  expect(await hold(page, 'ok', 1200)).toBeGreaterThan(5);
  await expect(actionsOf(page)).toBeVisible();
  await expect(actionsOf(page).getByRole('menu', { name: 'actions for Pioneer One' })).toBeVisible();
  await expect(actionsOf(page).getByRole('menuitem')).toHaveText(['let go']);
  await expectFocused(page, 'let go');
  await expect(question(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/addon\/sample\/kept$/);
  await still(page);
  await expect(page).toHaveScreenshot('row-actions-focused.png', { clip: UNDER_THE_BAR });
  // The focused item has the fill of settings' pickers: its colour by name,
  // beside what the golden shows of it.
  await expect(actionsOf(page).getByRole('menuitem', { name: 'let go' })).toHaveCSS('background-color', 'rgba(88, 166, 255, 0.2)');
  await press(page, 'up', 'left');
  await expectFocused(page, 'let go');
  // Picked: its question, the focus on cancel; cancelled, the row has it.
  await press(page, 'ok');
  await expect(actionsOf(page)).toHaveCount(0);
  await expect(inQuestion(page)).toHaveText('cancel');
  await press(page, 'ok');
  await expect(question(page)).toHaveCount(0);
  await expectFocused(page, ROW);
  expect(sent).toHaveLength(0);
});

const TEARS = /^Tears of Steel, 2012/;

test("BACK closes a row's actions and gives the focus back to the row; a short OK still opens what the row leads to", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages());
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  await press(page, 'down');
  await expectFocused(page, TEARS);
  await hold(page, 'ok', 800);
  await expect(page.getByRole('dialog', { name: 'actions for Tears of Steel' })).toBeVisible();
  await expectFocused(page, 'let go');
  await back(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/addon\/sample\/kept$/);
  await expectFocused(page, TEARS);
  await press(page, 'up');
  await expectFocused(page, ROW);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/demo-pioneer-one$/);
});

test("a held OK on a row's action without a question sends it once, and doesn't open the row the focus comes back to", async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const keepLonger = { key: 'keep-longer', label: 'keep longer', with: { id: 8 } };
  await serve(
    context,
    page,
    baseURL!,
    pages({
      [KEPT]: keptWith((items) => items.map((item) => ({ ...item, actions: [keepLonger] }))),
      [`${KEPT}/actions/keep-longer`]: action(sent, done('Kept for longer.')),
    }),
  );
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  await hold(page, 'ok', 800);
  await expectFocused(page, 'keep longer');
  expect(await hold(page, 'ok', 1200)).toBeGreaterThan(5);
  await expect(page.locator('[data-toast]')).toHaveText('Kept for longer.');
  await expect(actionsOf(page)).toHaveCount(0);
  await expectFocused(page, ROW);
  await expect(page).toHaveURL(/\/addon\/sample\/kept$/);
  expect(sent).toHaveLength(1);
});

test('a row without actions opens what it leads to on OK at once, and a held OK opens no actions', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages({ [KEPT]: keptWith((items) => items.map((item) => ({ ...item, actions: [] }))) }));
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  await page.keyboard.down('Enter');
  await expect(page).toHaveURL(/\/detail\/demo-pioneer-one$/);
  await page.keyboard.up('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a row with actions that leads nowhere opens them on a short OK too', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages({ [KEPT]: keptWith((items) => items.map((item) => ({ ...item, open: undefined }))) }));
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  await press(page, 'ok');
  await expect(actionsOf(page)).toBeVisible();
  await expectFocused(page, 'let go');
});

test("confirmed, a row's action goes with the row's values; the list read again without the row, its first has the focus, and more once it is empty", async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const oneRow = keptWith((items) => items.slice(0, 2));
  const lastRow = keptWith((items) => items.slice(1, 2));
  await serve(
    context,
    page,
    baseURL!,
    pages({
      [KEPT]: inTurn(oneRow, lastRow, answerOf('kept-empty')),
      [`${KEPT}/actions/let-go`]: action(sent, done('Let go of Pioneer One.'), done('Let go of Tears of Steel.')),
    }),
  );
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  await hold(page, 'ok', 800);
  await press(page, 'ok', 'right', 'ok');
  await expect(page.locator('[data-toast]')).toHaveText('Let go of Pioneer One.');
  expect(sent[0].body).toBe('{"id":8}');
  await expect(page.locator('[data-row]')).toHaveCount(1);
  await expectFocused(page, /^Tears of Steel, 2012/);
  await hold(page, 'ok', 800);
  await press(page, 'ok', 'right', 'ok');
  await expect(page.getByText('nothing here yet')).toBeVisible();
  expect(sent.map((s) => s.body)).toEqual(['{"id":8}', '{"id":4}']);
  await expectFocused(page, 'more');
});

test('a row with an action under way opens no actions, and a held OK on it opens nothing at all', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const answer = held<Answer>();
  await serve(context, page, baseURL!, pages({ [`${KEPT}/actions/let-go`]: action(sent, () => answer.promise) }));
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  await hold(page, 'ok', 800);
  await press(page, 'ok', 'right', 'ok');
  await expect.poll(() => sent.length).toBe(1);
  await expectFocused(page, ROW);
  await hold(page, 'ok', 800);
  await expect(actionsOf(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/addon\/sample\/kept$/);
  // Another row's are its own.
  await press(page, 'down');
  await hold(page, 'ok', 800);
  await expect(page.getByRole('dialog', { name: 'actions for Tears of Steel' })).toBeVisible();
  await back(page);
  await expectFocused(page, /^Tears of Steel, 2012/);
  answer.resolve(done('Let go.'));
  await expect(page.locator('[data-toast]')).toHaveText('Let go.');
  expect(sent).toHaveLength(1);
  expect(await focused(page)).toMatch(/^Tears of Steel, 2012/);
});

test("a row's action refused shows the banner at the head of the list, under the page's heading", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, pages({ [`${KEPT}/actions/let-go`]: { status: 409, body: { code: 'addon_refused' } } }));
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  await hold(page, 'ok', 800);
  await press(page, 'ok', 'right', 'ok');
  const banner = page.locator('[data-warning]');
  await expect(banner).toHaveText("That didn't work: Sample addon refused it.");
  const heading = await page.getByRole('heading', { name: 'Sample addon · kept' }).boundingBox();
  const at = await banner.boundingBox();
  const row = await page.locator('[data-row]').first().boundingBox();
  expect(at!.y).toBeGreaterThan(heading!.y + heading!.height - 1);
  expect(at!.y + at!.height).toBeLessThan(row!.y);
  await expectFocused(page, ROW);
});

test("19.C21: the row a question came from taken away meanwhile: the question goes, the focus on the list's first", async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const answer = held<Answer>();
  await serve(
    context,
    page,
    baseURL!,
    pages({
      [KEPT]: inTurn(answerOf('kept'), keptWith((items) => items.slice(0, 1))),
      [`${KEPT}/actions/let-go`]: action(sent, () => answer.promise),
    }),
  );
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  // Tears of Steel let go of, its answer still to come.
  await press(page, 'down');
  await hold(page, 'ok', 800);
  await press(page, 'ok', 'right', 'ok');
  await expect.poll(() => sent.length).toBe(1);
  // Sintel's question open, as the answer comes and the list is read again
  // without Sintel.
  await press(page, 'down');
  await expectFocused(page, /^Sintel, 2010/);
  await hold(page, 'ok', 800);
  await press(page, 'ok');
  await expect(inQuestion(page)).toHaveText('cancel');
  answer.resolve(done('Let go.'));
  await expect(page.locator('[data-row]')).toHaveCount(1);
  // The question goes with its row, and nothing is sent for it.
  await expect(question(page)).toHaveCount(0);
  await expectFocused(page, ROW);
  expect(sent).toHaveLength(1);
});

test('a focus the person moved while an action was sent stays where they moved it once the page is read again', async ({ context, page, baseURL }) => {
  const answer = held<Answer>();
  await serve(
    context,
    page,
    baseURL!,
    pages({
      [TITLE]: inTurn(answerOf('title-sintel'), answerOf('title-sintel-kept')),
      [`${TITLE}/actions/keep`]: action([], () => answer.promise),
    }),
  );
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  await press(page, 'ok', 'down');
  await expectFocused(page, /^Elephants Dream/);
  answer.resolve(done('Kept Sintel.'));
  await expect(button(page, 'let go')).toBeVisible();
  await expectFocused(page, /^Elephants Dream/);
});

test('an action that comes back once the page went reads nothing again and shows nothing', async ({ context, page, baseURL }) => {
  const answer = held<Answer>();
  const seen = await serve(context, page, baseURL!, pages({ [`${TITLE}/actions/keep`]: action([], () => answer.promise) }));
  await page.goto('/more');
  await expectFocused(page, 'discover · Sample addon');
  await openInApp(page, DETAIL);
  await expectFocused(page, 'keep');
  await press(page, 'ok');
  await back(page);
  await expect(page).toHaveURL(/\/more$/);
  const lists = seen.filter((s) => s.path === LIST_PATH).length;
  const answered = page.waitForResponse((r) => r.url().endsWith('/actions/keep'));
  answer.resolve({ status: 404, body: { code: 'no_such_contribution' } });
  await answered;
  await expectFocused(page, 'discover · Sample addon');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
  expect(asked(seen, TITLE)).toHaveLength(1);
  expect(seen.filter((s) => s.path === LIST_PATH)).toHaveLength(lists);
});

// ─── a press of OK, as a TV hands it over ────────────────────────────────────

/** OK's keydown as the TV's input sends it, `repeat` marked or not. */
async function okDown(page: Page, repeat: boolean): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, key: 'Enter', code: 'Enter', autoRepeat: repeat });
  await cdp.detach();
}

test("a press whose keyup went elsewhere is over: the next OK is a fresh press, and a held key's marked repeats press nothing", async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  await serve(context, page, baseURL!, pages({ [`${TITLE}/actions/keep`]: action(sent, done('one'), done('two'), done('three')) }));
  // In the page: how many keydowns it has had, and how many POSTs the app
  // made - counted as it makes them, before any answer.
  await page.addInitScript(() => {
    const w = window as unknown as { keys: number; posts: number };
    w.keys = 0;
    w.posts = 0;
    window.addEventListener('keydown', () => w.keys++, true);
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (init && init.method === 'POST') w.posts++;
      return send(input, init);
    };
  });
  const counted = () =>
    page.evaluate(() => {
      const w = window as unknown as { keys: number; posts: number };
      return { keys: w.keys, posts: w.posts };
    });
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  await okDown(page, false);
  await expect(page.locator('[data-toast]')).toHaveText(['one']);
  // The app lost the keys before OK was let go: no keyup comes.
  const lose = () => page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await lose();
  // The key still held: its repeats, marked so, press nothing.
  await okDown(page, true);
  await okDown(page, true);
  await expect.poll(async () => (await counted()).keys).toBe(3);
  expect((await counted()).posts).toBe(1);
  // Let go where the app didn't hear it, then pressed again: a fresh press.
  await lose();
  await okDown(page, false);
  await expect(page.locator('[data-toast]')).toHaveText(['one', 'two']);
  expect((await counted()).posts).toBe(2);
  expect(sent).toHaveLength(2);
});

// ─── a held OK after it acted (review of #20) ───────────────────────────────

test('a held OK that sent an action presses nothing the page read again puts the focus on', async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const seen = await serve(
    context,
    page,
    baseURL!,
    pages({
      // Read again without its actions: the focus goes to the page's first card.
      [TITLE]: inTurn(answerOf('title-sintel'), detailWith([])),
      [`${TITLE}/actions/keep`]: action(sent, done('Kept Sintel.')),
    }),
  );
  await page.goto(DETAIL);
  await expectFocused(page, 'keep');
  await page.keyboard.down('Enter');
  await expect.poll(() => asked(seen, TITLE).length).toBe(2);
  await expectFocused(page, /^Big Buck Bunny/);
  for (let i = 0; i < 10; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page.locator('[data-toast]')).toHaveText('Kept Sintel.');
  expect(await focused(page)).toMatch(/^Big Buck Bunny/);
  await expect(page).toHaveURL(/\/addon\/sample\/title\?id=3&kind=movie$/);
  expect(sent).toHaveLength(1);
});

test("a held OK that picked a row's action presses nothing after it, not the rail the emptied list leaves the focus on", async ({ context, page, baseURL }) => {
  const sent: Sent[] = [];
  const keepLonger = { key: 'keep-longer', label: 'keep longer', with: { id: 8 } };
  await serve(
    context,
    page,
    baseURL!,
    pages({
      [KEPT]: inTurn(
        keptWith((items) => items.slice(0, 1).map((item) => ({ ...item, actions: [keepLonger] }))),
        answerOf('kept-empty'),
      ),
      [`${KEPT}/actions/keep-longer`]: action(sent, done('Kept for longer.')),
    }),
  );
  await page.goto('/addon/sample/kept');
  await expectFocused(page, ROW);
  await hold(page, 'ok', 800);
  await expectFocused(page, 'keep longer');
  await page.keyboard.down('Enter');
  await expect(page.getByText('nothing here yet')).toBeVisible();
  await expectFocused(page, 'more');
  for (let i = 0; i < 10; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page.locator('[data-toast]')).toHaveText('Kept for longer.');
  await expect(page).toHaveURL(/\/addon\/sample\/kept$/);
  expect(await focused(page)).toBe('more');
  expect(sent).toHaveLength(1);
});
