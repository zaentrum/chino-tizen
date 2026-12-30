import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSeekQueue, SEEK_AGAIN_MS, SEEK_ANSWER_MS, SEEK_TRIES, type Timers } from './seekQueue.ts';

/** An AVPlay that answers when the test says, and refuses a seekTo while one
 *  is under way; and timers the test runs. */
function setup() {
  const taken: number[] = [];
  let issued = 0;
  let answer: { done: () => void; failed: () => void } | null = null;
  let other = false;
  let due: { run: () => void; ms: number; id: number }[] = [];
  let ids = 0;
  const timers: Timers = {
    set: (run, ms) => {
      due.push({ run, ms, id: ++ids });
      return ids;
    },
    clear: (id) => {
      due = due.filter((t) => t.id !== id);
    },
  };
  const queue = createSeekQueue(
    (ms, done, failed) => {
      if (answer || other) throw new Error('InvalidAccessError');
      taken.push(ms);
      answer = { done, failed };
    },
    () => issued++,
    timers,
  );
  const reply = (how: 'done' | 'failed' = 'done') => {
    const a = answer!;
    answer = null;
    a[how]();
  };
  return {
    queue,
    taken,
    reply,
    issued: () => issued,
    due: () => due.map((t) => t.ms),
    run: () => {
      const [first, ...rest] = due;
      due = rest;
      first.run();
    },
    /** Another call of the app's is under way, or no longer. */
    busyElsewhere: (on: boolean) => {
      other = on;
    },
    forget: () => {
      answer = null;
    },
  };
}

test('a seek asked for while one is under way follows its answer, the latest one alone', () => {
  const s = setup();
  s.queue.seek(30_000);
  s.queue.seek(60_000);
  s.queue.seek(90_000);
  assert.deepEqual(s.taken, [30_000]);
  s.reply();
  assert.deepEqual(s.taken, [30_000, 90_000]);
  s.reply();
  assert.deepEqual(s.taken, [30_000, 90_000]);
  assert.equal(s.issued(), 2);
  assert.deepEqual(s.due(), []);
});

test('a seek that failed frees the next one too', () => {
  const s = setup();
  s.queue.seek(1_000);
  s.queue.seek(2_000);
  s.reply('failed');
  assert.deepEqual(s.taken, [1_000, 2_000]);
});

test('a refused seek is made again, not lost', () => {
  const s = setup();
  s.busyElsewhere(true);
  s.queue.seek(44_000);
  assert.deepEqual(s.taken, []);
  assert.equal(s.issued(), 0);
  assert.deepEqual(s.due(), [SEEK_AGAIN_MS]);
  s.busyElsewhere(false);
  s.run();
  assert.deepEqual(s.taken, [44_000]);
  assert.equal(s.issued(), 1);
});

test('a seek refused over and over is given up, and the next one goes', () => {
  const s = setup();
  s.busyElsewhere(true);
  s.queue.seek(5_000);
  for (let i = 0; i < SEEK_TRIES; i++) s.run();
  assert.deepEqual(s.due(), []);
  s.busyElsewhere(false);
  s.queue.seek(6_000);
  assert.deepEqual(s.taken, [6_000]);
});

test('an answer that never comes holds the next seek for a while only', () => {
  const s = setup();
  s.queue.seek(10_000);
  s.queue.seek(20_000);
  assert.deepEqual(s.due(), [SEEK_ANSWER_MS]);
  s.forget();
  s.run();
  assert.deepEqual(s.taken, [10_000, 20_000]);
});

test('a new stream drops what the one before still had', () => {
  let late: () => void = () => undefined;
  const calls: number[] = [];
  const queue = createSeekQueue(
    (ms, done) => {
      calls.push(ms);
      late = done;
    },
    () => undefined,
    { set: () => 1, clear: () => undefined },
  );
  queue.seek(10_000);
  queue.seek(20_000);
  queue.reset();
  late();
  assert.deepEqual(calls, [10_000]);
  queue.seek(30_000);
  assert.deepEqual(calls, [10_000, 30_000]);
});
