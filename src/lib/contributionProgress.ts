// A progress in what an addon adds (docs/chino, addons in the apps, 19.C21;
// sections 19.6, 19.8, 19.12 and 19.13): how far something on its way is, on
// a list's row and on a page for one thing.
//
// portal-api passes a progress on as numbers - its state always, the share,
// the bytes done and in all, or the episodes, the speed and the seconds left,
// each only where the addon gave one in its range - and the addon's text. The
// TV reads it again as if it hadn't: a value of the wrong kind, below 0 or
// past its limit is left out, never guessed. The app writes the value line
// itself, its numbers in the person's language: the share, then the size or
// the episodes, the speed and the time left, then the addon's text, joined by
// " · ". A page that shows a progress reads its contribution again while it
// is shown: every 5 seconds while one moves, every 30 while all of them wait,
// never while the app is hidden, and no more once none is on its way. A
// screen reader is told a row's or the page's step when it changes, and the
// end of a progress once - never each number.
//
// Read and written as chino-web does (src/lib/contributionProgress.ts), but
// for the units: the engines of the TVs before 2022 (Chromium 56 to 76) have
// no unit style in Intl.NumberFormat (Chromium 77), so the app writes "GB"
// and "MB/s" after the number itself.
//
// Pure: contributionProgress.test.ts runs it under node --test, on answers
// recorded from portal-api and the sample addon (tests/fixtures/recorded/),
// with a clock it moves by hand.

import { plainText } from './contributions.ts';

// ─── what a progress holds ───────────────────────────────────────────────────

/** A progress's state: on its way, waiting, or failed. Drawn blue, grey, red. */
export type ProgressState = 'active' | 'waiting' | 'failed';
const PROGRESS_STATES: readonly ProgressState[] = ['active', 'waiting', 'failed'];

/** The limits of a progress (19.3.5). */
export const PROGRESS_LIMITS = {
  text: 40,
  share: 100,
  /** 30 days, in seconds. */
  left: 30 * 24 * 60 * 60,
  episodes: 9_999,
  /** The failed count of a progress and a row's "more". */
  counts: 9_999,
} as const;

export interface Progress {
  state: ProgressState;
  /** From 0 to 100; null where it isn't known. */
  share: number | null;
  /** Bytes done and bytes in all; null where not given. */
  done: number | null;
  total: number | null;
  /** The episodes of a show that are there, and of how many. */
  episodes: { done: number; of: number } | null;
  /** Bytes a second. */
  speed: number | null;
  /** Seconds still to go. */
  left: number | null;
  /** The addon's own words after the numbers; '' for none. */
  text: string;
  /** How many parts failed: a whole number, 0 kept; null where not given. */
  failed: number | null;
  /** When the client last reported, RFC 3339; '' where not given. */
  lastReport: string;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

/** A number in its range, else null: no number, below 0, or past `most`. */
function amount(v: unknown, most = Number.MAX_SAFE_INTEGER): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= most ? v : null;
}

/** A count of episodes: a whole number in its range, else null. */
function count(v: unknown): number | null {
  const n = amount(v, PROGRESS_LIMITS.episodes);
  return n !== null && Number.isInteger(n) ? n : null;
}

/** A count of anything: a whole number from 0 to 9,999, else null. 0 stays 0. */
export function wholeCount(v: unknown): number | null {
  const n = amount(v, PROGRESS_LIMITS.counts);
  return n !== null && Number.isInteger(n) ? n : null;
}

/** A time as RFC 3339 gives it - date, time and a zone (Z or an offset), on a day that exists - else ''. */
function timeOf(v: unknown): string {
  if (typeof v !== 'string') return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.exec(v);
  if (!m || Number.isNaN(Date.parse(v))) return '';
  // Date.parse rolls a day that doesn't exist ("02-30") over to the next month.
  const day = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return day.getUTCMonth() === Number(m[2]) - 1 && day.getUTCDate() === Number(m[3]) ? v : '';
}

