import assert from 'node:assert/strict';
import { test } from 'node:test';

import { LostParts, isLost } from './lostParts.ts';
import { RequestNotAcceptedError, ServerUnreachableError } from './requests.ts';

/** Asks that are answered when the test says, oldest first. */
function server() {
  const asked: { answer(value: string): Promise<void>; fail(error: unknown): Promise<void> }[] = [];
  const settle = () => new Promise<void>((done) => setTimeout(done, 0));
  const get = () =>
    new Promise<string>((resolve, reject) => {
      asked.push({
        answer: (value) => {
          resolve(value);
          return settle();
        },
        fail: (error) => {
          reject(error);
          return settle();
        },
      });
    });
  return { asked, get };
}

const none = () => new TypeError('Failed to fetch');
const status = (n: number) => new Error(`chino-api ${n}`);

/** A part that did not come at the screen's load. */
async function lostAtLoad(error: unknown = none()) {
  const parts = new LostParts();
  const s = server();
  const took: string[] = [];
  const first = parts.first('row', s.get, 'nothing', (v) => took.push(v));
  await s.asked[0].fail(error);
  assert.equal(await first, 'nothing');
  return { parts, s, took };
}

test('no answer and a server that failed lose a part; an answer that says no does not', () => {
  for (const error of [none(), new ServerUnreachableError(), new SyntaxError('no JSON'), status(408), status(429), status(500), status(503)]) {
    assert.equal(isLost(error), true, String(error));
  }
  for (const error of [status(400), status(401), status(403), status(404), status(410)]) {
    assert.equal(isLost(error), false, String(error));
  }
});

test('a renewal the sign-in service does not accept leaves the part to be asked again', async () => {
  const { parts, s, took } = await lostAtLoad(new RequestNotAcceptedError());
  parts.back();
  await s.asked[1].answer('row');
  assert.deepEqual(took, ['row']);
});

test('a lost part is asked again once when the network returns, and taken', async () => {
  const { parts, s, took } = await lostAtLoad();
  assert.equal(s.asked.length, 1);
  parts.back();
  assert.equal(s.asked.length, 2);
  await s.asked[1].answer('row');
  assert.deepEqual(took, ['row']);
  // Back once more: what has come is not asked again.
  parts.back();
  assert.equal(s.asked.length, 2);
});

test('what came at the load is not asked again', async () => {
  const parts = new LostParts();
  const s = server();
  const first = parts.first('row', s.get, 'nothing', () => assert.fail('nothing to take'));
  await s.asked[0].answer('row');
  assert.equal(await first, 'row');
  parts.back();
  assert.equal(s.asked.length, 1);
});

test('a part the server refuses is not asked again, at the load or later', async () => {
  const refused = await lostAtLoad(status(403));
  refused.parts.back();
  assert.equal(refused.s.asked.length, 1);

  const later = await lostAtLoad();
  later.parts.back();
  await later.s.asked[1].fail(status(404));
  later.parts.back();
  assert.equal(later.s.asked.length, 2);
  assert.deepEqual(later.took, []);
});

test('a second drop while a part is asked again does not lose it', async () => {
  const { parts, s, took } = await lostAtLoad();
  parts.back();
  // The network goes and takes the ask with it, then comes back.
  await s.asked[1].fail(none());
  parts.back();
  assert.equal(s.asked.length, 3);
  await s.asked[2].answer('row');
  assert.deepEqual(took, ['row']);
});

test('twenty lost parts and ten returns leave one ask each on its way', async () => {
  const parts = new LostParts();
  const s = server();
  const firsts = Array.from({ length: 20 }, (_, i) => parts.first(`row ${i}`, s.get, '', () => undefined));
  for (let i = 0; i < 20; i++) await s.asked[i].fail(none());
  await Promise.all(firsts);
  for (let i = 0; i < 10; i++) parts.back();
  assert.equal(s.asked.length - 20, 20);
});

test("what an ask sent before the network's return brings does not end the part, a no neither", async () => {
  const { parts, s, took } = await lostAtLoad();
  parts.back();
  parts.back();
  await s.asked[1].fail(status(404));
  assert.equal(s.asked.length, 3, 'asked anew');
  await s.asked[2].answer('row');
  assert.deepEqual(took, ['row']);
});

