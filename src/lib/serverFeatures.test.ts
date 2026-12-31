// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ServerFeatures, devicesOffered, extensionsOffered, feedbackOffered, wrongTitleOffered } from './serverFeatures.ts';

test("14.C17: a person's devices only where /api/config says features.devices true, and nothing is known before it answered", async () => {
  assert.equal(devicesOffered({ features: { devices: true } }), true);
  for (const raw of [{ features: { devices: 'true' } }, { features: {} }, {}, null]) {
    assert.equal(devicesOffered(raw), false, JSON.stringify(raw));
  }
  const f = new ServerFeatures(() => 'https://media.example.org/api', async () => ({ features: { devices: true } }));
  assert.equal(f.devices(), null);
  await f.learn();
  assert.equal(f.devices(), true);
});

test('16.C7: reports are taken only where /api/config says features.feedback true, and nothing is known before it answered', async () => {
  assert.equal(feedbackOffered({ features: { feedback: true } }), true);
  for (const raw of [{ features: { feedback: 'true' } }, { features: {} }, {}, null]) {
    assert.equal(feedbackOffered(raw), false, JSON.stringify(raw));
  }
  let answer: unknown = { features: { feedback: true } };
  const f = new ServerFeatures(() => 'https://media.example.org/api', async () => answer);
  assert.equal(f.feedback(), null);
  await f.learn();
  assert.equal(f.feedback(), true);
  answer = { features: {} };
  await f.config();
  assert.equal(f.feedback(), false);
});

test("6.C31: a viewer's word only where /api/config says features.wrongTitle true, and nothing is known before it answered", async () => {
  assert.equal(wrongTitleOffered({ features: { wrongTitle: true } }), true);
  for (const raw of [{ features: { wrongTitle: 'true' } }, { features: { wrongTitle: 1 } }, { features: { wrong_title: true } }, { features: {} }, {}, null]) {
    assert.equal(wrongTitleOffered(raw), false, JSON.stringify(raw));
  }
  const f = new ServerFeatures(() => 'https://media.example.org/api', async () => ({ features: { wrongTitle: true } }));
  assert.equal(f.wrongTitle(), null);
  await f.learn();
  assert.equal(f.wrongTitle(), true);
});

// What the connected server offers (GET /api/config, its features; docs/chino,
// addons in the apps 19.4.1, change 19.C17).

test('19.C17: features.extensions is on only where /api/config says true', () => {
  assert.equal(extensionsOffered({ features: { extensions: true } }), true);
  for (const raw of [
    { features: { extensions: 'true' } },
    { features: { extensions: 1 } },
    { features: {} },
    { features: null },
    {},
    null,
    'extensions',
  ]) {
    assert.equal(extensionsOffered(raw), false, JSON.stringify(raw));
  }
});

function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('19.C17: the server is asked once a session; its answer holds, and nothing is known before it', async () => {
  const asked: string[] = [];
  const f = new ServerFeatures(
    () => 'https://media.example.org/api',
    async (base) => {
      asked.push(base);
      return { features: { extensions: true } };
    },
  );
  assert.equal(f.extensions(), null);
  await f.learn();
  assert.equal(f.extensions(), true);
  await f.learn();
  assert.deepEqual(asked, ['https://media.example.org/api']);
});

test('19.C17: a request that fails is no answer for now, and is asked again; one ask at a time', async () => {
  let fails = true;
  const pending: ReturnType<typeof later<unknown>>[] = [];
  const f = new ServerFeatures(
    () => 'https://media.example.org/api',
    () => {
      if (fails) throw new Error('thrown before its promise');
      const p = later<unknown>();
      pending.push(p);
      return p.promise;
    },
  );
  await f.learn();
  assert.equal(f.extensions(), null);
  fails = false;
  const a = f.learn();
  const b = f.learn();
  assert.equal(pending.length, 1, 'one ask at a time');
  pending[0].reject(new TypeError('Failed to fetch'));
  await Promise.all([a, b]);
  assert.equal(f.extensions(), null);
  const c = f.learn();
  assert.equal(pending.length, 2, 'asked again');
  pending[1].resolve({ features: {} });
  await c;
  assert.equal(f.extensions(), false);
});

test('a new ask: the server is asked again, one ask with whoever else is asking, and no answer rejects', async () => {
  const pending: ReturnType<typeof later<unknown>>[] = [];
  const f = new ServerFeatures(
    () => 'https://media.example.org/api',
    () => {
      const p = later<unknown>();
      pending.push(p);
      return p.promise;
    },
  );
  const first = f.config();
  const learnt = f.learn();
  assert.equal(pending.length, 1, 'one ask at a time');
  pending[0].resolve({ features: {} });
  assert.deepEqual(await first, { features: {} });
  await learnt;
  assert.equal(f.extensions(), false);
  const again = f.config();
  assert.equal(pending.length, 2, 'asked anew');
  pending[1].resolve({ features: { extensions: true } });
  await again;
  assert.equal(f.extensions(), true, 'the later answer holds');
  const lost = f.config();
  pending[2].reject(new TypeError('Failed to fetch'));
  await assert.rejects(lost);
  assert.equal(f.extensions(), true);
});

test('19.C17: another server connected knows nothing of the one before, and an answer of the one before keeps nothing', async () => {
  let base: string | null = 'https://one.example.org/api';
  const pending = new Map<string, ReturnType<typeof later<unknown>>>();
  const f = new ServerFeatures(
    () => base,
    (b) => {
      const p = later<unknown>();
      pending.set(b, p);
      return p.promise;
    },
  );
  const first = f.learn();
  pending.get('https://one.example.org/api')!.resolve({ features: { extensions: true } });
  await first;
  assert.equal(f.extensions(), true);
  base = 'https://two.example.org/api';
  assert.equal(f.extensions(), null);
  const second = f.learn();
  base = 'https://three.example.org/api';
  pending.get('https://two.example.org/api')!.resolve({ features: { extensions: true } });
  await second;
  assert.equal(f.extensions(), null);
  // The one before answers last: what the one connected said holds.
  base = 'https://one.example.org/api';
  const restarted = f.learn();
  base = 'https://three.example.org/api';
  const third = f.learn();
  pending.get('https://three.example.org/api')!.resolve({ features: { extensions: true } });
  await third;
  pending.get('https://one.example.org/api')!.resolve({ features: {} });
  await restarted;
  assert.equal(f.extensions(), true);
  base = null;
  assert.equal(f.extensions(), null);
  await f.learn();
  assert.equal(pending.size, 3, 'no server: nothing asked');
  const throwing = new ServerFeatures(
    () => {
      throw new Error('config unreadable');
    },
    async () => ({ features: { extensions: true } }),
  );
  await throwing.learn();
  assert.equal(throwing.extensions(), null);
});
