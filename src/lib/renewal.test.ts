// node --test: a renewal of the sign-in that the sign-in service refused, and
// one it gave no answer to. Only the first says the sign-in no longer holds.
// Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refreshTokens } from '../auth/deviceFlow.ts';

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