/**
 * A progress as portal-api gives it on a list's row or a page for one thing,
 * read defensively; null where there is none to draw: no object, or one
 * without a value and without a text. A state it doesn't know is `active`.
 * Done more than total leaves out the size; the episodes take its place
 * where both of theirs are given.
 */
export function progressOf(v: unknown): Progress | null {
  if (!isObj(v)) return null;
  const state = PROGRESS_STATES.includes(v.state as ProgressState) ? (v.state as ProgressState) : 'active';
  const share = amount(v.share, PROGRESS_LIMITS.share);
  let done = amount(v.done);
  let total = amount(v.total);
  if (done !== null && total !== null && done > total) done = total = null;
  const ep = isObj(v.episodes) ? { done: count(v.episodes.done), of: count(v.episodes.of) } : null;
  // Episodes of none are none (19.C21).
  const episodes = ep && ep.done !== null && ep.of !== null && ep.of >= 1 ? { done: ep.done, of: ep.of } : null;
  if (episodes) done = total = null;
  const speed = amount(v.speed);
  const left = amount(v.left, PROGRESS_LIMITS.left);
  const text = plainText(v.text, PROGRESS_LIMITS.text);
  if (share === null && done === null && total === null && !episodes && speed === null && left === null && !text) return null;
  return { state, share, done, total, episodes, speed, left, text, failed: wholeCount(v.failed), lastReport: timeOf(v.lastReport) };
}

// ─── the facts of a progress, each of its own ────────────────────────────────

/** The labels of the facts a progress has beside its value line. */
export const FAILED_LABEL = 'failed';
export const LAST_REPORT_LABEL = 'last report';

/** A fact of a progress: its label, then its value; `time` for a value that is a time. */
export interface ProgressFact {
  label: string;
  value: string;
  time?: string;
}

/** How long ago a time was, as the app writes it (agoText). */
export type Ago = (time: string) => string;

/** A fact as a screen reader hears it, a name and a value: "failed: 1". */
export const factSpoken = (f: Pick<ProgressFact, 'label' | 'value'>): string => `${f.label}: ${f.value}`;

/** The label of the count of how many more asked, on a list's row. */
export const MORE_LABEL = 'more';

/** A list row's "more" as a fact, label and value text (0 as 0); null where the row has none. */
export function moreFact(more: number | null, locale: string | undefined): ProgressFact | null {
  return typeof more === 'number' ? { label: MORE_LABEL, value: numbers(locale, {}).format(more) } : null;
}

/**
 * The facts a progress holds beside its value line, each its own, label then
 * value: how many failed (0 as 0) and the time since the last report. One
 * that isn't given is left out; so is a last report when no `ago` is.
 */
export function progressFacts(p: Progress, locale: string | undefined, ago?: Ago): ProgressFact[] {
  const facts: ProgressFact[] = [];
  if (typeof p.failed === 'number') facts.push({ label: FAILED_LABEL, value: numbers(locale, {}).format(p.failed) });
  if (p.lastReport && ago) {
    const value = ago(p.lastReport);
    if (value) facts.push({ label: LAST_REPORT_LABEL, value, time: p.lastReport });
  }
  return facts;
}

// ─── the value line, in the person's language ────────────────────────────────

/** What the value line's parts are joined by. */
export const VALUE_JOIN = ' · ';

/** A number formatter for `locale`, the page's where the browser knows none. */
function numbers(locale: string | undefined, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  try {
    return new Intl.NumberFormat(locale, options);
  } catch {
    return new Intl.NumberFormat(undefined, options);
  }
}

/**
 * The share as it is written: a whole percent, in the person's language -
 * "62%", in German "62 %". It never says 100% before the work is done, as
 * the design system's bar has it: the last percent stays open until it is.
 */
export function shareText(share: number, locale: string | undefined): string {
  const shown = share >= 100 ? 100 : Math.min(99, Math.round(share));
  return numbers(locale, { style: 'percent', maximumFractionDigits: 0 }).format(shown / 100);
}

/** The units of a size, a thousand apart, written as English has them: Intl
 *  writes a unit only from Chromium 77 on. */
const UNITS = ['B', 'kB', 'MB', 'GB', 'TB'] as const;

