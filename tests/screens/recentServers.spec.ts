// recent, on connect to a server (docs/chino, getting started, 3.3.1; change
// 3.C5): the servers this TV was connected to before, under connect, one OK
// each. The TV starts with no server; the test's own origin answers as a chino
// server, every other address answers nothing.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectFocused, focused, press, still, type } from '../fixtures/remote';

const KEY = 'chino.recentServers';
const GONE = 'https://gone.example.com';
const LONG = 'https://a-rather-long-name-for-the-living-room.media.home.example.org:8443/behind/a/long/path/chino';

const stored = (page: Page): Promise<unknown> => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), KEY);
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const list = (page: Page) => page.getByText('recent', { exact: true });
const row = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** The test's own origin answers as a chino server; nothing else answers. */
async function answer(context: BrowserContext, page: Page, baseURL: string): Promise<void> {
  const origin = new URL(baseURL).origin;
  await context.route((url) => url.origin !== origin, (route) => route.abort('blockedbyclient'));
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
}

/** A TV with no server, with `kept` as what its storage holds for the list. */
async function open(context: BrowserContext, page: Page, baseURL: string, kept?: string): Promise<void> {
  await answer(context, page, baseURL);
  if (kept !== undefined) {
    await page.addInitScript(
      ({ key, value }) => {
        if (sessionStorage.getItem('test:recent')) return;
        sessionStorage.setItem('test:recent', '1');
        localStorage.setItem(key, value);
      },
      { key: KEY, value: kept },
    );
  }
  await page.goto('/');
  await expect(heading(page)).toHaveText('connect to a server');
  await expectFocused(page, /media\.example\.com/);
}

/** Types `address` on the keyboard and presses done. */
async function typeAddress(page: Page, address: string): Promise<void> {
  await press(page, 'ok');
  await expect(page.locator('[data-focus-layer]')).toBeVisible();
  await type(page, address);
  // From the last letter's column down to the control row and along it.
  for (let i = 0; i < 10 && (await focused(page)) !== 'done'; i++) {
    const now = await focused(page);
    await press(page, now === 'space' || now === 'delete' ? 'right' : 'down');
    await still(page);
  }
  await expectFocused(page, 'done');
  await press(page, 'ok');
}

test('3.C5: a server the TV connected to is under recent the next time, and one OK connects', async ({ context, page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await open(context, page, baseURL!);
  await expect(list(page)).toHaveCount(0);

  await typeAddress(page, `${origin}/`);
  await expect(heading(page)).toContainText('sign in to');
  expect(await stored(page)).toEqual([origin]);

  await expectFocused(page, 'change server');
  await press(page, 'ok');
  await expect(heading(page)).toHaveText('connect to a server');
  await expect(list(page)).toBeVisible();

  // The field has the focus; connect can't be pressed yet, so down is the row.
  await expectFocused(page, /media\.example\.com/);
  await press(page, 'down');
  await expectFocused(page, origin);
  await press(page, 'ok');
  await expect(heading(page)).toContainText('sign in to');
  expect(await stored(page)).toEqual([origin]);
});

test('3.C5: the list is under connect, newest first, https:// left out; a row connected to moves to the top', async ({ context, page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  await open(context, page, baseURL!, JSON.stringify([GONE, origin]));
  const connect = (await row(page, 'connect').boundingBox())!;
  const first = (await row(page, 'gone.example.com').boundingBox())!;
  const second = (await row(page, origin).boundingBox())!;
  expect((await list(page).boundingBox())!.y).toBeGreaterThan(connect.y + connect.height);
  expect(first.y).toBeGreaterThan(connect.y);
  expect(second.y).toBeGreaterThan(first.y);

  await press(page, 'down', 'down');
  await expectFocused(page, origin);
  await press(page, 'ok');
  await expect(heading(page)).toContainText('sign in to');
  expect(await stored(page)).toEqual([origin, GONE]);
});

test('3.C5: a kept server that no longer answers stays in the list, the focus goes back to the field, and no log names it', async ({ context, page, baseURL }) => {
  const logged: string[] = [];
  page.on('console', (message) => logged.push(message.text()));
  await open(context, page, baseURL!, JSON.stringify([GONE]));
  await press(page, 'down');
  await expectFocused(page, 'gone.example.com');
  await press(page, 'ok');

  await expect(page.getByText("Couldn't reach that server.", { exact: false })).toBeVisible();
  await expectFocused(page, /gone\.example\.com/);
  await expect(page.getByRole('button', { name: /^Server address/ })).toHaveAttribute('data-focused', 'true');
  await expect(row(page, 'gone.example.com')).toBeEnabled();
  expect(await stored(page)).toEqual([GONE]);
  expect(logged.filter((line) => line.includes('gone.example'))).toEqual([]);
});

test('3.C5: after a typed address that does not answer the focus goes back to the field', async ({ context, page, baseURL }) => {
  await open(context, page, baseURL!);
  await typeAddress(page, 'gone.example.com');
  await expect(page.getByText("Couldn't reach that server.", { exact: false })).toBeVisible();
  await expectFocused(page, /gone\.example\.com/);
  await expect(page.getByRole('button', { name: /^Server address/ })).toHaveAttribute('data-focused', 'true');
});

test('3.C5: a server the TV had before it kept a list is under recent after change server', async ({ context, page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  // A server saved, no list, no account: the sign-in code.
  await page.addInitScript((at) => {
    if (sessionStorage.getItem('test:server')) return;
    sessionStorage.setItem('test:server', '1');
    localStorage.setItem(
      'chino.serverConfig',
      JSON.stringify({ apiBase: `${at}/api`, issuer: `${at}/issuer`, clientId: 'chino', deviceAuthEndpoint: `${at}/issuer/device`, tokenEndpoint: `${at}/issuer/token` }),
    );
  }, origin);
  await answer(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'change server');
  await press(page, 'ok');
  await expect(heading(page)).toHaveText('connect to a server');
  await expect(row(page, origin)).toBeVisible();
  expect(await stored(page)).toEqual([origin]);
});

test('3.C5: a long address is cut inside its row', async ({ context, page, baseURL }) => {
  await open(context, page, baseURL!, JSON.stringify([LONG, GONE]));
  const long = row(page, LONG.slice('https://'.length));
  const short = row(page, 'gone.example.com');
  expect((await long.boundingBox())!.height).toBe((await short.boundingBox())!.height);
  const words = long.locator('span');
  expect(await words.evaluate((el) => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis')).toBe(true);
  expect(await long.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('3.C5: nonsense in the storage is no list, and the app starts', async ({ context, page, baseURL }) => {
  await open(context, page, baseURL!, '{not json');
  await expect(list(page)).toHaveCount(0);
});

test('3.C5: a full storage does not stop the app from connecting', async ({ context, page, baseURL }) => {
  await page.addInitScript((key) => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name: string, value: string) {
      if (name === key) throw new DOMException('full', 'QuotaExceededError');
      set.call(this, name, value);
    };
  }, KEY);
  await open(context, page, baseURL!);
  await typeAddress(page, new URL(baseURL!).origin);
  await expect(heading(page)).toContainText('sign in to');
});
