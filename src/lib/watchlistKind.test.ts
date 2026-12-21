// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ServerFeatures, watchlistKindsOffered } from './serverFeatures.ts';
import { WatchlistKindChoice, kindRowName, kindRowsShown, watchlistByKindOf, type KindPart, type WatchlistKindDevice } from './watchlistKind.ts';

// Separate movies and shows (docs/chino, 16.C25): kept by the account as
// `watchlist_by_kind`, off at first.

function device(): WatchlistKindDevice & { kept: Map<string, boolean> } {
  const kept = new Map<string, boolean>();
  return { kept, get: (s) => kept.get(s) ?? null, set: (s, on) => void kept.set(s, on), remove: (s) => void kept.delete(s) };
}

const ON = { offered: () => true as boolean | null, learn: async () => undefined };

function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => (resolve = res));
  return { promise, resolve };
}

test('16.C25: the settings answer\'s watchlist_by_kind is the choice; no boolean is none', () => {
  assert.equal(watchlistByKindOf({ watchlist_by_kind: true }), true);
  assert.equal(watchlistByKindOf({ watchlist_by_kind: false, home_rows_hidden: [] }), false);
  for (const raw of [{}, null, 'x', { watchlist_by_kind: 'true' }, { watchlist_by_kind: null }]) {
    assert.equal(watchlistByKindOf(raw), null, JSON.stringify(raw));
  }
});

test('16.C25: only an explicit features.watchlist_kinds: true offers the group', async () => {
  assert.equal(watchlistKindsOffered({ features: { watchlist_kinds: true } }), true);
  for (const raw of [{}, { features: {} }, { features: { watchlist_kinds: 'yes' } }, null]) {
    assert.equal(watchlistKindsOffered(raw), false, JSON.stringify(raw));
  }
  const f = new ServerFeatures(() => 'http://x', async () => ({ features: { watchlist_kinds: true } }));
  assert.equal(f.watchlistKinds(), null);
  await f.learn();
  assert.equal(f.watchlistKinds(), true);
});

test('16.C25: off at first; the switch shows the last known choice while the server is read, then the server\'s', async () => {
  const dev = device();
  assert.equal(new WatchlistKindChoice({ account: () => 'a', server: { read: async () => ({}), write: async () => ({}) }, device: dev, features: ON }).get().on, false);
  dev.set('a', true);
  const asked = later<unknown>();
  const c = new WatchlistKindChoice({ account: () => 'a', server: { read: () => asked.promise, write: async () => ({}) }, device: dev, features: ON });
  const read = c.read();
  assert.equal(c.get().on, true);
  assert.equal(c.get().reading, true);
  asked.resolve({ watchlist_by_kind: false });
  await read;
  assert.deepEqual([c.get().on, c.get().reading], [false, false]);
  assert.equal(dev.kept.get('a'), false);
});

test('16.C25: a failed read keeps the last known choice and the switch works', async () => {
  const dev = device();
  dev.set('a', true);
  const sent: unknown[] = [];
  const c = new WatchlistKindChoice({
    account: () => 'a',
    server: { read: async () => { throw new Error('down'); }, write: async (p) => (sent.push(p), { watchlist_by_kind: p.watchlist_by_kind }) },
    device: dev,
    features: ON,
  });
  await c.read();
  assert.deepEqual([c.get().on, c.get().reading], [true, false]);
  await c.set(false);
  assert.deepEqual(sent, [{ watchlist_by_kind: false }]);
  assert.equal(c.get().on, false);
});

test('16.C25: a switch being saved shows the choice and takes no press; a failed save goes back and says so until the switch is used again', async () => {
  const gate = later<unknown>();
  let fail = true;
  const sent: unknown[] = [];
  const c = new WatchlistKindChoice({
    account: () => 'a',
    server: {
      read: async () => ({ watchlist_by_kind: false }),
      write: async (p) => {
        sent.push(p);
        if (fail) throw new Error('500');
        return gate.promise;
      },
    },
    device: device(),
    features: ON,
  });
  await c.read();
  await c.set(true);
  assert.deepEqual([c.get().on, c.get().failed, c.get().saving], [false, true, false]);
  fail = false;
  const first = c.set(true);
  assert.deepEqual([c.get().on, c.get().failed, c.get().saving], [true, false, true]);
  await c.set(false);
  assert.equal(sent.length, 2, 'a busy switch takes no press');
  gate.resolve({ watchlist_by_kind: true });
  await first;
  assert.deepEqual([c.get().on, c.get().saving], [true, false]);
});

test('16.C25: a device forgets the choice when the account leaves it', () => {
  const dev = device();
  dev.set('a', true);
  const c = new WatchlistKindChoice({ account: () => 'a', server: { read: async () => ({}), write: async () => ({}) }, device: dev, features: ON });
  c.forget('a');
  assert.equal(dev.kept.has('a'), false);
  assert.equal(c.get().on, false);
});

const part = <T>(state: 'loading' | 'ready' | 'failed', items: T[] = [], count: number | null = items.length): KindPart<T> => ({ state, items, count });

test('8.C18: a list by kind shows movies then shows; a row with nothing, or no card to draw, is left out', () => {
  assert.deepEqual(kindRowsShown(part('ready', ['a']), part('ready', ['b'])), { loading: false, rows: ['movies', 'shows'] });
  assert.deepEqual(kindRowsShown(part('ready', ['a']), part('ready', [], 0)).rows, ['movies']);
  assert.deepEqual(kindRowsShown(part('ready', [], 0), part('ready', ['b'])).rows, ['shows']);
  // A row that named titles but has no card to draw is left out too.
  assert.deepEqual(kindRowsShown(part('ready', [], 3), part('ready', ['b'])).rows, ['shows']);
  assert.deepEqual(kindRowsShown(part('ready', [], 0), part('ready', [], 0)).rows, []);
});

test('8.C18: a row that couldn\'t load stays, one still loading shows once the movies came, the list waits for its movies', () => {
  assert.deepEqual(kindRowsShown(part('ready', ['a']), part('failed')).rows, ['movies', 'shows']);
  assert.deepEqual(kindRowsShown(part('failed'), part('ready', [], 0)).rows, ['movies']);
  assert.deepEqual(kindRowsShown(part('ready', ['a']), part('loading')).rows, ['movies', 'shows']);
  assert.deepEqual(kindRowsShown(part('loading'), part('loading')), { loading: true, rows: [] });
});

test('8.C18: a row is named by its own count, "movies · 4"; without one, by its name alone', () => {
  assert.equal(kindRowName('movies', 4), 'movies · 4');
  assert.equal(kindRowName('shows', 0), 'shows · 0');
  assert.equal(kindRowName('shows', null), 'shows');
});
