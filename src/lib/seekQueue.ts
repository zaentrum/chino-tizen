// AVPlay seeks one at a time. seekTo answers later, by one of its two
// callbacks, and a seekTo made before that is refused: on a TV the refused
// call's error callback runs at once (InvalidValuesError
// PLAYER_ERROR_SEEK_FAILED, nothing is thrown), the seek under way goes on
// alone, and its answer arrives on the callbacks of the newest call. With a
// stream that is slow to deliver, a seek is under way for many seconds. So
// one seek is under way at a time; of those asked for meanwhile the latest
// follows its answer (the player's targets are absolute and already add up,
// @/lib/seek), and an error is never taken for an answer: the target stays
// and is made again. Pure: seekQueue.test.ts runs it under node --test.

/** How long a seek's answer is waited for before the next one is tried. */
export const SEEK_ANSWER_MS = 8_000;

/** How soon a seek AVPlay refused is made again, and how often: a minute in
 *  all, twice as long as a stalled stream takes to fail on a TV. */
export const SEEK_AGAIN_MS = 500;
export const SEEK_TRIES = 120;

/** A playhead this far past the target: the seek was made, answered or not.
 *  One further off than the second figure is from before a seek back. */
export const SEEK_PLAYED_MS = 1_500;
export const SEEK_PLAYED_WITHIN_MS = 8_000;

/** AVPlay's seekTo: the target in milliseconds, and its two callbacks. */
export type SeekTo = (ms: number, done: () => void, failed: () => void) => void;

export interface SeekQueue {
  /** Seeks to `ms`: at once, else after the seek under way. */
  seek(ms: number): void;
  /** The target asked for that the player has not answered; null for none.
   *  A stream that is started again goes on there. */
  pending(): number | null;
  /** The stream plays at `ms`. */
  played(ms: number): void;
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
  // The target that waits to be made; null for none.
  let waiting: number | null = null;
  // The latest target asked for, until the player answers it; and the one it
  // took last.
  let wanted: number | null = null;
  let taken: number | null = null;
  // A seek is under way, or one refused is to be made again.
  let busy = false;
  // Another with each seek made and answered: a late answer is nobody's.
  let turn = 0;
  let timer: unknown = null;
  let refused = 0;

  const stopTimer = (): void => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  const drop = (): void => {
    stopTimer();
    turn++;
    waiting = wanted = taken = null;
    busy = false;
    refused = 0;
  };

  const next = (): void => {
    stopTimer();
    busy = false;
    if (waiting === null) return;
    const ms = waiting;
    waiting = null;
    busy = true;
    const mine = ++turn;
    let refusedNow = false;
    const done = (): void => {
      if (mine !== turn) return;
      turn++;
      refused = 0;
      // On a refused call's callback this is the answer of the seek that was
      // under way: ours still waits.
      if (!refusedNow && wanted === ms) wanted = null;
      next();
    };
    // Not an answer: this turn stays open for the one of the seek under way.
    const refuse = (): void => {
      if (mine !== turn || refusedNow) return;
      refusedNow = true;
      if (waiting === null) waiting = ms;
      stopTimer();
      if (++refused > SEEK_TRIES) drop();
      else timer = timers.set(next, SEEK_AGAIN_MS);
    };
    try {
      seekTo(ms, done, refuse);
    } catch {
      refuse();
      return;
    }
    if (refusedNow || mine !== turn) return;
    taken = ms;
    issued();
    // A firmware that never answers must not hold the next seek for good.
    timer = timers.set(next, SEEK_ANSWER_MS);
  };

  return {
    seek(ms) {
      waiting = wanted = ms;
      if (!busy) next();
    },
    pending: () => wanted,
    played(ms) {
      if (wanted === null || wanted !== taken) return;
      if (ms >= wanted + SEEK_PLAYED_MS && ms <= wanted + SEEK_PLAYED_WITHIN_MS) wanted = null;
    },
    reset: drop,
  };
}