/** The unit a number of bytes is written in, and the number in it: the next
 *  one up once it would round to a thousand. */
function inUnit(bytes: number): { unit: (typeof UNITS)[number]; n: number; step: number } {
  let i = 0;
  while (i < UNITS.length - 1 && Math.round(bytes / 1000 ** i) >= 1000) i++;
  return { unit: UNITS[i], n: bytes / 1000 ** i, step: 1000 ** i };
}

/** Digits after the point: one below 10, none from 10 on - "2.2", "12". */
const digits = (n: number) => ({ maximumFractionDigits: n < 10 ? 1 : 0 });

/** A number of bytes: "2.2 GB", "512 B". */
export function bytesText(bytes: number, locale: string | undefined): string {
  const { unit, n } = inUnit(bytes);
  return `${numbers(locale, digits(n)).format(n)} ${unit}`;
}

/** The bytes done of the bytes in all, in the unit of the whole: "1.4 of 2.2 GB". */
export function sizeText(done: number, total: number, locale: string | undefined): string {
  const { unit, step, n } = inUnit(total);
  // Below 10, both with one digit after the point where either has one:
  // "1.0 of 1.6 GB", "1.4 of 2.0 GB", "3 of 15 GB".
  const fraction = (v: number) => Math.round(v * 10) % 10 !== 0;
  const places = n < 10 && unit !== 'B' && (fraction(n) || fraction(done / step)) ? 1 : 0;
  const both = { minimumFractionDigits: places, maximumFractionDigits: places };
  return `${numbers(locale, both).format(done / step)} of ${numbers(locale, both).format(n)} ${unit}`;
}

/** Bytes a second: "12 MB/s". */
export function speedText(bytesPerSecond: number, locale: string | undefined): string {
  return `${bytesText(bytesPerSecond, locale)}/s`;
}

/** The episodes there, of how many: "3 of 8 episodes". */
export function episodesText(done: number, of: number, locale: string | undefined): string {
  const f = numbers(locale, {});
  return `${f.format(done)} of ${f.format(of)} ${of === 1 ? 'episode' : 'episodes'}`;
}

/**
 * The time still to go, rounded as people say it: "less than a minute left",
 * "about 4 minutes left", "about 1 hour left", "about 3 days left".
 */
export function leftText(seconds: number, locale: string | undefined): string {
  if (seconds < 60) return 'less than a minute left';
  const f = numbers(locale, {});
  const about = (n: number, one: string, many: string) => `about ${f.format(n)} ${n === 1 ? one : many} left`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return about(minutes, 'minute', 'minutes');
  const hours = Math.round(seconds / 3600);
  if (hours < 24) return about(hours, 'hour', 'hours');
  return about(Math.round(seconds / 86_400), 'day', 'days');
}

/** Whether a speed and a time left mean something: only while it moves -
 *  on its way, at a speed that isn't 0. */
function moves(p: Progress): boolean {
  return p.state === 'active' && p.speed !== 0;
}

/** The amount: the size, the bytes done alone, or the episodes; '' for none. */
function amountText(p: Progress, locale: string | undefined): string {
  if (p.episodes) return episodesText(p.episodes.done, p.episodes.of, locale);
  if (p.done !== null && p.total !== null) return sizeText(p.done, p.total, locale);
  if (p.done !== null) return bytesText(p.done, locale);
  return '';
}

/**
 * The parts of the value line, in their order: the share, the size or the
 * episodes, the speed, the time left, the addon's text. Each that isn't
 * given is left out; a speed of 0, and a speed and a time left while
 * nothing moves - waiting, failed - are left out too.
 */
export function valueParts(p: Progress, locale: string | undefined): string[] {
  const parts: string[] = [];
  if (p.share !== null) parts.push(shareText(p.share, locale));
  const amountPart = amountText(p, locale);
  if (amountPart) parts.push(amountPart);
  if (moves(p) && p.speed !== null) parts.push(speedText(p.speed, locale));
  if (moves(p) && p.left !== null) parts.push(leftText(p.left, locale));
  if (p.text) parts.push(p.text);
  return parts;
}

