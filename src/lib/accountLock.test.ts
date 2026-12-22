// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AWAY_MS,
  BUSY_WAIT_MS,
  CHECK_LIMIT_MS,
  awayAsks,
  checkAnswer,
  checkCode,
  installationIdOf,
  isInstallationId,
  lockOfMe,
  minutesLeft,
  openingOf,
  type CheckAnswer,
  type Renewal,
} from './accountLock.ts';

// An account's code before it opens (docs/chino, 3.5.5, change 3.C16).

test('3.C16: /me says whether the account has a code; a server from before codes says none, another account\'s answer nothing', () => {
  assert.equal(lockOfMe(200, { sub: 'a', lock: { set: true } }, 'a'), 'set');
  assert.equal(lockOfMe(200, { sub: 'a', lock: { set: false } }, 'a'), 'none');
  assert.equal(lockOfMe(200, { sub: 'a' }, 'a'), 'none');
  assert.equal(lockOfMe(200, { sub: 'b', lock: { set: false } }, 'a'), 'noAnswer');
  for (const [status, body] of [[404, null], [404, { error: 'not_found' }], [500, {}], [200, null], [200, { sub: 'a', lock: {} }], [200, { sub: 'a', lock: null }]] as const) {
    assert.equal(lockOfMe(status, body, 'a'), 'noAnswer', `${status} ${JSON.stringify(body)}`);
  }
});

test("3.C16: the check's answers, as chino-api gives them", () => {
  assert.deepEqual(checkAnswer(204, null, null), { kind: 'right' });
  assert.deepEqual(checkAnswer(409, { error: 'no_code', detail: 'x' }, null), { kind: 'noCode' });
  assert.deepEqual(checkAnswer(403, { error: 'wrong_code', values: { triesLeft: 3 }, detail: 'x' }, null), { kind: 'wrong', triesLeft: 3 });
  assert.deepEqual(checkAnswer(429, { error: 'locked', values: { retryAfterSeconds: 840 } }, '900'), { kind: 'locked', seconds: 840 });
  assert.deepEqual(checkAnswer(429, null, '60'), { kind: 'locked', seconds: 60 });
  assert.deepEqual(checkAnswer(429, null, null), { kind: 'locked', seconds: 900 });
  assert.deepEqual(checkAnswer(401, null, null), { kind: 'refused' });
  assert.deepEqual(checkAnswer(503, null, '1'), { kind: 'busy' });
  // From another origin the Retry-After isn't shown: the body's words.
  assert.deepEqual(checkAnswer(503, 'account lock busy', null), { kind: 'busy' });
  for (const [status, body] of [[503, null], [500, {}], [404, null], [400, { error: 'code_form' }], [403, {}], [403, { error: 'wrong_code' }]] as const) {
    assert.deepEqual(checkAnswer(status, body, null), { kind: 'noAnswer' }, `${status} ${JSON.stringify(body)}`);
  }
});

/** A check with a clock of its own: `tick` moves it. */
function rig(answers: (CheckAnswer | 'never')[], renewal: Renewal = 'renewed') {
  let now = 0;
  let timers: { at: number; then: () => void }[] = [];
  const sent: number[] = [];
  let renewed = 0;
  let got: CheckAnswer | null = null;
  void checkCode(
    () => {
      sent.push(now);
      const next = answers.shift() ?? { kind: 'noAnswer' as const };
      return next === 'never' ? new Promise<CheckAnswer>(() => undefined) : Promise.resolve(next);
    },
    async () => (renewed++, renewal),
    (ms, then) => {
      const timer = { at: now + ms, then };
      timers.push(timer);
      return () => {
        timers = timers.filter((t) => t !== timer);
      };
    },
  ).then((answer) => (got = answer));
  const settle = () => new Promise((done) => setTimeout(done, 0));
  return {
    sent,
    got: () => got,
    renewed: () => renewed,
    timers: () => timers.length,
    settle,
    async tick(ms: number) {
      await settle();
      now += ms;
      for (const t of timers.filter((x) => x.at <= now)) {
        timers = timers.filter((x) => x !== t);
        t.then();
      }
      await settle();
    },
  };
}

test('3.C16: a busy server gets the code once more after a second, then it is no answer', async () => {
  const twice = rig([{ kind: 'busy' }, { kind: 'right' }]);
  await twice.tick(BUSY_WAIT_MS - 1);
  assert.equal(twice.sent.length, 1);
  await twice.tick(1);
  assert.deepEqual(twice.sent, [0, BUSY_WAIT_MS]);
  assert.deepEqual(twice.got(), { kind: 'right' });

  const busy = rig([{ kind: 'busy' }, { kind: 'busy' }, { kind: 'right' }]);
  await busy.tick(BUSY_WAIT_MS);
  await busy.tick(BUSY_WAIT_MS);
  assert.equal(busy.sent.length, 2);
  assert.deepEqual(busy.got(), { kind: 'noAnswer' });
});

