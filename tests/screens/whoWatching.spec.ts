// Who's watching on the TV (docs/chino, start, 3.1 and 3.5.3, figure 3.10;
// change 3.C11): the app starts on it with two accounts or more, the avatar in
// the top bar opens it, and it is where the app is while no account is open.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { ALEX, ANNA, SAM, heldSubs, kept, leftTimes, openSub, standInExit, tvWith, whoHeading, ACCOUNTS_KEY } from '../fixtures/accounts';
import type { Answers } from '../fixtures/fakeServer';
import { back, expectFocused, hold, press, still } from '../fixtures/remote';

const dialog = (page: Page) => page.getByRole('dialog', { name: 'remove account' });

test('3.1, 3.5.3: with two accounts or more the app starts on who\'s watching, the one used last first and focused; OK opens home as it', async ({ context, page, baseURL }) => {
  await tvWith(context, page, baseURL!, [ANNA, ALEX, SAM]);
  await page.goto('/');
  await expect(whoHeading(page)).toBeVisible();
  await expect(page.getByText('Hold OK on an account to remove it from this TV.')).toBeVisible();
  await expectFocused(page, 'Anna');
  await expect(page.locator('main button')).toHaveText(['aAnna', 'auAlex Urban', 'skSam Keller', 'add account']);
  expect(await openSub(page), 'nobody is open before somebody is chosen').toBeNull();
  await still(page);
  await expect(page).toHaveScreenshot('who-three-accounts.png');
  await press(page, 'right');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(whoHeading(page)).toHaveCount(0);
  await expect(page.locator('[aria-label="Alex Urban"] [data-avatar]')).toHaveText('au');
  expect(await openSub(page)).toBe(ALEX.sub);
  // Started anew: the one chosen last is first.
  await page.reload();
  await expectFocused(page, 'Alex Urban');
});

test('3.1: with one account the app opens home', async ({ context, page, baseURL }) => {
  await tvWith(context, page, baseURL!, [ALEX]);
  await page.goto('/');
  await expect(page.locator('[aria-label="Alex Urban"] [data-avatar]')).toBeVisible();
  await expect(whoHeading(page)).toHaveCount(0);
});

test('3.5: deep links open who\'s watching while nobody is open, and choosing opens home', async ({ context, page, baseURL }) => {
  await tvWith(context, page, baseURL!, [ALEX, ANNA]);
  await page.goto('/settings');
  await expect(whoHeading(page)).toBeVisible();
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/$/);
  await expect(whoHeading(page)).toHaveCount(0);
});

test('accounts left on the TV and none open: who\'s watching, not the sign-in code', async ({ context, page, baseURL }) => {
  await tvWith(context, page, baseURL!, [ALEX]);
  await page.addInitScript((key) => {
    if (sessionStorage.getItem('test:nobody')) return;
    sessionStorage.setItem('test:nobody', '1');
    const tv = JSON.parse(localStorage.getItem(key) as string);
    tv.activeSub = null;
    localStorage.setItem(key, JSON.stringify(tv));
  }, ACCOUNTS_KEY);
  await page.goto('/');
  await expect(whoHeading(page)).toBeVisible();
  await expectFocused(page, 'Alex Urban');
});

test('3.5: the avatar in the top bar opens who\'s watching; RETURN goes back with the account still open', async ({ context, page, baseURL }) => {
  await standInExit(page);
  await tvWith(context, page, baseURL!, [ALEX]);
  await page.goto('/');
  await expect(page.locator('[aria-label="Alex Urban"] [data-avatar]')).toBeVisible();
  await toAvatar(page);
  await press(page, 'ok');
  await expect(whoHeading(page)).toBeVisible();
  await expectFocused(page, 'Alex Urban');
  await back(page);
  await expect(whoHeading(page)).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  expect(await openSub(page)).toBe(ALEX.sub);
  await leftTimes(page, 0);
});

test('RETURN on who\'s watching with nobody open leaves the app', async ({ context, page, baseURL }) => {
  await standInExit(page);
  await tvWith(context, page, baseURL!, [ALEX, ANNA]);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await back(page);
  await leftTimes(page, 1);
});

