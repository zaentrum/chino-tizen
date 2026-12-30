// AVPlay seeks one at a time. seekTo is asynchronous, and until it has
// answered AVPlay allows no other call (Samsung's AVPlay reference: wait for
// one of its two callbacks): a seekTo made meanwhile is refused, and the
// press that asked for it was lost - a 30 s jump pressed while the one before
// still buffered did nothing. So one seek is under way at a time; of those
// asked for meanwhile the latest follows its answer (the player's targets are
// absolute and already add up, @/lib/seek). Pure: seekQueue.test.ts runs it
// under node --test.

/** How long a seek's answer is waited for before the next one goes. */
export const SEEK_ANSWER_MS = 8_000;

/** How soon a seek AVPlay refused is made again, and how often. */
export const SEEK_AGAIN_MS = 250;
export const SEEK_TRIES = 20;

/** AVPlay's seekTo: the target in milliseconds, and what it calls once. */
export type SeekTo = (ms: number, done: () => void, failed: () => void) => void;

export interface SeekQueue {
  /** Seeks to `ms`: at once, else after the seek under way. */
  seek(ms: number): void;
  /** A new stream, or none: what was waited for and asked for is dropped. */
  reset(): void;
}

/** A clock's timers: the page's, or a test's. */
export interface Timers {
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
}

const PAGE_TIMERS: Timers = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/** `issued` is told each seek AVPlay took. */
export function createSeekQueue(seekTo: SeekTo, issued: () => void, timers: Timers = PAGE_TIMERS): SeekQueue {
  // The target that waits; null for none.
  let waiting: number | null = null;
  // A seek is under way, or one refused is to be made again.
  let busy = false;
  // Another with each seek made and ended: a late answer is nobody's.
  let turn = 0;
  let timer: unknown = null;
  let refused = 0;

  const stopTimer = (): void => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  const next = (): void => {
    stopTimer();
    busy = false;
    if (waiting === null) return;
    const ms = waiting;
    waiting = null;
    busy = true;
    const mine = ++turn;
    const answered = (): void => {
      if (mine !== turn) return;
      turn++;
      next();
    };
    try {
      seekTo(ms, answered, answered);
    } catch {
      // Another call is under way, one this queue did not make: once more.
      if (++refused > SEEK_TRIES) {
        refused = 0;
        busy = false;
        return;
      }
      waiting = ms;
      timer = timers.set(next, SEEK_AGAIN_MS);
      return;
    }
    refused = 0;
    issued();
    // A firmware that never answers must not hold the next seek for good.
    if (mine === turn) timer = timers.set(answered, SEEK_ANSWER_MS);
  };

  return {
    seek(ms) {
      waiting = ms;
      if (!busy) next();
    },
    reset() {
      stopTimer();
      turn++;
      waiting = null;
      busy = false;
      refused = 0;
    },
  };
}
