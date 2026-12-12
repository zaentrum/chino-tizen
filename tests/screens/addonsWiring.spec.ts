// What the server's addons add, as the app is wired to it
// (src/state/contributions.ts; docs/chino, addons in the apps, 19.8): when
// the list is read, whose bearer goes with it, and what becomes of it once
// the account changes. In the templates' harness, which mounts that wiring
// as the signed-in app does.
import { expect, test, type Page } from '@playwright/test';
import { addonServer, answerOf, held, LIST_PATH } from '../fixtures/addons';
import { serve, type Answer, type Seen, type TestAccount } from '../fixtures/fakeServer';

const NOW = Date.parse('2026-12-12T18:11:08Z');
const DISCOVER = '/api/portal/contributions/chino/sample/discover';
const PAGE = '/harness/?addon=sample&key=discover&place=page';
const FIVE_MINUTES = 5 * 60_000;
const OTHER: TestAccount = { sub: 'other', name: 'Other', accessToken: 'token-other' };

const asksFor = (seen: Seen[], path: string) => seen.filter((s) => s.path === path);
const bearers = (seen: Seen[], path: string) => asksFor(seen, path).map((s) => s.headers.authorization);
const keptList = (page: Page) => page.evaluate(() => localStorage.getItem('chino.contributions.v1'));
const account = (page: Page, what: 'choose' | 'remove', sub: string) =>
  page.evaluate(([w, s]) => (window as unknown as { accounts: Record<string, (sub: string) => void> }).accounts[w](s), [what, sub]);

/** The app sent to the background, or shown again, as the TV says it. */
async function show(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

test('the list is read again every five minutes while the app is shown, and once it is shown again', async ({ context, page, baseURL }) => {
  await page.clock.install({ time: NOW });
  const seen = await serve(context, page, baseURL!, addonServer({ [DISCOVER]: answerOf('discover') }));
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  await page.clock.pauseAt(NOW + 60_000);
  expect(asksFor(seen, LIST_PATH)).toHaveLength(1);
  await page.clock.runFor(FIVE_MINUTES);
  await expect.poll(() => asksFor(seen, LIST_PATH).length).toBe(2);
  expect(asksFor(seen, LIST_PATH)[1].headers['if-none-match'], "the copy's tag").toBeTruthy();
  // In the background nothing is asked; shown again, at once.
  await show(page, 'hidden');
  await page.clock.runFor(2 * FIVE_MINUTES);
  expect(asksFor(seen, LIST_PATH)).toHaveLength(2);
  await show(page, 'visible');
  await expect.poll(() => asksFor(seen, LIST_PATH).length).toBe(3);
});

test("a bearer the server refuses is renewed once, and the list is asked with the new one", async ({ context, page, baseURL }) => {
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [LIST_PATH]: (route) => (route.request().headers().authorization === 'Bearer token-new' ? answerOf('list') : { status: 401, body: {} }),
      '/api/issuer/token': { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } },
      [DISCOVER]: answerOf('discover'),
    }),
  );
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  expect(bearers(seen, LIST_PATH)).toEqual(['Bearer token-viewer', 'Bearer token-new']);
  expect(bearers(seen, DISCOVER)).toEqual(['Bearer token-new']);
  expect(asksFor(seen, '/api/issuer/token')).toHaveLength(1);
});

test("another account chosen: the list and the page are asked with its bearer, and an answer for the one before shows nowhere", async ({
  context,
  page,
  baseURL,
}) => {
  const before = held<Answer>();
  const after = held<Answer>();
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [DISCOVER]: (route) => (route.request().headers().authorization === 'Bearer token-other' ? after.promise : before.promise),
    }),
    [OTHER],
  );
  await page.goto(PAGE);
  await expect.poll(() => bearers(seen, DISCOVER)).toEqual(['Bearer token-viewer']);
  await account(page, 'choose', 'other');
  await expect.poll(() => bearers(seen, DISCOVER)).toEqual(['Bearer token-viewer', 'Bearer token-other']);
  expect(bearers(seen, LIST_PATH)).toEqual(['Bearer token-viewer', 'Bearer token-other']);
  expect(asksFor(seen, LIST_PATH)[1].headers['if-none-match'], 'no tag of the one before').toBeUndefined();
  expect(JSON.parse((await keptList(page)) ?? '{}').account).toBe('other');
  // The one before answers: the page still loads.
  before.resolve(answerOf('discover'));
  await expect(page.locator('[data-state="blocks"]')).toHaveCount(1);
  await page.waitForTimeout(300);
  await expect(page.locator('[data-card]')).toHaveCount(0);
  after.resolve(answerOf('discover'));
  await expect(page.locator('[data-card]')).toHaveCount(8);
});

test('an account that leaves the TV takes its list along', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer({ [DISCOVER]: answerOf('discover') }));
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  expect(await keptList(page)).not.toBeNull();
  await account(page, 'remove', 'viewer');
  await expect(page.locator('[data-card]')).toHaveCount(0);
  expect(await keptList(page)).toBeNull();
});
