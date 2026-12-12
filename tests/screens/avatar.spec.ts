// The account's avatar in the top bar (docs/chino, getting started, 3.5.4;
// change 3.C12): a square on the account's colour with its initials,
// lowercase, dark, in the mono face.
import { expect, test } from '@playwright/test';
import { serve } from '../fixtures/fakeServer';

test("3.C12: the top bar's avatar is a square with the initials on the account's colour, and its control says the name", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!);
  await page.goto('/');
  const avatar = page.locator('[data-avatar]');
  await expect(avatar).toHaveText('v');
  // No email address: the colour comes from the name, "Viewer".
  await expect(avatar).toHaveCSS('background-color', 'rgb(74, 222, 128)');

  // The same TV with an account that has one.
  await page.evaluate(() => {
    const key = 'chino.auth.accounts.v1';
    const kept = JSON.parse(localStorage.getItem(key)!);
    Object.assign(kept.accounts[0], { name: 'Alex Urban', email: 'Alex.Urban@example.com' });
    localStorage.setItem(key, JSON.stringify(kept));
  });
  await page.reload();
  await expect(avatar).toHaveText('au');
  await expect(avatar).toHaveCSS('background-color', 'rgb(158, 134, 255)');
  await expect(avatar).toHaveCSS('color', 'rgb(11, 15, 25)');
  await expect(avatar).toHaveCSS('font-family', /^"JetBrains Mono"/);
  await expect(avatar).toHaveCSS('text-transform', 'none');
  await expect(avatar).toHaveCSS('border-radius', '0px');
  const box = (await avatar.boundingBox())!;
  expect(box.width).toBeCloseTo(49.5, 1);
  expect(box.height).toBeCloseTo(box.width, 1);
  // The design system's least for a label on a TV: 14 of its px, 28 of 1920.
  expect(parseFloat(await avatar.evaluate((e) => getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(27.9);

  const control = page.getByLabel('Alex Urban', { exact: true });
  await expect(control.locator('[data-avatar]')).toHaveCount(1);
  await expect(avatar).toHaveAttribute('aria-hidden', 'true');
});

test("2.C16: the top bar's avatar stands alone at the bar's right end: the account's name is not written beside it, and its control still says it", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!);
  await page.goto('/');
  await page.evaluate(() => {
    const key = 'chino.auth.accounts.v1';
    const kept = JSON.parse(localStorage.getItem(key)!);
    Object.assign(kept.accounts[0], { name: 'Alex Urban', email: 'alex.urban@example.com' });
    localStorage.setItem(key, JSON.stringify(kept));
  });
  await page.reload();

  // The control is the avatar and nothing else: as wide as it is high.
  const control = page.getByLabel('Alex Urban', { exact: true });
  await expect(control).toHaveText('au');
  await expect(control).toHaveAttribute('title', 'Alex Urban');
  const box = (await control.boundingBox())!;
  expect(box.width).toBeCloseTo(box.height, 0);
  // At the right end of the bar, the bar's own padding (1 rem, 22 px) from
  // the screen's edge, as the web and Android TV have it.
  expect(box.x + box.width).toBeCloseTo(1920 - 22, 0);
  // Nowhere on the screen is the name written out.
  await expect(page.getByText('Alex Urban')).toHaveCount(0);
});
