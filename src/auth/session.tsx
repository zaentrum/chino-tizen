// Multi-account session store + React binding for the neutral self-host TV
// client. Persists a list of [Account] records + the active account `sub` in
// localStorage, and refreshes the active account's access token in the
// background before it expires. Mirrors chino-androidtv data/auth/AccountStore.kt
// + data/auth/TokenManager.kt (web has no keystore-backed encrypted prefs, so
// we use plain localStorage — the same trust model as chino-web's oidc-client-ts
// user store).

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { refreshTokens } from './deviceFlow';
import type { Account, ServerConfig, Tokens } from './types';
import { Renewals } from '@/lib/renewal';
import { RequestNotAcceptedError, ServerUnreachableError } from '@/lib/requests';
import { appNetwork, signInBack } from '@/state/network';
import { atStart, closed, ended, opened, withAccount, withLock, withoutAccount, type AccountsState } from '@/lib/accounts';

// localStorage keys. The server config is written by @/state's
// serverConfigStore; the session reads it (token endpoint + client id) to
// drive refresh. SERVER_CONFIG_KEY MUST match @/state/serverConfig.ts's KEY
// ('chino.serverConfig') so both modules see the same connected server.
const ACCOUNTS_KEY = 'chino.auth.accounts.v1';
const SERVER_CONFIG_KEY = 'chino.serverConfig';

// Refresh once we're within 60s of expiry. Mirrors TokenManager.REFRESH_SLACK_MS.
const REFRESH_SLACK_MS = 60_000;

type AccountsBlob = AccountsState;

function readBlob(): AccountsBlob {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    if (!raw) return { accounts: [], activeSub: null };
    const parsed = JSON.parse(raw) as Partial<AccountsBlob>;
    return {
      accounts: Array.isArray(parsed.accounts) ? parsed.accounts : [],
      activeSub: parsed.activeSub ?? null,
    };
  } catch {
    return { accounts: [], activeSub: null };
  }
}

function writeBlob(blob: AccountsBlob): void {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(blob));
  } catch {
    /* storage full / disabled — in-memory state still drives the session */
  }
}

/** Reads the persisted server config (written by @/state.serverConfigStore).
 *  Returns null before any server has been connected. */
