// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homeRowsOffered, ServerFeatures } from './serverFeatures.ts';
import { HOME_ROWS, HomeRowsChoice, hiddenInUse, hiddenOf, patchOf, rowShown, withRow, type HomeRowsDevice } from './homeRows.ts';

// The account's choice of home's rows (docs/chino, 4.C26, 16.C28): the ids
// switched off, kept by the account as `home_rows_hidden`.

function device(): HomeRowsDevice & { kept: Map<string, string[]> } {
  const kept = new Map<string, string[]>();
  return {
    kept,
    get: (sub) => kept.get(sub) ?? null,
    set: (sub, hidden) => void kept.set(sub, hidden),
    remove: (sub) => void kept.delete(sub),
  };
}

const ON = { offered: () => true as boolean | null, learn: async () => undefined };

function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('4.C26: a row whose id is on the switched-off list is left out, the others stay; the empty list shows all five', () => {
  assert.deepEqual(HOME_ROWS.map((r) => r.id), ['continue-watching', 'next-up', 'recently-added-movies', 'recently-added-shows', 'top-rated']);
  assert.deepEqual(HOME_ROWS.filter((r) => rowShown([], r.id)).length, 5);
  const shown = HOME_ROWS.filter((r) => rowShown(['next-up', 'top-rated'], r.id)).map((r) => r.id);
  assert.deepEqual(shown, ['continue-watching', 'recently-added-movies', 'recently-added-shows']);
  assert.equal(HOME_ROWS.filter((r) => rowShown(HOME_ROWS.map((x) => x.id), r.id)).length, 0);
});

test("16.C28: the settings answer's home_rows_hidden is the list; no list, or one of another shape, is none", () => {
  assert.deepEqual(hiddenOf({ watchlist_by_kind: false, home_rows_hidden: ['top-rated'] }), ['top-rated']);
  assert.deepEqual(hiddenOf({ home_rows_hidden: [] }), []);
  for (const raw of [{}, null, 'x', { home_rows_hidden: 'top-rated' }, { home_rows_hidden: null }]) {
    assert.equal(hiddenOf(raw), null, JSON.stringify(raw));
  }
  assert.deepEqual(hiddenOf({ home_rows_hidden: ['top-rated', 3] }), ['top-rated']);
});

test('16.C28: a switch off adds the row to the list once, a switch on takes it off, and other ids stay', () => {
  assert.deepEqual(withRow([], 'next-up', false), ['next-up']);
  assert.deepEqual(withRow(['next-up'], 'next-up', false), ['next-up']);
  assert.deepEqual(withRow(['next-up', 'top-rated'], 'next-up', true), ['top-rated']);
  assert.deepEqual(withRow(['row-of-a-newer-app'], 'next-up', false), ['row-of-a-newer-app', 'next-up']);
});

test('16.C28: the switches show the last known choice while the server is read, then the server\'s; a failed read keeps the last known', async () => {
  const dev = device();
  dev.set('a', ['next-up']);
  const asked = later<unknown>();
  let fail = false;
  const choice = new HomeRowsChoice({
    account: () => 'a',
    server: { read: () => (fail ? Promise.reject(new Error('down')) : asked.promise), write: async () => ({}) },
    device: dev,
    features: ON,
  });
  assert.deepEqual(choice.get().hidden, ['next-up']);
  const reading = choice.read();
  assert.equal(choice.get().reading, true);
  assert.deepEqual(choice.get().hidden, ['next-up']);
  asked.resolve({ home_rows_hidden: ['top-rated'] });
  await reading;
  assert.deepEqual(choice.get(), { hidden: ['top-rated'], offered: true, reading: false, saving: false, failed: false });
  assert.deepEqual(dev.get('a'), ['top-rated']);
  fail = true;
  await choice.read();
  assert.deepEqual(choice.get().hidden, ['top-rated']);
  assert.equal(choice.get().reading, false);
});

type Patch = { home_rows_hidden: { add: string[]; remove: string[] } };

/** A server that applies the patches it is sent, one answer at a time. */
function keeper(start: string[]) {
  let list = start;
  const wrote: Patch[] = [];
  const gates: ReturnType<typeof later<void>>[] = [];
  return {
    wrote,
    gates,
    server: {
      read: async () => ({ home_rows_hidden: list }),
      write: async (p: Patch) => {
        wrote.push(p);
        const gate = later<void>();
        gates.push(gate);
        await gate.promise;
        list = [...list.filter((id) => !p.home_rows_hidden.remove.includes(id)), ...p.home_rows_hidden.add.filter((id) => !list.includes(id))];
        return { home_rows_hidden: list };
      },
    },
  };
}

