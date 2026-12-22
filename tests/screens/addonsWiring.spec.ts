// What the server's addons add, as the app is wired to it
// (src/state/contributions.ts; docs/chino, addons in the apps, 19.8): when
// the list is read, whose bearer goes with it, and what becomes of it once
// the account changes. In the templates' harness, which mounts that wiring
// as the signed-in app does.
import { expect, test, type Page } from '@playwright/test';
import { addonServer, answerOf, held, LIST_PATH } from '../fixtures/addons';
import { serve, type Answer, type Seen, type TestAccount } from '../fixtures/fakeServer';
import { stopClock } from '../fixtures/remote';

const NOW = Date.parse('2026-12-12T18:11:08Z');
const DISCOVER = '/api/portal/contributions/chino/sample/discover';
const PAGE = '/harness/?addon=sample&key=discover&place=page';
const FIVE_MINUTES = 5 * 60_000;
const OTHER: TestAccount = { sub: 'other', name: 'Other', accessToken: 'token-other' };

const asksFor = (seen: Seen[], path: string) => seen.filter((s) => s.path === path);
const bearers = (seen: Seen[], path: string) => asksFor(seen, path).map((s) => s.headers.authorization);
const keptList = (page: Page) => page.evaluate(() => localStorage.getItem('chino.contributions.v1'));
const account = (page: Page, what: 'choose' | 'remove' | 'again', sub: string) =>
  page.evaluate(([w, s]) => (window as unknown as { accounts: Record<string, (sub: string) => void> }).accounts[w](s), [what, sub]);

/** What the harness hands a test of the wiring (tests/harness/main.tsx). */
interface Wiring {
  contributions: {
    calls: { content(path: string, account: string): Promise<{ status: number }> };
    readFor(c: object, values: object): (account: string) => Promise<unknown>;
  };
}

/** The app sent to the background, or shown again, as the TV says it. */
async function show(page: Page, state: 'hidden' | 'visible'): Promise<void> {
  await page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
}

test('the list is read again every five minutes while the app is shown, and once it is shown again', async ({ context, page, baseURL }) => {
  // The clock stands still from the start: five minutes on from the first
  // read is the second one, and not beyond - where the app gives up on a
  // request it has no answer for (30 s), which a clock that ran on would
  // reach before the fake server answered.
  await stopClock(page, NOW);
  const seen = await serve(context, page, baseURL!, addonServer({ [DISCOVER]: answerOf('discover') }));
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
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

test('a bearer refused again once renewed leaves the list that shows', async ({ context, page, baseURL }) => {
  await page.clock.install({ time: NOW });
  let refused = false;
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [LIST_PATH]: () => (refused ? { status: 401, body: {} } : answerOf('list')),
      // Renewed, and still refused. A renewal the sign-in service refuses
      // closes the account, and its list goes with it (accountGone.spec.ts);
      // one it gives no answer to is the server's case (renewal.spec.ts).
      '/api/issuer/token': { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } },
      [DISCOVER]: answerOf('discover'),
    }),
  );
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  refused = true;
  await page.clock.runFor(FIVE_MINUTES);
  await expect.poll(() => asksFor(seen, LIST_PATH).length).toBe(3);
  await page.waitForTimeout(200);
  expect(asksFor(seen, '/api/issuer/token')).toHaveLength(1);
  expect(asksFor(seen, LIST_PATH), 'sent once more, not again').toHaveLength(3);
  await expect(page.locator('[data-known="answered"]')).toHaveCount(1);
  await expect(page.locator('[data-card]')).toHaveCount(8);
});

test("a call carries the bearer of the account it is asked for, whoever is active, and renews that account's sign-in", async ({
  context,
  page,
  baseURL,
}) => {
  const renewals: string[] = [];
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [DISCOVER]: (route) => (route.request().headers().authorization === 'Bearer token-other' ? { status: 401, body: {} } : answerOf('discover')),
      '/api/issuer/token': (route) => {
        const asked = new URLSearchParams(route.request().postData() ?? '').get('refresh_token') ?? '';
        renewals.push(asked);
        return { body: { access_token: `new-for-${asked}`, refresh_token: asked, expires_in: 3600 } };
      },
    }),
    [{ ...OTHER, refreshToken: 'refresh-other' }],
  );
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  const status = await page.evaluate(
    (path) => (window as unknown as Wiring).contributions.calls.content(path, 'other').then((answer) => answer.status),
    DISCOVER,
  );
  expect(status).toBe(200);
  expect(bearers(seen, DISCOVER)).toEqual(['Bearer token-viewer', 'Bearer token-other', 'Bearer new-for-refresh-other']);
  expect(renewals).toEqual(['refresh-other']);
});

