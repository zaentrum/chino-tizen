// The corners of a sign-in renewal (@/lib/renewal): one answered after its time
// limit, where the TV can't stop a request; one answered after a new sign-in; a
// refused token; a request the sign-in service doesn't accept; one renewal for
// one refused request, the search's and the stream pass's too; and a screen
// that failed for lack of an answer, which loads by itself once one comes.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { ACCOUNT, serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { SCREENS } from '../fixtures/screens';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { openSub, whoHeading } from '../fixtures/accounts';
import { launch } from '../fixtures/network';
import { expectFocused, focused, openInApp, press, stopClock, type } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film')!;
const home = SCREENS.find((s) => s.name === 'home')!;
const searching = SCREENS.find((s) => s.name === 'search, its keyboard')!;
const ITEM = '/api/v1/items/demo-sintel';
const TOKEN = '/api/issuer/token';
const SEARCH = '/api/v1/search';
const PASS = '/api/v1/me/stream-token';
const UNREACHED = "Could not load this title: Can't reach the server.";
const NOT_ACCEPTED = "The server didn't accept the request. Check for an app update.";
const NEW_TOKENS: Answer = { body: { access_token: 'token-new', refresh_token: 'refresh-new', expires_in: 3600 } };

const bearer = (route: Route): string => route.request().headers().authorization ?? '';

/** An answer given when `give` is called. */
function held(): { answer: Promise<Answer>; give: (a: Answer) => void } {
  let give: (a: Answer) => void = () => undefined;
  const answer = new Promise<Answer>((resolve) => (give = resolve));
  return { answer, give };
}

/** The refresh tokens the app sent to the sign-in service, oldest first. */
function sentTokens(): { sent: string[]; saw: (route: Route) => void } {
  const sent: string[] = [];
  return { sent, saw: (route) => sent.push(new URLSearchParams(route.request().postData() ?? '').get('refresh_token') ?? '') };
}

const accounts = (page: Page): Promise<string> => page.evaluate(() => localStorage.getItem('chino.auth.accounts.v1') ?? '');

/** [answers]' [path], refusing all but the renewed bearer. */
function guarded(answers: Answers, path: string): Answers {
  const found = answers[path];
  return {
    [path]: async (route) => {
      if (bearer(route) !== 'Bearer token-new') return { status: 401 };
      return typeof found === 'function' ? found(route) : found;
    },
  };
}

/** The film's screen, its title refused (401) until the sign-in is renewed. */
async function refusedFilm(context: BrowserContext, page: Page, baseURL: string, token: (route: Route) => Promise<Answer> | Answer) {
  await stopClock(page);
  await serve(context, page, baseURL, { ...film.answers, ...guarded(film.answers, ITEM), [TOKEN]: token });
  await page.goto(film.path);
}

test('a TV that cannot stop a request takes a renewal answered after the time limit, and sends the old token once', async ({ context, page, baseURL }) => {
  const tokens = sentTokens();
  const late = held();
  await stopClock(page);
  await serve(context, page, baseURL!, {
    ...home.answers,
    [TOKEN]: (route) => {
      tokens.saw(route);
      return late.answer;
    },
  });
  // After the server's seeding, which runs first. The access token has run out,
  // and the app is hidden: nothing but the renewal and its tries asks.
  await page.addInitScript(() => {
    delete (window as { AbortController?: unknown }).AbortController;
    const kept = JSON.parse(localStorage.getItem('chino.auth.accounts.v1')!) as { accounts: { expiresAt: number }[] };
    kept.accounts[0].expiresAt = 0;
    localStorage.setItem('chino.auth.accounts.v1', JSON.stringify(kept));
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'hidden' });
  });
  await page.goto(home.path);
  await expect.poll(() => tokens.sent.length).toBe(1);
  // Past the time limit, and past the first pauses after it.
  await page.clock.runFor(31_000);
  await page.waitForTimeout(200);
  await page.clock.runFor(30_000);
  await page.waitForTimeout(200);
  late.give(NEW_TOKENS);
  await expect.poll(() => accounts(page)).toContain('refresh-new');
  await page.clock.runFor(10 * 60_000);
  await page.waitForTimeout(200);
  expect(tokens.sent).toEqual(['refresh-viewer']);
});

