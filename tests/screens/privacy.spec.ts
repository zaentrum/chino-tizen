// The privacy policy inside the app: from settings (a section after
// Account, before Server) and from each screen shown before sign-in, with its
// whole text, scrolled by the remote. The policy lies over the screen it was
// opened from, which stays as it was: BACK comes back to it, and the focus to
// the control that opened it.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { serve } from '../fixtures/fakeServer';
import { back, expectFocused, focused, inView, press, still } from '../fixtures/remote';

/** The app on a TV that is not signed in: with no server added, or with one
 *  whose sign-in gives a new code at every request. Gives how many codes
 *  were asked for. */
async function signedOut(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  withServer: boolean,
): Promise<{ codes: () => number }> {
  const origin = new URL(baseURL).origin;
  let codes = 0;
  await context.route((url) => url.origin !== origin, (route) => route.abort('blockedbyclient'));
  await page.route(`${origin}/api/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/issuer/device')) {
      codes++;
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          device_code: `device-${codes}`,
          user_code: `CODE${codes}XYZ`,
          verification_uri: 'https://sign-in.example.org/device',
          expires_in: 600,
          interval: 60,
        }),
      });
      return;
    }
    if (path.endsWith('/issuer/token')) {
      await route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"authorization_pending"}' });
      return;
    }
    await route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not_found"}' });
  });
  await page.addInitScript(
    ({ apiBase, withServer: has }) => {
      if (sessionStorage.getItem('test:seeded')) return;
      sessionStorage.setItem('test:seeded', '1');
      localStorage.clear();
      if (!has) return;
      localStorage.setItem(
        'chino.serverConfig',
        JSON.stringify({
          apiBase,
          issuer: `${apiBase}/issuer`,
          clientId: 'chino',
          deviceAuthEndpoint: `${apiBase}/issuer/device`,
          tokenEndpoint: `${apiBase}/issuer/token`,
        }),
      );
    },
    { apiBase: `${origin}/api`, withServer },
  );
  return { codes: () => codes };
}

/** DOWN until the focus is on `name`; each press waits for the focus to move. */
async function downTo(page: Page, name: string | RegExp): Promise<void> {
  for (let i = 0; i < 30; i++) {
    const now = await focused(page);
    if (typeof name === 'string' ? now === name : name.test(now)) return;
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, name);
}

const policy = (page: Page) => page.getByRole('main', { name: 'Privacy' });

test('settings have a Privacy section with one row, Privacy policy, after Account and before Server', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  const headings = await page.getByRole('heading', { level: 2 }).allTextContents();
  const at = headings.indexOf('Privacy');
  expect(at).toBeGreaterThan(0);
  expect(headings[at - 1]).toBe('Account');
  expect(headings[at + 1]).toBe('Server');
  const section = page.locator('section', { has: page.getByRole('heading', { name: 'Privacy', exact: true }) });
  await expect(section.getByText('Privacy policy')).toHaveCount(1);
});

test('OK on Privacy policy opens the policy; BACK returns to settings with the focus on the row', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await downTo(page, 'Privacy policy');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(policy(page)).toBeVisible();
  await back(page);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(policy(page)).toHaveCount(0);
  await expectFocused(page, 'Privacy policy');
});

test('the policy shows its title, its address and the whole text; DOWN scrolls it to its end, where Contact shows', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await downTo(page, 'Privacy policy');
  await press(page, 'ok');
  await expect(policy(page)).toBeVisible();
  await expect(policy(page).getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible();
  await expect(policy(page)).toContainText('addresshttps://zaentrum.github.io/docs/privacy/');
  await expect(policy(page).getByRole('heading', { name: 'Privacy policy for the chino apps' })).toBeVisible();
  await expect(policy(page).getByRole('cell', { name: 'Your server', exact: true })).toHaveCount(1);
  await still(page);
  await expect(page).toHaveScreenshot('privacy-top.png');

  const contact = policy(page).getByRole('heading', { name: 'Contact' });
  expect(await inView(contact), 'Contact lies under the first screen').toBe(false);
  for (let i = 0; i < 40 && !(await inView(contact)); i++) {
    await press(page, 'down');
    await still(page);
  }
  expect(await inView(contact)).toBe(true);
  await expect(policy(page)).toContainText('The publisher of the apps holds none of it.');
  await expect(page).toHaveScreenshot('privacy-end.png');
  // UP goes back to the top.
  for (let i = 0; i < 40; i++) await press(page, 'up');
  await still(page);
  expect(await inView(policy(page).getByRole('heading', { name: 'Privacy policy for the chino apps' }))).toBe(true);
});

test('on the screen that asks for a server, Privacy is reached with the remote, opens the policy, and BACK returns to it', async ({ context, page, baseURL }) => {
  await signedOut(context, page, baseURL!, false);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Connect to your server' })).toBeVisible();
  await expectFocused(page, '');
  await press(page, 'down');
  await downTo(page, 'Privacy');
  await press(page, 'ok');
  await expect(policy(page)).toBeVisible();
  await expect(page).toHaveURL(/\/privacy$/);
  await back(page);
  await expect(policy(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Connect to your server' })).toBeVisible();
  await expectFocused(page, 'Privacy');
  await expect(page).toHaveScreenshot('add-server-privacy.png');
});

test('on the sign-in screen, Privacy opens the policy, and BACK returns to the same code, asked for once', async ({ context, page, baseURL }) => {
  const sent = await signedOut(context, page, baseURL!, true);
  await page.goto('/');
  const code = page.getByText('and enter this code:').locator('xpath=following-sibling::div[1]');
  await expect(code).toHaveText('CODE1XYZ');
  await press(page, 'down');
  await expectFocused(page, 'Privacy');
  await still(page);
  await expect(page).toHaveScreenshot('sign-in-privacy.png');
  await press(page, 'ok');
  await expect(policy(page)).toBeVisible();
  await back(page);
  await expect(policy(page)).toHaveCount(0);
  await expect(code).toHaveText('CODE1XYZ');
  await expectFocused(page, 'Privacy');
  expect(sent.codes(), 'one code asked for').toBe(1);
});

test('the policy opened with no screen behind it goes back to home', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/privacy');
  await expect(policy(page)).toBeVisible();
  await back(page);
  await expect(page).toHaveURL(/\/$/);
  await expect(policy(page)).toHaveCount(0);
});
