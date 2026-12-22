// An account's code before it opens (docs/chino, start, 3.5.5; change
// 3.C16): asked on who's watching and in settings' list, on a pad of the ten
// digits, checked by the server (the fake one, answering as chino-api does).
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { ALEX, ANNA, ACCOUNTS_KEY, leftTimes, openSub, opensAs, standInExit, tvWith, whoHeading } from '../fixtures/accounts';
import type { Answer, Answers, Seen } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { SCREENS } from '../fixtures/screens';
import { back, downTo, expectFocused, openInApp, press, still } from '../fixtures/remote';

const WHO: Record<string, string> = { 'Bearer token-alex': 'alex', 'Bearer token-anna': 'anna' };

/** `/me` for the two accounts: Alex has a code, Anna none. */
const ME = (route: Route): Answer => {
  const sub = WHO[route.request().headers().authorization ?? ''];
  return sub ? { body: { sub, lock: { set: sub === 'alex' } } } : { status: 401, body: {} };
};

const RIGHT: Answer = { status: 204 };
const wrong = (triesLeft: number): Answer => ({ status: 403, body: { error: 'wrong_code', values: { triesLeft }, detail: 'x' } });

interface Checked {
  code: string;
  device: string;
  bearer: string;
}

/** A TV with Alex, who has a code, and Anna; the check answers `answers` in
 *  turn, then "right". */
async function tv(context: BrowserContext, page: Page, baseURL: string, answers: Answer[] = [], more: Answers = {}) {
  const checked: Checked[] = [];
  const seen: Seen[] = await tvWith(context, page, baseURL, [ALEX, ANNA], {
    '/api/v1/me': ME,
    '/api/v1/me/lock/check': (route) => {
      const sent = route.request().postDataJSON() as { code: string; device: string };
      checked.push({ ...sent, bearer: route.request().headers().authorization ?? '' });
      return answers.shift() ?? RIGHT;
    },
    ...more,
  });
  return { checked, seen };
}

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Enter the code for Alex Urban' });
const dots = (page: Page) => page.locator('[data-code-field]');

/** Types the code with the remote's digit keys. */
async function digits(page: Page, code: string): Promise<void> {
  for (const d of code) await page.keyboard.press(d);
}

/** From 1 to unlock and OK: three down, two right. */
async function unlock(page: Page): Promise<void> {
  await press(page, 'down', 'down', 'down', 'right', 'right');
  await expectFocused(page, 'unlock');
  await press(page, 'ok');
}

async function chooseAlex(page: Page): Promise<void> {
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  await expectFocused(page, '1');
}

test('3.C16: an account with a code asks for it; typed on the pad and checked by the server, it opens on home', async ({ context, page, baseURL }) => {
  const { checked } = await tv(context, page, baseURL!);
  await chooseAlex(page);
  await expect(dialog(page).getByRole('heading', { name: 'enter code' })).toBeVisible();
  await expect(dialog(page).getByText('Code', { exact: true })).toBeVisible();
  await expect(dialog(page).getByText('4 to 8 digits.')).toBeVisible();
  await expect(dialog(page).getByText('Forgot it? Set a new one in chino in a browser, or ask an admin of this server.')).toBeVisible();
  expect(await openSub(page), 'not opened before the code').toBeNull();
  // 1 2 3, then delete takes the 3, then 0: the pad's keys.
  await press(page, 'ok', 'right', 'ok', 'right', 'ok');
  await expect(dots(page)).toHaveText('•••');
  await press(page, 'down', 'down', 'down', 'left', 'left');
  await expectFocused(page, 'delete');
  await press(page, 'ok');
  await expect(dots(page)).toHaveText('••');
  await press(page, 'right');
  await expectFocused(page, '0');
  await press(page, 'ok');
  // unlock takes no code under 4 digits.
  await press(page, 'right');
  await expectFocused(page, 'unlock');
  await press(page, 'ok');
  expect(checked).toEqual([]);
  await digits(page, '7');
  await expect(dots(page)).toHaveText('••••');
  await still(page);
  await expect(page).toHaveScreenshot('code-typed.png');
  await press(page, 'ok');
  await expect(dialog(page)).toHaveCount(0);
  await opensAs(page, 'Alex Urban');
  expect(await openSub(page)).toBe('alex');
  expect(checked).toEqual([{ code: '1207', device: expect.stringMatching(/^[0-9a-f]{32}$/), bearer: 'Bearer token-alex' }]);
  expect(await page.evaluate(() => Object.values(localStorage).filter((v) => v.includes('1207')))).toEqual([]);
});