test('3.C20: a token that arrives after the refusal opens the account again, from who is watching', async ({ context, page, baseURL }) => {
  const tokens = sentTokens();
  const late = held();
  await stopClock(page);
  await serve(context, page, baseURL!, {
    ...home.answers,
    '/api/v1/me': { body: { sub: ACCOUNT.sub, lock: { set: false } } },
    '/api/issuer/device': {
      body: { device_code: 'd', user_code: 'WDJB-MJHT', verification_uri: 'https://auth.example.com/device', expires_in: 3600, interval: 600 },
    },
    // The first request is never answered in time; the next one, with the
    // same token, is refused.
    [TOKEN]: (route) => {
      tokens.saw(route);
      return tokens.sent.length === 1 ? late.answer : { status: 400, body: { error: 'invalid_grant' } };
    },
  });
  await page.addInitScript(() => {
    delete (window as { AbortController?: unknown }).AbortController;
    const kept = JSON.parse(localStorage.getItem('chino.auth.accounts.v1')!) as { accounts: { expiresAt: number }[] };
    kept.accounts[0].expiresAt = 0;
    localStorage.setItem('chino.auth.accounts.v1', JSON.stringify(kept));
    Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get: () => 'hidden' });
  });
  await page.goto(home.path);
  await expect.poll(() => tokens.sent.length).toBe(1);
  // Past the renewal's limit of 3 minutes, and the longest pause after it.
  await page.clock.runFor(3 * 60_000);
  await page.waitForTimeout(200);
  await page.clock.runFor(61_000);
  await expect(page.getByRole('heading', { name: /^sign in to / })).toBeVisible();
  expect(tokens.sent).toEqual(['refresh-viewer', 'refresh-viewer']);

  late.give(NEW_TOKENS);
  await expect(whoHeading(page)).toBeVisible();
  expect(await openSub(page)).toBe(null);
  await expectFocused(page, ACCOUNT.name);
  await press(page, 'ok');
  await expect(whoHeading(page)).toHaveCount(0);
  await expect.poll(() => openSub(page)).toBe(ACCOUNT.sub);
});

test('a refresh token the sign-in service refused is not sent again', async ({ context, page, baseURL }) => {
  const tokens = sentTokens();
  await refusedFilm(context, page, baseURL!, (route) => {
    tokens.saw(route);
    return { status: 400, body: { error: 'invalid_grant' } };
  });
  // The sign-in has ended (3.C20): whatever is asked for, it is the sign-in.
  const signIn = page.getByRole('heading', { name: /^sign in to / });
  await expect(signIn).toBeVisible();
  await openInApp(page, '/');
  await openInApp(page, film.path);
  await expect(signIn).toBeVisible();
  await page.clock.runFor(120_000);
  await page.waitForTimeout(200);
  expect(tokens.sent).toEqual(['refresh-viewer']);
});

const kept = (page: Page): Promise<[string, string][]> =>
  page.evaluate(() =>
    (JSON.parse(localStorage.getItem('chino.auth.accounts.v1')!) as { accounts: { accessToken: string; refreshToken: string }[] }).accounts.map(
      (a): [string, string] => [a.accessToken, a.refreshToken],
    ),
  );

test("a renewal answered after the same person signed in again leaves the new sign-in's tokens", async ({ context, page, baseURL }) => {
  const old = held();
  let renewals = 0;
  await serve(context, page, baseURL!, {
    '/api/issuer/device': {
      body: { device_code: 'device-1', user_code: 'WDJB-MJHT', verification_uri: 'https://auth.example.com/device', expires_in: 600, interval: 1 },
    },
    // A renewal is held; the sign-in code is entered at once, by the same person.
    [TOKEN]: (route) => {
      if (new URLSearchParams(route.request().postData() ?? '').get('grant_type') === 'refresh_token') {
        renewals += 1;
        return old.answer;
      }
      const id = `x.${Buffer.from(JSON.stringify({ sub: ACCOUNT.sub })).toString('base64url')}.y`;
      return { body: { access_token: 'token-signed-in', refresh_token: 'refresh-signed-in', expires_in: 3600, id_token: id } };
    },
  });
  // After the server's seeding, which runs first: the access token has run out.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test:ran-out')) return;
    sessionStorage.setItem('test:ran-out', '1');
    const blob = JSON.parse(localStorage.getItem('chino.auth.accounts.v1')!) as { accounts: { expiresAt: number }[] };
    blob.accounts[0].expiresAt = 0;
    localStorage.setItem('chino.auth.accounts.v1', JSON.stringify(blob));
  });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await expect.poll(() => renewals).toBe(1);
  for (let i = 0; i < 30 && (await focused(page)) !== 'Switch account'; i++) {
    const now = await focused(page);
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, 'Switch account');
  await press(page, 'ok');
  await expectFocused(page, /current/);
  await press(page, 'down');
  await expectFocused(page, 'Add account');
  await press(page, 'ok');
  const signedIn = [['token-signed-in', 'refresh-signed-in']];
  await expect.poll(() => kept(page)).toEqual(signedIn);
  const answered = page.waitForResponse((r) => (r.request().postData() ?? '').includes('grant_type=refresh_token'));
  old.give(NEW_TOKENS);
  await answered;
  await page.waitForTimeout(500);
  expect(await kept(page)).toEqual(signedIn);
});

