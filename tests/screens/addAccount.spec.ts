// Add account, from settings' Switch account: the sign-in code for the server
// connected, with the account that is open left open until another is signed
// in. It has no change server (docs/chino, start, 3.4.3): cancel, or RETURN,
// goes back to settings with nothing changed.
import { mkdirSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { ACCOUNT, serve, type Answers } from '../fixtures/fakeServer';
import { back, expectFocused, focused, press, still } from '../fixtures/remote';

// Where the pictures of the screens are saved, when asked for.
const PICTURES = process.env.PICTURES_DIR;

const ACCOUNTS = 'chino.auth.accounts.v1';

interface Stored {
  activeSub: string;
  accounts: { sub: string; accessToken: string; name: string }[];
}

const stored = (page: Page): Promise<Stored> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) as string) as Stored, ACCOUNTS);

const tokens = async (page: Page): Promise<[string, string][]> =>
  (await stored(page)).accounts.map((a) => [a.sub, a.accessToken]);

/** A token in the shape of the sign-in service's, naming `sub`, with what
 *  else it claims of the person. */
const idToken = (sub: string, claims: object): string =>
  `x.${Buffer.from(JSON.stringify({ sub, ...claims })).toString('base64url')}.y`;

/** What the TV does at the sign-in service: how often it asked whether the
 *  code was entered, and the answer once it is. */
interface SignIn {
  polls: number;
  /** The person enters the code: the next poll gives this account's tokens. */
  enter(sub: string, claims?: object): void;
}

/** Settings of a TV with one account, whose sign-in service gives a code. */
async function settings(context: BrowserContext, page: Page, baseURL: string, answers: Answers = {}): Promise<SignIn> {
  let entered: string | null = null;
  let claimed: object = {};
  const signIn: SignIn = {
    polls: 0,
    enter: (sub, claims = {}) => {
      entered = sub;
      claimed = claims;
    },
  };
  await serve(context, page, baseURL, {
    '/api/issuer/device': {
      body: { device_code: 'device-1', user_code: 'WDJB-MJHT', verification_uri: 'https://auth.example.com/device', expires_in: 600, interval: 1 },
    },
    '/api/issuer/token': () => {
      signIn.polls += 1;
      return entered
        ? { body: { access_token: `new-${entered}`, refresh_token: `refresh-new-${entered}`, expires_in: 3600, id_token: idToken(entered, claimed) } }
        : { status: 400, body: { error: 'authorization_pending' } };
    },
    '/api/issuer/userinfo': (route) => {
      const sub = (route.request().headers().authorization ?? '').replace('Bearer new-', '');
      return { body: { sub, name: sub === ACCOUNT.sub ? ACCOUNT.name : 'Second' } };
    },
    ...answers,
  });
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test:userinfo')) return;
    sessionStorage.setItem('test:userinfo', '1');
    const cfg = JSON.parse(localStorage.getItem('chino.serverConfig') as string);
    cfg.userinfoEndpoint = `${cfg.apiBase}/issuer/userinfo`;
    localStorage.setItem('chino.serverConfig', JSON.stringify(cfg));
  });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  return signIn;
}

/** DOWN to Switch account, OK, DOWN to Add account, OK. */
async function addAccount(page: Page): Promise<void> {
  for (let i = 0; i < 30 && (await focused(page)) !== 'Switch account'; i++) {
    const now = await focused(page);
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, 'Switch account');
  await press(page, 'ok');
  await expectFocused(page, /current/);
  await press(page, 'down');
  await expectFocused(page, 'Add account');
  await press(page, 'ok');
}

const code = (page: Page) => page.locator('[data-code-box]');

test('Add account shows the sign-in code of the server connected, with cancel focused and no change server', async ({ context, page, baseURL }) => {
  await settings(context, page, baseURL!);
  await addAccount(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`sign in to ${new URL(baseURL!).host}`);
  await expect(code(page)).toHaveCount(8);
  await expectFocused(page, 'cancel');
  await expect(page.getByRole('button', { name: 'change server' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'privacy' })).toHaveCount(0);
  expect((await stored(page)).activeSub).toBe(ACCOUNT.sub);
  await still(page);
  if (PICTURES) {
    mkdirSync(PICTURES, { recursive: true });
    await page.screenshot({ path: `${PICTURES}/add-account.png` });
  }
  await expect(page).toHaveScreenshot('add-account.png');
});

for (const way of ['cancel', 'RETURN'] as const) {
  test(`${way} on the sign-in code of Add account goes back to settings with nothing changed and stops asking`, async ({ context, page, baseURL }) => {
    await page.addInitScript(() => {
      (window as unknown as { __exits: number }).__exits = 0;
      (window as unknown as { tizen: unknown }).tizen = {
        application: { getCurrentApplication: () => ({ exit: () => ((window as unknown as { __exits: number }).__exits += 1) }) },
      };
    });
    const signIn = await settings(context, page, baseURL!);
    const before = await tokens(page);
    await addAccount(page);
    await expect(code(page)).toHaveCount(8);
    await expect.poll(() => signIn.polls).toBeGreaterThan(0);
    if (way === 'cancel') await press(page, 'ok');
    else await back(page);
    await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
    await expect(page).toHaveURL(/\/settings$/);
    await expectFocused(page, 'Switch account');
    const asked = signIn.polls;
    // The code entered after the person left signs nobody in.
    signIn.enter('second');
    await page.waitForTimeout(3200);
    expect(signIn.polls).toBe(asked);
    expect(await tokens(page)).toEqual(before);
    expect((await stored(page)).activeSub).toBe(ACCOUNT.sub);
    expect(await page.evaluate(() => (window as unknown as { __exits: number }).__exits)).toBe(0);
  });
}

