// node --test (type stripping, Node >= 22.18): the servers this TV was
// connected to before (change 3.C5), as the server store keeps them.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { serverConfigStore } from '../state/serverConfig.ts';

const KEY = 'chino.recentServers';
const kept = new Map<string, string>();
let full = false;

Object.assign(globalThis, {
  window: {
    localStorage: {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (full) throw new Error('QuotaExceededError');
        kept.set(k, v);
      },
      removeItem: (k: string) => void kept.delete(k),
    },
  },
});

beforeEach(() => {
  kept.clear();
  full = false;
});

const server = (n: number): string => `https://media${n}.example.com`;

test('3.C5: a new TV has none', () => {
  assert.deepEqual(serverConfigStore.recents(), []);
});

test('3.C5: the newest is first, five at most', () => {
  for (let n = 1; n <= 7; n++) serverConfigStore.addRecent(server(n));
  assert.deepEqual(serverConfigStore.recents(), [7, 6, 5, 4, 3].map(server));
});

test('3.C5: a server connected to again is kept once, at the top', () => {
  for (const n of [1, 2, 3, 1]) serverConfigStore.addRecent(server(n));
  assert.deepEqual(serverConfigStore.recents(), [1, 3, 2].map(server));
});

test('3.C5: forgetting the server, as change server does, keeps the list', () => {
  serverConfigStore.addRecent(server(1));
  serverConfigStore.clear();
  assert.deepEqual(serverConfigStore.recents(), [server(1)]);
});

const save = (base: string): void =>
  serverConfigStore.set({
    apiBase: `${base}/api`,
    issuer: `${base}/issuer`,
    clientId: 'chino',
    deviceAuthEndpoint: `${base}/issuer/device`,
    tokenEndpoint: `${base}/issuer/token`,
    userinfoEndpoint: `${base}/issuer/userinfo`,
  });

test('3.C5: forgetting a server from before there was a list puts its address on it, once', () => {
  save(server(1));
  serverConfigStore.clear();
  serverConfigStore.clear();
  assert.deepEqual(serverConfigStore.recents(), [server(1)]);
});

test('3.C5: a list that has an entry is not added to as the server is forgotten', () => {
  serverConfigStore.addRecent(server(2));
  save(server(1));
  serverConfigStore.clear();
  assert.deepEqual(serverConfigStore.recents(), [server(2)]);
});

test('3.C5: nonsense in the storage is no list, and only the addresses of a half-good one are read', () => {
  for (const nonsense of ['{not json', '{"a":1}', '"https://media.example.com"', 'null', '42', '']) {
    kept.set(KEY, nonsense);
    assert.deepEqual(serverConfigStore.recents(), [], nonsense);
  }
  kept.set(KEY, JSON.stringify([null, 7, '', server(1), {}, server(1), ...[2, 3, 4, 5, 6].map(server)]));
  assert.deepEqual(serverConfigStore.recents(), [1, 2, 3, 4, 5].map(server));
});

test('3.C5: a full storage, or none, throws nothing and writes no address to the log', (t) => {
  const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) => t.mock.method(console, level, () => {}));
  full = true;
  serverConfigStore.addRecent(server(1));
  assert.deepEqual(serverConfigStore.recents(), []);
  const storage = window.localStorage;
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    get: () => {
      throw new Error('SecurityError');
    },
  });
  serverConfigStore.addRecent(server(1));
  assert.deepEqual(serverConfigStore.recents(), []);
  Object.defineProperty(window, 'localStorage', { configurable: true, value: storage });
  assert.equal(logs.reduce((n, log) => n + log.mock.callCount(), 0), 0);
});
