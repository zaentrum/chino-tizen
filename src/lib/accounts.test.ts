// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Account } from '../auth/types.ts';
import { atStart, closed, lastUsedFirst, opened, withAccount, withLock, type AccountsState } from './accounts.ts';

// The accounts on the TV and which of them is open (docs/chino, 3.1, 3.5).

const account = (sub: string, more: Partial<Account> = {}): Account => ({
  sub,
  name: sub.toUpperCase(),
  accessToken: `token-${sub}`,
  expiresAt: 0,
  ...more,
});

const state = (activeSub: string | null, ...accounts: Account[]): AccountsState => ({ accounts, activeSub });

const subs = (list: readonly Account[]): string[] => list.map((a) => a.sub);

test('3.1: with one account the app starts in it; with two or more nobody is open, and the one that was is the one used last', () => {
  const one = state('a', account('a'));
  assert.equal(atStart(one, 100), one);
  const two = atStart(state('b', account('a', { lastUsedAt: 50 }), account('b')), 100);
  assert.equal(two.activeSub, null);
  assert.deepEqual(subs(lastUsedFirst(two.accounts)), ['b', 'a']);
  // A time the TV has stays as it is.
  const kept = atStart(state('b', account('a', { lastUsedAt: 50 }), account('b', { lastUsedAt: 60 })), 100);
  assert.deepEqual(kept.accounts.map((a) => a.lastUsedAt), [50, 60]);
});

test('3.5.3: who’s watching shows the account used last first, those never opened after it, in their order', () => {
  const list = [account('a'), account('b', { lastUsedAt: 5 }), account('c'), account('d', { lastUsedAt: 9 })];
  assert.deepEqual(subs(lastUsedFirst(list)), ['d', 'b', 'a', 'c']);
  assert.deepEqual(subs(list), ['a', 'b', 'c', 'd'], 'the list given is left as it is');
});

test('opening an account says which is open and when it was last used; an account the TV does not hold opens nothing', () => {
  const at = opened(state(null, account('a'), account('b')), 'b', 7);
  assert.equal(at.activeSub, 'b');
  assert.deepEqual(at.accounts.map((a) => a.lastUsedAt), [undefined, 7]);
  assert.equal(opened(at, 'x', 8), at);
  assert.equal(closed(at).activeSub, null);
});

test('a sign-in opens its account; one signed in again stays one account, with the new tokens', () => {
  const first = withAccount(state(null), account('a'), true, 3);
  assert.equal(first.activeSub, 'a');
  assert.deepEqual(first.accounts.map((a) => a.lastUsedAt), [3]);
  const second = withAccount(first, account('b'), true, 4);
  const again = withAccount(second, account('a', { accessToken: 'new' }), false, 5);
  assert.deepEqual(subs(again.accounts), ['b', 'a']);
  assert.equal(again.activeSub, 'b');
  assert.deepEqual(again.accounts.find((a) => a.sub === 'a'), account('a', { accessToken: 'new', lastUsedAt: 3, lockSet: undefined }));
});

test('3.5.5: whether an account has a code is kept with it, also over a new sign-in', () => {
  const one = state('a', account('a'), account('b'));
  const locked = withLock(one, 'b', true);
  assert.deepEqual(locked.accounts.map((a) => a.lockSet), [undefined, true]);
  assert.equal(withLock(locked, 'b', true), locked);
  assert.equal(withLock(locked, 'x', true), locked);
  assert.equal(withAccount(locked, account('b', { accessToken: 'new' }), true, 9).accounts.find((a) => a.sub === 'b')?.lockSet, true);
});
