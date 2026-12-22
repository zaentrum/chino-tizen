// The accounts a TV holds, and which of them is open (docs/chino, start, 3.1
// and 3.5): what @/auth/session keeps, as plain steps from one state to the
// next. An account is open only once somebody opened it: who's watching, a
// list of accounts, a sign-in.
//
// Pure, no browser: accounts.test.ts runs it under node --test.

import type { Account } from '../auth/types.ts';

export interface AccountsState {
  accounts: Account[];
  /** The account that is open, or null: nobody is. */
  activeSub: string | null;
}

/** `sub` is the open account from `at` on; a sub the TV doesn't hold, or one
 *  whose sign-in has ended, changes nothing. */
export function opened(state: AccountsState, sub: string, at: number): AccountsState {
  if (!state.accounts.some((a) => a.sub === sub && !a.ended)) return state;
  return {
    accounts: state.accounts.map((a) => (a.sub === sub ? { ...a, lastUsedAt: at } : a)),
    activeSub: sub,
  };
}

/** Nobody is open. */
export function closed(state: AccountsState): AccountsState {
  return state.activeSub === null ? state : { ...state, activeSub: null };
}

/** `sub` leaves the TV. Where it was the open one, nobody is: no other account
 *  takes its place by itself (3.5.5). */
export function withoutAccount(state: AccountsState, sub: string): AccountsState {
  if (!state.accounts.some((a) => a.sub === sub)) return state;
  return {
    accounts: state.accounts.filter((a) => a.sub !== sub),
    activeSub: state.activeSub === sub ? null : state.activeSub,
  };
}

/** The sign-in service has ended the sign-in of `sub`: the TV keeps the
 *  account, closed, and a new sign-in opens it again. */
export function ended(state: AccountsState, sub: string): AccountsState {
  if (!state.accounts.some((a) => a.sub === sub && !a.ended)) return state;
  return {
    accounts: state.accounts.map((a) => (a.sub === sub ? { ...a, ended: true } : a)),
    activeSub: state.activeSub === sub ? null : state.activeSub,
  };
}

/** A sign-in's account: added, or the new tokens of one held. With `open` it
 *  is the open account. */
export function withAccount(state: AccountsState, account: Account, open: boolean, at: number): AccountsState {
  const held = state.accounts.find((a) => a.sub === account.sub);
  const kept: Account = { ...account, lastUsedAt: held?.lastUsedAt, lockSet: held?.lockSet };
  const next = { accounts: [...state.accounts.filter((a) => a.sub !== account.sub), kept], activeSub: state.activeSub };
  return open ? opened(next, account.sub, at) : next;
}

/** The server's answer to whether `sub` has a code, kept with the account;
 *  the same answer, or a sub the TV doesn't hold, changes nothing. */
export function withLock(state: AccountsState, sub: string, lockSet: boolean): AccountsState {
  if (!state.accounts.some((a) => a.sub === sub && a.lockSet !== lockSet)) return state;
  return { ...state, accounts: state.accounts.map((a) => (a.sub === sub ? { ...a, lockSet } : a)) };
}

/** The accounts as who's watching shows them: the one used last first, those
 *  never opened after them, in the order the TV got them. */
export function lastUsedFirst(accounts: readonly Account[]): Account[] {
  return accounts
    .map((account, i) => ({ account, i }))
    .sort((a, b) => (b.account.lastUsedAt ?? 0) - (a.account.lastUsedAt ?? 0) || a.i - b.i)
    .map((at) => at.account);
}

/** As the app starts (3.1): one account is open as it was; with two or more
 *  nobody is, so that who's watching asks. The one that was open stays the
 *  one used last, also where the TV kept no such time yet. */
export function atStart(state: AccountsState, at: number): AccountsState {
  if (state.accounts.length < 2 || state.activeSub === null) return state;
  return {
    accounts: state.accounts.map((a) =>
      a.sub === state.activeSub && a.lastUsedAt === undefined ? { ...a, lastUsedAt: at } : a,
    ),
    activeSub: null,
  };
}