test('the account signed in through Add account is in the list and active, beside the one before with its own tokens', async ({ context, page, baseURL }) => {
  const signIn = await settings(context, page, baseURL!);
  await addAccount(page);
  await expect(code(page)).toHaveCount(8);
  signIn.enter('second');
  await expect(page).toHaveURL(/\/$/);
  await expect(code(page)).toHaveCount(0);
  expect(await tokens(page)).toEqual([[ACCOUNT.sub, ACCOUNT.accessToken], ['second', 'new-second']]);
  expect((await stored(page)).activeSub).toBe('second');
});

test('the account that is open, signed in once more, is one account with the new tokens', async ({ context, page, baseURL }) => {
  const signIn = await settings(context, page, baseURL!);
  await addAccount(page);
  await expect(code(page)).toHaveCount(8);
  signIn.enter(ACCOUNT.sub);
  await expect(page).toHaveURL(/\/$/);
  expect(await tokens(page)).toEqual([[ACCOUNT.sub, `new-${ACCOUNT.sub}`]]);
});

test('the account that is open, signed in once more while userinfo fails, is still one account', async ({ context, page, baseURL }) => {
  const signIn = await settings(context, page, baseURL!, { '/api/issuer/userinfo': { status: 500, body: {} } });
  await addAccount(page);
  await expect(code(page)).toHaveCount(8);
  signIn.enter(ACCOUNT.sub);
  await expect(page).toHaveURL(/\/$/);
  expect(await tokens(page)).toEqual([[ACCOUNT.sub, `new-${ACCOUNT.sub}`]]);
  expect((await stored(page)).accounts[0]).toMatchObject({ name: ACCOUNT.name });
});

/** A step back that is still to come, as it is until the browser gets to it:
 *  `history.back()` is only counted, and `stepBack` takes the step. */
async function holdSteps(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const back = window.history.back.bind(window.history);
    const w = window as unknown as { __backs: number; __back: () => void };
    w.__backs = 0;
    w.__back = back;
    window.history.back = () => {
      w.__backs += 1;
    };
  });
}

const stepsAsked = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __backs: number }).__backs);
const stepBack = (page: Page): Promise<void> => page.evaluate(() => (window as unknown as { __back: () => void }).__back());

for (const way of ['cancel', 'RETURN'] as const) {
  const leave = (page: Page): Promise<void> => (way === 'cancel' ? press(page, 'ok') : back(page));

  test(`${way} signs nobody in although the account is read before the step back is taken`, async ({ context, page, baseURL }) => {
    await holdSteps(page);
    let asked = false;
    let answer = (): void => undefined;
    const held = new Promise<void>((done) => (answer = done));
    const signIn = await settings(context, page, baseURL!, {
      '/api/issuer/userinfo': async () => {
        asked = true;
        await held;
        return { body: { sub: 'second', name: 'Second' } };
      },
    });
    const before = await tokens(page);
    await addAccount(page);
    await expect(code(page)).toHaveCount(8);
    signIn.enter('second');
    await expect.poll(() => asked).toBe(true);
    await leave(page);
    await expect.poll(() => stepsAsked(page)).toBe(1);
    const read = page.waitForResponse('**/api/issuer/userinfo');
    answer();
    await (await read).finished();
    await page.waitForTimeout(300);
    expect(await tokens(page)).toEqual(before);
    expect((await stored(page)).activeSub).toBe(ACCOUNT.sub);
    await stepBack(page);
    await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  });

  test(`${way} twice before the step back is taken goes back one step`, async ({ context, page, baseURL }) => {
    await holdSteps(page);
    await settings(context, page, baseURL!);
    await addAccount(page);
    await expect(code(page)).toHaveCount(8);
    await leave(page);
    await leave(page);
    expect(await stepsAsked(page)).toBe(1);
    await stepBack(page);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  });
}

for (const [claim, claims, name] of [
  ['name', { name: 'Zoë Prüfer', email: 'zp@example.com' }, 'Zoë Prüfer'],
  ['email', { email: 'jürg@example.com' }, 'jürg'],
] as const) {
  test(`where userinfo fails, a new account is called by the ${claim} its token claims`, async ({ context, page, baseURL }) => {
    const signIn = await settings(context, page, baseURL!, { '/api/issuer/userinfo': { status: 500, body: {} } });
    await addAccount(page);
    await expect(code(page)).toHaveCount(8);
    signIn.enter('second', claims);
    await expect(page).toHaveURL(/\/$/);
    expect((await stored(page)).accounts[1]).toMatchObject({ sub: 'second', name });
  });
}

test('cancel while the account is being read signs nobody in', async ({ context, page, baseURL }) => {
  let asked = false;
  let answer = (): void => undefined;
  const held = new Promise<void>((done) => (answer = done));
  const signIn = await settings(context, page, baseURL!, {
    '/api/issuer/userinfo': async () => {
      asked = true;
      await held;
      return { body: { sub: 'second', name: 'Second' } };
    },
  });
  const before = await tokens(page);
  await addAccount(page);
  await expect(code(page)).toHaveCount(8);
  signIn.enter('second');
  await expect.poll(() => asked).toBe(true);
  await back(page);
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  answer();
  await page.waitForTimeout(500);
  expect(await tokens(page)).toEqual(before);
  expect((await stored(page)).activeSub).toBe(ACCOUNT.sub);
});
