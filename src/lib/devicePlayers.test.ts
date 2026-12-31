// node --test (type stripping, Node >= 22.18): the player's screen as another
// device's asks reach it - one after the other, also where the player is just
// closing - and who asked for the next episode. Excluded from the app's tsc
// program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ASKED_FROM_MS, askQueue, holdAskedFrom, noPlayer, takeAskedFrom, takeAsks } from './devicePlayers.ts';
import type { Answer, Obeyed } from './deviceAsks.ts';
import type { Ask } from './deviceStream.ts';

const ask = (id: string, what = 'pause'): Ask => ({ id, from: null, until: 0, do: what });
const yes = () => true;
const tick = () => new Promise<void>((done) => setImmediate(done));
const settle = async () => {
  for (let i = 0; i < 10; i++) await tick();
};

function queue() {
  const answers: [string, Answer][] = [];
  const log: string[] = [];
  const put = askQueue((id, what) => {
    answers.push([id, what]);
    log.push(`answer ${id}`);
  });
  return { put, answers, log };
}

test('two asks at once: one after the other, each answered', async (t) => {
  const { put, answers, log } = queue();
  const open: (() => void)[] = [];
  t.after(
    takeAsks({
      obey: (a) =>
        new Promise<Obeyed>((done) => {
          log.push(`start ${a.id}`);
          open.push(() => done({ answer: { done: true } }));
        }),
    }),
  );
  put(ask('1'), yes);
  put(ask('2'), yes);
  await settle();
  assert.deepEqual(log, ['start 1']);
  open[0]();
  await settle();
  assert.deepEqual(log, ['start 1', 'answer 1', 'start 2']);
  open[1]();
  await settle();
  assert.deepEqual(answers.map(([id]) => id), ['1', '2']);
});

test('one that ran out while it waited its turn is neither done nor answered', async (t) => {
  const { put, answers, log } = queue();
  let release = () => {};
  t.after(
    takeAsks({
      obey: (a) => {
        log.push(`start ${a.id}`);
        return new Promise<Obeyed>((done) => (release = () => done({ answer: { done: true } })));
      },
    }),
  );
  let second = true;
  put(ask('1'), yes);
  put(ask('2'), () => second);
  await settle();
  second = false;
  release();
  await settle();
  assert.deepEqual(log, ['start 1', 'answer 1']);
  assert.equal(answers.length, 1);
});

test('after an ask that leaves the player, every further one is not_now until the next one is there', async (t) => {
  const { put, answers, log } = queue();
  const leaveIt = takeAsks({
    obey: async (a) => (a.do === 'next' ? { answer: { done: true }, after: () => log.push('left') } : { answer: { done: true } }),
  });
  put(ask('1', 'next'), yes);
  // Sent as the player is just closing.
  put(ask('2', 'pause'), yes);
  await settle();
  assert.deepEqual(log, ['answer 1', 'left', 'answer 2']);
  assert.deepEqual(answers[1], ['2', { done: false, reason: 'not_now' }]);
  leaveIt();
  put(ask('3'), yes);
  await settle();
  assert.deepEqual(answers[2], ['3', { done: false, reason: 'not_now' }]);
  t.after(takeAsks({ obey: async () => ({ answer: { done: true } }) }));
  put(ask('4'), yes);
  await settle();
  assert.deepEqual(answers[3], ['4', { done: true }]);
});

test('the screen that goes does not take the next one with it', async (t) => {
  const { put, answers } = queue();
  const first = takeAsks({ obey: async () => ({ answer: { done: false, reason: 'first' } }) });
  t.after(takeAsks({ obey: async () => ({ answer: { done: true } }) }));
  first();
  put(ask('1'), yes);
  await settle();
  assert.deepEqual(answers, [['1', { done: true }]]);
});

test('no player up: its reason, and stop leaves the page', async (t) => {
  const { put, answers, log } = queue();
  t.after(takeAsks(noPlayer('too_many_streams', () => log.push('left'))));
  put(ask('1', 'play'), yes);
  put(ask('2', 'stop'), yes);
  await settle();
  assert.deepEqual(answers, [
    ['1', { done: false, reason: 'too_many_streams' }],
    ['2', { done: true }],
  ]);
  assert.deepEqual(log, ['answer 1', 'answer 2', 'left']);
});

test('a player that throws answers not_now, and one that gives nothing is not answered; the next ask is done', async (t) => {
  const { put, answers } = queue();
  t.after(
    takeAsks({
      obey: async (a) => {
        if (a.id === '1') throw new Error('no engine');
        if (a.id === '2') return null;
        return { answer: { done: true }, after: () => { throw new Error('left badly'); } };
      },
    }),
  );
  put(ask('1'), yes);
  put(ask('2'), yes);
  put(ask('3'), yes);
  put(ask('4'), yes);
  await settle();
  assert.deepEqual(answers, [
    ['1', { done: false, reason: 'not_now' }],
    ['3', { done: true }],
    ['4', { done: false, reason: 'not_now' }],
  ]);
});

test('who asked for the next episode: its player alone, the same account, once, for 20 seconds', () => {
  holdAskedFrom("Alex's phone", 'e2', 'viewer', 1000);
  assert.equal(takeAskedFrom('e3', 'viewer', 1000), null);
  assert.equal(takeAskedFrom('e2', 'viewer', 1000 + ASKED_FROM_MS - 1), "Alex's phone");
  assert.equal(takeAskedFrom('e2', 'viewer', 1000), null);
  holdAskedFrom('', 'e2', 'viewer', 1000);
  assert.equal(takeAskedFrom('e2', 'viewer', 1000), '');
  holdAskedFrom('x', 'e2', 'viewer', 1000);
  assert.equal(takeAskedFrom('e2', 'other', 1000), null);
  holdAskedFrom('x', 'e2', 'viewer', 1000);
  assert.equal(takeAskedFrom('e2', 'viewer', 1000 + ASKED_FROM_MS), null);
});