test("a renewal the sign-in service doesn't accept says so, not that the server can't be reached, and the account stays", async ({ context, page, baseURL }) => {
  await refusedFilm(context, page, baseURL!, () => ({ status: 400, body: { error: 'invalid_client' } }));
  await expect(page.getByText(`Could not load this title: ${NOT_ACCEPTED}`)).toBeVisible();
  expect(await accounts(page)).toContain('refresh-viewer');
});

test('a title that failed for lack of an answer loads by itself once a later renewal gets one', async ({ context, page, baseURL }) => {
  let up = false;
  await refusedFilm(context, page, baseURL!, () => (up ? NEW_TOKENS : { status: 503 }));
  await expect(page.getByText(UNREACHED)).toBeVisible();
  up = true;
  await page.clock.runFor(5_000);
  await film.drawn(page);
});

test("the time a renewal takes does not count against the search's 30 seconds", async ({ context, page, baseURL }) => {
  const renewal = held();
  const found = held();
  const asked = { token: 0, search: 0 };
  await stopClock(page);
  const library = searching.answers[SEARCH];
  await serve(context, page, baseURL!, {
    ...searching.answers,
    [SEARCH]: async (route) => {
      if (bearer(route) !== 'Bearer token-new') return { status: 401 };
      asked.search += 1;
      await found.answer;
      return typeof library === 'function' ? library(route) : library;
    },
    [TOKEN]: () => {
      asked.token += 1;
      return renewal.answer;
    },
  });
  await page.goto(searching.path);
  await expectFocused(page, 'Search movies, shows…');
  await press(page, 'ok');
  await expectFocused(page, '1');
  await type(page, 'f');
  await page.clock.runFor(1000);
  await expect.poll(() => asked.token).toBe(1);
  await page.clock.runFor(25_000);
  renewal.give(NEW_TOKENS);
  await expect.poll(() => asked.search).toBe(1);
  await page.clock.runFor(8_000);
  await page.waitForTimeout(200);
  found.give({});
  await expect(page.getByText('6 results for “f”')).toBeAttached();
});

/** A title that plays, whose pass the server then refuses for good; the
 *  renewals and the passes asked for from then on are counted. */
async function refusedPass(context: BrowserContext, page: Page, baseURL: string, token: Answer) {
  const tokens = sentTokens();
  const asked = { out: false, passes: 0 };
  await installAvplay(page);
  await launch(
    context,
    page,
    baseURL,
    {
      path: '/player/demo-sintel',
      answers: {
        ...film.answers,
        [PASS]: () => {
          if (!asked.out) return { body: { stream_token: 'stream-1' } };
          asked.passes += 1;
          return { status: 401 };
        },
        [TOKEN]: (route) => {
          tokens.saw(route);
          return token;
        },
        [`${ITEM}/play/master.m3u8`]: () =>
          asked.out ? { status: 401 } : { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' },
      },
    },
    false,
  );
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(1000);
  });
  asked.out = true;
  await page.evaluate(() => window.__avplay!.fail());
  return { tokens, asked };
}

test('asking for a stream pass renews the sign-in once, where the server goes on refusing', async ({ context, page, baseURL }) => {
  const { tokens, asked } = await refusedPass(context, page, baseURL!, NEW_TOKENS);
  await expect(page.getByText("The server didn't accept your sign-in.")).toBeVisible();
  await page.waitForTimeout(200);
  expect(tokens.sent).toEqual(['refresh-viewer']);
  expect(asked.passes).toBe(2);
});

test("the player says so where the renewal for its pass isn't accepted", async ({ context, page, baseURL }) => {
  await refusedPass(context, page, baseURL!, { status: 400, body: { error: 'invalid_client' } });
  await expect(page.getByText(NOT_ACCEPTED)).toBeVisible();
  await expect(page.getByText("couldn't play this title")).toBeVisible();
});
