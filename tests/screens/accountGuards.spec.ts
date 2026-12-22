// What keeps an account with a code shut, and what ends nobody's sign-in
// (docs/chino, start, 3.5.5; changes 3.C16 and 3.C20): the last account on a
// TV, an answer that isn't the server's, the app away, held keys, a clock set
// back, a late answer and a storage that takes nothing.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { ALEX, ANNA, ACCOUNTS_KEY, heldSubs, kept, leftTimes, openSub, opensAs, standInExit, tvWith, whoHeading } from '../fixtures/accounts';
import type { Answer, Answers, TestAccount } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { SCREENS } from '../fixtures/screens';
import { downTo, expectFocused, hold, openInApp, press } from '../fixtures/remote';

const WHO: Record<string, string> = { 'Bearer token-alex': 'alex', 'Bearer token-anna': 'anna' };
/** `/me` as the server answers it: Alex's account has a code, Anna's none. */
const ME = (route: Route): Answer => {
  const sub = WHO[route.request().headers().authorization ?? ''];
  return sub ? { body: { sub, lock: { set: sub === 'alex' } } } : { status: 401, body: {} };
};
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Enter the code for Alex Urban' });
const dots = (page: Page) => page.locator('[data-code-field]');

async function tv(context: BrowserContext, page: Page, baseURL: string, more: Answers = {}, accounts: TestAccount[] = [ALEX, ANNA]) {
  const checked: string[] = [];
  const seen = await tvWith(context, page, baseURL, accounts, {
    '/api/v1/me': ME,
    '/api/v1/me/lock/check': (route) => {
      checked.push((route.request().postDataJSON() as { code: string }).code);
      return { status: 204 };
    },
    ...more,
  });
  return { checked, seen };
}

/** Changes what the TV keeps, once, before the app starts. */
async function patch(page: Page, change: Record<string, Record<string, unknown>>): Promise<void> {
  await page.addInitScript(
    ({ key, change }) => {
      if (sessionStorage.getItem('test:patch')) return;
      sessionStorage.setItem('test:patch', '1');
      const tv = JSON.parse(localStorage.getItem(key) as string);
      for (const a of tv.accounts) Object.assign(a, change[a.sub] ?? {});
      localStorage.setItem(key, JSON.stringify(tv));
    },
    { key: ACCOUNTS_KEY, change },
  );
}

const visibility = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

async function openAnna(page: Page): Promise<void> {
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right', 'ok');
  await opensAs(page, 'Anna');
}

