// Persistent store for the resolved server connection. The Add-Server flow
// (@/auth/bootstrap.bootstrapServer) produces a ServerConfig once the user
// types a URL and we've discovered the OIDC endpoints; we stash it here so the
// next cold boot skips straight to the auth gate / library instead of the
// Add-Server screen. Mirrors chino-androidtv's ServerConfigStore (the
// EncryptedSharedPreferences-backed `current()/save()/clear()` trio), but on
// Tizen the only durable surface is localStorage.
import type { ServerConfig } from '@/auth/bootstrap';

const KEY = 'chino.serverConfig';

/**
 * Read the saved ServerConfig, or null when none is stored / the blob is
 * unparseable. A corrupt entry is treated as "not configured" (and left in
 * place rather than thrown) so a malformed value can't wedge the boot gate.
 */
function get(): ServerConfig | null {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ServerConfig>;
    // Minimal structural guard: a config is only usable if it can actually
    // drive an API call + a device-flow sign-in. Anything missing one of the
    // four load-bearing endpoints is as good as not configured.
    if (
      typeof parsed.apiBase === 'string' &&
      typeof parsed.issuer === 'string' &&
      typeof parsed.clientId === 'string' &&
      typeof parsed.deviceAuthEndpoint === 'string' &&
      typeof parsed.tokenEndpoint === 'string'
    ) {
      return parsed as ServerConfig;
    }
    return null;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();

/** Tells `fn` each time a server is saved or forgotten. */
function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function changed(): void {
  listeners.forEach((fn) => fn());
}

/** Persist a freshly-bootstrapped ServerConfig. */
function set(cfg: ServerConfig): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cfg));
  } catch {
    /* storage disabled / quota — boot still works, just won't be remembered */
  }
  changed();
}

/** Forget the configured server (Settings → Change server wipes this, then the
 *  shell falls back to the Add-Server screen on the next boot). */
function clear(): void {
  // A server saved before the TV kept a list is its first entry.
  const saved = get();
  if (saved && recents().length === 0) addRecent(saved.apiBase.replace(/\/api$/, ''));
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  changed();
}

// The servers this TV was connected to before (change 3.C5): their addresses,
// newest first, five at most. Kept apart from the server's own entry, so that
// forgetting the server keeps them. An address is private: none is logged.
const RECENT_KEY = 'chino.recentServers';
const RECENT_MAX = 5;

/** What is kept; nothing where the storage can't be read or holds no list. */
function recents(): string[] {
  try {
    const list: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]');
    if (!Array.isArray(list)) return [];
    return list
      .filter((a, i): a is string => typeof a === 'string' && a !== '' && list.indexOf(a) === i)
      .slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

/** Puts `address` (as @/auth/bootstrap normalizes it) at the top. */
function addRecent(address: string): void {
  try {
    const list = [address, ...recents().filter((a) => a !== address)].slice(0, RECENT_MAX);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch {
    /* storage disabled / quota — the server is just not remembered */
  }
}

export const serverConfigStore = { get, set, clear, subscribe, recents, addRecent };