test("3.C16: an account's sign-in the server doesn't take is renewed once, then the code sent again", async () => {
  const renewed = rig([{ kind: 'refused' }, { kind: 'wrong', triesLeft: 4 }]);
  await renewed.settle();
  assert.equal(renewed.renewed(), 1);
  assert.deepEqual(renewed.got(), { kind: 'wrong', triesLeft: 4 });
  assert.equal(renewed.timers(), 0, 'the limit is stopped');

  const refused = rig([{ kind: 'refused' }], 'refused');
  await refused.settle();
  assert.deepEqual(refused.got(), { kind: 'refused' });
  const silent = rig([{ kind: 'refused' }], 'noAnswer');
  await silent.settle();
  assert.deepEqual(silent.got(), { kind: 'noAnswer' });
  const still = rig([{ kind: 'refused' }, { kind: 'refused' }]);
  await still.settle();
  assert.deepEqual(still.got(), { kind: 'noAnswer' });
});

test('3.C16: a check not answered in its time is no answer', async () => {
  const slow = rig(['never']);
  await slow.tick(CHECK_LIMIT_MS - 1);
  assert.equal(slow.got(), null);
  await slow.tick(1);
  assert.deepEqual(slow.got(), { kind: 'noAnswer' });
});

test('3.C16: a sign-in renewed past the time limit sends no code any more', async () => {
  let renewed: (how: Renewal) => void = () => undefined;
  let sent = 0;
  let limit: () => void = () => undefined;
  const answer = checkCode(
    async () => (sent++, { kind: 'refused' }),
    () => new Promise<Renewal>((done) => (renewed = done)),
    (_ms, then) => ((limit = then), () => undefined),
  );
  await new Promise((done) => setTimeout(done, 0));
  limit();
  renewed('renewed');
  await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(await answer, { kind: 'noAnswer' });
  assert.equal(sent, 1);
});

test('3.C16: what choosing an account comes to; without the server only one whose last answer said no code opens', () => {
  assert.equal(openingOf('set', false), 'code');
  assert.equal(openingOf('none', true), 'open');
  assert.equal(openingOf('refused', false), 'signIn');
  assert.equal(openingOf('noAnswer', false), 'open');
  assert.equal(openingOf('noAnswer', true), 'needsServer');
  assert.equal(openingOf('noAnswer', undefined), 'needsServer');
});

test('3.C16: back after 15 minutes or more, who\'s watching asks again where an account has a code and the TV holds two', () => {
  const two = [{ lockSet: false }, { lockSet: true }];
  assert.equal(awayAsks(two, 0, AWAY_MS, true), true);
  assert.equal(awayAsks(two, 0, AWAY_MS - 1, true), false);
  assert.equal(awayAsks(two, null, AWAY_MS, true), false);
  assert.equal(awayAsks([{ lockSet: true }], 0, AWAY_MS, true), false, 'the one account, open, asks nothing');
  assert.equal(awayAsks([{ lockSet: true }], 0, AWAY_MS, false), true, 'nobody open: what was typed goes');
  assert.equal(awayAsks([{ lockSet: false }, { lockSet: false }], 0, AWAY_MS, true), false);
  assert.equal(awayAsks([{ lockSet: false }, {}], 0, AWAY_MS, true), true, 'a code the server has not said of counts');
});

test('3.C16: a clock set back while the app was away asks', () => {
  const two = [{ lockSet: false }, { lockSet: true }];
  assert.equal(awayAsks(two, AWAY_MS, AWAY_MS - 1, true), true);
  assert.equal(awayAsks(two, AWAY_MS, AWAY_MS, true), false);
});

test('3.5.5: the seconds of a stop, rounded up to minutes; under 60 none', () => {
  assert.deepEqual([900, 899, 61, 60, 59, 0].map(minutesLeft), [15, 15, 2, 1, 0, 0]);
});

test("the installation id is 16 bytes in hex", () => {
  const id = installationIdOf(new Uint8Array([0, 1, 15, 16, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 9]));
  assert.equal(id, '00010f10ff0000000000000000000009');
  assert.equal(isInstallationId(id), true);
  for (const bad of [null, '', 'x'.repeat(32), id.slice(1), id.toUpperCase()]) assert.equal(isInstallationId(bad), false, String(bad));
});