test('holding OK on an account asks before it is removed; cancel has the focus, RETURN closes the question', async ({ context, page, baseURL }) => {
  await standInExit(page);
  await tvWith(context, page, baseURL!, [ALEX, ANNA, SAM]);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right');
  await expectFocused(page, 'Anna');
  // Held on past the question's opening: nothing of it is answered.
  await hold(page, 'ok', 1100);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByText("You'll need to sign in again to use this account on this TV.")).toBeVisible();
  await expectFocused(page, 'cancel');
  expect(await openSub(page)).toBeNull();
  await still(page);
  await expect(page).toHaveScreenshot('who-remove-account.png');
  // The focus stays on the question.
  await press(page, 'up', 'left');
  await expectFocused(page, 'cancel');
  await back(page);
  await expect(dialog(page)).toHaveCount(0);
  await expectFocused(page, 'Anna');
  await leftTimes(page, 0);
  expect(await heldSubs(page)).toEqual(['alex', 'anna', 'sam']);
});

test('remove account takes that account off the TV, and a held OK on it removes no second one', async ({ context, page, baseURL }) => {
  await tvWith(context, page, baseURL!, [ALEX, ANNA, SAM]);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right');
  await hold(page, 'ok', 700);
  await expectFocused(page, 'cancel');
  await press(page, 'right');
  await expectFocused(page, 'remove account');
  await hold(page, 'ok', 1100);
  await expect(dialog(page)).toHaveCount(0);
  expect(await heldSubs(page)).toEqual(['alex', 'sam']);
  await expectFocused(page, 'Alex Urban');
});

test('the last account removed: the sign-in code', async ({ context, page, baseURL }) => {
  await tvWith(context, page, baseURL!, [ALEX], CODE);
  await page.goto('/who');
  await expectFocused(page, 'Alex Urban');
  await hold(page, 'ok', 700);
  await press(page, 'right');
  await expectFocused(page, 'remove account');
  await press(page, 'ok');
  await expect(page.getByRole('heading', { name: /^sign in to / })).toBeVisible();
  expect(await heldSubs(page)).toEqual([]);
});

/** A sign-in service that gives a code, and Anna's tokens once `entered`. */
const CODE: Answers = {
  '/api/issuer/device': {
    body: { device_code: 'd', user_code: 'WDJB-MJHT', verification_uri: 'https://auth.example.com/device', expires_in: 600, interval: 1 },
  },
  '/api/issuer/token': { status: 400, body: { error: 'authorization_pending' } },
};

test('add account: the sign-in code with cancel, back to who\'s watching by cancel and by RETURN; signed in, the new account opens home', async ({ context, page, baseURL }) => {
  let entered = false;
  const sub = Buffer.from(JSON.stringify({ sub: SAM.sub, name: SAM.name })).toString('base64url');
  await tvWith(context, page, baseURL!, [ALEX, ANNA], {
    ...CODE,
    '/api/issuer/token': () =>
      entered
        ? { body: { access_token: 'token-sam', refresh_token: 'refresh-sam', expires_in: 3600, id_token: `x.${sub}.y` } }
        : { status: 400, body: { error: 'authorization_pending' } },
  });
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right', 'right');
  await expectFocused(page, 'add account');
  await press(page, 'ok');
  await expectFocused(page, 'cancel');
  await expect(page.getByRole('button', { name: 'change server' })).toHaveCount(0);
  await press(page, 'ok');
  await expect(whoHeading(page)).toBeVisible();
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right', 'right', 'ok');
  await expectFocused(page, 'cancel');
  await back(page);
  await expect(whoHeading(page)).toBeVisible();
  expect(await openSub(page)).toBeNull();
  await press(page, 'right', 'right', 'ok');
  await expectFocused(page, 'cancel');
  entered = true;
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('[aria-label="Sam Keller"] [data-avatar]')).toBeVisible();
  expect((await kept(page)).activeSub).toBe(SAM.sub);
});

/** From home's first focus up to the top bar's avatar. */
async function toAvatar(page: Page): Promise<void> {
  await still(page);
  await expect
    .poll(async () => {
      await press(page, 'up');
      await press(page, 'right');
      return page.evaluate(() => document.querySelector('[data-focused="true"]')?.getAttribute('aria-label'));
    })
    .toBe('Alex Urban');
}
