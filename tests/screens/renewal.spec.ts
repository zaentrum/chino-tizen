// A renewal of the sign-in that the sign-in service gives no answer to is no
// refusal: what was asked meanwhile fails as a server that can't be reached,
// the account stays, and the renewal is tried again - after growing pauses,
// and when the network returns. One the service answers late is waited for,
// and one renewal serves every request refused at once.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { SCREENS } from '../fixtures/screens';
import { openInApp, stopClock } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film')!;
const home = SCREENS.find((s) => s.name === 'home')!;
const ITEM = '/api/v1/items/demo-sintel';
const TOKEN = '/api/issuer/token';
const UNREACHED = "Could not load this title: Can't reach the server.";
const NEW_TOKENS: Answer = { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } };

const bearer = (route: Route): string => route.request().headers().authorization ?? '';

/** [answers], with every path that asks for the bearer refusing all but the
 *  renewed one. */
function runOut(answers: Answers): Answers {
  const guarded: Answers = {};
  for (const [path, found] of Object.entries(answers)) {
    guarded[path] = async (route) => {
      if (bearer(route) !== 'Bearer token-new') return { status: 401 };
      return typeof found === 'function' ? found(route) : found;
    };
  }
  return guarded;
}

/** The refresh tokens the app sent to the sign-in service, oldest first. */
function sentTokens(): { sent: string[]; saw: (route: Route) => void } {
  const sent: string[] = [];
  return { sent, saw: (route) => sent.push(new URLSearchParams(route.request().postData() ?? '').get('refresh_token') ?? '') };
}

const accounts = (page: Page): Promise<string> => page.evaluate(() => localStorage.getItem('chino.auth.accounts.v1') ?? '');

/** The film's screen, its title refused (401) until the sign-in is renewed. */
async function refusedFilm(context: BrowserContext, page: Page, baseURL: string, token: (route: Route) => Promise<Answer> | Answer) {
  await stopClock(page);
  const seen = await serve(context, page, baseURL, { ...film.answers, ...runOut({ [ITEM]: film.answers[ITEM] }), [TOKEN]: token });
  await page.goto(film.path);
  return seen;
}

const unanswered: [string, (route: Route) => Promise<Answer>][] = [
  ['a 503', async () => ({ status: 503 })],
  ['a 429', async () => ({ status: 429 })],
  ['a bare 401', async () => ({ status: 401 })],
  ['a 401 for the client', async () => ({ status: 401, body: { error: 'invalid_client' } })],
  ['a 401 for what the client may do', async () => ({ status: 401, body: { error: 'unauthorized_client' } })],
  [
    'no answer at all',
    async (route) => {
      await route.abort('connectionrefused');
      return {};
    },
  ],
];

for (const [name, answer] of unanswered) {
  test(`a read refused while the sign-in service gives ${name} fails as a server that can't be reached, and the account stays`, async ({ context, page, baseURL }) => {
    await refusedFilm(context, page, baseURL!, answer);
    await expect(page.getByText(UNREACHED)).toBeVisible();
    await expect(page.getByText('chino-api 401')).toHaveCount(0);
    expect(await accounts(page)).toContain('refresh-viewer');
  });
}

test('the next read tries the renewal again', async ({ context, page, baseURL }) => {
  let up = false;
  await refusedFilm(context, page, baseURL!, () => (up ? NEW_TOKENS : { status: 503 }));
  await expect(page.getByText(UNREACHED)).toBeVisible();
  up = true;
  // The clock stands: no pause has passed. Home, and the film once more.
  await openInApp(page, '/');
  await openInApp(page, film.path);
  await film.drawn(page);
});

test('a renewal nothing answers within the time a request has fails the read the same way', async ({ context, page, baseURL }) => {
  let asked = 0;
  await refusedFilm(context, page, baseURL!, () => {
    asked += 1;
    return new Promise<Answer>(() => undefined);
  });
  await expect.poll(() => asked).toBe(1);
  await page.clock.runFor(30_000);
  await expect(page.getByText(UNREACHED)).toBeVisible();
});

test('a sign-in service that answers late is waited for, and the read goes once more with the new token', async ({ context, page, baseURL }) => {
  let answer: (a: Answer) => void = () => undefined;
  const late = new Promise<Answer>((resolve) => (answer = resolve));
  let asked = 0;
  const seen = await refusedFilm(context, page, baseURL!, () => {
    asked += 1;
    return late;
  });
  await expect.poll(() => asked).toBe(1);
  await page.clock.runFor(20_000);
  await expect(page.getByText('Could not load this title')).toHaveCount(0);
  answer(NEW_TOKENS);
  await film.drawn(page);
  const reads = seen.filter((r) => r.path.split('?')[0] === ITEM).map((r) => r.headers.authorization);
  expect(reads).toEqual(['Bearer token-viewer', 'Bearer token-new']);
});

