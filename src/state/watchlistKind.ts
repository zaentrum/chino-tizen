// The account's Separate movies and shows (16.C25), wired to the server
// (GET and PATCH /api/v1/me/settings), the active account and localStorage.
// See @/lib/watchlistKind for what it does.
import { useEffect, useState } from 'react';
import { api } from '@/api/instance';
import { authStore } from '@/auth/session';
import { serverFeatures } from '@/state/contributions';
import { WatchlistKindChoice, type WatchlistKindState } from '@/lib/watchlistKind';
import { causeOf } from '@/lib/watchlistStates';

const KEY = 'chino.watchlistByKind.';

// Why the last change wasn't saved (16.8), for settings' banner.
let cause: string | null = null;
export const watchlistKindCause = (): string | null => cause;

export const watchlistKind = new WatchlistKindChoice({
  account: () => authStore.getActiveAccount()?.sub ?? null,
  server: {
    read: () => api.mySettings(),
    write: (patch) => {
      // An answer without the choice is one that couldn't be read.
      cause = causeOf(new SyntaxError()).sentence;
      return api.patchMySettings(patch).catch((error: unknown) => {
        cause = causeOf(error).sentence;
        throw error;
      });
    },
  },
  features: { offered: () => serverFeatures.watchlistKinds(), learn: () => serverFeatures.learn() },
  device: {
    get(sub) {
      try {
        const raw = window.localStorage.getItem(KEY + sub);
        return raw === 'true' ? true : raw === 'false' ? false : null;
      } catch {
        return null;
      }
    },
    set(sub, on) {
      try {
        window.localStorage.setItem(KEY + sub, String(on));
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
  for (const sub of accounts) if (now.indexOf(sub) < 0) watchlistKind.forget(sub);
  accounts = now;
  watchlistKind.follow();
});

/** The choice, live: the component draws again when it changes. */
export function useWatchlistKind(): WatchlistKindState {
  const [state, setState] = useState<WatchlistKindState>(watchlistKind.get());
  useEffect(() => {
    const sub = () => setState(watchlistKind.get());
    const off = watchlistKind.subscribe(sub);
    sub();
    return off;
  }, []);
  return state;
}