test('3.C16: a wrong code empties the field and says the tries left; the installation id stays the same', async ({ context, page, baseURL }) => {
  const { checked } = await tv(context, page, baseURL!, [wrong(4), wrong(1)]);
  await chooseAlex(page);
  await digits(page, '1111');
  await unlock(page);
  await expect(dialog(page).getByText("That isn't the code. 4 tries left.")).toBeVisible();
  await expect(dots(page)).toHaveText('');
  await still(page);
  await expect(page).toHaveScreenshot('code-wrong.png');
  await digits(page, '22222222');
  // No ninth digit.
  await digits(page, '3');
  await expect(dots(page)).toHaveText('••••••••');
  await expectFocused(page, 'unlock');
  await press(page, 'ok');
  await expect(dialog(page).getByText("That isn't the code. 1 try left.")).toBeVisible();
  expect(checked.map((c) => c.code)).toEqual(['1111', '22222222']);
  expect(checked[1].device).toBe(checked[0].device);
});

test('3.C16: after too many wrong codes the field and unlock go for the time the server says, counted down', async ({ context, page, baseURL }) => {
  await page.clock.install();
  await tv(context, page, baseURL!, [{ status: 429, body: { error: 'locked', values: { retryAfterSeconds: 125 }, detail: 'x' }, headers: { 'Retry-After': '125' } }]);
  await chooseAlex(page);
  await digits(page, '1111');
  // The page's clock stands from here: it moves only as the test runs it.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await unlock(page);
  await expect(dialog(page).getByText('Too many wrong codes. Try again in 3 minutes.')).toBeVisible();
  await expect(dots(page)).toHaveCount(0);
  await expect(dialog(page).getByRole('button', { name: 'unlock' })).toHaveCount(0);
  await expectFocused(page, 'close');
  // No `still` here: it waits for a frame, which the standing clock holds back.
  await expect(page).toHaveScreenshot('code-locked.png');
  await page.clock.runFor(65_000);
  await expect(dialog(page).getByText('Too many wrong codes. Try again in 1 minute.')).toBeVisible();
  await page.clock.runFor(1_000);
  await expect(dialog(page).getByText('Too many wrong codes. Try again in less than a minute.')).toBeVisible();
  await page.clock.runFor(60_000);
  await expect(dots(page)).toHaveCount(1);
  await expectFocused(page, '1');
  await expect(dialog(page).getByRole('button', { name: 'cancel' })).toBeVisible();
});

test('3.C16: a server that does not answer the check is said, and try again sends the code still in the field', async ({ context, page, baseURL }) => {
  const { checked } = await tv(context, page, baseURL!, [{ status: 500, body: {} }]);
  await chooseAlex(page);
  await digits(page, '1234');
  await unlock(page);
  await expect(dialog(page).getByText("The server checks this code, and it can't be reached.")).toBeVisible();
  await expect(dots(page)).toHaveText('••••');
  await expectFocused(page, 'try again');
  await still(page);
  await expect(page).toHaveScreenshot('code-unreachable.png');
  await press(page, 'ok');
  await expect(dialog(page)).toHaveCount(0);
  expect(checked.map((c) => c.code)).toEqual(['1234', '1234']);
  expect(await openSub(page)).toBe('alex');
});

test('3.C16: a busy server is sent the code once more', async ({ context, page, baseURL }) => {
  const { checked } = await tv(context, page, baseURL!, [{ status: 503, headers: { 'Retry-After': '1' } }]);
  await chooseAlex(page);
  await digits(page, '1234');
  await unlock(page);
  await expect(dialog(page)).toHaveCount(0);
  expect(checked.map((c) => c.code)).toEqual(['1234', '1234']);
});

for (const way of ['cancel', 'RETURN'] as const) {
  test(`3.C16: ${way} closes the question, back on who's watching with nobody open`, async ({ context, page, baseURL }) => {
    await standInExit(page);
    const { checked } = await tv(context, page, baseURL!);
    await chooseAlex(page);
    if (way === 'cancel') {
      await press(page, 'down', 'down', 'down', 'down');
      await expectFocused(page, 'cancel');
      await press(page, 'ok');
    } else await back(page);
    await expect(dialog(page)).toHaveCount(0);
    await expectFocused(page, 'Alex Urban');
    expect(await openSub(page)).toBeNull();
    expect(checked).toEqual([]);
    await leftTimes(page, 0);
  });
}

test('3.C16: an account without a code opens at once', async ({ context, page, baseURL }) => {
  const { checked } = await tv(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right', 'ok');
  await opensAs(page, 'Anna');
  expect(await openSub(page)).toBe('anna');
  expect(checked).toEqual([]);
});

test('3.C16: without the server an account with a code is dimmed, needs the server, and cannot be chosen', async ({ context, page, baseURL }) => {
  await tv(context, page, baseURL!, [], { '/api/v1/me': { status: 503, body: { error: 'down' } } });
  await page.addInitScript((key) => {
    if (sessionStorage.getItem('test:locks')) return;
    sessionStorage.setItem('test:locks', '1');
    const kept = JSON.parse(localStorage.getItem(key) as string);
    kept.accounts[0].lockSet = true;
    kept.accounts[1].lockSet = false;
    localStorage.setItem(key, JSON.stringify(kept));
  }, ACCOUNTS_KEY);
  await page.goto('/');
  const alex = page.getByRole('button', { name: 'Alex Urban' });
  await expect(alex.getByText('needs the server')).toBeVisible();
  await expect(alex).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('button', { name: 'Anna' }).getByText('needs the server')).toHaveCount(0);
  await expectFocused(page, 'Alex Urban');
  await still(page);
  await expect(page).toHaveScreenshot('who-needs-the-server.png');
  await press(page, 'ok');
  await page.waitForTimeout(300);
  await expect(whoHeading(page)).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  expect(await openSub(page)).toBeNull();
  // Its last answer said no code: it opens as with the server.
  await press(page, 'right', 'ok');
  await expect(whoHeading(page)).toHaveCount(0);
  expect(await openSub(page)).toBe('anna');
});