function readServerConfig(): ServerConfig | null {
  try {
    const raw = localStorage.getItem(SERVER_CONFIG_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as ServerConfig;
  } catch {
    return null;
  }
}

type Listener = () => void;

/** An account's sign-in as a request needs it: its access token, 'refused'
 *  where only a new sign-in brings one (the sign-in service has ended it, or
 *  the TV has nothing to renew it with), or null where there is none to send
 *  just now. */
export type SignIn = { token: string } | 'refused' | null;

/**
 * The session singleton. Holds the account list + active sub in memory
 * (seeded from localStorage), notifies subscribers on every mutation, and
 * exposes the synchronous getters the API client + image/video URLs need:
 * getToken() / getApiBase(). Token refresh is single-flight per account.
 */
class AuthStore {
  private blob: AccountsBlob = readBlob();
  private listeners = new Set<Listener>();
  // The renewals under way and those tried again (@/lib/renewal): one at a time
  // for an account, so a burst of API calls awaits one.
  private renewals = new Renewals<Tokens>({
    held: (sub) => (readServerConfig() ? this.blob.accounts.find((a) => a.sub === sub) : undefined),
    send: (refreshToken) => {
      const cfg = readServerConfig()!; // held() answers nothing without it
      return refreshTokens({ tokenEndpoint: cfg.tokenEndpoint, clientId: cfg.clientId }, refreshToken);
    },
    keep: (sub, tokens) => this.updateTokensFor(sub, tokens)?.accessToken ?? null,
    back: () => signInBack(),
    ended: (sub) => this.end(sub),
  });

  // --- subscription -------------------------------------------------------
  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  // --- snapshots (used by useSyncExternalStore-style consumers) -----------
  getAccounts(): Account[] {
    return this.blob.accounts;
  }

  getActiveAccount(): Account | null {
    return this.blob.accounts.find((a) => a.sub === this.blob.activeSub) ?? null;
  }

  // --- synchronous getters for the API client / media URLs ----------------
  /** Bearer token for the active account, or null. Does NOT block on refresh —
   *  the background timer keeps it fresh; the API client also re-reads after a
   *  401 via [forceRefresh]. */
  getToken(): string | null {
    return this.getActiveAccount()?.accessToken ?? null;
  }

  /** The connected server's API base ("https://host/api"), or null before a
   *  server has been added. Read from the persisted ServerConfig. */
  getApiBase(): string | null {
    return readServerConfig()?.apiBase ?? null;
  }

  // --- mutations ----------------------------------------------------------
  /** As the app starts, before it draws: with two accounts or more nobody is
   *  open (@/lib/accounts atStart). */
  start(): void {
    const next = atStart(this.blob, Date.now());
    if (next === this.blob) return;
    this.blob = next;
    this.persistAndEmit();
  }

  /** Append a new account or update tokens of an existing one (matched by
   *  sub). setActive=true makes it the current account after sign-in.
   *  Mirrors AccountStore.addOrUpdate. */
  addOrUpdate(account: Account, setActive = false): void {
    this.blob = withAccount(this.blob, account, setActive, Date.now());
    this.renewals.signedIn(account.sub);
    this.persistAndEmit();
  }

  /** Sets the active account (no-op if unknown): the one place where an
   *  account becomes the open one. Mirrors AccountStore.setActive. */
  setActive(sub: string): void {
    const next = opened(this.blob, sub, Date.now());
    if (next === this.blob) return;
    this.blob = next;
    this.persistAndEmit();
  }

  /** Keeps the server's answer to whether the account has a code. */
  setLock(sub: string, lockSet: boolean): void {
    const next = withLock(this.blob, sub, lockSet);
    if (next === this.blob) return;
    this.blob = next;
    this.persistAndEmit();
  }

  /** Nobody is open: who's watching asks. */
  close(): void {
    const next = closed(this.blob);
    if (next === this.blob) return;
    this.blob = next;
    this.persistAndEmit();
  }

  /** Removes an account; if it was active, nobody is (@/lib/accounts
   *  withoutAccount). */
  remove(sub: string): void {
    const next = withoutAccount(this.blob, sub);
    if (next === this.blob) return;
    this.blob = next;
    this.persistAndEmit();
  }

  /** Signs out the active account (removes it). The app then shows who's
   *  watching, or sign in where no account is left (@/App). */
  signOut(): void {
    const active = this.blob.activeSub;
    if (active) this.remove(active);
  }

  /** The sign-in of `sub` has ended: closed if it was open. */
  private end(sub: string): void {
    const next = ended(this.blob, sub);
    if (next === this.blob) return;
    this.blob = next;
    this.persistAndEmit();
  }

  /** Replaces just the token fields on the named account; preserves
   *  name/email/sub. Scoped by sub (not "active") so a mid-refresh account
   *  switch can't corrupt the new account's tokens. Mirrors
   *  AccountStore.updateTokensForBlocking. */
  private updateTokensFor(sub: string, tokens: Tokens): Account | null {
    let updated: Account | null = null;
    const accounts = this.blob.accounts.map((a) => {
      if (a.sub !== sub) return a;
      updated = {
        ...a,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token ?? a.refreshToken,
        expiresAt: Date.now() + (tokens.expires_in ?? 0) * 1000,
        // New tokens are a sign-in that holds, after a refusal too: the late
        // answer of a renewal given up at its limit (@/lib/renewal). The
        // account stays closed; who's watching opens it.
        ended: false,
      };
      return updated;
    });
    this.blob = { ...this.blob, accounts };
    this.persistAndEmit();
    return updated;
  }

  private persistAndEmit(): void {
    writeBlob(this.blob);
    this.emit();
  }

  // --- token refresh ------------------------------------------------------
  /**
   * Refreshes the active account's token if it is within REFRESH_SLACK_MS of
   * expiry. Single-flight per account. Returns the (possibly refreshed) access
   * token, or null when there's nothing valid to return. Mirrors
   * TokenManager.validAccessTokenBlocking.
   */
  async ensureFreshToken(): Promise<string | null> {
    const current = this.getActiveAccount();
    if (!current) return null;
    if (Date.now() < current.expiresAt - REFRESH_SLACK_MS) return current.accessToken;
    return (await this.renewals.renew(current.sub)).token;
  }

  /** Forces a refresh of the active account regardless of expiry — a 401's
   *  recovery path, as [renew]. Mirrors TokenManager.forceRefreshBlocking. */
  async forceRefresh(): Promise<string | null> {
    const active = this.blob.activeSub;
    if (!active) return null;
    return this.renew(active);
  }

  /** The access token of the account `sub`, active or not; null where the
   *  TV holds no such account. A call made for one account goes with its
   *  bearer even where another became active meanwhile. */
  tokenOf(sub: string): string | null {
    return this.blob.accounts.find((a) => a.sub === sub)?.accessToken ?? null;
  }

  /** Forces a refresh of the account `sub`, active or not: after a 401, to a
   *  request of chino-api or an addon's call. null where the account left, or
   *  the sign-in service refused it; where it gave no answer this rejects as
   *  a server that can't be reached, and where it didn't accept the request
   *  as that, so a 401 is never the answer then. */
  async renew(sub: string): Promise<string | null> {
    const { token, failed } = await this.renewals.renew(sub);
    if (failed === 'unanswered') throw new ServerUnreachableError();
    if (failed === 'unaccepted') throw new RequestNotAcceptedError();
    return token;
  }

  /** The background timer's renewal, left to the tries of one that waits for
   *  an answer. */
  async renewAhead(): Promise<void> {
    const sub = this.blob.activeSub;
    if (sub && !this.renewals.waiting(sub)) await this.ensureFreshToken();
  }

  /** The network is back: what waits for an answer is asked again at once. */
  networkBack(): void {
    this.renewals.networkBack();
  }

  /** The sign-in of the account `sub`, active or not, renewed where it is
   *  about to run out, or in any case with `renew`. */
  async signInOf(sub: string, renew = false): Promise<SignIn> {
    const account = this.blob.accounts.find((a) => a.sub === sub);
    const token =
      account && !renew && Date.now() < account.expiresAt - REFRESH_SLACK_MS
        ? account.accessToken
        : (await this.renewals.renew(sub)).token;
    if (token) return { token };
    const after = this.blob.accounts.find((a) => a.sub === sub);
    // With nothing to renew it, no later try brings a token: only a new
    // sign-in does.
    return after && (after.ended || !after.refreshToken) ? 'refused' : null;
  }
}

export const authStore = new AuthStore();

// ---------------------------------------------------------------------------
// React binding
// ---------------------------------------------------------------------------

export type AuthStatus = 'loading' | 'unauthed' | 'authed';

interface AuthContextValue {
  status: AuthStatus;
  account: Account | null;
  accounts: Account[];
  signOut(): void;
  switchAccount(sub: string): void;
  signIn(tokens: Tokens): void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Decodes a JWT payload without verifying the signature — used only to derive
 * an account `sub`/name/email when signing in via raw [Tokens] (e.g. the
 * device-flow result before a userinfo round-trip). Never trusted for
 * authorization; the server verifies the token on every request.
 */
function decodeJwt(token: string): Record<string, unknown> | null {
  try {
    const part = token.split('.')[1];
    if (!part) return null;
    // atob gives a character to each byte, and the claims are UTF-8: read as
    // that, or every letter beyond ASCII comes out as two or more.
    const bytes = atob(part.replace(/-/g, '+').replace(/_/g, '/'));
    const utf8 = new Uint8Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) utf8[i] = bytes.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(utf8)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Builds an Account from a token bundle, preferring an explicit id_token's
 *  claims, falling back to the access token, then to a synthetic sub. */
export function accountFromTokens(tokens: Tokens): Account {
  const claims = decodeJwt(tokens.id_token ?? tokens.access_token) ?? {};
  const sub =
    typeof claims.sub === 'string' && claims.sub !== ''
      ? claims.sub
      : `anon-${Date.now()}`;
  const name =
    (typeof claims.name === 'string' && claims.name) ||
    (typeof claims.preferred_username === 'string' && claims.preferred_username) ||
    (typeof claims.email === 'string' && claims.email.split('@')[0]) ||
    'Account';
  const email = typeof claims.email === 'string' ? claims.email : undefined;
  return {
    sub,
    name,
    email,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + (tokens.expires_in ?? 0) * 1000,
  };
}

/**
 * Provider — wraps the app, subscribes to the singleton, runs the background
 * refresh timer. The integrator mounts this near the root; screens read state
 * via [useAuth]. (Standalone consumers can also call the singleton directly.)
 */
export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  // Local mirror of the singleton, bumped on every store emit.
  const [, force] = useState(0);
  useEffect(() => authStore.subscribe(() => force((n) => n + 1)), []);

  // Background refresh: every 30s, top up the active account's token if it is
  // close to expiry. Cheap no-op when nothing's near expiry.
  useEffect(() => {
    const id = window.setInterval(() => {
      void authStore.renewAhead();
    }, 30_000);
    // Eager first pass so a token that expired while the app was closed is
    // refreshed before the first screen's data load.
    void authStore.ensureFreshToken();
    return () => window.clearInterval(id);
  }, []);

  useEffect(
    () =>
      appNetwork().subscribe((connected) => {
        if (connected) authStore.networkBack();
      }),
    [],
  );

  const accounts = authStore.getAccounts();
  const account = authStore.getActiveAccount();
  const status: AuthStatus = account ? 'authed' : 'unauthed';

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      account,
      accounts,
      signOut: () => authStore.signOut(),
      switchAccount: (sub: string) => authStore.setActive(sub),
      signIn: (tokens: Tokens) => authStore.addOrUpdate(accountFromTokens(tokens), true),
    }),
    // account/accounts identities change on every emit (force re-render), so
    // depending on them keeps the memo honest without a manual revision counter.
    [status, account, accounts],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Reads the auth state. Works whether or not an [AuthProvider] is mounted: if
 * there's no provider it falls back to a self-subscribing view of the
 * singleton, so onboarding screens (which the integrator may mount before the
 * provider) still react to sign-in. status is 'authed' once an account exists.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  // Always call hooks unconditionally (rules of hooks); the fallback view is
  // only WIRED UP when there's no provider.
  const [, force] = useState(0);
  useEffect(() => {
    if (ctx) return;
    return authStore.subscribe(() => force((n) => n + 1));
  }, [ctx]);

  if (ctx) return ctx;

  const account = authStore.getActiveAccount();
  return {
    status: account ? 'authed' : 'unauthed',
    account,
    accounts: authStore.getAccounts(),
    signOut: () => authStore.signOut(),
    switchAccount: (sub: string) => authStore.setActive(sub),
    signIn: (tokens: Tokens) => authStore.addOrUpdate(accountFromTokens(tokens), true),
  };
}