for (const status of [400, 401]) {
  test(`3.C20: a renewal the sign-in service refuses (${status} invalid_grant) ends the sign-in: the screen is left for sign in`, async ({ context, page, baseURL }) => {
    await refusedFilm(context, page, baseURL!, () => ({ status, body: { error: 'invalid_grant' } }));
    await expect(page.getByRole('heading', { name: /^sign in to / })).toBeVisible();
    await expect(page.getByText('Could not load this title')).toHaveCount(0);
  });
}

test('a renewal answered with a bare 401 is tried again after the pause, with the same sign-in', async ({ context, page, baseURL }) => {
  const tokens = sentTokens();
  let up = false;
  await refusedFilm(context, page, baseURL!, (route) => {
    tokens.saw(route);
    return up ? NEW_TOKENS : { status: 401 };
  });
  await expect(page.getByText(UNREACHED)).toBeVisible();
  up = true;
  await page.clock.runFor(5_000);
  await film.drawn(page);
  expect(tokens.sent).toEqual(['refresh-viewer', 'refresh-viewer']);
});

test('reads refused at the same time share one renewal, and no refresh token is sent twice', async ({ context, page, baseURL }) => {
  const tokens = sentTokens();
  await stopClock(page);
  const answers: Answers = {
    ...runOut(home.answers),
    [TOKEN]: async (route) => {
      tokens.saw(route);
      // Held for a moment: every read of home is refused meanwhile.
      await new Promise((r) => setTimeout(r, 500));
      return NEW_TOKENS;
    },
  };
  const seen = await serve(context, page, baseURL!, answers);
  await page.goto(home.path);
  await home.drawn(page);
  const refused = seen.filter((r) => r.headers.authorization === 'Bearer token-viewer');
  expect(refused.length).toBeGreaterThan(1);
  expect(tokens.sent).toEqual(['refresh-viewer']);
});

/** Home on a TV whose access token has run out, the sign-in service giving no
 *  answer until `up` says so. The app is hidden, so that nothing but the
 *  renewal's own tries asks for it. */
async function ranOut(context: BrowserContext, page: Page, baseURL: string) {
  const tokens = sentTokens();
  const service = { up: false };
  await stopClock(page);
  await serve(context, page, baseURL, {
    ...home.answers,
    [TOKEN]: (route) => {
      tokens.saw(route);
      return service.up ? NEW_TOKENS : { status: 503 };
    },
  });
  // After the server's seeding, which runs first.
  await page.addInitScript(() => {
    const kept = JSON.parse(localStorage.getItem('chino.auth.accounts.v1')!) as { accounts: { expiresAt: number }[] };
    kept.accounts[0].expiresAt = 0;
    localStorage.setItem('chino.auth.accounts.v1', JSON.stringify(kept));
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'hidden' });
  });
  await page.goto(home.path);
  await expect.poll(() => tokens.sent.length).toBeGreaterThan(0);
  // The app has read its answers.
  await page.waitForTimeout(500);
  return { tokens, service };
}

test('a renewal nobody answered is tried again after pauses that grow, up to a minute', async ({ context, page, baseURL }) => {
  const { tokens, service } = await ranOut(context, page, baseURL!);
  const first = tokens.sent.length;
  let tries = first;
  for (const pause of [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]) {
    await page.clock.runFor(pause - 1_000);
    await page.waitForTimeout(200);
    expect(tokens.sent.length, `before ${pause} ms`).toBe(tries);
    await page.clock.runFor(1_000);
    await expect.poll(() => tokens.sent.length, `after ${pause} ms`).toBe(++tries);
    await page.waitForTimeout(200);
  }
  service.up = true;
  await page.clock.runFor(60_000);
  await expect.poll(() => accounts(page)).toContain('refresh-new');
  const answered = tokens.sent.length;
  await page.clock.runFor(10 * 60_000);
  await page.waitForTimeout(200);
  expect(tokens.sent.length).toBe(answered);
});

test('a renewal nobody answered is tried again as soon as the network returns', async ({ context, page, baseURL }) => {
  const { tokens, service } = await ranOut(context, page, baseURL!);
  const before = tokens.sent.length;
  service.up = true;
  await page.evaluate(() => {
    window.dispatchEvent(new Event('offline'));
    window.dispatchEvent(new Event('online'));
  });
  // The clock stands: no pause has passed.
  await expect.poll(() => accounts(page)).toContain('refresh-new');
  expect(tokens.sent.length).toBe(before + 1);
});
