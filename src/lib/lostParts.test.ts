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
  // Gone and back once more: what has come is not asked again.
  parts.lost();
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
  parts.lost();
  await s.asked[1].fail(none());
  parts.back();
  assert.equal(s.asked.length, 3);
  await s.asked[2].answer('row');
  assert.deepEqual(took, ['row']);
});

test('asked twice across a drop, a part is taken once', async () => {
  const { parts, s, took } = await lostAtLoad();
  parts.back();
  parts.lost();
  parts.back();
  assert.equal(s.asked.length, 3);
  await s.asked[2].answer('new');
  await s.asked[1].answer('old');
  assert.deepEqual(took, ['new']);
});

test('an older ask that fails late leaves the newer one to answer', async () => {
  const { parts, s, took } = await lostAtLoad();
  parts.back();
  parts.lost();
  parts.back();
  await s.asked[1].fail(none());
  parts.back();
  assert.equal(s.asked.length, 3, 'the newer ask is still on its way');
  await s.asked[2].answer('row');
  assert.deepEqual(took, ['row']);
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
