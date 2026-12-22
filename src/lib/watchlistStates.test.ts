// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { causeOf, nothingYet, retryDelayMs, whereFrom } from './watchlistStates.ts';
import { RequestNotAcceptedError, ServerUnreachableError } from './requests.ts';

test('the cause by the status, with the status under details (17.7)', () => {
  const by = (status: number) => causeOf(new Error(`chino-api ${status}`));
  assert.deepEqual(by(503), { sentence: 'The server ran into a problem.', details: 'HTTP 503 Service Unavailable' });
  assert.deepEqual(by(599), { sentence: 'The server ran into a problem.', details: 'HTTP 599' });
  assert.deepEqual(by(429), { sentence: 'The server is busy.', details: 'HTTP 429 Too Many Requests' });
  assert.equal(by(410).sentence, "The server didn't accept the request. Check for an app update.");
  assert.equal(by(408).sentence, "Can't reach the server.");
  assert.equal(by(403).sentence, null);
  assert.equal(by(401).sentence, null);
});

test('no answer has no details; an answer that is no JSON says so', () => {
  const nothing = { sentence: "Can't reach the server.", details: null };
  assert.deepEqual(causeOf(new ServerUnreachableError()), nothing);
  assert.deepEqual(causeOf(new TypeError('Failed to fetch')), nothing);
  assert.deepEqual(causeOf(new SyntaxError('Unexpected token <')), {
    sentence: 'The server ran into a problem.',
    details: "an answer that couldn't be read",
  });
});

test("a renewal the sign-in service doesn't accept reads as a request not accepted", () => {
  assert.deepEqual(causeOf(new RequestNotAcceptedError()), {
    sentence: "The server didn't accept the request. Check for an app update.",
    details: 'HTTP 400 Bad Request',
  });
});

test('the words of an empty list, the Watchlist by its own (8.10)', () => {
  assert.equal(nothingYet('Watchlist', true), 'nothing in your Watchlist yet');
  assert.equal(nothingYet('Sunday nights', false), 'nothing in Sunday nights yet');
  // Where titles come from: the TV adds to the Watchlist alone.
  assert.equal(whereFrom(true), "add: + on a title's page");
  assert.equal(whereFrom(false), null);
  assert.equal(whereFrom(undefined), null);
});

test('a row is tried again later each time, a minute at most', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map(retryDelayMs), [5000, 10000, 20000, 40000, 60000, 60000]);
});