test('a read for an account that is not the one active asks nothing', async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, addonServer({ [DISCOVER]: answerOf('discover') }), [OTHER]);
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  const read = (sub: string) =>
    page.evaluate(
      (account) => (window as unknown as Wiring).contributions.readFor({ addon: 'sample', key: 'discover', template: 'rows' }, {})(account),
      sub,
    );
  expect(await read('other')).toBeNull();
  expect(bearers(seen, DISCOVER)).toEqual(['Bearer token-viewer']);
  expect(await read('viewer')).toMatchObject({ phase: 'answered' });
});

test("the list kept shows as the app starts, before the server answers; another account's is dropped", async ({ context, page, baseURL }) => {
  let starts = 0;
  const later = held<Answer>();
  await serve(context, page, baseURL!, addonServer({ [LIST_PATH]: () => (++starts === 1 ? answerOf('list') : later.promise), [DISCOVER]: answerOf('discover') }));
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  await page.reload();
  await expect.poll(() => starts).toBe(2);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  await page.evaluate(() => {
    const kept = JSON.parse(localStorage.getItem('chino.contributions.v1')!) as object;
    localStorage.setItem('chino.contributions.v1', JSON.stringify({ ...kept, account: 'gone' }));
  });
  await page.reload();
  await expect.poll(() => starts).toBe(3);
  await expect(page.locator('[data-card]')).toHaveCount(0);
  expect(await keptList(page)).toBeNull();
});

test("another account chosen: nothing of the list of the one before is asked under it", async ({ context, page, baseURL }) => {
  const theirs = held<Answer>();
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [LIST_PATH]: (route) => (route.request().headers().authorization === 'Bearer token-other' ? theirs.promise : answerOf('list')),
      [DISCOVER]: answerOf('discover'),
    }),
    [OTHER],
  );
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  await account(page, 'choose', 'other');
  await expect.poll(() => bearers(seen, LIST_PATH)).toEqual(['Bearer token-viewer', 'Bearer token-other']);
  await page.waitForTimeout(300);
  await expect(page.locator('[data-card]')).toHaveCount(0);
  expect(bearers(seen, DISCOVER)).toEqual(['Bearer token-viewer']);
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

test('an account signed out and in again at once: what was asked before it left keeps nothing', async ({ context, page, baseURL }) => {
  const before = held<Answer>();
  let asks = 0;
  await serve(context, page, baseURL!, addonServer({ [LIST_PATH]: () => (asks++ === 0 ? before.promise : undefined), [DISCOVER]: answerOf('discover') }));
  await page.goto(PAGE);
  await expect.poll(() => asks).toBe(1);
  await account(page, 'again', 'viewer');
  before.resolve(answerOf('list'));
  await page.waitForTimeout(300);
  expect(await keptList(page)).toBeNull();
  await expect(page.locator('[data-card]')).toHaveCount(0);
});

test('a picture is given up with the card it is on: what was made of it, and what comes after the card went', async ({ context, page, baseURL }) => {
  await page.addInitScript(() => {
    const urls = { made: [] as string[], revoked: [] as string[] };
    (window as unknown as { urls: typeof urls }).urls = urls;
    const make = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (of: Blob | MediaSource) => {
      const url = make(of);
      urls.made.push(url);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      urls.revoked.push(url);
      revoke(url);
    };
  });
  const urls = () => page.evaluate(() => (window as unknown as { urls: { made: string[]; revoked: string[] } }).urls);
  const answers = addonServer({ [DISCOVER]: answerOf('discover') });
  const late = held<void>();
  const pictures = Object.keys(answers).filter((path) => path.indexOf('/pictures/') >= 0);
  const heldBack = new Set<string>();
  for (const path of pictures) {
    const picture = answers[path] as Answer;
    answers[path] = async () => {
      // All but the first three asked for come once the cards are gone.
      if (heldBack.size >= 3 && !heldBack.has(path)) await late.promise;
      else heldBack.add(path);
      return picture;
    };
  }
  const seen = await serve(context, page, baseURL!, answers);
  await page.goto(PAGE);
  await expect(page.locator('[data-card]')).toHaveCount(8);
  const asked = () => seen.filter((s) => s.path.indexOf('/pictures/') >= 0).length;
  await expect.poll(asked).toBe(8);
  await expect.poll(async () => (await urls()).made.length).toBeGreaterThanOrEqual(3);
  const shown = (await urls()).made.length;
  expect(shown).toBeLessThan(8);
  expect((await urls()).revoked, 'a picture that shows is kept').toEqual([]);
  await account(page, 'remove', 'viewer');
  await expect(page.locator('[data-card]')).toHaveCount(0);
  const gone = await urls();
  expect(gone.revoked.sort()).toEqual(gone.made.sort());
  late.resolve();
  await expect.poll(async () => (await urls()).made.length).toBe(8);
  const after = await urls();
  expect(after.revoked.sort()).toEqual(after.made.sort());
});