/** The app goes to the back, `ms` pass, it comes to the front. */
async function away(page: Page, ms: number): Promise<void> {
  const to = (state: 'hidden' | 'visible') =>
    page.evaluate((s) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
      document.dispatchEvent(new Event('visibilitychange'));
    }, state);
  await to('hidden');
  await page.clock.runFor(ms);
  await to('visible');
}

test("3.C16: back after 15 minutes or more, who's watching asks again, with nobody open", async ({ context, page, baseURL }) => {
  await page.clock.install();
  await standInExit(page);
  await tv(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right', 'ok');
  await opensAs(page, 'Anna');
  await away(page, 14 * 60_000);
  await expect(whoHeading(page)).toHaveCount(0);
  await away(page, 15 * 60_000);
  await expect(whoHeading(page)).toBeVisible();
  await expectFocused(page, 'Anna');
  expect(await openSub(page)).toBeNull();
  await back(page);
  await leftTimes(page, 1);
});

test("3.C16: with no code on the TV's accounts, coming back changes nothing", async ({ context, page, baseURL }) => {
  await page.clock.install();
  await tv(context, page, baseURL!, [], {
    '/api/v1/me': (route) => {
      const sub = WHO[route.request().headers().authorization ?? ''];
      return { body: { sub, lock: { set: false } } };
    },
  });
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right', 'ok');
  await opensAs(page, 'Anna');
  await away(page, 20 * 60_000);
  await expect(whoHeading(page)).toHaveCount(0);
  expect(await openSub(page)).toBe('anna');
});

test("3.C16: back after 15 minutes during a film, who's watching takes over and the last position goes with the account that played", async ({ context, page, baseURL }) => {
  await installAvplay(page);
  await page.clock.install();
  const film = SCREENS.find((s) => s.name === 'a film')!;
  const item = '/api/v1/items/demo-sintel';
  const posted: string[] = [];
  await tv(context, page, baseURL!, [], {
    ...film.answers,
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    [`${item}/progress`]: (route) => {
      if (route.request().method() === 'POST') posted.push(route.request().headers().authorization ?? '');
      return { body: { position_sec: 100 } };
    },
    [`${item}/play/info`]: {
      body: { duration_ms: 888000, mode: 'packaged', default_quality: 'auto', qualities: [{ name: 'auto', label: 'Auto' }], audio_tracks: [], subtitle_tracks: [] },
    },
  });
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right', 'ok');
  await opensAs(page, 'Anna');
  // Home has drawn and taken the focus: it hears the next step.
  await expectFocused(page, 'Play');
  await openInApp(page, '/detail/demo-sintel');
  await expectFocused(page, /^Resume/);
  await openInApp(page, '/player/demo-sintel');
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBeGreaterThan(0);
  await page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(600_000);
  });
  await expectFocused(page, 'Pause');
  await away(page, 15 * 60_000);
  await expect(whoHeading(page)).toBeVisible();
  expect(await openSub(page)).toBeNull();
  await expect.poll(() => posted.length).toBeGreaterThan(0);
  expect([...new Set(posted)]).toEqual(['Bearer token-anna']);
});

test("3.C16: settings' Switch account asks for the code too; cancel is back on the list, the right code opens home", async ({ context, page, baseURL }) => {
  await tv(context, page, baseURL!);
  await page.goto('/');
  await expectFocused(page, 'Alex Urban');
  await press(page, 'right', 'ok');
  await opensAs(page, 'Anna');
  await openSwitchAccount(page);
  // Alex's row: the one that is not current.
  await expectFocused(page, /^Alex Urban/);
  await press(page, 'ok');
  await expect(dialog(page)).toBeVisible();
  await expectFocused(page, '1');
  await back(page);
  await expect(dialog(page)).toHaveCount(0);
  await expectFocused(page, /^Alex Urban/);
  expect(await openSub(page)).toBe('anna');
  await press(page, 'ok');
  await expectFocused(page, '1');
  await digits(page, '1234');
  await unlock(page);
  await expect(page).toHaveURL(/\/$/);
  await opensAs(page, 'Alex Urban');
  expect(await openSub(page)).toBe('alex');
});

/** Settings by the rail, down to Switch account, OK. */
async function openSwitchAccount(page: Page): Promise<void> {
  await openInApp(page, '/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await downTo(page, 'Switch account');
  await press(page, 'ok');
  await expect(page.getByText('Switch account', { exact: true }).nth(1)).toBeVisible();
}
