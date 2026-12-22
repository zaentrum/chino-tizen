// The words and the field of connect to a server (docs/chino, getting
// started, change 3.C1): what is on screen and what a screen reader is told,
// not the words in the source.
import { expect, test } from '@playwright/test';
import { expectFocused, focused, press, still, type } from '../fixtures/remote';

test.beforeEach(async ({ context, page, baseURL }) => {
  // A TV with no server added yet; nothing leaves the test.
  const origin = new URL(baseURL!).origin;
  await context.route((url) => url.origin !== origin, (route) => route.abort('blockedbyclient'));
  await page.route(`${origin}/api/**`, (route) => route.fulfill({ status: 404, body: '' }));
});

test('3.C1: connect to a server is headed with no sentence, its field is labelled Server address with the hint, focused at once, and connect is the primary button', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('connect to a server');
  await expect(page.getByText('Enter the address of your Chino server.')).toHaveCount(0);

  // The field: labelled, hinted, 42 dp (84 px on the 1920-wide page), and it
  // has the focus as the screen opens, with nothing pressed.
  const field = page.getByRole('button', { name: /^Server address/ });
  await expect(field).toHaveCount(1);
  await expect(field).toHaveAccessibleDescription('The app adds https:// when you leave it out.');
  await expectFocused(page, /media\.example\.com/);
  await expect(field).toHaveAttribute('data-focused', 'true');
  await still(page);
  const box = await field.boundingBox();
  // 2 % larger while focused: 84 px of height grows to 85.7.
  expect(box!.height).toBeGreaterThan(84);
  expect(box!.height).toBeLessThan(88);
  // Until something is typed, the example is in the dim colour of a placeholder, with no https://.
  const example = field.getByText('media.example.com', { exact: true });
  await expect(example).toBeVisible();
  expect(await example.evaluate((el) => getComputedStyle(el).color)).toBe('rgb(110, 119, 135)');
  await expect(page.getByText('https://media.example.com')).toHaveCount(0);

  // connect: the primary button (the accent fill), across the width of the field, 42 dp.
  const connect = page.getByRole('button', { name: 'connect', exact: true });
  await expect(connect).toBeVisible();
  const fieldWidth = (await field.boundingBox())!.width;
  const connectBox = (await connect.boundingBox())!;
  expect(connectBox.width).toBeGreaterThanOrEqual(fieldWidth / 1.02 - 1);
  expect(connectBox.height).toBe(84);
  expect(await connect.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(88, 166, 255)');

  await expect(page).toHaveScreenshot('connect-to-a-server.png');
});

test('connecting on a TV that is at the start path already goes on to sign in', async ({ page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await page.route((url) => url.origin === origin && /^\/(api|issuer|\.well-known)\//.test(url.pathname), (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/healthz') return json({ product: 'chino' });
    if (path === '/api/config') return json({ oidcIssuer: `${origin}/issuer`, oidcClientId: 'chino' });
    if (path.startsWith('/.well-known/')) {
      return json({ issuer: `${origin}/issuer`, device_authorization_endpoint: `${origin}/issuer/device`, token_endpoint: `${origin}/issuer/token` });
    }
    if (path === '/issuer/device') {
      return json({ device_code: 'device-1', user_code: 'CODE1XYZ', verification_uri: 'https://sign-in.example.org/device', expires_in: 600, interval: 60 });
    }
    return json({ error: 'authorization_pending' }, 400);
  });
  await page.goto('/');
  await expectFocused(page, /media\.example\.com/);
  await press(page, 'ok');
  await expect(page.locator('[data-focus-layer]')).toBeVisible();
  await type(page, baseURL!);
  for (let i = 0; i < 6 && (await focused(page)) !== 'done'; i++) {
    const now = await focused(page);
    await press(page, now === 'space' || now === 'delete' ? 'right' : 'down');
    await still(page);
  }
  await expectFocused(page, 'done');
  await press(page, 'ok');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`sign in to ${new URL(baseURL!).host}`);
  await expectFocused(page, 'change server');
});

test('3.C1: the keyboard opened from the field says Server address and shows the placeholder without https://', async ({ page }) => {
  await page.goto('/');
  await expectFocused(page, /media\.example\.com/);
  await press(page, 'ok');
  await expect(page.getByRole('heading', { level: 2, name: 'Server address' })).toBeVisible();
  await expect(page.locator('[data-focus-layer]').getByText('media.example.com', { exact: true })).toBeVisible();
});
