// The server a screen test runs the app against, in the page itself: every
// request to chino-api and portal-api under the served origin's /api is
// answered here, from what a test sets, and every request anywhere else is
// refused, so nothing leaves the test. The app starts as a TV that has a
// server and one account signed in: both are put in localStorage before the
// app's first script runs.
import type { BrowserContext, Page, Route } from '@playwright/test';

/** An answer: a status and a JSON body (or none), or the bytes of a file
 *  with their type. */
export interface Answer {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
  raw?: Buffer;
  contentType?: string;
  /** Instead of an answer from here: the request goes to the server at this
   *  address, under the same path - one that keeps its answer open
   *  (deviceServer.ts). The app sees no other address. */
  forward?: string;
}

/** What the fake server answers: by the request's path under /api, with its
 *  query; a key that ends in "/**" answers every path under it. A function
 *  sees the request and answers it - when it likes - or gives undefined for a
 *  404. */
export type Answers = Record<string, Answer | ((route: Route) => Answer | undefined | Promise<Answer | undefined>)>;

/** An account on the TV. */
export interface TestAccount {
  sub: string;
  name: string;
  accessToken: string;
  refreshToken?: string;
}

/** The account signed in on the TV. */
export const ACCOUNT: TestAccount = { sub: 'viewer', name: 'Viewer', accessToken: 'token-viewer', refreshToken: 'refresh-viewer' };

/** What a server with nothing in it answers: an empty library, no notices. */
export const EMPTY: Answers = {
  '/api/healthz': { body: { status: 'ok' } },
  '/api/config': { body: { features: {} } },
  '/api/v1/items': { body: { items: [] } },
  '/api/v1/genres': { body: { genres: [] } },
  '/api/v1/me/continue-watching': { body: { items: [] } },
  '/api/v1/me/watchlists': { body: { lists: [] } },
  '/api/v1/notices': { body: { available: true, notices: [], unread: 0 } },
};

/** Every request the fake server saw, in order: its method, its path with
 *  its query, and its headers. */
export interface Seen {
  method: string;
  path: string;
  headers: Record<string, string>;
}

/**
 * Starts the app's page on a TV with a server and one account, answering
 * [answers] over [EMPTY]; `others` are on the TV too, not active. Returns the
 * requests seen, newest last.
 */
export async function serve(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  answers: Answers = {},
  others: TestAccount[] = [],
): Promise<Seen[]> {
  const seen: Seen[] = [];
  const all: Answers = { ...EMPTY, ...answers };
  const origin = new URL(baseURL).origin;

  // Nothing leaves the test: fonts, pictures elsewhere, anything.
  await context.route((url) => url.origin !== origin, (route) => route.abort('blockedbyclient'));

  await page.route(`${origin}/api/**`, async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname + url.search;
    seen.push({ method: route.request().method(), path, headers: route.request().headers() });
    const under = Object.keys(all).find((key) => key.endsWith('/**') && url.pathname.startsWith(key.slice(0, -2)));
    const found = all[path] ?? all[url.pathname] ?? (under ? all[under] : undefined);
    const answer = typeof found === 'function' ? await found(route) : found;
    if (answer?.forward) {
      // A page that went meanwhile sends nothing.
      await route.continue({ url: answer.forward + path }).catch(() => undefined);
      return;
    }
    if (!answer) {
      await route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not_found"}' });
      return;
    }
    await route
      .fulfill({
        status: answer.status ?? 200,
        contentType: answer.contentType ?? 'application/json',
        headers: answer.headers,
        body: answer.raw ?? (answer.body === undefined ? '' : JSON.stringify(answer.body)),
      })
      // A page that went meanwhile takes no answer.
      .catch(() => undefined);
  });

  await page.addInitScript(
    ({ apiBase, accounts }) => {
      if (sessionStorage.getItem('test:seeded')) return;
      sessionStorage.setItem('test:seeded', '1');
      localStorage.clear();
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
      localStorage.setItem(
        'chino.auth.accounts.v1',
        JSON.stringify({
          accounts: accounts.map((a) => ({ ...a, expiresAt: Date.now() + 365 * 24 * 3600 * 1000 })),
          activeSub: accounts[0].sub,
        }),
      );
    },
    { apiBase: `${origin}/api`, accounts: [ACCOUNT, ...others] },
  );
  return seen;
}
