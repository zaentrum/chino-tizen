// RETURN on a screen before sign-in: one step back where the app has one, and
// leaves the app where the screen is the first the app showed (as home does).
// The TV's exit() is a stand-in the test counts.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { launch as open } from '../fixtures/network';
import { SCREENS, type Screen } from '../fixtures/screens';
import { serve } from '../fixtures/fakeServer';
import { back, expectFocused, focused, press, still, type } from '../fixtures/remote';

declare global {
  interface Window {
    __exits?: number;
  }
}

const screenNamed = (name: string): Screen => {
  const found = SCREENS.find((s) => s.name === name);
  if (!found) throw new Error(`no screen called ${name}`);
  return found;
};

/** The TV's exit(): counted, the page stays. Before the app's first script. */
async function standIn(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__exits = 0;
    (window as unknown as { tizen: unknown }).tizen = {
      application: {
        getCurrentApplication: () => ({
          exit: () => {
            window.__exits = (window.__exits ?? 0) + 1;
          },
        }),
      },
    };
  });
}

/** The screen on a TV, with the page's clock running: a key is answered by
 *  frames, which a stopped clock never draws. */
const launch = (context: BrowserContext, page: Page, baseURL: string, screen: Screen, lost: boolean) =>
  open(context, page, baseURL, screen, lost, { stopped: false });

const exits =(page: Page): Promise<number> => page.evaluate(() => window.__exits ?? 0);

/** The app asked to leave `times` times, and only after the page has had the
 *  time a key takes to be answered. */
async function leftTimes(page: Page, times: number): Promise<void> {
  await still(page);
  await expect.poll(() => exits(page)).toBe(times);
}

/** A key that must do nothing to the app: it does not leave within the
 *  time a key takes. */
async function stays(page: Page): Promise<void> {
  await still(page);
  await page.waitForTimeout(300);
  expect(await exits(page), 'the app did not ask to leave').toBe(0);
}

/** A TV with no server, whose address is answered as a chino server's, and
 *  whose sign-in gives a code. */
async function emptyTv(context: BrowserContext, page: Page, baseURL: string): Promise<void> {
  const origin = new URL(baseURL).origin;
  await context.route((url) => url.origin !== origin, (route) => route.abort('blockedbyclient'));
  await page.route((url) => url.origin === origin && /^\/(api|issuer|\.well-known)\//.test(url.pathname), async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (path === '/api/healthz') return json({ product: 'chino' });
    if (path === '/api/config') return json({ oidcIssuer: `${origin}/issuer`, oidcClientId: 'chino' });
    if (path.startsWith('/.well-known/')) {
      return json({
        issuer: `${origin}/issuer`,
        device_authorization_endpoint: `${origin}/issuer/device`,
        token_endpoint: `${origin}/issuer/token`,
      });
    }
    if (path === '/issuer/device') {
      return json({ device_code: 'device-1', user_code: 'CODE1XYZ', verification_uri: 'https://sign-in.example.org/device', expires_in: 600, interval: 60 });
    }
    if (path === '/issuer/token') return json({ error: 'authorization_pending' }, 400);
    return json({ error: 'not_found' }, 404);
  });
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test:seeded')) return;
    sessionStorage.setItem('test:seeded', '1');
    localStorage.clear();
  });
}

/** From the server screen: the address typed on the keyboard, and Connect. */
async function connect(page: Page, baseURL: string): Promise<void> {
  await press(page, 'up');
  await expectFocused(page, 'https://media.example.com');
  await press(page, 'ok');
  await expect(keyboard(page)).toBeVisible();
  await type(page, baseURL);
  for (let i = 0; i < 6 && (await focused(page)) !== 'done'; i++) {
    await press(page, (await focused(page)) === 'space' || (await focused(page)) === 'delete' ? 'right' : 'down');
    await still(page);
  }
  await expectFocused(page, 'done');
  await press(page, 'ok');
}

/** The on-screen keyboard. */
const keyboard = (page: Page) => page.locator('[data-focus-layer]');

/** DOWN until the focus is on `name`. */
async function downTo(page: Page, name: string): Promise<void> {
  for (let i = 0; i < 30 && (await focused(page)) !== name; i++) {
    const now = await focused(page);
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, name);
}