const tick = () => new Promise((done) => setTimeout(done, 0));

test('16.C28: a switch shows at once, and PATCH sends only that row, in add and remove', async () => {
  assert.deepEqual(patchOf('next-up', false), { home_rows_hidden: { add: ['next-up'], remove: [] } });
  assert.deepEqual(patchOf('top-rated', true), { home_rows_hidden: { add: [], remove: ['top-rated'] } });
  const k = keeper(['top-rated']);
  const choice = new HomeRowsChoice({ account: () => 'a', server: k.server, device: device(), features: ON });
  await choice.read();
  choice.set('next-up', false);
  assert.deepEqual(choice.get().hidden, ['top-rated', 'next-up'], 'on the device at once');
  assert.equal(choice.get().saving, true);
  await tick();
  k.gates[0].resolve();
  await choice.settled();
  assert.deepEqual(k.wrote, [patchOf('next-up', false)]);
  assert.deepEqual(choice.get().hidden, ['top-rated', 'next-up']);
  assert.equal(choice.get().saving, false);
});

test('16.C28: a quick second change waits for the first: one request at a time, in order, and neither undoes the other', async () => {
  const k = keeper([]);
  const choice = new HomeRowsChoice({ account: () => 'a', server: k.server, device: device(), features: ON });
  await choice.read();
  choice.set('next-up', false);
  choice.set('top-rated', false);
  await tick();
  assert.equal(k.wrote.length, 1, 'the second waits');
  k.gates[0].resolve();
  await tick();
  await tick();
  assert.equal(k.wrote.length, 2);
  assert.deepEqual(k.wrote.map((p) => p.home_rows_hidden.add), [['next-up'], ['top-rated']]);
  k.gates[1].resolve();
  await choice.settled();
  assert.deepEqual(choice.get().hidden, ['next-up', 'top-rated']);
});

test('16.C28: a save that fails takes the switches and home back to the last saved choice, and says so', async () => {
  const dev = device();
  const choice = new HomeRowsChoice({
    account: () => 'a',
    server: { read: async () => ({ home_rows_hidden: ['top-rated'] }), write: async () => Promise.reject(new Error('chino-api 500')) },
    device: dev,
    features: ON,
  });
  await choice.read();
  choice.set('next-up', false);
  choice.set('continue-watching', false);
  await choice.settled();
  assert.deepEqual(choice.get(), { hidden: ['top-rated'], offered: true, reading: false, saving: false, failed: true });
  assert.deepEqual(dev.get('a'), ['top-rated']);
  choice.set('next-up', true);
  assert.equal(choice.get().failed, false, 'the next change clears it');
  await choice.settled();
});

test('16.C28: the device forgets the choice of an account that leaves it, and shows the next account its own', () => {
  const dev = device();
  dev.set('a', ['next-up']);
  dev.set('b', ['top-rated']);
  let active = 'a';
  const choice = new HomeRowsChoice({ account: () => active, server: { read: async () => ({}), write: async () => ({}) }, device: dev, features: ON });
  assert.deepEqual(choice.get().hidden, ['next-up']);
  active = 'b';
  choice.follow();
  assert.deepEqual(choice.get().hidden, ['top-rated']);
  choice.forget('b');
  assert.equal(dev.get('b'), null);
  assert.deepEqual(choice.get().hidden, []);
  assert.deepEqual(dev.get('a'), ['next-up']);
});

test('16.C28: the group is offered only where /api/config says features.home_rows: true; elsewhere every row shows and nothing is read', async () => {
  assert.equal(homeRowsOffered({ features: { home_rows: true } }), true);
  for (const raw of [{ features: { home_rows: 'true' } }, { features: {} }, { features: null }, {}, null]) {
    assert.equal(homeRowsOffered(raw), false, JSON.stringify(raw));
  }
  const features = new ServerFeatures(() => 'https://media.example.org/api', async () => ({ features: { extensions: true } }));
  assert.equal(features.homeRows(), null);
  await features.learn();
  assert.equal(features.homeRows(), false);

  const dev = device();
  dev.set('a', ['next-up']);
  let reads = 0;
  const choice = new HomeRowsChoice({
    account: () => 'a',
    server: { read: async () => (reads++, { home_rows_hidden: ['top-rated'] }), write: async () => ({}) },
    device: dev,
    features: { offered: () => features.homeRows(), learn: () => features.learn() },
  });
  await choice.read();
  assert.equal(reads, 0);
  assert.equal(choice.get().offered, false);
  assert.deepEqual(hiddenInUse(choice.get()), [], 'a list the TV knew is not used where the server keeps none');
  assert.deepEqual(hiddenInUse({ hidden: ['next-up'], offered: true }), ['next-up']);
});

