// Sign out, on the account page (16.C13): it removes the account that is open,
// the next one on the TV takes its place, and settings show for it. It acts
// once a press: a held OK, which a TV repeats, signs out one account and no
// more.
import { expect, test, type Page } from '@playwright/test';
import { ACCOUNT, serve } from '../fixtures/fakeServer';
import { expectFocused, hold, press } from '../fixtures/remote';

const SECOND = { sub: 'second', name: 'Second', accessToken: 'token-second' };

const accounts = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (JSON.parse(localStorage.getItem('chino.auth.accounts.v1') as string) as { accounts: { sub: string }[] }).accounts.map((a) => a.sub),
  );

test('a held OK on sign out signs out one account, and the next press on it the next', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {}, [SECOND]);
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  await press(page, 'ok');
  await expectFocused(page, 'sign out');
  expect(await hold(page, 'ok', 700)).toBeGreaterThan(0);
  expect(await accounts(page)).toEqual([SECOND.sub]);
  expect(await accounts(page)).not.toContain(ACCOUNT.sub);
  // Settings, for the account that is left, on the row that led to sign out.
  await expect(page).toHaveURL(/\/settings$/);
  await expectFocused(page, 'Second');
  await press(page, 'ok');
  await expectFocused(page, 'sign out');
  await press(page, 'ok');
  await expect.poll(() => accounts(page)).toEqual([]);
});
