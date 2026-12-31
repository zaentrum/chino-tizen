// What the TV's player does of another device's asks, and what its beat says
// of it for the others (spec/portal/people.md, A person's own devices). An ask
// is done by the same code as the remote's keys and the player's buttons, and
// answered with the state after it, or with why it could not be. chino-web's
// lib/deviceAsks.ts, with what this player does. Pure: deviceAsks.test.ts runs
// it under node --test.

import type { InfoAudioTrack } from './audio.ts';
import type { Ask } from './deviceStream.ts';
import type { PlayReport } from './playSession.ts';
import { normalizeLanguage } from './subtitles.ts';

/** What this player does of the asks, as its connection says. No `volume`:
 *  that is the TV's own remote's. No `previous`: the player has no way to the
 *  episode before. No `start` and no `handover` yet. */
export const DEVICE_CAN: readonly string[] = [
  'play',
  'pause',
  'seek',
  'back',
  'forward',
  'skip',
  'next',
  'audio',
  'subtitles',
  'stop',
];

export type PlayerStateName = 'playing' | 'paused' | 'loading';

/** A part a press can skip. */
export type Part = 'intro' | 'recap' | 'credits';

export function partOf(kind: string | null | undefined): Part | null {
  const k = (kind ?? '').toLowerCase();
  return k === 'intro' || k === 'recap' || k === 'credits' ? k : null;
}

/** back and forward are this far. */
export const STEP_SECONDS = 10;

/** What is answered to an ask. */
export interface Answer {
  done: boolean;
  state?: PlayerStateName;
  positionSec?: number;
  reason?: string;
}

/** An ask's answer, and what is left to do once it is on its way: the ask
 *  that leaves the player. */
export interface Obeyed {
  answer: Answer;
  after?: () => void;
}

/** The player as an ask works it: each the same as a key or a button. */
export interface AskedControls {
  /** Why nothing but `stop` can be done just now: no picture yet, or the
   *  player gave up; null where it can. */
  stuck(): string | null;
  state(): PlayerStateName;
  /** The title played to its end. */
  ended(): boolean;
  /** Seconds into the title - where a jump not made yet goes - and its
   *  length, 0 where not known yet. */
  position(): number;
  duration(): number;
  play(): void;
  pause(): void;
  /** To the second, and back or forward by `seconds`. */
  seek(seconds: number): void;
  step(seconds: number): void;
  /** The part on screen that can be skipped. */
  part(): Part | null;
  skip(): void;
  /** Finds the episode after this one and gives what opens it, with who asked
   *  for it; null where there is none. */
  next(sender: string): Promise<(() => void) | null>;
  /** Whether the player knows which tracks of this kind there are. */
  tracksKnown(kind: 'audio' | 'subtitles'): boolean;
  /** false where the player has no track of that name. */
  audio(track: string): boolean;
  subtitles(track: string | null): boolean;
  /** Leaves the player, as the remote's Stop does. */
  leave(): void;
}

export const refused = (reason: string): Obeyed => ({ answer: { done: false, reason } });
const notNow = () => refused('not_now');
const cannot = () => refused('cannot_play');

/** Does `ask` with `player`. null where the ask stopped holding while it was
 *  being done: it is not carried out, and not answered. */
export async function obeyAsk(ask: Ask, player: AskedControls, holds: () => boolean): Promise<Obeyed | null> {
  if (!holds()) return null;
  // Stop leaves the player whatever it shows.
  if (ask.do === 'stop') {
    return { answer: { done: true, positionSec: Math.floor(player.position()) }, after: () => player.leave() };
  }
  const stuck = player.stuck();
  if (stuck) return refused(stuck);
  const done = (): Obeyed => ({
    answer: { done: true, state: player.state(), positionSec: Math.floor(player.position()) },
  });
  const jump = (act: () => void): Obeyed => {
    if (!player.duration()) return notNow();
    act();
    return done();
  };
  // A track the player hasn't got: unless it doesn't know its tracks yet.
  const track = (kind: 'audio' | 'subtitles') => (player.tracksKnown(kind) ? cannot() : notNow());
  switch (ask.do) {
    case 'play':
      if (player.ended()) return notNow();
      player.play();
      return done();
    case 'pause':
      player.pause();
      // A player that did not take it - its stream just being opened anew.
      return player.state() === 'paused' ? done() : notNow();
    case 'back':
      return jump(() => player.step(-STEP_SECONDS));
    case 'forward':
      return jump(() => player.step(STEP_SECONDS));
    case 'seek': {
      const to = ask.positionSec;
      return to === undefined ? notNow() : jump(() => player.seek(to));
    }
    case 'skip': {
      // It names its part: a late press skips nothing else.
      const part = player.part();
      if (part === null || part !== ask.part) return notNow();
      player.skip();
      return done();
    }
    case 'next': {
      const open = await player.next(ask.from ?? '');
      // Looked for meanwhile: late is late.
      if (!holds()) return null;
      return open ? { answer: { done: true, state: 'loading', positionSec: 0 }, after: open } : notNow();
    }
    case 'audio':
      if (typeof ask.track !== 'string') return cannot();
      return player.audio(ask.track) ? done() : track('audio');
    case 'subtitles':
      if (ask.track === undefined) return cannot();
      return player.subtitles(ask.track) ? done() : track('subtitles');
    default:
      return cannot();
  }
}

