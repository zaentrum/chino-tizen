// A TV with several accounts, for the screen tests of who's watching: invented
// people, what the TV keeps of them, and the TV's own "leave the app".
import { expect, type BrowserContext, type Page, type Route } from '@playwright/test';
import { serve, type Answers, type Seen, type TestAccount } from './fakeServer';
import { still } from './remote';

export const ALEX: TestAccount = { sub: 'alex', name: 'Alex Urban', accessToken: 'token-alex', refreshToken: 'refresh-alex' };
export const ANNA: TestAccount = { sub: 'anna', name: 'Anna', accessToken: 'token-anna', refreshToken: 'refresh-anna' };
export const SAM: TestAccount = { sub: 'sam', name: 'Sam Keller', accessToken: 'token-sam', refreshToken: 'refresh-sam' };

export const ACCOUNTS_KEY = 'chino.auth.accounts.v1';

export interface Kept {
  activeSub: string | null;
  accounts: { sub: string; name: string; accessToken: string; lockSet?: boolean }[];
}

export const kept = (page: Page): Promise<Kept> =>
  page.evaluate((key) => JSON.parse(localStorage.getItem(key) as string) as Kept, ACCOUNTS_KEY);

export const openSub = async (page: Page): Promise<string | null> => (await kept(page)).activeSub;

export const heldSubs = async (page: Page): Promise<string[]> => (await kept(page)).accounts.map((a) => a.sub);

/** `/me` as a server answers it for an account without a code: whose sign-in
 *  asks. A test's own answer goes over it. */
export const meAnswer = (route: Route) => {
  const sub = /^Bearer token-([a-z]+)/.exec(route.request().headers().authorization ?? '')?.[1];
  return sub ? { body: { sub, lock: { set: false } } } : { status: 401, body: {} };
};

/** A TV that holds `accounts`, the first of them open and used last: what
 *  the app starts from. */
export async function tvWith(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  accounts: TestAccount[],
  answers: Answers = {},
): Promise<Seen[]> {
  const seen = await serve(context, page, baseURL, { '/api/v1/me': meAnswer, ...answers }, accounts);
  await page.addInitScript(
    ({ key, first }) => {
      if (sessionStorage.getItem('test:accounts')) return;
      sessionStorage.setItem('test:accounts', '1');
      const kept = JSON.parse(localStorage.getItem(key) as string);
      // Without the account every test's TV starts with.
      kept.accounts = kept.accounts.slice(1);
      kept.activeSub = first;
      localStorage.setItem(key, JSON.stringify(kept));
    },
    { key: ACCOUNTS_KEY, first: accounts[0].sub },
  );
  return seen;
}

/** The TV's leaving the app, counted in the page. */
export async function standInExit(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __exits: number; tizen: unknown };
    w.__exits = 0;
    w.tizen = {
      application: {
        getCurrentApplication: () => ({
          exit: () => {
            w.__exits += 1;
          },
        }),
      },
    };
  });
}

const exits = (page: Page): Promise<number> => page.evaluate(() => (window as unknown as { __exits: number }).__exits);

/** The app asked to leave `times` times. */
export async function leftTimes(page: Page, times: number): Promise<void> {
  await still(page);
  await expect.poll(() => exits(page)).toBe(times);
}

export const whoHeading = (page: Page) => page.getByRole('heading', { name: "who's watching?" });

/** The account `name` has opened: who's watching is gone, and the top bar has
 *  its avatar. (Who's watching's own tile carries the name and an avatar too,
 *  so the avatar alone says nothing while an account is still being opened.) */
export async function opensAs(page: Page, name: string): Promise<void> {
  await expect(whoHeading(page)).toHaveCount(0);
  await expect(page.locator(`[aria-label="${name}"] [data-avatar]`)).toBeVisible();
}
