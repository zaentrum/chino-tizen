// The account's choice of home's rows (16.C28, 4.C26), wired to the server
// (GET and PATCH /api/v1/me/settings), the active account and localStorage.
// See @/lib/homeRows for what it does.
import { useEffect, useState } from 'react';
import { api } from '@/api/instance';
import { authStore } from '@/auth/session';
import { serverFeatures } from '@/state/contributions';
import { HomeRowsChoice, type HomeRowsState } from '@/lib/homeRows';
import { causeOf } from '@/lib/watchlistStates';

const KEY = 'chino.homeRowsHidden.';

// The row of the last change sent and why it wasn't saved (16.8), for the
// banner under that row.
let row: string | null = null;
let cause: string | null = null;
export const homeRowsFailure = (): { row: string | null; cause: string | null } => ({ row, cause });

export const homeRows = new HomeRowsChoice({
  account: () => authStore.getActiveAccount()?.sub ?? null,
  server: {
    read: () => api.mySettings(),
    write: (patch) => {
      row = patch.home_rows_hidden.add[0] ?? patch.home_rows_hidden.remove[0] ?? null;
      // An answer without the choice is one that couldn't be read.
      cause = causeOf(new SyntaxError()).sentence;
      return api.patchMySettings(patch).catch((error: unknown) => {
        cause = causeOf(error).sentence;
        throw error;
      });
    },
  },
  features: { offered: () => serverFeatures.homeRows(), learn: () => serverFeatures.learn() },
  device: {
    get(sub) {
      try {
        const raw = window.localStorage.getItem(KEY + sub);
        const list: unknown = raw ? JSON.parse(raw) : null;
        return Array.isArray(list) ? list.filter((id): id is string => typeof id === 'string') : null;
      } catch {
        return null;
      }
    },
    set(sub, hidden) {
      try {
        window.localStorage.setItem(KEY + sub, JSON.stringify(hidden));
      } catch {
        /* storage disabled: the choice holds for this session */
      }
    },
    remove(sub) {
      try {
        window.localStorage.removeItem(KEY + sub);
      } catch {
        /* ignore */
      }
    },
  },
});

// A device forgets the choice when the account leaves it: a sign-out, the
// accounts removed at a change of server.
let accounts = authStore.getAccounts().map((a) => a.sub);
authStore.subscribe(() => {
  const now = authStore.getAccounts().map((a) => a.sub);
  for (const sub of accounts) if (now.indexOf(sub) < 0) homeRows.forget(sub);
  accounts = now;
  homeRows.follow();
});

/** The choice, live: the component draws again when it changes. */
export function useHomeRows(): HomeRowsState {
  const [state, setState] = useState<HomeRowsState>(homeRows.get());
  useEffect(() => {
    const sub = () => setState(homeRows.get());
    const off = homeRows.subscribe(sub);
    sub();
    return off;
  }, []);
  return state;
}

// Another device's change reaches this one when the app comes back to the
// front (16.4.8), as when settings or home open.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') void homeRows.read();
  });
}
