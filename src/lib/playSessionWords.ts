// What a player says when an account's limits refuse a stream, or end one
// (spec/chino/errors.md, When an account's limits refuse, change 17.C16): the
// words of the specification, and the ones every app says alike. Pure:
// playSessionWords.test.ts runs it under node --test.

import { listFailedSentence } from './addonPages.ts';
import { PLAYER_WORDS } from './playerWords.ts';

export const PLAY_SESSION_WORDS = {
  /** The screen in the player's place: its title, and its one button. */
  stopped: 'this stream was stopped',
  back: 'back',
  stoppedByAdmin: 'An admin of this server stopped it.',
  stoppedBySelf: 'It was stopped from another device of this account.',
  /** A title this account can't see, or one that was removed. */
  gone: "this title isn't in the library anymore",
  /** The dialog before a title the account may not start yet. */
  elsewhere: 'playing elsewhere',
  stop: 'stop',
  cancel: 'cancel',
  couldntStop: "Couldn't stop that stream.",
} as const;

/** Who stopped it. */
export function stoppedSentence(s: { by: 'admin' | 'self'; name?: string }): string {
  if (s.by === 'self') return PLAY_SESSION_WORDS.stoppedBySelf;
  return s.name ? `${s.name}, an admin of this server, stopped it.` : PLAY_SESSION_WORDS.stoppedByAdmin;
}

/** How many devices the account plays on at once, and that it does. */
export function elsewhereSentence(maxStreams: number): string {
  if (maxStreams <= 1) return 'This account plays on 1 device at a time, and it is playing.';
  const all = maxStreams === 2 ? 'both are' : `all ${maxStreams} are`;
  return `This account plays on ${maxStreams} devices at once, and ${all} playing.`;
}

/** "since 18:42", "paused since 18:42"; '' for a time that can't be read. */
export function sinceWords(startedAt: string | undefined, state: string | undefined): string {
  const at = startedAt ? new Date(startedAt) : null;
  if (!at || Number.isNaN(at.getTime())) return '';
  const two = (n: number) => (n < 10 ? `0${n}` : String(n));
  const time = `${two(at.getHours())}:${two(at.getMinutes())}`;
  return `${state === 'paused' ? 'paused since' : 'since'} ${time}`;
}

/** What a stop button is called where it is read out: its own row's. */
export function stopLabel(device: string, title: string): string {
  return [PLAY_SESSION_WORDS.stop, device, title].filter(Boolean).join(', ');
}

/** The banner of a stream that couldn't be stopped: what didn't happen, then
 *  why, in chapter 17's sentence. */
export function couldntStop(status: number | null): string {
  const why = status === 401 ? PLAYER_WORDS.signInRefused : listFailedSentence(status);
  return `${PLAY_SESSION_WORDS.couldntStop} ${why}`;
}