test('an ask open across a return is taken where it brings the part', async () => {
  const { parts, s, took } = await lostAtLoad();
  parts.back();
  parts.back();
  await s.asked[1].answer('row');
  assert.deepEqual(took, ['row']);
  assert.equal(s.asked.length, 2);
});

test('a second word of the return, with no loss between, sends no second ask', async () => {
  const { parts, s } = await lostAtLoad();
  parts.back();
  parts.back();
  assert.equal(s.asked.length, 2);
  // ... and asks once more where the one on its way comes to nothing.
  await s.asked[1].fail(none());
  assert.equal(s.asked.length, 3);
  await s.asked[2].fail(none());
  assert.equal(s.asked.length, 3);
});

test('a first ask that fails after the network returned is asked again at once', async () => {
  const parts = new LostParts();
  const s = server();
  const took: string[] = [];
  const first = parts.first('token', s.get, '', (v) => took.push(v));
  parts.back();
  await s.asked[0].fail(none());
  assert.equal(await first, '');
  assert.equal(s.asked.length, 2);
  await s.asked[1].answer('token');
  assert.deepEqual(took, ['token']);
});

test('a wanted part is asked at once, and again after it gets no answer', async () => {
  const parts = new LostParts();
  const s = server();
  const took: string[] = [];
  parts.want('rail', s.get, (v) => took.push(v));
  await s.asked[0].fail(none());
  parts.back();
  await s.asked[1].answer('rail');
  assert.deepEqual(took, ['rail']);
});

test('a dropped part is not asked again', async () => {
  const { parts, s } = await lostAtLoad();
  parts.drop('row');
  parts.back();
  assert.equal(s.asked.length, 1);
});

/** Whether `p` has ended by now. */
async function ended(p: Promise<void>): Promise<boolean> {
  let done = false;
  void p.then(() => {
    done = true;
  });
  await new Promise((later) => setTimeout(later, 0));
  return done;
}

test('soon: a lost part is asked at once, and the wait ends with it taken', async () => {
  const { parts, s, took } = await lostAtLoad();
  assert.equal(parts.has('row'), true);
  const wait = parts.soon('row');
  assert.equal(s.asked.length, 2);
  assert.equal(await ended(wait), false);
  await s.asked[1].answer('row');
  assert.equal(await ended(wait), true);
  assert.deepEqual(took, ['row']);
  assert.equal(parts.has('row'), false);
});

test('soon: an ask on its way is waited for, not doubled, by however many wait', async () => {
  const { parts, s } = await lostAtLoad();
  parts.back();
  const waits = [parts.soon('row'), parts.soon('row')];
  assert.equal(s.asked.length, 2);
  await s.asked[1].answer('row');
  for (const wait of waits) assert.equal(await ended(wait), true);
});

test('soon: the wait ends where the ask brings nothing, and the part is kept', async () => {
  const { parts, s } = await lostAtLoad();
  const wait = parts.soon('row');
  await s.asked[1].fail(none());
  assert.equal(await ended(wait), true);
  assert.equal(parts.has('row'), true);
});

test('soon: the network returning meanwhile is waited out', async () => {
  const { parts, s, took } = await lostAtLoad();
  const wait = parts.soon('row');
  parts.back();
  await s.asked[1].fail(none());
  assert.equal(await ended(wait), false);
  await s.asked[2].answer('row');
  assert.equal(await ended(wait), true);
  assert.deepEqual(took, ['row']);
});

test('soon: nothing to wait for where nothing is kept, and no wait outlives a part dropped', async () => {
  const { parts, s } = await lostAtLoad();
  assert.equal(await ended(parts.soon('other')), true);
  const wait = parts.soon('row');
  parts.drop('row');
  await s.asked[1].fail(none());
  assert.equal(await ended(wait), true);
});

test('after clear nothing of the load before is asked or taken', async () => {
  const { parts, s, took } = await lostAtLoad();
  parts.back();
  const s2 = server();
  const open = parts.first('other', s2.get, '', () => assert.fail('of the load before'));
  parts.clear();
  await s.asked[1].answer('row');
  await s2.asked[0].fail(none());
  await open;
  parts.back();
  assert.deepEqual(took, []);
  assert.equal(s.asked.length, 2);
  assert.equal(s2.asked.length, 1);
});
