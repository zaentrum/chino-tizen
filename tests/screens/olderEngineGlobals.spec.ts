// What the TVs of 2018 and 2019 lack and the app's build does not fill in,
// taken out of today's Chromium: no AbortController (Chromium 66), and a
// scrollIntoView that reads no options (Chromium 61), so that an object is
// `true` to it and pulls what it is called on to the top edge. The real
// engines run in CI (tests/old-engine); these say which screen needs what.
import { expect, test, type Page } from '@playwright/test';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import type { Answer } from '../fixtures/fakeServer';
import { expectFocused, focused, openInApp, press, still, type } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film')!;
const series = SCREENS.find((s) => s.name === 'a series')!;
const ITEM = '/api/v1/items/demo-sintel';

/** Before the app's first script: the engine has no AbortController. Returns
 *  the errors that reach the page. */
async function withoutAbortController(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    delete (window as { AbortController?: unknown }).AbortController;
  });
  return errors;
}

for (const [name, screen, heading] of [
  ['a film', film, 'Sintel'],
  ['a series', series, 'Show 1'],
] as const) {
  test(`without AbortController the screen of ${name} opens`, async ({ context, page, baseURL }) => {
    const errors = await withoutAbortController(page);
    await launch(context, page, baseURL!, screen, false);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test("without AbortController a left title's late answer does not replace the next title", async ({ context, page, baseURL }) => {
  const errors = await withoutAbortController(page);
  // The film's answer is held until the series' screen is up.
  let release = (): void => undefined;
  const held = new Promise<void>((done) => {
    release = done;
  });
  let answered = false;
  await launch(
    context,
    page,
    baseURL!,
    {
      path: '/detail/demo-sintel',
      answers: {
        ...series.answers,
        [ITEM]: async () => {
          await held;
          answered = true;
          return film.answers[ITEM] as Answer;
        },
      },
    },
    false,
    { stopped: false },
  );
  await openInApp(page, '/detail/show-1');
  await expect(page.getByRole('heading', { level: 1, name: 'Show 1' })).toBeVisible();
  release();
  await expect.poll(() => answered).toBe(true);
  await page.waitForLoadState('networkidle');
  await still(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Show 1');
  expect(errors).toEqual([]);
});

test('without AbortController the player opens its stream and reads its trickplay', async ({ context, page, baseURL }) => {
  const errors = await withoutAbortController(page);
  await installAvplay(page);
  const { seen } = await launch(
    context,
    page,
    baseURL!,
    {
      path: '/player/demo-sintel',
      answers: {
        ...film.answers,
        '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
        [`${ITEM}/progress`]: { body: { position_sec: 0 } },
        [`${ITEM}/play/info`]: { body: { duration_ms: 888000, mode: 'packaged', default_quality: 'auto' } },
      },
    },
    false,
  );
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBeGreaterThan(0);
  await page.evaluate(() => window.__avplay!.ready());
  await expect(page.getByRole('heading', { level: 1, name: 'Sintel' })).toBeAttached();
  await expect.poll(() => seen.filter((r) => r.path.startsWith(`${ITEM}/play/trickplay/thumbnails.vtt`)).length).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('without AbortController a server is added', async ({ context, page, baseURL }) => {
  const errors = await withoutAbortController(page);
  const origin = new URL(baseURL!).origin;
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
  await page.goto('/');
  await expectFocused(page, /media\.example\.com/);
  await press(page, 'ok');
  await expect(page.locator('[data-focus-layer]')).toBeVisible();
  await type(page, baseURL!);
  for (let i = 0; i < 12 && (await focused(page)) !== 'done'; i++) {
    const now = await focused(page);
    await press(page, now === 'space' || now === 'delete' ? 'right' : 'down');
    await still(page);
  }
  await expectFocused(page, 'done');
  await press(page, 'ok');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`sign in to ${new URL(baseURL!).host}`);
  expect(errors).toEqual([]);
});

test('where scrollIntoView reads no options, a title opens at its head and not at its focused button', async ({ context, page, baseURL }) => {
  await page.addInitScript(() => {
    const real = Element.prototype.scrollIntoView;
    // As Chromium 56 takes it: anything but false is `true`, the top edge.
    Element.prototype.scrollIntoView = function (arg?: unknown) {
      real.call(this, arg !== false);
    };
  });
  await launch(context, page, baseURL!, film, false, { stopped: false });
  await expectFocused(page, 'Play');
  await still(page);
  const heading = await page.getByRole('heading', { level: 1, name: 'Sintel' }).boundingBox();
  expect(heading!.y).toBeGreaterThanOrEqual(0);
  // Down to the last of the screen and the focused thing is still on it, not
  // pulled to the top edge: what stood above it is still in view.
  await press(page, 'down');
  await still(page);
  const box = await page.locator('[data-focused="true"]').boundingBox();
  expect(box!.y).toBeGreaterThan(100);
  // The focused thing grows a little after it is scrolled to: a pixel or two.
  expect(box!.y + box!.height).toBeLessThanOrEqual(1082);
});