test('the server screen, the first the app shows: RETURN leaves the app', async ({ context, page, baseURL }) => {
  await standIn(page);
  await launch(context, page, baseURL!, screenNamed('adding a server'), false);
  await expect(page.getByText('Connect to your server')).toBeVisible();
  await back(page);
  await leftTimes(page, 1);
});

test('the sign-in code, the first screen the app shows: RETURN leaves the app', async ({ context, page, baseURL }) => {
  await standIn(page);
  const screen = screenNamed('the sign-in code');
  await launch(context, page, baseURL!, screen, false);
  await screen.drawn(page);
  await back(page);
  await leftTimes(page, 1);
});

test('the server screen opened by Change server in settings: RETURN goes one step back, the app is not left', async ({ context, page, baseURL }) => {
  await standIn(page);
  await serve(context, page, baseURL!, {});
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await downTo(page, 'Change server');
  await press(page, 'ok');
  await expect(page.getByText('Change server').or(page.getByText('Connect to your server'))).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await back(page);
  await expect(page).toHaveURL(/\/settings$/);
  await stays(page);
});

test('the sign-in code reached from the server screen in this run: RETURN goes one step back, the app is not left; the next RETURN leaves', async ({ context, page, baseURL }) => {
  await standIn(page);
  await emptyTv(context, page, baseURL!);
  // A TV's app is opened at its page's own address, not at "/": the step to
  // the sign-in code is one entry on.
  await page.goto('/index.html');
  await expect(page.getByText('Connect to your server')).toBeVisible();
  await connect(page, baseURL!);
  await expect(page.getByText('and enter this code:')).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await back(page);
  await expect(page).toHaveURL(/\/index\.html$/);
  await stays(page);
  await back(page);
  await leftTimes(page, 1);
});

test('the on-screen keyboard open on the server screen: RETURN closes the keyboard only', async ({ context, page, baseURL }) => {
  await standIn(page);
  await launch(context, page, baseURL!, screenNamed('adding a server'), false);
  await expect(page.getByText('Connect to your server')).toBeVisible();
  await press(page, 'up');
  await expectFocused(page, 'https://media.example.com');
  await press(page, 'ok');
  await expect(keyboard(page)).toBeVisible();
  await back(page);
  await expect(keyboard(page)).toHaveCount(0);
  await stays(page);
  // With the keyboard shut, the next RETURN is the screen's.
  await back(page);
  await leftTimes(page, 1);
});

test('the privacy policy open over the server screen: RETURN closes the policy only', async ({ context, page, baseURL }) => {
  await standIn(page);
  await launch(context, page, baseURL!, screenNamed('adding a server'), false);
  await expect(page.getByText('Connect to your server')).toBeVisible();
  await downTo(page, 'Privacy');
  await press(page, 'ok');
  await expect(page.getByRole('main', { name: 'Privacy' })).toBeVisible();
  await back(page);
  await expect(page.getByRole('main', { name: 'Privacy' })).toHaveCount(0);
  await stays(page);
  await back(page);
  await leftTimes(page, 1);
});

test('the privacy policy open over the sign-in code: RETURN closes the policy only', async ({ context, page, baseURL }) => {
  await standIn(page);
  const screen = screenNamed('the sign-in code');
  await launch(context, page, baseURL!, screen, false);
  await screen.drawn(page);
  await downTo(page, 'Privacy');
  await press(page, 'ok');
  await expect(page.getByRole('main', { name: 'Privacy' })).toBeVisible();
  await back(page);
  await expect(page.getByRole('main', { name: 'Privacy' })).toHaveCount(0);
  await stays(page);
  await back(page);
  await leftTimes(page, 1);
});

for (const name of ['adding a server', 'the sign-in code']) {
  test(`${name}, with the notice for a lost network showing: RETURN leaves the app as without it`, async ({ context, page, baseURL }) => {
    await standIn(page);
    const screen = screenNamed(name);
    await launch(context, page, baseURL!, screen, true);
    await expect(page.locator('[data-network-notice]')).toBeVisible();
    await back(page);
    await leftTimes(page, 1);
  });
}
