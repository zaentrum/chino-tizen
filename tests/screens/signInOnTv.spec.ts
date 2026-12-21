// Sign in on a TV (docs/chino, start, change 3.C7): the heading with the
// server's name, the picture code, the address without its https://, the
// code a letter to a box, the loader with "Waiting for you to sign in…", and
// change server, which has the focus.
import { mkdirSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { serve, type Answers } from '../fixtures/fakeServer';
import { expectFocused, press } from '../fixtures/remote';

// Where the pictures of the screen are saved, when asked for.
const PICTURES = process.env.PICTURES_DIR;

async function signedOut(context: BrowserContext, page: Page, baseURL: string, answers: Answers) {
  await serve(context, page, baseURL, {
    '/api/issuer/device': {
      body: {
        device_code: 'device-1',
        user_code: 'WDJB-MJHT',
        verification_uri: 'https://auth.example.com/device',
        verification_uri_complete: 'https://auth.example.com/device?user_code=WDJB-MJHT',
        expires_in: 600,
        interval: 1,
      },
    },
    '/api/issuer/token': { status: 400, body: { error: 'authorization_pending' } },
    ...answers,
  });
  // Nobody is signed in, and the server is media.example.com (its sign-in
  // service stays on the served origin, which is all the test answers).
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test:signedOut')) return;
    sessionStorage.setItem('test:signedOut', '1');
    localStorage.removeItem('chino.auth.accounts.v1');
    const cfg = JSON.parse(localStorage.getItem('chino.serverConfig') as string);
    cfg.apiBase = 'https://media.example.com/api';
    localStorage.setItem('chino.serverConfig', JSON.stringify(cfg));
  });
}

test('3.C7: sign in shows the picture code, the address without https://, the code and waiting, and change server has the focus', async ({ context, page, baseURL }) => {
  await signedOut(context, page, baseURL!, {});
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('sign in to media.example.com');
  await expect(page.getByText('Scan this with your phone\'s camera, or open', { exact: true })).toBeVisible();
  await expect(page.getByText('auth.example.com/device', { exact: true })).toBeVisible();
  await expect(page.getByText('on a phone or a computer and enter', { exact: true })).toBeVisible();
  await expect(page.getByText('Waiting for you to sign in…', { exact: true })).toBeVisible();
  // The code, a letter to a box; the dash between the boxes.
  await expect(page.locator('[data-code-box]')).toHaveText(['W', 'D', 'J', 'B', 'M', 'J', 'H', 'T']);
  // The picture code: dark on white with a margin round it.
  const picture = page.locator('[data-picture-code]');
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(255, 255, 255)');
  expect(await picture.locator('path').getAttribute('d')).toMatch(/^M/);
  await expect(page.getByText('Sign in', { exact: true })).toHaveCount(0);
  await expect(page.getByText('and enter this code:')).toHaveCount(0);
  await expectFocused(page, 'change server');
  // The focus: lighter surface and 5 % larger (the ring is the global outline).
  const change = page.getByRole('button', { name: 'change server' });
  await expect(change).toHaveCSS('background-color', 'rgb(42, 49, 66)');
  await expect
    .poll(async () => change.evaluate((el) => Math.round((el.getBoundingClientRect().height / (el as HTMLElement).offsetHeight) * 100)))
    .toBe(105);
  if (PICTURES) {
    mkdirSync(PICTURES, { recursive: true });
    await page.screenshot({ path: `${PICTURES}/sign-in-waiting.png` });
  }
});

test('3.C7: change server goes back to connect to a server and forgets the server', async ({ context, page, baseURL }) => {
  await signedOut(context, page, baseURL!, {});
  await page.goto('/');
  await expectFocused(page, 'change server');
  await press(page, 'ok');
  await expect(page.getByText('connect to a server')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('chino.serverConfig'))).toBeNull();
});

test('3.C7: after a code that failed try again has the focus and change server stays under it', async ({ context, page, baseURL }) => {
  await signedOut(context, page, baseURL!, { '/api/issuer/token': { status: 400, body: { error: 'expired_token' } } });
  await page.goto('/');
  await expect(page.getByText('The code expired. Please try again.')).toBeVisible();
  await expectFocused(page, 'Try again');
  await expect(page.getByRole('button', { name: 'change server' })).toBeVisible();
  const box = async (name: string) => (await page.getByRole('button', { name }).boundingBox())!;
  expect((await box('change server')).y).toBeGreaterThan((await box('Try again')).y);
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/sign-in-failed.png` });
});
