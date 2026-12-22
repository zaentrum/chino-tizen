// node --test: a renewal of the sign-in that the sign-in service refused, and
// one it gave no answer to. Only the first says the sign-in no longer holds.
// Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refreshTokens } from '../auth/deviceFlow.ts';
import { FIRST_PAUSE_MS, LONGEST_PAUSE_MS, Retries } from './renewal.ts';

const CFG = { tokenEndpoint: 'https://sign-in.example.org/token', clientId: 'chino' };

test('a renewal is refused only where the sign-in service says the refresh token does not hold', async (t) => {
  const service = t.mock.method(globalThis, 'fetch');
  const answers: [number, string, 'refused' | null][] = [
    [400, '{"error":"invalid_grant"}', 'refused'],
    [401, '', 'refused'],
    [400, '{"error":"invalid_client"}', null],
    [400, '<html>', null],
    [403, '<html>', null],
    [404, '', null],
    [408, '', null],
    [429, '', null],
    [500, '{"error":"invalid_grant"}', null],
    [502, '<html>', null],
    [503, '', null],
    // A success that carries no tokens is a page put in the answer's place.
    [200, '<html>', null],
    [200, '{}', null],
  ];
  for (const [status, body, expected] of answers) {
    service.mock.mockImplementation(async () => new Response(body, { status }));
    assert.equal(await refreshTokens(CFG, 'refresh-1'), expected, `HTTP ${status} ${body}`);
  }
  service.mock.mockImplementation(async () => {
    throw new TypeError('Failed to fetch');
  });
  assert.equal(await refreshTokens(CFG, 'refresh-1'), null, 'no answer');
});

/** Retries whose tries are written down, each answered by none. */
function retries() {
  const tried: string[] = [];
  const r: Retries = new Retries((sub) => {
    tried.push(sub);
    r.noAnswer(sub);
  });
  return { r, tried };
}

test('a renewal nobody answers is tried again after pauses that double, up to the longest', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(FIRST_PAUSE_MS, 5_000);
  assert.equal(LONGEST_PAUSE_MS, 60_000);
  const { r, tried } = retries();
  assert.equal(r.waiting('a'), false);
  r.noAnswer('a');
  assert.equal(r.waiting('a'), true);
  // What else gets no answer meanwhile neither adds a try nor lengthens the pause.
  r.noAnswer('a');
  r.noAnswer('a');
  let tries = 0;
  for (const pause of [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]) {
    t.mock.timers.tick(pause - 1);
    assert.equal(tried.length, tries, `before ${pause} ms`);
    t.mock.timers.tick(1);
    assert.equal(tried.length, ++tries, `after ${pause} ms`);
  }
  r.answered('a');
  assert.equal(r.waiting('a'), false);
  t.mock.timers.tick(10 * LONGEST_PAUSE_MS);
  assert.equal(tried.length, tries);
});

test('the network back, what waits is tried at once and its pauses start anew', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { r, tried } = retries();
  r.networkBack();
  assert.deepEqual(tried, [], 'nothing waits');
  r.noAnswer('a');
  t.mock.timers.tick(5_000);
  t.mock.timers.tick(10_000);
  r.noAnswer('b');
  tried.length = 0;
  r.networkBack();
  assert.deepEqual(tried, ['a', 'b']);
  t.mock.timers.tick(FIRST_PAUSE_MS - 1);
  assert.deepEqual(tried, ['a', 'b']);
  t.mock.timers.tick(1);
  assert.deepEqual(tried, ['a', 'b', 'a', 'b']);
});

