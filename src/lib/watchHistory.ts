// The watch history of settings' history page (change 16.C29): the choice
// above it, its years and months, and what a row says. The history is
// chino-api's: GET /v1/me/viewings/months counts the viewings of each month in
// the zone the TV sends, GET /v1/me/viewings gives one month's, newest first,
// a title once for each viewing. As Android TV's WatchHistory.kt.
//
// Pure: watchHistory.test.ts runs it under node --test.

export type HistoryKind = 'all' | 'movies' | 'shows';

/** A month with the viewings it holds under the choice, "2026-11". */
export interface MonthCount {
  month: string;
  count: number;
}

/** A year with its months, newest first, and their sum. */
export interface YearOf {
  year: string;
  total: number;
  months: MonthCount[];
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** How many viewings of a month are asked for at once, and from how many rows
 *  before the last one read the next are asked for. */
export const PAGE = 60;
export const LOAD_AHEAD = 5;

/** What says which file a row plays (chino-api; @/api/types Item). */
interface OfFile {
  id: string;
  coveredBy?: string | null;
  covers?: string[] | null;
}

/**
 * A list of watched rows, newest first, one row per file: chino-api marks every
 * episode of a file watched together, so the list without months holds a row
 * for each. The file keeps the place of its first row and is shown as the one
 * it is listed under where the list has that row, else as the row it was. As
 * Android TV's oneRowPerFile.
 */
export function oneRowPerFile<E extends OfFile>(rows: readonly E[]): E[] {
  const byId = new Map<string, E>();
  const holderOf = new Map<string, string>();
  for (const r of rows) byId.set(r.id, r);
  for (const r of rows) {
    for (const c of r.covers ?? []) if (c !== r.id) holderOf.set(c, r.id);
  }
  for (const r of rows) {
    if (r.coveredBy && r.coveredBy !== r.id) holderOf.set(r.id, r.coveredBy);
  }
  const seen = new Set<string>();
  const out: E[] = [];
  for (const r of rows) {
    const file = holderOf.get(r.id) ?? r.id;
    if (seen.has(file)) continue;
    seen.add(file);
    out.push(byId.get(file) ?? r);
  }
  return out;
}

/** The months of an answer, checked: what names no month is left out. */
export function monthsOf(raw: unknown): MonthCount[] {
  const list = raw && typeof raw === 'object' ? (raw as { months?: unknown }).months : null;
  if (!Array.isArray(list)) return [];
  const out: MonthCount[] = [];
  for (const entry of list) {
    const m = (entry || {}) as { month?: unknown; count?: unknown };
    if (typeof m.month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(m.month) && typeof m.count === 'number') {
      out.push({ month: m.month, count: m.count });
    }
  }
  return out;
}

/** The months, newest first, as years, newest first. */
export function yearsOf(months: readonly MonthCount[]): YearOf[] {
  const years: YearOf[] = [];
  for (const m of months) {
    const year = m.month.slice(0, 4);
    let group = years.filter((y) => y.year === year)[0];
    if (!group) {
      group = { year, total: 0, months: [] };
      years.push(group);
    }
    group.months.push(m);
    group.total += m.count;
  }
  return years;
}

/** The month the page opens expanded, with its year: the current one, else the
 *  newest. null for an empty history. `months` come newest first. */
export function openingMonth(months: readonly MonthCount[], current: string): string | null {
  if (months.length === 0) return null;
  return months.some((m) => m.month === current) ? current : months[0].month;
}

/** The month `now` lies in on the TV's clock, "2026-11". */
export function monthNow(now: Date): string {
  const month = now.getMonth() + 1;
  return `${now.getFullYear()}-${month < 10 ? '0' : ''}${month}`;
}

/** "2026-11" → "November 2026". */
export function monthHeading(month: string): string {
  const name = MONTHS[Number(month.slice(5, 7)) - 1];
  return name ? `${name} ${month.slice(0, 4)}` : month;
}

/** "2026 (142)". */
export function yearHeading(year: YearOf): string {
  return `${year.year} (${year.total})`;
}

/** The day of the month of a viewing, from the `watched_at` chino-api writes in
 *  the offset of the zone the TV sent: the day of that zone, never of UTC.
 *  "" for what is no date. */
export function dayOfViewing(watchedAt: string | null | undefined): string {
  const day = /^\d{4}-\d{2}-(\d{2})/.exec(watchedAt ?? '');
  return day ? String(Number(day[1])) : '';
}

/** The whole day of a row of the list without months: "5 Nov 2026"; "" for
 *  what is no date. */
export function dateOfViewing(watchedAt: string | null | undefined): string {
  const day = /^(\d{4})-(\d{2})-(\d{2})/.exec(watchedAt ?? '');
  const name = day ? MONTHS[Number(day[2]) - 1] : undefined;
  return day && name ? `${Number(day[3])} ${name.slice(0, 3)} ${day[1]}` : '';
}

const two = (n: number): string => (n < 10 ? `0${n}` : String(n));

/** "S01E02", "S01E02–03" for a file of two episodes; "" without coordinates. */
export function episodeCode(season?: number, episode?: number, end?: number): string {
  let code = season == null ? '' : `S${two(season)}`;
  if (episode != null) {
    code += `E${two(episode)}`;
    if (end != null && end > episode) code += `–${two(end)}`;
  }
  return code;
}
