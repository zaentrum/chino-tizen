// node --test (type stripping, Node >= 22.18): the pass of a play - how it is
// got, when a refused one may be got again, and which answers no new try
// mends. Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  finalStatus,
  isFinalError,
  mayRenewPass,
  playPass,
  RENEW_AGAIN_MS,
  SignInRefusedError,
  type PassSource,
} from './playPass.ts';

/** A source whose asks answer in turn with `asks` (a token, or the error thrown), and whose renewal answers `renews`. */
function source(asks: (string | Error)[], renews = true) {
  const calls = { minted: 0, renewed: 0 };
  const s: PassSource = {
    mint: async () => {
      const next = asks[calls.minted++];
      if (next instanceof Error) throw next;
      return next;
    },
    renewSignIn: async () => {
      calls.renewed += 1;
      return renews;
    },
  };
  return { s, calls };
}

const status = (n: number): Error => new Error(`chino-api ${n}`);

test('a token asked for and given renews no sign-in', async () => {
  const { s, calls } = source(['stream-1']);
  assert.equal(await playPass(s), 'stream-1');
  assert.deepEqual(calls, { minted: 1, renewed: 0 });
});

test('a sign-in the server refuses is renewed once, and the token asked for again', async () => {
  const { s, calls } = source([status(401), 'stream-2']);
  assert.equal(await playPass(s), 'stream-2');
  assert.deepEqual(calls, { minted: 2, renewed: 1 });
});

test('a sign-in that is not renewed ends it: nothing is asked again', async () => {
  const { s, calls } = source([status(401)], false);
  await assert.rejects(playPass(s), SignInRefusedError);
  assert.deepEqual(calls, { minted: 1, renewed: 1 });
});

test('a sign-in refused right after it was renewed ends it', async () => {
  const { s, calls } = source([status(401), status(401)]);
  await assert.rejects(playPass(s), SignInRefusedError);
  assert.deepEqual(calls, { minted: 2, renewed: 1 });
});

test('another failure is its own and renews no sign-in', async () => {
  for (const failed of [status(403), status(503), new TypeError('Failed to fetch')]) {
    const { s, calls } = source([failed]);
    await assert.rejects(playPass(s), (e) => e === failed);
    assert.deepEqual(calls, { minted: 1, renewed: 0 });
  }
  const after = status(503);
  const { s } = source([status(401), after]);
  await assert.rejects(playPass(s), (e) => e === after);
});

test('a refused pass is renewed the first time, and again only once ten minutes have passed', () => {
  assert.equal(mayRenewPass(null, 0), true);
  assert.equal(mayRenewPass(1000, 1000), false);
  assert.equal(mayRenewPass(1000, 1000 + RENEW_AGAIN_MS - 1), false);
  assert.equal(mayRenewPass(1000, 1000 + RENEW_AGAIN_MS), true);
  assert.equal(RENEW_AGAIN_MS, 600_000);
});

test('not allowed and not there are answers no new try mends; a refused pass, a server fault and no answer are not', () => {
  for (const n of [400, 403, 404, 410]) {
    assert.equal(finalStatus(n), true, `${n}`);
    assert.equal(isFinalError(status(n)), true, `${n}`);
  }
  for (const n of [200, 401, 429, 500, 503]) {
    assert.equal(finalStatus(n), false, `${n}`);
    assert.equal(isFinalError(status(n)), false, `${n}`);
  }
  assert.equal(finalStatus(null), false);
  assert.equal(isFinalError(new TypeError('Failed to fetch')), false);
  assert.equal(isFinalError(undefined), false);
});