test('3.C16: after a sign-out the one account left still asks for its code', async ({ context, page, baseURL }) => {
  const { checked } = await tv(context, page, baseURL!);
  await openAnna(page);
  await openInApp(page, '/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await downTo(page, 'Switch account');
  await press(page, 'right');
  await expectFocused(page, 'Sign out');
  await press(page, 'ok');
  await expect(whoHeading(page)).toBeVisible();
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  expect({ open: await openSub(page), checked }).toEqual({ open: null, checked: [] });
});

test('3.C16: the others removed and the app started again, the account left still asks', async ({ context, page, baseURL }) => {
  await tv(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right');
  await hold(page, 'ok', 700);
  await expectFocused(page, 'cancel');
  await press(page, 'right');
  await press(page, 'ok');
  await expect.poll(() => heldSubs(page)).toEqual(['alex']);
  await page.reload();
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  expect(await openSub(page)).toBeNull();
});

test("3.C16: a 404 in the server's place does not open an account known to have a code", async ({ context, page, baseURL }) => {
  await tv(context, page, baseURL!, { '/api/v1/me': { status: 404, body: { error: 'not_found' } } });
  await patch(page, { alex: { lockSet: true } });
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await expect(page.getByText('needs the server').first()).toBeVisible();
  await press(page, 'ok');
  await page.waitForTimeout(500);
  expect({ open: await openSub(page), lock: (await kept(page)).accounts.find((a) => a.sub === 'alex')?.lockSet }).toEqual({ open: null, lock: true });
});

test('3.C16: a code typed and not sent is gone after 15 minutes away', async ({ context, page, baseURL }) => {
  await page.clock.install();
  await tv(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  for (const d of '1234') await page.keyboard.press(d);
  await expect(dots(page)).toHaveText('••••');
  await visibility(page, 'hidden');
  await page.clock.runFor(20 * 60_000);
  await visibility(page, 'visible');
  await page.clock.runFor(1000);
  await expect(dialog(page)).toHaveCount(0, { timeout: 2000 });
});

test('3.C16: a held digit key types one digit', async ({ context, page, baseURL }) => {
  await tv(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.down('5');
  for (let i = 0; i < 4; i++) await page.keyboard.down('5');
  await page.keyboard.up('5');
  await page.waitForTimeout(200);
  await expect(dots(page)).toHaveText('•', { timeout: 1000 });
});

test('3.C16: the one account left, its token run out, opens with a token that holds', async ({ context, page, baseURL }) => {
  const asked: string[] = [];
  await tv(
    context,
    page,
    baseURL!,
    {
      '/api/v1/me': { body: { sub: 'alex', lock: { set: false } } },
      '/api/issuer/token': { body: { access_token: 'token-alex-2', refresh_token: 'r2', expires_in: 300 } },
      '/api/v1/items': (route) => {
        const bearer = route.request().headers().authorization ?? '';
        asked.push(bearer);
        return bearer === 'Bearer token-alex-2' ? { body: { items: [] } } : { status: 401, body: {} };
      },
    },
    [ALEX],
  );
  await patch(page, { alex: { expiresAt: 1 } });
  await page.addInitScript((key) => {
    if (sessionStorage.getItem('test:nobody')) return;
    sessionStorage.setItem('test:nobody', '1');
    const t = JSON.parse(localStorage.getItem(key) as string);
    t.activeSub = null;
    localStorage.setItem(key, JSON.stringify(t));
  }, ACCOUNTS_KEY);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  expect([...new Set(asked)]).toEqual(['Bearer token-alex-2']);
});

test('3.C16: one account with a code and a second added: 20 minutes away asks', async ({ context, page, baseURL }) => {
  await page.clock.install();
  const claims = Buffer.from(JSON.stringify({ sub: ANNA.sub, name: ANNA.name })).toString('base64url');
  await tv(
    context,
    page,
    baseURL!,
    {
      '/api/issuer/device': {
        body: { device_code: 'd', user_code: 'WDJB-MJHT', verification_uri: 'https://auth.example.com/device', expires_in: 600, interval: 1 },
      },
      '/api/issuer/token': { body: { access_token: 'token-anna', refresh_token: 'refresh-anna', expires_in: 36000, id_token: `x.${claims}.y` } },
    },
    [ALEX],
  );
  await page.goto('/');
  await opensAs(page, 'Alex Urban');
  await openInApp(page, '/settings/add-account');
  await page.clock.runFor(3000);
  await expect.poll(() => openSub(page)).toBe('anna');
  await opensAs(page, 'Anna');
  // The sign-in that leaves two accounts asks the server about each.
  await expect.poll(async () => (await kept(page)).accounts.map((a) => a.lockSet).sort()).toEqual([false, true]);
  await visibility(page, 'hidden');
  await page.clock.runFor(20 * 60_000);
  await visibility(page, 'visible');
  await page.clock.runFor(500);
  await expect(whoHeading(page)).toBeVisible({ timeout: 3000 });
});

test('3.C16: the clock set back while away: asks', async ({ context, page, baseURL }) => {
  await tv(context, page, baseURL!);
  await openAnna(page);
  await expect.poll(async () => (await kept(page)).accounts.find((a) => a.sub === 'alex')?.lockSet).toBe(true);
  await visibility(page, 'hidden');
  await page.evaluate(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() - 60 * 60_000;
  });
  await visibility(page, 'visible');
  await expect(whoHeading(page)).toBeVisible({ timeout: 2000 });
});

test('3.C16: a held RETURN closes the code dialog and does not leave the app', async ({ context, page, baseURL }) => {
  await standInExit(page);
  await tv(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  for (let i = 0; i < 4; i++) {
    await page.evaluate((repeat) => {
      const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, repeat });
      Object.defineProperty(e, 'keyCode', { get: () => 10009 });
      Object.defineProperty(e, 'which', { get: () => 10009 });
      window.dispatchEvent(e);
    }, i > 0);
    await page.waitForTimeout(80);
  }
  await expect(dialog(page)).toHaveCount(0);
  await leftTimes(page, 0);
});

/** A keydown alone, with no keyup, `repeat` as the TV marks it. */
const keydown = (page: Page, code: number, repeat: boolean) =>
  page.evaluate(
    ({ code, repeat }) => {
      const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, repeat });
      Object.defineProperty(e, 'keyCode', { get: () => code });
      Object.defineProperty(e, 'which', { get: () => code });
      window.dispatchEvent(e);
    },
    { code, repeat },
  );
const KEY_5 = 53;
const RETURN = 10009;