/** Two accounts on one TV, each with its own list on the server; a request
 *  goes as the account that is open when it is made. */
function twoAccounts() {
  const servers = { a: keeper([]), b: keeper([]) };
  const dev = device();
  const open: { sub: 'a' | 'b' } = { sub: 'a' };
  const choice = new HomeRowsChoice({
    account: () => open.sub,
    server: { read: () => servers[open.sub].server.read(), write: (p) => servers[open.sub].server.write(p) },
    device: dev,
    features: ON,
  });
  const switchTo = async (sub: 'a' | 'b') => {
    open.sub = sub;
    choice.follow();
    await choice.read();
  };
  return { ...servers, dev, choice, switchTo };
}

for (const first of ['the earlier save', 'the newer save'] as const) {
  test(`#76: another account's change is sent while a save of the account before it runs; ${first} answers first`, async () => {
    const { a, b, dev, choice, switchTo } = twoAccounts();
    await choice.read();
    choice.set('next-up', false);
    await tick();
    await switchTo('b');
    choice.set('top-rated', false);
    await tick();
    assert.deepEqual(b.wrote, [patchOf('top-rated', false)], 'sent without waiting for the earlier save');

    if (first === 'the earlier save') {
      a.gates[0].resolve();
      await tick();
      assert.deepEqual(choice.get(), { hidden: ['top-rated'], offered: true, reading: false, saving: true, failed: false });
      b.gates[0].resolve();
    } else {
      b.gates[0].resolve();
      await tick();
      assert.equal(choice.get().saving, false);
      a.gates[0].resolve();
    }
    await choice.settled();
    await tick();
    assert.deepEqual(choice.get(), { hidden: ['top-rated'], offered: true, reading: false, saving: false, failed: false });
    assert.deepEqual(dev.get('b'), ['top-rated']);
  });

  test(`#76: back on the first account, its new change is sent while its earlier save runs; ${first} answers first`, async () => {
    const { a, b, dev, choice, switchTo } = twoAccounts();
    await choice.read();
    choice.set('next-up', false);
    await tick();
    await switchTo('b');
    await switchTo('a');
    choice.set('top-rated', false);
    await tick();
    assert.deepEqual(a.wrote, [patchOf('next-up', false), patchOf('top-rated', false)]);
    assert.deepEqual(b.wrote, []);

    if (first === 'the earlier save') {
      a.gates[0].resolve();
      await tick();
      // Its answer takes nothing off what was queued since.
      assert.deepEqual(choice.get(), { hidden: ['top-rated'], offered: true, reading: false, saving: true, failed: false });
      a.gates[1].resolve();
      await choice.settled();
      assert.deepEqual(choice.get().hidden, ['next-up', 'top-rated']);
    } else {
      a.gates[1].resolve();
      await choice.settled();
      assert.deepEqual(choice.get().hidden, ['top-rated']);
      a.gates[0].resolve();
      await tick();
      assert.deepEqual(choice.get().hidden, ['top-rated'], 'the late answer changes nothing');
    }
    assert.equal(choice.get().saving, false);
    assert.equal(choice.get().failed, false);
    assert.deepEqual(dev.get('a'), choice.get().hidden);
  });
}

test('#76: a save of an earlier visit that fails takes nothing of the newer change back', async () => {
  const gates: ReturnType<typeof later<unknown>>[] = [];
  let open = 'a';
  const choice = new HomeRowsChoice({
    account: () => open,
    server: {
      read: async () => ({ home_rows_hidden: [] }),
      write: () => {
        const gate = later<unknown>();
        gates.push(gate);
        return gate.promise;
      },
    },
    device: device(),
    features: ON,
  });
  await choice.read();
  choice.set('next-up', false);
  await tick();
  open = 'b';
  choice.follow();
  open = 'a';
  choice.follow();
  choice.set('top-rated', false);
  await tick();
  assert.equal(gates.length, 2);
  gates[0].reject(new Error('chino-api 500'));
  await tick();
  assert.deepEqual(choice.get(), { hidden: ['top-rated'], offered: true, reading: false, saving: true, failed: false });
  gates[1].resolve({ home_rows_hidden: ['top-rated'] });
  await choice.settled();
  assert.deepEqual(choice.get(), { hidden: ['top-rated'], offered: true, reading: false, saving: false, failed: false });
});