// ---- the names of the tracks -------------------------------------------------

const TRACK_NAME = /^[A-Za-z0-9._:/-]{1,64}$/;

/** A beat with a name the server does not take is refused whole: such a name
 *  is left out. */
export function fittingName(name: string | null | undefined): string | undefined {
  return typeof name === 'string' && TRACK_NAME.test(name) ? name : undefined;
}

/** The folder of a rendition's playlist beside the master's, as the master
 *  addresses it: "a0", "audio/1". */
export function renditionFolder(playlist: string | undefined, master: string): string | undefined {
  if (!playlist || !master) return undefined;
  try {
    const at = new URL(playlist, master).pathname;
    const beside = new URL(master).pathname.replace(/[^/]*$/, '');
    if (at.slice(0, beside.length) !== beside) return undefined;
    const rest = at.slice(beside.length);
    const cut = rest.lastIndexOf('/');
    return cut > 0 ? decodeURIComponent(rest.slice(0, cut)) : undefined;
  } catch {
    return undefined;
  }
}

/** A subtitle of the player's as every app names it: the server's id, and
 *  "emb:4" for a stream of the file, which this player calls "emb-4". */
export function subtitleName(id: string): string {
  return id.replace(/^emb-(\d+)$/, 'emb:$1');
}

/** An engine's audio tracks by their names, by the track's id; one whose name
 *  can't be told for certain has none. The browser's player knows the address
 *  of each one's playlist. AVPlay names no track: its tracks are those of
 *  /play/info's list, in the master's order, where the two line up - as many,
 *  each with its folder, none in another language, nor, in a list that is one
 *  audio group, of another channel count. */
export function audioNames(
  tracks: readonly { id: string; url?: string; lang?: string; channels?: number }[],
  info: readonly InfoAudioTrack[] | null | undefined,
  master: string,
): Map<string, string> {
  const names = new Map<string, string>();
  const rows = info ?? [];
  const differ = (a: string, b: string) => a !== '' && b !== '' && a !== b;
  const linedUp =
    rows.length === tracks.length &&
    rows.every((r, i) => {
      const t = tracks[i];
      return (
        !!r?.rendition &&
        !differ(normalizeLanguage(t.lang), normalizeLanguage(r.language)) &&
        !(r.group && t.channels && r.channels && t.channels !== r.channels)
      );
    });
  tracks.forEach((t, i) => {
    const name = fittingName(t.url ? renditionFolder(t.url, master) : linedUp ? rows[i].rendition : undefined);
    if (name !== undefined) names.set(t.id, name);
  });
  return names;
}

// ---- the beat ----------------------------------------------------------------

export interface BeatFacts {
  loading: boolean;
  /** The player knows where it stands. */
  known: boolean;
  positionSec: number;
  durationSec: number;
  rate: number;
  /** The names of the tracks: undefined for one that can't be told, and the
   *  subtitle null for none. */
  audio: string | undefined;
  subtitle: string | null | undefined;
  part: Part | null;
}

/** A beat that says what the others are shown, for a server that says
 *  features.devices: an older one refuses `loading`. */
export function fullReport(base: PlayReport, f: BeatFacts): PlayReport {
  const audio = fittingName(f.audio);
  const subtitle = f.subtitle === null ? null : fittingName(f.subtitle);
  return {
    ...base,
    state: base.state === 'playing' && f.loading ? 'loading' : base.state,
    // With every state, the start too: the others count the bar on from it.
    ...(f.known ? { positionSec: Math.max(0, Math.floor(f.positionSec)) } : {}),
    ...(f.durationSec > 0 ? { durationSec: Math.round(f.durationSec) } : {}),
    rate: f.rate,
    ...(audio !== undefined ? { audio } : {}),
    ...(subtitle !== undefined ? { subtitle } : {}),
    part: f.part,
  };
}
