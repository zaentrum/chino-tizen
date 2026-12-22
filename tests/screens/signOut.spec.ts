// Sign out, in settings' group account: it removes the account that is open,
// and the next one on the TV takes its place with settings still shown and the
// focus still on Sign out. So it acts once a press: a held OK, which a TV
// repeats, signs out one account and no more.
import { expect, test, type Page } from '@playwright/test';
import { ACCOUNT, serve } from '../fixtures/fakeServer';
import { expectFocused, focused, hold, press } from '../fixtures/remote';

const SECOND = { sub: 'second', name: 'Second', accessToken: 'token-second' };

const accounts = (page: Page): Promise<string[]> =>
  page.evaluate(() =>
    (JSON.parse(localStorage.getItem('chino.auth.accounts.v1') as string) as { accounts: { sub: string }[] }).accounts.map((a) => a.sub),
  );

/** DOWN to Switch account, RIGHT to Sign out. */
async function toSignOut(page: Page): Promise<void> {
  for (let i = 0; i < 30 && (await focused(page)) !== 'Switch account'; i++) {
    const now = await focused(page);
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await press(page, 'right');
  await expectFocused(page, 'Sign out');
}

test('a held OK on Sign out signs out one account, and the next press the next', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {}, [SECOND]);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await toSignOut(page);
  expect(await hold(page, 'ok', 700)).toBeGreaterThan(0);
  expect(await accounts(page)).toEqual([SECOND.sub]);
  expect(await accounts(page)).not.toContain(ACCOUNT.sub);
  await expectFocused(page, 'Sign out');
  await press(page, 'ok');
  await expect.poll(() => accounts(page)).toEqual([]);
});
