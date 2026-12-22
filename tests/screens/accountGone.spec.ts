// No account opens by itself when the open one goes (docs/chino, start,
// 3.5.5; change 3.C20): a sign-out, Delete Account and a refused sign-in
// show who's watching, or sign in where no account is left, and what the
// account before it was is not sent on in another's name.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { ALEX, ANNA, ACCOUNTS_KEY, heldSubs, leftTimes, meAnswer, openSub, opensAs, standInExit, tvWith, whoHeading } from '../fixtures/accounts';
import type { Answer, Answers, TestAccount } from '../fixtures/fakeServer';
import { back, downTo, expectFocused, hold, openInApp, press, still } from '../fixtures/remote';

const CODE: Answers = {
  '/api/issuer/device': {
    body: { device_code: 'd', user_code: 'WDJB-MJHT', verification_uri: 'https://auth.example.com/device', expires_in: 600, interval: 5 },
  },
};

const signInHeading = (page: Page) => page.getByRole('heading', { name: /^sign in to / });

/** Home of the account chosen on who's watching, then its settings. */
async function settingsAs(page: Page, row: number, name: string): Promise<void> {
  await page.goto('/');
  await expect(whoHeading(page)).toBeVisible();
  for (let i = 0; i < row; i++) await press(page, 'right');
  await expectFocused(page, name);
  await press(page, 'ok');
  await opensAs(page, name);
  await openInApp(page, '/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
}

async function toSignOut(page: Page): Promise<void> {
  await downTo(page, 'Switch account');
  await press(page, 'right');
  await expectFocused(page, 'Sign out');
}

test("3.C20: Sign out leaves nobody open, on who's watching; a held OK signs out one account and chooses none", async ({ context, page, baseURL }) => {
  await standInExit(page);
  const seen = await tvWith(context, page, baseURL!, [ALEX, ANNA]);
  await settingsAs(page, 0, 'Alex Urban');
  await toSignOut(page);
  const before = seen.length;
  expect(await hold(page, 'ok', 1100)).toBeGreaterThan(0);
  await expect(whoHeading(page)).toBeVisible();
  await expectFocused(page, 'Anna');
  expect(await heldSubs(page)).toEqual(['anna']);
  expect(await openSub(page)).toBeNull();
  // Nothing is asked in Anna's name before Anna is chosen, but whether the
  // account has a code.
  const asAnna = seen.slice(before).filter((s) => s.headers.authorization === 'Bearer token-anna');
  expect(asAnna.map((s) => s.path).filter((p) => p !== '/api/v1/me')).toEqual([]);
  await back(page);
  await leftTimes(page, 1);
  await press(page, 'ok');
  await opensAs(page, 'Anna');
  await expect(page).toHaveURL(/\/$/);
  expect(seen.slice(before).filter((s) => s.headers.authorization === 'Bearer token-alex')).toEqual([]);
});

test('3.C20: the last account signed out, the sign-in code', async ({ context, page, baseURL }) => {
  await tvWith(context, page, baseURL!, [ALEX], CODE);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await toSignOut(page);
  await press(page, 'ok');
  await expect(signInHeading(page)).toBeVisible();
  expect(await heldSubs(page)).toEqual([]);
});

test("3.C20: the account deleted, who's watching with nobody open", async ({ context, page, baseURL }) => {
  await tvWith(context, page, baseURL!, [ALEX, ANNA], {
    '/api/v1/me': (route) => (route.request().method() === 'DELETE' ? { status: 200, body: { account: 'deleted' } } : meAnswer(route)),
  });
  await settingsAs(page, 0, 'Alex Urban');
  await toSignOut(page);
  await press(page, 'right');
  await expectFocused(page, 'Delete Account');
  await press(page, 'ok');
  await expect(page.getByRole('heading', { name: 'Delete Account' })).toBeVisible();
  await press(page, 'right');
  await expectFocused(page, 'Delete Account');
  await hold(page, 'ok', 700);
  await expect(whoHeading(page)).toBeVisible();
  expect(await heldSubs(page)).toEqual(['anna']);
  expect(await openSub(page)).toBeNull();
});

test('a held OK on Switch account opens the list and chooses nothing', async ({ context, page, baseURL }) => {
  await tvWith(context, page, baseURL!, [ALEX, ANNA]);
  // Anna is open, and is not the list's first row.
  await settingsAs(page, 1, 'Anna');
  await downTo(page, 'Switch account');
  await hold(page, 'ok', 700);
  await still(page);
  await expectFocused(page, /^Alex Urban/);
  expect(await openSub(page)).toBe('anna');
});

const REFUSED: Answer = { status: 400, body: { error: 'invalid_grant', error_description: 'x' } };

/** A TV whose account `sub` has a token that runs out in `ms`. */
async function runsOut(context: BrowserContext, page: Page, baseURL: string, accounts: TestAccount[], sub: string, ms: number, answers: Answers = {}) {
  await tvWith(context, page, baseURL, accounts, { ...CODE, '/api/issuer/token': REFUSED, ...answers });
  await page.addInitScript(
    ({ key, sub, ms }) => {
      if (sessionStorage.getItem('test:expiry')) return;
      sessionStorage.setItem('test:expiry', '1');
      const kept = JSON.parse(localStorage.getItem(key) as string);
      for (const a of kept.accounts) if (a.sub === sub) a.expiresAt = Date.now() + ms;
      localStorage.setItem(key, JSON.stringify(kept));
    },
    { key: ACCOUNTS_KEY, sub, ms },
  );
}

test("3.C20: the open account's sign-in refused, who's watching with nobody open; choosing it signs in again", async ({ context, page, baseURL }) => {
  await page.clock.install();
  await runsOut(context, page, baseURL!, [ALEX, ANNA], 'alex', 120_000);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await opensAs(page, 'Alex Urban');
  // The minute's renewal, and not so far past it that its request runs out of
  // time on the page's clock before the answer is there.
  await page.clock.runFor(65_000);
  await expect(whoHeading(page)).toBeVisible();
  expect(await openSub(page)).toBeNull();
  expect(await heldSubs(page)).toEqual(['alex', 'anna']);
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(signInHeading(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'cancel' })).toBeVisible();
  expect(await openSub(page)).toBeNull();
});

test("3.C20: an account whose sign-in is refused as who's watching asks is not opened", async ({ context, page, baseURL }) => {
  await runsOut(context, page, baseURL!, [ALEX, ANNA], 'alex', -1000);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(signInHeading(page)).toBeVisible();
  expect(await openSub(page)).toBeNull();
});

test('3.C20: the only account refused, the sign-in code; change server forgets the account with the server', async ({ context, page, baseURL }) => {
  await runsOut(context, page, baseURL!, [ALEX], 'alex', -1000);
  await page.goto('/');
  await expect(signInHeading(page)).toBeVisible();
  await expectFocused(page, 'change server');
  await press(page, 'ok');
  await expect(page.getByText('connect to a server')).toBeVisible();
  expect(await heldSubs(page)).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('chino.serverConfig'))).toBeNull();
});

test('3.C20: a renewal that gets no answer refuses nothing', async ({ context, page, baseURL }) => {
  await runsOut(context, page, baseURL!, [ALEX], 'alex', -1000, { '/api/issuer/token': { status: 503, body: {} } });
  await page.goto('/');
  await opensAs(page, 'Alex Urban');
  await page.waitForTimeout(300);
  expect(await openSub(page)).toBe('alex');
});