/** The value line: "62% · 1.4 of 2.2 GB · 12 MB/s · about 4 minutes left". */
export function valueLine(p: Progress, locale: string | undefined): string {
  return valueParts(p, locale).join(VALUE_JOIN);
}

/**
 * The value a screen reader hears of the progress control: the share, the
 * amount and the addon's words, "62%, 1.4 of 2.2 GB" - not the speed and
 * the time left, which change at every read.
 */
export function spokenValue(p: Progress, locale: string | undefined, ago?: Ago): string {
  const parts: string[] = [];
  if (p.share !== null) parts.push(shareText(p.share, locale));
  const amountPart = amountText(p, locale);
  if (amountPart) parts.push(amountPart);
  if (p.text) parts.push(p.text);
  // Each fact as a name and a value: "failed: 1, last report: 21m". A progress
  // that draws nothing shows no fact, so it says none.
  if (drawsSomething(p, locale)) for (const f of progressFacts(p, locale, ago)) parts.push(factSpoken(f));
  return parts.join(', ');
}

/** What a screen reader hears of the control, named by the title: "Sintel, 62%, 1.4 of 2.2 GB". */
export function spokenProgress(title: string, p: Progress, locale: string | undefined, ago?: Ago): string {
  const value = spokenValue(p, locale, ago);
  return title && value ? `${title}, ${value}` : title || value;
}

/** How the bar is drawn: a bar at the share, in its state's colour, or none
 *  where the share isn't known - then the small loader while it is on its
 *  way, and the value line alone while it waits or failed. */
export type ProgressLook =
  | { bar: true; state: ProgressState; share: number }
  | { bar: false; loader: boolean };

export function progressLook(p: Progress): ProgressLook {
  if (p.share !== null) return { bar: true, state: p.state, share: p.share };
  return { bar: false, loader: p.state === 'active' };
}

/** Whether a progress draws anything: a bar, the loader or a value line. One
 *  that doesn't shows none of its facts either, and says none. */
export function drawsSomething(p: Progress, locale: string | undefined): boolean {
  const look = progressLook(p);
  return look.bar || look.loader || valueLine(p, locale) !== '';
}

// ─── reading again ───────────────────────────────────────────────────────────

/** How often a page reads again while one of its progresses moves, and while
 *  all of them wait (19.8). */
export const READ_AGAIN_MOVING_MS = 5_000;
export const READ_AGAIN_WAITING_MS = 30_000;

/** What a page reads again for: its progresses, each with its row's or the
 *  page's title and status. */
export interface WithProgress {
  title: string;
  status: { text: string } | null;
  progress: Progress | null;
}

/**
 * When a page that shows these progresses reads again: in 5 seconds where
 * one is on its way, in 30 where every one that hasn't failed waits, and
 * never where none shows or every one failed - nothing would change by
 * itself. null for never.
 */
export function readAgainIn(things: readonly WithProgress[]): number | null {
  const states = things.map((t) => t.progress?.state).filter((s): s is ProgressState => !!s);
  if (states.includes('active')) return READ_AGAIN_MOVING_MS;
  if (states.includes('waiting')) return READ_AGAIN_WAITING_MS;
  return null;
}

/** The timers a page reads again on: the browser's, or a test's. */
export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

/** A page's reading again, as it shows. */
export interface ReadsAgain {
  /** What the page shows now - at first, after each read, after an action:
   *  the pace is its, from now. null while it shows no content. */
  shown(things: readonly WithProgress[] | null): void;
  /** The page is seen, or hidden: a tab in the background, a window
   *  minimised. Hidden, it reads nothing; seen again, it reads at once
   *  where it reads again at all. */
  seen(seen: boolean): void;
  /** The page went: nothing more is read. */
  stop(): void;
}

/**
 * Reads a page again at the pace of what it shows (readAgainIn), with
 * `read`, which calls `settled` once its read came to something. One read at
 * a time: the next is timed from the end of the one before. Never while the
 * page is hidden; at once when it is seen again; never once it shows no
 * progress that moves or waits.
 */