test('3.C16: a TV that marks no repeats: a held digit types one, a held RETURN does not leave', async ({ context, page, baseURL }) => {
  await standInExit(page);
  await tv(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  for (let i = 0; i < 4; i++) await keydown(page, KEY_5, false);
  await expect(dots(page)).toHaveText('•');
  for (let i = 0; i < 4; i++) {
    await keydown(page, RETURN, false);
    await page.waitForTimeout(80);
  }
  await expect(dialog(page)).toHaveCount(0);
  await leftTimes(page, 0);
});

test('3.C16: a TV that marks every key a repeat: digits type and RETURN closes', async ({ context, page, baseURL }) => {
  await tv(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  await keydown(page, KEY_5, true);
  await expect(dots(page)).toHaveText('•');
  await keydown(page, RETURN, true);
  await expect(dialog(page)).toHaveCount(0);
});

test('3.C16: past the limit of 15 s nothing more is sent', async ({ context, page, baseURL }) => {
  await page.clock.install();
  let sent = 0;
  let letRenewalGo: () => void = () => undefined;
  const renewal = new Promise<void>((go) => (letRenewalGo = go));
  await tv(context, page, baseURL!, {
    '/api/v1/me/lock/check': () => {
      sent++;
      return sent === 1 ? { status: 401, body: {} } : { status: 403, body: { error: 'wrong_code', values: { triesLeft: 4 } } };
    },
    '/api/issuer/token': async () => {
      await renewal;
      return { body: { access_token: 'token-alex', refresh_token: 'r2', expires_in: 36000 } };
    },
  });
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  for (const d of '1234') await page.keyboard.press(d);
  await press(page, 'down', 'down', 'down', 'right', 'right');
  await expectFocused(page, 'unlock');
  await press(page, 'ok');
  await expect.poll(() => sent).toBe(1);
  await page.clock.runFor(16_000);
  await expect(dialog(page).getByText("The server checks this code, and it can't be reached.")).toBeVisible();
  letRenewalGo();
  await page.waitForTimeout(1000);
  expect(sent).toBe(1);
});

test('3.C16: storage that takes nothing: the wrong tries still count as one device', async ({ context, page, baseURL }) => {
  const devices: string[] = [];
  await tv(context, page, baseURL!, {
    '/api/v1/me/lock/check': (route) => {
      devices.push((route.request().postDataJSON() as { device: string }).device);
      return { status: 403, body: { error: 'wrong_code', values: { triesLeft: 4 } } };
    },
  });
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new Error('full');
    };
  });
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  await press(page, 'down', 'down', 'down', 'right', 'right');
  for (let n = 1; n <= 2; n++) {
    for (const d of '1234') await page.keyboard.press(d);
    await press(page, 'ok');
    await expect.poll(() => devices.length).toBe(n);
    await expect(dots(page)).toHaveText('');
  }
  expect(devices[0]).toBe(devices[1]);
});

test('3.C20: an account whose token ran out, with nothing to renew it, is signed in again', async ({ context, page, baseURL }) => {
  await tv(context, page, baseURL!, {
    '/api/issuer/device': {
      body: { device_code: 'd', user_code: 'WDJB-MJHT', verification_uri: 'https://auth.example.com/device', expires_in: 600, interval: 5 },
    },
  });
  // Empty rather than undefined: what is handed to the page goes as JSON, which
  // would drop the property and leave the token in place.
  await patch(page, { alex: { expiresAt: 1, refreshToken: '', lockSet: true } });
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(page.getByRole('heading', { name: /^sign in to / })).toBeVisible();
});

test('3.C20: a sign-in service that refuses the app itself ends nobody', async ({ context, page, baseURL }) => {
  await tv(context, page, baseURL!, { '/api/issuer/token': { status: 401, body: { error: 'invalid_client' } } });
  await patch(page, { alex: { expiresAt: 1 }, anna: { expiresAt: 1 } });
  await page.goto('/');
  await expect(whoHeading(page)).toBeVisible();
  await page.waitForTimeout(1500);
  expect((await kept(page)).accounts.map((a) => (a as { ended?: boolean }).ended ?? false)).toEqual([false, false]);
});

test('3.C20: a film whose sign-in renewal gets no answer goes on, the person stays', async ({ context, page, baseURL }) => {
  await installAvplay(page);
  await page.clock.install();
  const film = SCREENS.find((s) => s.name === 'a film')!;
  const item = '/api/v1/items/demo-sintel';
  let renewals = 0;
  await tv(context, page, baseURL!, {
    ...film.answers,
    '/api/issuer/token': () => {
      renewals++;
      return { status: 503, body: {} };
    },
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    [`${item}/progress`]: { body: { position_sec: 100 } },
    [`${item}/play/info`]: {
      body: { duration_ms: 888000, mode: 'packaged', default_quality: 'auto', qualities: [{ name: 'auto', label: 'Auto' }], audio_tracks: [], subtitle_tracks: [] },
    },
  });
  await page.addInitScript((key) => {
    if (sessionStorage.getItem('test:exp')) return;
    sessionStorage.setItem('test:exp', '1');
    const t = JSON.parse(localStorage.getItem(key) as string);
    for (const a of t.accounts) a.expiresAt = Date.now() + 90_000;
    localStorage.setItem(key, JSON.stringify(t));
  }, ACCOUNTS_KEY);
  await openAnna(page);
  await expectFocused(page, 'Play');
  await openInApp(page, '/player/demo-sintel');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBeGreaterThan(0);
  await page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(600_000);
  });
  await page.clock.runFor(95_000);
  await expect.poll(() => renewals).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  expect(await openSub(page)).toBe('anna');
  await expect(page).toHaveURL(/\/player\/demo-sintel$/);
  await expect(whoHeading(page)).toHaveCount(0);
});
