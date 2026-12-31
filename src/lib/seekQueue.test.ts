import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSeekQueue, SEEK_AGAIN_MS, SEEK_ANSWER_MS, SEEK_PLAYED_MS, SEEK_TRIES, type Timers } from './seekQueue.ts';

/** AVPlay as a TV answers: one seek under way; a seekTo made meanwhile runs
 *  its error callback at once, and the answer of the seek under way arrives on
 *  the newest call's callbacks. The clock is the test's. */
function tv() {
  const taken: number[] = [];
  const calls: number[] = [];
  let issued = 0;
  let under: number | null = null;
  let newest: { done: () => void; failed: () => void } | null = null;
  let now = 0;
  let due: { run: () => void; at: number; id: number }[] = [];
  let ids = 0;
  const timers: Timers = {
    set: (run, ms) => {
      due.push({ run, at: now + ms, id: ++ids });
      return ids;
    },
    clear: (id) => {
      due = due.filter((t) => t.id !== id);
    },
  };
  const queue = createSeekQueue(
    (ms, done, failed) => {
      calls.push(ms);
      newest = { done, failed };
      if (under !== null) return failed();
      under = ms;
      taken.push(ms);
    },
    () => issued++,
    timers,
  );
  return {
    queue,
    /** The targets AVPlay took, and every call made. */
    taken,
    calls,
    issued: () => issued,
    timers: () => due.length,
    /** The clock moves on. */
    pass: (ms: number) => {
      const end = now + ms;
      for (;;) {
        const first = due.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!first) break;
        due = due.filter((t) => t !== first);
        now = first.at;
        first.run();
      }
      now = end;
    },
    /** The seek under way is done, or fails. */
    answer: (how: 'done' | 'failed' = 'done') => {
      under = null;
      newest![how]();
    },
    /** It ends with no callback at all. */
    forget: () => {
      under = null;
    },
  };
}

test('a seek asked for while one is under way follows its answer, the latest one alone', () => {
  const s = tv();
  s.queue.seek(30_000);
  s.queue.seek(60_000);
  s.queue.seek(90_000);
  assert.deepEqual(s.calls, [30_000]);
  s.pass(400);
  s.answer();
  assert.deepEqual(s.taken, [30_000, 90_000]);
  s.answer();
  assert.deepEqual(s.taken, [30_000, 90_000]);
  assert.equal(s.issued(), 2);
  assert.equal(s.queue.pending(), null);
  assert.equal(s.timers(), 0);
});

test('a seek slower than the wait for it loses no later press: it is made once the slow one is done', () => {
  // As on a TV with a stream that stalls: under way for 20 s.
  const s = tv();
  s.queue.seek(30_000);
  s.queue.seek(60_000);
  s.pass(20_000);
  assert.deepEqual(s.taken, [30_000]);
  assert.ok(s.calls.length > 2, 'tried again after the wait, and refused');
  assert.equal(s.queue.pending(), 60_000);
  s.answer();
  assert.deepEqual(s.taken, [30_000, 60_000]);
  assert.equal(s.queue.pending(), 60_000);
  s.answer();
  assert.equal(s.queue.pending(), null);
});

test('a press while a seek the queue no longer waits for is still under way is kept', () => {
  // The seek a stream resumes with, never answered in time.
  const s = tv();
  s.queue.seek(144_000);
  s.pass(SEEK_ANSWER_MS + 1_000);
  s.queue.seek(174_000);
  assert.deepEqual(s.taken, [144_000]);
  s.pass(3_000);
  s.answer();
  assert.deepEqual(s.taken, [144_000, 174_000]);
});

test('the answer that arrives between a refusal and the next try sends the waiting seek at once', () => {
  const s = tv();
  s.queue.seek(10_000);
  s.pass(SEEK_ANSWER_MS);
  s.queue.seek(40_000);
  s.pass(SEEK_AGAIN_MS / 2);
  s.answer();
  assert.deepEqual(s.taken, [10_000, 40_000]);
});

test('a seek that fails is made again, and stays the one to go on at', () => {
  // The stream's connection is failing: the error is the app's to act on, and
  // the start again goes on at the target.
  const s = tv();
  s.queue.seek(184_000);
  s.pass(5_000);
  s.answer('failed');
  assert.equal(s.queue.pending(), 184_000);
  s.pass(SEEK_AGAIN_MS);
  assert.deepEqual(s.taken, [184_000, 184_000]);
});

test('a seek refused for a whole minute is given up, and the next one goes', () => {
  const s = tv();
  s.queue.seek(1_000);
  s.queue.seek(5_000);
  s.pass(SEEK_ANSWER_MS + (SEEK_TRIES + 1) * SEEK_AGAIN_MS);
  assert.equal(s.queue.pending(), null);
  assert.equal(s.timers(), 0);
  s.forget();
  s.queue.seek(6_000);
  assert.deepEqual(s.taken, [1_000, 6_000]);
});

test('a refusal that is thrown is made again too', () => {
  let refuse = true;
  const taken: number[] = [];
  let run = () => {};
  const queue = createSeekQueue(
    (ms) => {
      if (refuse) throw new Error('InvalidAccessError');
      taken.push(ms);
    },
    () => undefined,
    { set: (next) => ((run = next), 1), clear: () => undefined },
  );
  queue.seek(44_000);
  refuse = false;
  run();
  assert.deepEqual(taken, [44_000]);
});

test('an answer that never comes holds the next seek for a while only', () => {
  const s = tv();
  s.queue.seek(10_000);
  s.queue.seek(20_000);
  s.forget();
  s.pass(SEEK_ANSWER_MS);
  assert.deepEqual(s.taken, [10_000, 20_000]);
});

test('a seek the picture plays past is made, answered or not', () => {
  const s = tv();
  s.queue.seek(30_000);
  s.queue.played(30_000);
  assert.equal(s.queue.pending(), 30_000);
  s.queue.played(30_000 + SEEK_PLAYED_MS);
  assert.equal(s.queue.pending(), null);
});

test('a time from before a seek back is not the seek made', () => {
  const s = tv();
  s.queue.seek(70_000);
  s.queue.played(100_000);
  assert.equal(s.queue.pending(), 70_000);
});

test('a new stream drops what the one before still had', () => {
  const s = tv();
  s.queue.seek(10_000);
  s.queue.seek(20_000);
  s.queue.reset();
  assert.equal(s.queue.pending(), null);
  s.answer();
  s.pass(SEEK_ANSWER_MS);
  assert.deepEqual(s.calls, [10_000]);
  s.queue.seek(30_000);
  assert.deepEqual(s.calls, [10_000, 30_000]);
});
