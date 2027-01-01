// The audio and subtitles picked for a title, kept by the server with its
// resume point (11.C56): what goes over the wire, and how a stored pick is
// found again among this title's tracks - by language and kind (commentary,
// described, SDH, forced), never by index, name or label. Pure:
// resumePicks.test.ts runs it under node --test.

import { wireLanguage } from './accountSettings.ts';
import { trackLanguage } from './audio.ts';
import { normalizeLanguage } from './subtitles.ts';

/** A tag as the account settings write it (16.4.1): the shortest, "de" for
 *  "ger", with the script or region it names ("zh-Hant"); "und" when it
 *  names no language. */
function tagOf(value: string | undefined): string {
  return wireLanguage(value, 'audio_language') ?? 'und';
}

/** Of two spellings of one track's language, the one that says more. */
function fuller(a: string | undefined, b: string | undefined): string {
  const x = tagOf(a);
  const y = tagOf(b);
  return x === 'und' || y.indexOf(`${x}-`) === 0 ? y : x;
}

/** How well a track's tag answers a stored one: 2 the same tag, 1 the same
 *  language where one of the two names no script or region, 0 not at all -
 *  two different scripts or regions among them. */
function languageFit(stored: string, track: string): number {
  const a = tagOf(stored);
  const b = tagOf(track);
  if (a === b) return 2;
  const base = a.split('-')[0];
  return base === b.split('-')[0] && (a === base || b === base) ? 1 : 0;
}

export interface AudioPick {
  /** As the account settings write it ("de", "pt-BR"); "und" when unknown. */
  language: string;
  commentary: boolean;
  described: boolean;
}

export type SubtitlePick =
  | { language: 'off' }
  | { language: string; sdh: boolean; forced: boolean; commentary: boolean };

/** `tracks` of GET and POST /items/{id}/progress. A member that is absent
 *  keeps what the server has stored. */
export interface TrackPicks {
  audio?: AudioPick;
  subtitle?: SubtitlePick;
}

/** The server's `tracks`, as far as it can be read; {} from a server that
 *  sends none. */
export function readPicks(value: unknown): TrackPicks {
  const o = (value ?? {}) as { audio?: unknown; subtitle?: unknown };
  const out: TrackPicks = {};
  const a = o.audio as Record<string, unknown> | null | undefined;
  if (a && typeof a.language === 'string' && a.language) {
    out.audio = { language: a.language, commentary: a.commentary === true, described: a.described === true };
  }
  const s = o.subtitle as Record<string, unknown> | null | undefined;
  if (s && typeof s.language === 'string' && s.language) {
    out.subtitle =
      s.language === 'off'
        ? { language: 'off' }
        : { language: s.language, sdh: s.sdh === true, forced: s.forced === true, commentary: s.commentary === true };
  }
  return out;
}

/** What /play/info says of an audio track's kind; a missing field is false. */
export interface AudioKindRow {
  language?: string;
  name?: string;
  commentary?: boolean;
  described?: boolean;
}

interface EngineAudio {
  id: string;
  lang?: string;
  name?: string;
  label?: string;
  channels?: number;
}

/** The /play/info row of the engine's track `i`: the one of its name, else
 *  the one at its place where the two lists line up. */
function rowOf(tracks: readonly EngineAudio[], i: number, rows: readonly AudioKindRow[]): AudioKindRow | undefined {
  const name = tracks[i].name;
  const named = name ? rows.filter((r) => r.name === name) : [];
  if (named.length === 1) return named[0];
  const linedUp =
    rows.length === tracks.length &&
    rows.every((r, at) => {
      const a = normalizeLanguage(tracks[at].lang);
      const b = normalizeLanguage(r.language);
      return !a || !b || a === b;
    });
  return linedUp ? rows[i] : undefined;
}

function audioAt(tracks: readonly EngineAudio[], i: number, rows: readonly AudioKindRow[]): AudioPick {
  const row = rowOf(tracks, i, rows);
  return {
    language: fuller(tagOf(tracks[i].lang) === 'und' ? trackLanguage(tracks[i]) : tracks[i].lang, row?.language),
    commentary: row?.commentary === true,
    described: row?.described === true,
  };
}

/** The pick the viewer made with the engine's track `id`. */
export function audioPickOf(
  tracks: readonly EngineAudio[],
  id: string,
  rows: readonly AudioKindRow[] | null | undefined,
): AudioPick | undefined {
  const i = tracks.findIndex((t) => t.id === id);
  return i < 0 ? undefined : audioAt(tracks, i, rows ?? []);
}

/**
 * The place among the engine's tracks of the one a stored pick names, or -1
 * where the title has none such. The exact tag goes first; of several equal
 * ones - a 5.1 and its stereo twin - the one with the most channels, as this
 * TV starts a title (11.14.1).
 */
export function findAudio(
  tracks: readonly EngineAudio[],
  pick: AudioPick,
  rows: readonly AudioKindRow[] | null | undefined,
): number {
  let found = -1;
  let best = 0;
  for (let i = 0; i < tracks.length; i++) {
    const t = audioAt(tracks, i, rows ?? []);
    if (t.commentary !== pick.commentary || t.described !== pick.described) continue;
    const fit = languageFit(pick.language, t.language);
    if (fit === 0 || fit < best) continue;
    if (fit > best || (tracks[i].channels ?? 2) > (tracks[found].channels ?? 2)) found = i;
    best = fit;
  }
  return found;
}

interface ListedSubtitle {
  id: string;
  lang: string;
  /** The tag as the track gives it, where it names a script or a region. */
  tag?: string;
  forced?: boolean;
  sdh?: boolean;
  commentary?: boolean;
}

/** The pick the viewer made: a listed track, or Off (null). */
export function subtitlePickOf(tracks: readonly ListedSubtitle[], id: string | null): SubtitlePick | undefined {
  if (id === null) return { language: 'off' };
  const t = tracks.find((track) => track.id === id);
  if (!t) return undefined;
  return {
    language: tagOf(t.tag || t.lang),
    sdh: !!t.sdh,
    forced: !!t.forced,
    commentary: !!t.commentary,
  };
}

/**
 * What a stored pick turns on: null for Off, the listed track of its language
 * and kind, or undefined where the title has none such (the settings apply).
 * A forced track is in no list (12.C4), so no pick finds one.
 */
export function findSubtitle(tracks: readonly ListedSubtitle[], pick: SubtitlePick): string | null | undefined {
  if (!('sdh' in pick)) return null;
  if (pick.forced) return undefined;
  const kind = tracks.filter((t) => !t.forced && !!t.sdh === pick.sdh && !!t.commentary === pick.commentary);
  const fit = (t: ListedSubtitle) => languageFit(pick.language, t.tag || t.lang);
  return (kind.find((t) => fit(t) === 2) ?? kind.find((t) => fit(t) === 1))?.id;
}
