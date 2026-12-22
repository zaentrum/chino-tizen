// What the server's addons add to the app, wired to the TV (docs/chino,
// addons in the apps, 19.8, change 19.C17): the list's store
// (@/lib/contributions) for the connected server and the account active,
// what the server offers (@/lib/serverFeatures), and the calls of
// portal-api's contribution routes (@/lib/contributionCalls), each with the
// bearer of the account it is asked for.
//
// The list is read once somebody is active, when the app is shown again,
// and every five minutes while it is shown (useContributionsReading, mounted
// with the signed-in app). An account that leaves the TV - removed on who's
// watching, signed out, cleared by Change server - takes its list along; one
// chosen instead of another drops the other's.

import { useEffect, useSyncExternalStore } from 'react';
import { authStore } from '@/auth/session';
import {
  CONTRIBUTIONS_POLL_MS,
  ContributionsStore,
  keptListsIn,
  type Contribution,
  type ContributionsView,
} from '@/lib/contributions';
import { contributionCalls } from '@/lib/contributionCalls';
import { readContent, type ContentRead } from '@/lib/contributionContent';
import { acceptLanguage } from '@/lib/people';
import { boundedFetch, RequestNotAcceptedError } from '@/lib/requests';
import { ServerFeatures } from '@/lib/serverFeatures';

/** The TV's languages, most wanted first, as an Accept-Language. */
function languages(): string {
  if (typeof navigator === 'undefined') return '';
  const list = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
  return acceptLanguage(list.filter((l): l is string => typeof l === 'string'));
}

/** What the connected server offers, asked once a session. */
export const serverFeatures = new ServerFeatures(
  () => authStore.getApiBase(),
  async (apiBase) => {
    const res = await boundedFetch(`${apiBase.replace(/\/+$/, '')}/config`, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`chino-api ${res.status}`);
    return res.json();
  },
);

/** The calls of portal-api's contribution routes on the connected server. */
export const calls = contributionCalls({
  apiBase: () => authStore.getApiBase(),
  bearers: {
    bearer: (account) => authStore.tokenOf(account),
    // A renewal the sign-in service doesn't accept leaves the 401 as the
    // answer, a request not accepted, and not an addon out of reach.
    renew: (account) =>
      authStore.renew(account).catch((error: unknown) => {
        if (error instanceof RequestNotAcceptedError) return null;
        throw error;
      }),
  },
  languages,
});

/** localStorage, reached at each use: a TV that gives none keeps nothing,
 *  and the store holds every call in a try. */
const local = {
  getItem: (key: string) => window.localStorage.getItem(key),
  setItem: (key: string, value: string) => window.localStorage.setItem(key, value),
  removeItem: (key: string) => window.localStorage.removeItem(key),
};

/** The account active now; null for none. */
function activeAccount(): string | null {
  return authStore.getActiveAccount()?.sub ?? null;
}

export const contributionsStore = new ContributionsStore({
  offered: () => serverFeatures.extensions(),
  learnOffered: () => serverFeatures.learn(),
  subject: () => {
    const server = authStore.getApiBase();
    const account = activeAccount();
    return server && account ? { server, account } : null;
  },
  fetch: (account, tag) => calls.list(account, tag),
  kept: keptListsIn(local),
});

// The accounts on the TV, to see which left.
let accountsHere = new Set(authStore.getAccounts().map((a) => a.sub));
authStore.subscribe(() => {
  const now = new Set(authStore.getAccounts().map((a) => a.sub));
  accountsHere.forEach((sub) => {
    if (!now.has(sub)) contributionsStore.forget(sub);
  });
  accountsHere = now;
  contributionsStore.accountChanged();
});

/** The list for the account active, live. */
export function useContributions(): ContributionsView {
  return useSyncExternalStore(
    (listener) => contributionsStore.subscribe(listener),
    () => contributionsStore.view(),
  );
}

/**
 * Keeps the list of the account `sub` on the server `server` current: reads
 * it now, every five minutes while the app is shown, and when it is shown
 * again. Mounted with the signed-in app.
 */
export function useContributionsReading(sub: string | null, server: string | null): void {
  useEffect(() => {
    contributionsStore.accountChanged();
    if (!sub || !server) return;
    void contributionsStore.read();
    const shown = (): boolean => document.visibilityState !== 'hidden';
    const timer = window.setInterval(() => {
      if (shown()) void contributionsStore.read();
    }, CONTRIBUTIONS_POLL_MS);
    const onShow = (): void => {
      if (shown()) void contributionsStore.read();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [sub, server]);
}

/** The account a place asks for, now. */
export const placeAccount = activeAccount;

/** A read of `c`'s content with `values`, for `account` and with its bearer,
 *  where it is still the one active: null where it isn't, and nothing is
 *  asked. */
export function readFor(
  c: Pick<Contribution, 'addon' | 'key' | 'template'>,
  values: Readonly<Record<string, string>>,
): (account: string) => Promise<ContentRead | null> {
  return (account) =>
    readContent(
      () => activeAccount() === account,
      (path) => calls.content(path, account),
      c,
      values,
    );
}
