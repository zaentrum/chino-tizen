// What a master answers after a play that failed (masterAnswer.ts).
import assert from 'node:assert/strict';
import test from 'node:test';
import { MASTER_CHECK_MS, masterAnswer } from './masterAnswer.ts';
import type { Fetch } from './requests.ts';

const answering = (response: () => Response): Fetch => () => Promise.resolve(response());

test('the status of a master is told, with who ended a session and how long a check asks to wait', async () => {
  assert.deepEqual(await masterAnswer('m', answering(() => new Response('#EXTM3U'))), { status: 200, ended: {}, wait: null });
  assert.deepEqual(await masterAnswer('m', answering(() => new Response(null, { status: 401 }))), { status: 401, ended: {}, wait: null });
  assert.deepEqual(
    await masterAnswer('m', answering(() => new Response(JSON.stringify({ error: 'session_ended', by: 'admin', name: 'A' }), { status: 410 }))),
    { status: 410, ended: { by: 'admin', name: 'A' }, wait: null },
  );
  assert.deepEqual(
    await masterAnswer('m', answering(() => new Response(null, { status: 503, headers: { 'Retry-After': '2' } }))),
    { status: 503, ended: {}, wait: 2000 },
  );
});

test('no answer is no status: a failed request at once, a silent one after 5 s', async (t) => {
  assert.deepEqual(await masterAnswer('m', () => Promise.reject(new TypeError('network'))), { status: null, ended: {}, wait: null });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let got: unknown = 'none yet';
  void masterAnswer('m', () => new Promise<Response>(() => undefined)).then((answer) => (got = answer));
  t.mock.timers.tick(MASTER_CHECK_MS - 1);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(got, 'none yet');
  t.mock.timers.tick(1);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(got, { status: null, ended: {}, wait: null });
});
