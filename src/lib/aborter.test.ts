// The app's one AbortController (@/lib/requests aborter and answerWithin), on
// an engine that has one and on one that has none (Chromium 56 and 63, the
// TVs of 2018 and 2019).
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { aborter, answerWithin } from './requests.ts';

function withoutAbortController(t: TestContext): void {
  const kept = globalThis.AbortController;
  delete (globalThis as { AbortController?: unknown }).AbortController;
  t.after(() => {
    globalThis.AbortController = kept;
  });
}

const settle = () => new Promise((done) => setImmediate(done));

test("aborter: abort() aborts the signal a fetch takes, where the engine has one", () => {
  const ctrl = aborter();
  assert.equal(ctrl.sent?.aborted, false);
  assert.equal(ctrl.signal.aborted, false);
  ctrl.abort();
  assert.equal(ctrl.sent?.aborted, true);
  assert.equal(ctrl.signal.aborted, true);
});

test('aborter: without AbortController a fetch takes no signal and abort() is still told', (t) => {
  withoutAbortController(t);
  const ctrl = aborter();
  assert.equal(ctrl.sent, undefined);
  assert.equal(ctrl.signal.aborted, false);
  ctrl.abort();
  assert.equal(ctrl.signal.aborted, true);
});

test('answerWithin: the answer in time, null for one that fails', async () => {
  assert.equal(await answerWithin(1000, async () => 'yes'), 'yes');
  assert.equal(await answerWithin(1000, async () => {
    throw new TypeError('no route');
  }), null);
});

for (const engine of ['with', 'without']) {
  test(`answerWithin: ${engine} AbortController, no answer is given up at the time named and not before`, async (t) => {
    if (engine === 'without') withoutAbortController(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let sent: AbortSignal | undefined;
    let answer: unknown = 'waiting';
    void answerWithin(6000, (signal) => {
      sent = signal;
      return new Promise<string>(() => undefined);
    }).then((a) => {
      answer = a;
    });
    t.mock.timers.tick(5999);
    await settle();
    assert.equal(answer, 'waiting');
    t.mock.timers.tick(1);
    await settle();
    assert.equal(answer, null);
    assert.equal(sent?.aborted, engine === 'with' ? true : undefined);
  });
}