export function readsAgain(timers: Timers, read: (settled: () => void) => void, seenAtFirst: boolean): ReadsAgain {
  let pace: number | null = null;
  let timer: unknown = null;
  let reading = false;
  let seen = seenAtFirst;
  let stopped = false;

  const disarm = () => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  };
  const go = () => {
    disarm();
    if (stopped || !seen || reading || pace === null) return;
    reading = true;
    read(() => {
      reading = false;
      arm();
    });
  };
  const arm = () => {
    disarm();
    if (stopped || !seen || reading || pace === null) return;
    timer = timers.setTimeout(go, pace);
  };

  return {
    shown(things) {
      pace = things ? readAgainIn(things) : null;
      arm();
    },
    seen(now) {
      if (now === seen) return;
      seen = now;
      if (seen) go();
      else disarm();
    },
    stop() {
      stopped = true;
      disarm();
    },
  };
}

// ─── what a screen reader is told ────────────────────────────────────────────

/**
 * What a screen reader is told once a page read again: for each row, or the
 * page, whose status changed, or whose progress ended - gone, or failed -
 * its title and its status, "Sintel, being prepared", once. A progress that
 * failed without a status is told with its value. Nothing for a number that
 * moved, a row that came or left, or the first read.
 */
export function toldOnRead(
  before: readonly (WithProgress & { key: string })[],
  after: readonly (WithProgress & { key: string })[],
  locale: string | undefined,
): string[] {
  const told: string[] = [];
  for (const now of after) {
    const was = before.find((b) => b.key === now.key);
    if (!was) continue;
    const statusChanged = (was.status?.text ?? '') !== (now.status?.text ?? '');
    const ended = !!was.progress && was.progress.state !== 'failed' && (!now.progress || now.progress.state === 'failed');
    if (!statusChanged && !ended) continue;
    const what = now.status?.text || (now.progress?.state === 'failed' ? spokenValue(now.progress, locale) : '');
    if (!what) continue;
    told.push(now.title ? `${now.title}, ${what}` : what);
  }
  return told;
}

// ─── the focus, after a read ─────────────────────────────────────────────────

/** Where the focus goes once a list was read again. */
export type FocusOnRead = { to: 'stay' } | { to: 'row'; index: number } | { to: 'heading' };

/**
 * Where the focus goes once a list read again: it stays on its row, which
 * keeps its place in the page; where its row left the list, to the row that
 * took its place - the one now at its place, else the last - and where none
 * is left, to the page's heading. `focused` is the key of the row that had
 * it, null where none had.
 */
export function focusOnRead(focused: string | null, focusedAt: number, keysAfter: readonly string[]): FocusOnRead {
  if (focused === null || keysAfter.includes(focused)) return { to: 'stay' };
  if (keysAfter.length === 0) return { to: 'heading' };
  return { to: 'row', index: Math.min(Math.max(0, focusedAt), keysAfter.length - 1) };
}

// ─── what a page shows of them ───────────────────────────────────────────────

/** A content, as far as its progresses go: a list's rows, a page for one
 *  thing; any other template has none. */
export type WithProgresses =
  | { template: 'list'; items: readonly WithProgress[] }
  | { template: 'detail'; detail: WithProgress }
  | { template: string };

/**
 * The rows, or the page, whose progresses a page reads again for and tells
 * of, each with its key: a list's rows by `keysOf` (the rows' own keys, so a
 * row is followed while rows before it come and go), a page for one thing
 * as one. None for any other template.
 */
export function thingsOf(
  content: WithProgresses,
  keysOf: (items: readonly WithProgress[]) => string[],
): (WithProgress & { key: string })[] {
  if (content.template === 'list' && 'items' in content) {
    const keys = keysOf(content.items);
    return content.items.map((item, i) => ({ key: keys[i], title: item.title, status: item.status, progress: item.progress }));
  }
  if (content.template === 'detail' && 'detail' in content) {
    const d = content.detail;
    return [{ key: 'page', title: d.title, status: d.status, progress: d.progress }];
  }
  return [];
}
