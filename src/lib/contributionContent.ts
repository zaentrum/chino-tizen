// What a contribution shows (docs/chino, addons in the apps, 19.6 and 19.12):
// its content, asked of portal-api's
// GET /api/portal/contributions/chino/{addon}/{key} when the place that shows
// it opens, read for one of the five templates, and the state the place is in.
//
// portal-api prepares the content: it makes the declared read at the addon
// and maps the answer onto the template's fields, every text plain and cut to
// its field's limit. The TV reads it again as if it hadn't. Each text is a
// string or nothing; a control character and a bidirectional formatting
// character are a space; a text longer than its field's limit is cut with
// "…"; the TV draws every text as text, never as markup (React writes it so).
// A field the TV doesn't know is ignored, a value of the wrong kind is left
// out, and what is left out has no room kept for it.
//
// A picture comes from one address alone: the one portal-api sealed for the
// addon, /api/portal/contributions/chino/{addon}/pictures/{seal}, on the
// server's own origin. Any other a content names - another host, another
// path, a data: or javascript: address - is no picture, and the card draws
// the stand-in for a title without artwork, as it does for one that doesn't
// load (@/lib/contributionCalls loadPicture).
//
// Read as chino-web reads it (src/lib/contributionContent.ts). Pure:
// contributionContent.test.ts runs it under node --test, on answers recorded
// from portal-api and the sample addon (tests/fixtures/recorded/).

import { CONTRIBUTIONS_PATH, CONTRIBUTION_KEY, NOT_SHOWN, plainText, type Contribution } from './contributions.ts';
import { ageText } from './notices.ts';
import { CANT_REACH_SERVER } from './requests.ts';
import { progressOf, readsAgain, thingsOf, toldOnRead, wholeCount, type Progress, type ReadsAgain, type WithProgress } from './contributionProgress.ts';

// ─── the limits ──────────────────────────────────────────────────────────────

/** The limits of a content's values, as schema 1 sets them (19.3.5) and
 *  portal-api holds an answer to: so many of each, so many characters of
 *  each text. */
export const CONTENT_LIMITS = {
  cards: 20,
  listRows: 50,
  pageRows: 6,
  facts: 6,
  sections: 4,
  actions: 3,
  rowTitle: 40,
  cardTitle: 80,
  cardLine: 40,
  badge: 12,
  itemTitle: 80,
  itemLine: 40,
  itemNote: 80,
  status: 24,
  factLabel: 24,
  factText: 80,
  detailTitle: 120,
  detailFact: 40,
  detailText: 600,
  actionLabel: 24,
  actionAsk: 200,
  actionToast: 120,
  empty: 120,
  values: 8,
  value: 200,
} as const;

// Every text of a content is plain, as the list's are (@/lib/contributions).
export { CUT, plainText } from './contributions.ts';

// ─── what a content holds ────────────────────────────────────────────────────

/** A badge's tone, of the design system's: anything else is neutral. */
export type Tone = 'neutral' | 'blue' | 'green' | 'amber';
const TONES: readonly string[] = ['neutral', 'blue', 'green', 'amber'];

/** A status's state, of the design system's: anything else is neutral. */
export type State = 'neutral' | 'information' | 'success' | 'warning' | 'error';
const STATES: readonly string[] = ['neutral', 'information', 'success', 'warning', 'error'];

/** What a card or a row opens: a library title, by its catalog id - the
 *  app's own title screen - or a page for one thing of the same addon, by its
 *  key, with the values it takes. Where it leads is the slot's to say. */
export type ContentOpen = { item: string } | { key: string; with: Record<string, string> };

export interface Badge {
  text: string;
  tone: Tone;
}

export interface Status {
  text: string;
  state: State;
}

export interface Card {
  title: string;
  line: string;
  /** The sealed address, or '' for the stand-in. */
  picture: string;
  badge: Badge | null;
  open: ContentOpen | null;
}

/** A fact: a label, and a text or a time (RFC 3339). */
export interface Fact {
  label: string;
  text: string;
  time: string;
}

/** An action, as the content offers it: running it is the slot's. */
export interface ContentAction {
  key: string;
  label: string;
  /** The values its call takes, sent back as they were given: each a text or
   *  a whole number. */
  with: Record<string, string | number>;
  danger: boolean;
  /** The question asked first; '' for none. */
  confirm: string;
}

/** A titled row of cards: a page's row, or a section of a page for one thing. */
export interface CardRow {
  title: string;
  items: Card[];
}

export interface ListItem {
  title: string;
  line: string;
  note: string;
  /** How many more asked, beside the note's names: a whole number, 0 kept;
   *  null where the answer has none. */
  more: number | null;
  picture: string;
  status: Status | null;
  /** RFC 3339; '' for none. */
  time: string;
  /** How far it is on its way, under the row's lines (19.C21); null for none. */
  progress: Progress | null;
  open: ContentOpen | null;
  actions: ContentAction[];
}

/** One button: an action by its key and its values, so a list's rows, each
 *  with its own values, are buttons of their own. */
export function actionId(action: Pick<ContentAction, 'key' | 'with'>): string {
  const names = Object.keys(action.with).sort();
  return `${action.key} ${JSON.stringify(names.map((n) => [n, action.with[n]]))}`;
}

/** What a row is followed by from one read to the next. */
export interface FollowedRow {
  title: string;
  open: unknown;
  actions: readonly Pick<ContentAction, 'with'>[];
}

/** A list as one read showed it, its rows followed from the read before:
 *  plain data, which a history entry can keep. */
export interface FollowedRows {
  items: readonly FollowedRow[];
  /** Each row's own key, no two alike: the same as long as it is the same row. */
  keys: readonly string[];
  /** Each row's count of the reads its open menu had to close at. */
  closes: readonly number[];
  /** The number of the next new key. */
  next: number;
}

/** A value as one text, whatever the order its names came in. */
function canonical(value: unknown): string {
  if (!value || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  const of = value as Record<string, unknown>;
  return `{${Object.keys(of).sort().map((n) => `${JSON.stringify(n)}:${canonical(of[n])}`).join(',')}}`;
}

/** What a row is known by: where it leads and the values its actions carry,
 *  not their names; its title where it has neither. */
function knownBy(row: FollowedRow): string {
  const values = Array.from(new Set(row.actions.map((a) => canonical(a.with)))).filter((v) => v !== '{}').sort();
  if (!row.open && values.length === 0) return `title ${row.title}`;
  return `row ${canonical(row.open ?? null)} ${values.join(' ')}`;
}

/** The places of each of `names`, by name. */
function placesBy(names: readonly string[]): Map<string, number[]> {
  const by = new Map<string, number[]>();
  names.forEach((name, i) => by.set(name, (by.get(name) ?? []).concat(i)));
  return by;
}

/**
 * The rows of a list just read, followed from the read `before` (null for the
 * first), as chino-web follows them (followRows). A row is the one known by
 * the same (knownBy). Rows known by the same are told apart by their titles;
 * where one of them left, no menu of theirs stays open. A row that can't be
 * matched so is the one of its title, where that title stands once in both
 * reads. Any other row is a new one.
 */
export function followRows(before: FollowedRows | null, items: readonly FollowedRow[]): FollowedRows {
  const was = before ? before.items : [];
  const ids = items.map(knownBy);
  const oldIds = was.map(knownBy);
  const now = placesBy(ids);
  const from: (number | undefined)[] = items.map(() => undefined);
  const taken = new Set<number>();
  const match = (j: number, i: number) => {
    from[j] = i;
    taken.add(i);
  };
  // What rows were known by, where one of several so known left.
  const parted = new Set<string>();
  placesBy(oldIds).forEach((olds, id) => {
    const news = now.get(id) ?? [];
    if (olds.length === 1 && news.length === 1) {
      match(news[0], olds[0]);
      return;
    }
    const free = news.slice();
    const pairs: [number, number][] = [];
    for (const i of olds) {
      const at = free.findIndex((j) => items[j].title === was[i].title);
      if (at >= 0) pairs.push([free.splice(at, 1)[0], i]);
    }
    if (pairs.length === olds.length) pairs.forEach(([j, i]) => match(j, i));
    else if (olds.length > 1) parted.add(id);
  });
  const titles = placesBy(items.map((r) => r.title));
  placesBy(was.map((r) => r.title)).forEach((olds, title) => {
    const news = titles.get(title) ?? [];
    if (olds.length === 1 && news.length === 1 && !taken.has(olds[0]) && from[news[0]] === undefined) match(news[0], olds[0]);
  });
  let next = before ? before.next : 1;
  const keys = from.map((i) => (i === undefined ? `row-${next++}` : before!.keys[i]));
  const closes = from.map((i) => (i === undefined ? 0 : before!.closes[i] + (parted.has(oldIds[i]) ? 1 : 0)));
  // No more of a row than it is followed by.
  const kept = items.map((r) => ({ title: r.title, open: r.open, actions: r.actions.map((a) => ({ with: a.with })) }));
  return { items: kept, keys, closes, next };
}

export interface Detail {
  title: string;
  picture: string;
  facts: Fact[];
  text: string;
  status: Status | null;
  /** How far it is on its way, under the status (19.C21); null for none. */
  progress: Progress | null;
  actions: ContentAction[];
  sections: CardRow[];
}

/** A content, one of the five templates. `empty` is the addon's sentence for
 *  nothing in it, '' where it declares none. */
export type Content =
  | { template: 'cards'; items: Card[] }
  | { template: 'facts'; facts: Fact[] }
  | { template: 'rows'; rows: CardRow[]; empty: string }
  | { template: 'list'; items: ListItem[]; empty: string }
  | { template: 'detail'; detail: Detail };

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const has = (o: Obj, name: string): boolean => Object.prototype.hasOwnProperty.call(o, name);

/** A value's name in an open's or an action's with (19.3.2). */
export const VALUE_NAME = /^[a-z][A-Za-z0-9]*$/;

/** A library title's catalog id, as an open names it: what the app's own
 *  title screen takes. */
const CATALOG_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,254}$/;

/** What a value sent back holds no character of: a control character, a
 *  bidirectional formatting character, a line or paragraph separator. */
const NOT_IN_VALUE = new RegExp(NOT_SHOWN.source);

/** A text value an open or an action gives: at most 200 characters, none of
 *  them one that steers the text. */
export function valueText(v: unknown): v is string {
  return typeof v === 'string' && Array.from(v).length <= CONTENT_LIMITS.value && !NOT_IN_VALUE.test(v);
}

function safeInteger(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v);
}

/**
 * The values of an open's or an action's `with`, where they are of the shape
 * the chapter allows: at most eight (19.3.5), each named as a value is, and
 * each a text - or, for an action, a whole number. null where one isn't: the
 * entry they belong to is left out.
 */
function valuesOf(v: unknown, numbers: boolean): Record<string, string | number> | null {
  if (v === undefined) return {};
  if (!isObj(v)) return null;
  const names = Object.keys(v);
  if (names.length > CONTENT_LIMITS.values) return null;
  const values: Record<string, string | number> = {};
  for (const name of names) {
    const value = v[name];
    if (!VALUE_NAME.test(name)) return null;
    if (valueText(value) || (numbers && safeInteger(value))) values[name] = value;
    else return null;
  }
  return values;
}

/** The address of an addon's pictures, under portal-api's content route. */
export function picturesPath(addon: string): string {
  return `${CONTRIBUTIONS_PATH}/${encodeURIComponent(addon)}/pictures/`;
}

/** A seal portal-api writes: its version, a dot, and base64url - never a
 *  dot segment, never empty. */
const SEAL = /^s[1-9][0-9]{0,3}\.[A-Za-z0-9_-]{1,4096}$/;

/**
 * A content's picture, where it is one the TV may fetch: the address
 * portal-api sealed for `addon`, on the server's own origin, and nothing
 * else; '' otherwise, which draws the stand-in.
 */
export function pictureOf(v: unknown, addon: string): string {
  if (typeof v !== 'string') return '';
  const under = picturesPath(addon);
  if (v.indexOf(under) !== 0) return '';
  return SEAL.test(v.slice(under.length)) ? v : '';
}

/** No open: a card or a row that opens nothing. */
const OPENS_NOTHING = null;
/** An open of no shape the chapter allows: its card or row is left out. */
const NO_SUCH_OPEN = false;

/**
 * What a card or a row opens: a library title by its catalog id, or a page
 * for one thing of the same addon by its key with its values as text.
 * Nothing where it names none; `NO_SUCH_OPEN` where it names one of no shape
 * the chapter allows, which leaves its card or row out - it would become an
 * address.
 */
function openOf(v: unknown): ContentOpen | typeof OPENS_NOTHING | typeof NO_SUCH_OPEN {
  if (v === undefined || v === null) return OPENS_NOTHING;
  if (!isObj(v)) return NO_SUCH_OPEN;
  if (has(v, 'item')) return typeof v.item === 'string' && CATALOG_ID.test(v.item) ? { item: v.item } : NO_SUCH_OPEN;
  if (typeof v.key !== 'string' || !CONTRIBUTION_KEY.test(v.key) || !isObj(v.with)) return NO_SUCH_OPEN;
  const values = valuesOf(v.with, false);
  return values ? { key: v.key, with: values as Record<string, string> } : NO_SUCH_OPEN;
}

/** An open that names a page for one thing: its key and its values. */
export type PageOpen = Extract<ContentOpen, { key: string }>;

/**
 * The page for one thing an open names, read as a card's open is (openOf),
 * so that its values reach a page's address bounded as a card's do; null
 * where it names none, or none of a shape the chapter allows. A notice's
 * open is read so (19.5.6).
 */
export function pageOpenOf(v: unknown): PageOpen | null {
  const open = openOf(v);
  return open && 'key' in open ? open : null;
}

function badgeOf(v: unknown): Badge | null {
  if (!isObj(v)) return null;
  const text = plainText(v.text, CONTENT_LIMITS.badge);
  if (!text) return null;
  return { text, tone: TONES.indexOf(v.tone as string) >= 0 ? (v.tone as Tone) : 'neutral' };
}

function statusOf(v: unknown): Status | null {
  if (!isObj(v)) return null;
  const text = plainText(v.text, CONTENT_LIMITS.status);
  if (!text) return null;
  return { text, state: STATES.indexOf(v.state as string) >= 0 ? (v.state as State) : 'neutral' };
}

/** A time a content gives: RFC 3339 the TV can read, else ''. */
function timeOf(v: unknown): string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(v)) return '';
  return Number.isNaN(Date.parse(v)) ? '' : v;
}

/** A card; null for one without a title, which nothing could name, or with
 *  an open of no shape the chapter allows. */
function cardOf(v: unknown, addon: string): Card | null {
  if (!isObj(v)) return null;
  const title = plainText(v.title, CONTENT_LIMITS.cardTitle);
  const open = openOf(v.open);
  if (!title || open === NO_SUCH_OPEN) return null;
  return {
    title,
    line: plainText(v.line, CONTENT_LIMITS.cardLine),
    picture: pictureOf(v.picture, addon),
    badge: badgeOf(v.badge),
    open,
  };
}

function cardsOf(v: unknown, addon: string): Card[] {
  const out: Card[] = [];
  for (const raw of arr(v)) {
    if (out.length === CONTENT_LIMITS.cards) break;
    const card = cardOf(raw, addon);
    if (card) out.push(card);
  }
  return out;
}

/** Titled rows of cards; a row with no card in it is left out, with its title. */
function cardRowsOf(v: unknown, addon: string, most: number): CardRow[] {
  const out: CardRow[] = [];
  for (const raw of arr(v)) {
    if (out.length === most) break;
    if (!isObj(raw)) continue;
    const items = cardsOf(raw.items, addon);
    if (items.length === 0) continue;
    out.push({ title: plainText(raw.title, CONTENT_LIMITS.rowTitle), items });
  }
  return out;
}

/** The facts: each a label and a text or a time; one without is left out. */
function factsOf(v: unknown, textLimit: number): Fact[] {
  const out: Fact[] = [];
  for (const raw of arr(v)) {
    if (out.length === CONTENT_LIMITS.facts) break;
    if (!isObj(raw)) continue;
    const label = plainText(raw.label, CONTENT_LIMITS.factLabel);
    const text = plainText(raw.text, textLimit);
    const time = text ? '' : timeOf(raw.time);
    if (!label || (!text && !time)) continue;
    out.push({ label, text, time });
  }
  return out;
}

/** The actions: each with its key, its label and its values; one without a
 *  label is left out, as a button nothing names, as is one whose values are
 *  of no shape the chapter allows, and one whose key an action before it has. */
function actionsOf(v: unknown): ContentAction[] {
  const out: ContentAction[] = [];
  for (const raw of arr(v)) {
    if (out.length === CONTENT_LIMITS.actions) break;
    if (!isObj(raw) || typeof raw.key !== 'string' || !CONTRIBUTION_KEY.test(raw.key)) continue;
    const key = raw.key;
    if (out.some((a) => a.key === key)) continue;
    const label = plainText(raw.label, CONTENT_LIMITS.actionLabel);
    if (!label) continue;
    const values = valuesOf(raw.with, true);
    if (!values) continue;
    out.push({
      key,
      label,
      with: values,
      danger: raw.danger === true,
      confirm: plainText(raw.confirm, CONTENT_LIMITS.actionAsk),
    });
  }
  return out;
}

function listItemOf(v: unknown, addon: string): ListItem | null {
  if (!isObj(v)) return null;
  const title = plainText(v.title, CONTENT_LIMITS.itemTitle);
  const open = openOf(v.open);
  if (!title || open === NO_SUCH_OPEN) return null;
  return {
    title,
    line: plainText(v.line, CONTENT_LIMITS.itemLine),
    note: plainText(v.note, CONTENT_LIMITS.itemNote),
    more: wholeCount(v.more),
    picture: pictureOf(v.picture, addon),
    status: statusOf(v.status),
    time: timeOf(v.time),
    progress: progressOf(v.progress),
    open,
    actions: actionsOf(v.actions),
  };
}

/**
 * The content of an answer of GET /api/portal/contributions/chino/{addon}/{key}
 * for `c`, read defensively; null where it is none the TV can draw: no
 * object, another addon's or another contribution's, or another template
 * than the list said - never half drawn.
 */
export function contentOf(raw: unknown, c: Pick<Contribution, 'addon' | 'key' | 'template'>): Content | null {
  if (!isObj(raw) || raw.template !== c.template || raw.addon !== c.addon || raw.key !== c.key) return null;
  switch (c.template) {
    case 'cards':
      return { template: 'cards', items: cardsOf(raw.items, c.addon) };
    case 'facts':
      return { template: 'facts', facts: factsOf(raw.facts, CONTENT_LIMITS.factText) };
    case 'rows':
      return {
        template: 'rows',
        rows: cardRowsOf(raw.rows, c.addon, CONTENT_LIMITS.pageRows),
        empty: plainText(raw.empty, CONTENT_LIMITS.empty),
      };
    case 'list': {
      const items: ListItem[] = [];
      for (const row of arr(raw.items)) {
        if (items.length === CONTENT_LIMITS.listRows) break;
        const item = listItemOf(row, c.addon);
        if (item) items.push(item);
      }
      return { template: 'list', items, empty: plainText(raw.empty, CONTENT_LIMITS.empty) };
    }
    case 'detail':
      return {
        template: 'detail',
        detail: {
          title: plainText(raw.title, CONTENT_LIMITS.detailTitle),
          picture: pictureOf(raw.picture, c.addon),
          facts: factsOf(raw.facts, CONTENT_LIMITS.detailFact),
          text: plainText(raw.text, CONTENT_LIMITS.detailText),
          status: statusOf(raw.status),
          progress: progressOf(raw.progress),
          actions: actionsOf(raw.actions),
          sections: cardRowsOf(raw.sections, c.addon, CONTENT_LIMITS.sections),
        },
      };
  }
  return null;
}

/** Whether a content has nothing in it to draw: a group's or a section's
 *  cards or facts, a list's rows, every row of a page. A page for one thing
 *  is never empty: it is drawn with what it has. */
export function isEmpty(content: Content): boolean {
  switch (content.template) {
    case 'cards':
    case 'list':
      return content.items.length === 0;
    case 'facts':
      return content.facts.length === 0;
    case 'rows':
      return content.rows.length === 0;
    case 'detail':
      return false;
  }
}

// ─── asking ──────────────────────────────────────────────────────────────────

/**
 * The path of a contribution's content, with the values its place hands over
 * in the query, by name: the words typed (`words`) for a group in search, the
 * library title's catalog id (`title`) for a section on its screen, the
 * values an open names for a page for one thing, nothing for a page. Never a
 * path of the addon's own: portal-api's route alone.
 */
export function contentPath(c: Pick<Contribution, 'addon' | 'key'>, values: Readonly<Record<string, string>> = {}): string {
  const path = `${CONTRIBUTIONS_PATH}/${encodeURIComponent(c.addon)}/${encodeURIComponent(c.key)}`;
  const names = Object.keys(values).sort();
  if (names.length === 0) return path;
  const q = new URLSearchParams();
  for (const name of names) q.append(name, values[name]);
  return `${path}?${q.toString()}`;
}

/** What a read of a content came to, where something answered: the status,
 *  and for a 200 its body - null where it couldn't be read. */
export interface ContentAnswer {
  status: number;
  body: unknown;
}

/** What a read came to. `status` is null where nothing answered. */
export type ContentRead =
  | { phase: 'loading' }
  | { phase: 'answered'; content: Content }
  | { phase: 'failed'; status: number | null };

export const LOADING: ContentRead = Object.freeze({ phase: 'loading' });

/**
 * Reads a contribution's content at portal-api: what it came to. `signedIn`
 * says, at the moment of the read, whether the account it is asked for is
 * still the one active - where it isn't, nothing is asked, and the read is
 * null. `fetch` asks the server for a path under that account, with its
 * bearer, renewed where it ran out. A read nothing answered is failed without
 * a status; an answer that isn't 200 - a 401 the sign-in service didn't renew
 * among them - or whose body isn't a content of the contribution's template,
 * is failed with its status (0 for a body the TV can't read or draw). Never
 * rejects: whatever throws on the way - the look at who is active included -
 * is inside it.
 */
export async function readContent(
  signedIn: () => boolean,
  fetch: (path: string) => Promise<ContentAnswer>,
  c: Pick<Contribution, 'addon' | 'key' | 'template'>,
  values: Readonly<Record<string, string>>,
): Promise<ContentRead | null> {
  let answer: ContentAnswer;
  try {
    if (!signedIn()) return null;
    answer = await fetch(contentPath(c, values));
  } catch {
    return { phase: 'failed', status: null };
  }
  if (answer.status !== 200) return { phase: 'failed', status: answer.status };
  const content = contentOf(answer.body, c);
  return content ? { phase: 'answered', content } : { phase: 'failed', status: 0 };
}

/**
 * What a place shows once its content, read again after an action (19.7),
 * came to: the new answer; that the contribution is gone, where the read
 * says so (404); otherwise what it showed before - a read again that failed,
 * or that nothing answered, changes nothing on the page.
 */
export function afterReread(before: ContentRead, again: ContentRead): ContentRead {
  if (again.phase === 'answered') return again;
  if (again.phase === 'failed' && again.status === 404) return again;
  return before;
}

// ─── the states of a place (19.12) ───────────────────────────────────────────

/** Where a content shows: a group in search or a section on a title's
 *  screen, which show nothing until they have something; or a page - one of
 *  the addon's own, or a page for one thing - which shows every state. */
export type Place = 'group' | 'section' | 'page';

/** What a place shows. */
export type Shown =
  /** Nothing: a group or a section loading, empty or failed; a page in its
   *  first 0.4 seconds. */
  | { shows: 'nothing' }
  /** Grey blocks in the shape of what loads: a page after 0.4 seconds. */
  | { shows: 'blocks' }
  | { shows: 'content'; content: Content }
  /** A list with nothing in it, or a page all of whose rows are left out:
   *  "nothing here yet", and the addon's sentence where it declares one. */
  | { shows: 'empty'; sentence: string }
  /** A page that couldn't load: "couldn't load this page", the reason, and
   *  "try again". */
  | { shows: 'failed'; reason: string }
  /** The server says the contribution is no longer there for the person:
   *  the page goes back one step (the slot's). */
  | { shows: 'gone' };

export const SHOWS_NOTHING: Shown = Object.freeze({ shows: 'nothing' });

/** How long a page shows nothing before its blocks. */
export const BLOCKS_AFTER_MS = 400;

/** "nothing here yet": a list, or a page, with nothing in it. */
export const NOTHING_HERE_YET = 'nothing here yet';

/** "couldn't load this page". */
export const COULDNT_LOAD_PAGE = "couldn't load this page";

/** "try again", as every couldn't-load of the app says it. */
export const TRY_AGAIN = 'try again';

/** The sentence that names the addon: "requests didn't answer." */
export function didntAnswer(addonTitle: string): string {
  return `${addonTitle} didn't answer.`;
}

/**
 * Why a page couldn't load: where nothing answered, chapter 17's sentence
 * for a server that can't be reached; where portal-api answered with a
 * refusal, or with a content the TV can't draw, the sentence that names the
 * addon.
 */
export function failedReason(status: number | null, addonTitle: string): string {
  return status === null ? CANT_REACH_SERVER : didntAnswer(addonTitle);
}

/**
 * What a place shows for a read, 19.12's table: a group and a section show
 * their content and nothing else; a page shows nothing for its first 0.4
 * seconds (`waited` false), then blocks, then its content, its empty state,
 * or that it couldn't load. A 404 is the contribution gone for the person -
 * switched off, removed, or the title it was asked for not there.
 */
export function shownFor(place: Place, read: ContentRead, addonTitle: string, waited: boolean): Shown {
  if (read.phase === 'loading') return place === 'page' && waited ? { shows: 'blocks' } : SHOWS_NOTHING;
  if (read.phase === 'failed') {
    if (place !== 'page') return SHOWS_NOTHING;
    if (read.status === 404) return { shows: 'gone' };
    return { shows: 'failed', reason: failedReason(read.status, addonTitle) };
  }
  if (isEmpty(read.content)) {
    if (place !== 'page') return SHOWS_NOTHING;
    const empty = read.content.template === 'list' || read.content.template === 'rows' ? read.content.empty : '';
    return { shows: 'empty', sentence: empty };
  }
  return { shows: 'content', content: read.content };
}

/** How many cards a place shows: those of its content where it shows a row
 *  of them, else 0 - while it waits, and where it is left out. */
export function cardsShown(shown: Shown): number {
  return shown.shows === 'content' && shown.content.template === 'cards' ? shown.content.items.length : 0;
}

// ─── asked, within a time ────────────────────────────────────────────────────

/** How long a group in search waits for its answer before it is left out
 *  (19.5.1). */
export const GROUP_WITHIN_MS = 3000;

/** How long a place waits for its content before it leaves it out: a group
 *  in search 3 seconds; a section and a page as long as portal-api's own
 *  bound of a read lets it take (19.4.7). */
export function answerWithin(place: Place): number | null {
  return place === 'group' ? GROUP_WITHIN_MS : null;
}

/** A read not answered within its place's time: failed, as portal-api says
 *  of a read that took longer than its bound (504). */
export const NOT_ANSWERED_IN_TIME: ContentRead = Object.freeze({ phase: 'failed', status: 504 });

/** The timers a place waits on: the TV's, or a test's clock. */
export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

/** The TV's own timers. */
export const TV_TIMERS: Timers = {
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/**
 * Runs `run` once `ms` have passed - a page's blocks after its first 0.4
 * seconds - unless the function it returns stopped it first: a page that
 * went, or is waited for no longer, shows nothing after it.
 */
export function blocksAfter(timers: Timers, ms: number, run: () => void): () => void {
  let open = true;
  const timer = timers.setTimeout(() => {
    if (open) run();
  }, ms);
  return () => {
    open = false;
    timers.clearTimeout(timer);
  };
}

/**
 * Asks for what a place shows (`read`, a readContent of the contribution
 * with the place's values) and settles the place once with what the read
 * came to: its answer; or, for a group in search not answered within 3
 * seconds, not answered in time - an answer after it ignored. An answer in
 * time disarms the timer. The function it returns stops the read where the
 * place no longer has these values or is gone: nothing answered after it
 * settles the place.
 */
export function askContent(
  place: Place,
  timers: Timers,
  read: () => Promise<ContentRead>,
  settle: (read: ContentRead) => void,
): () => void {
  let open = true;
  let late: unknown = null;
  const disarm = (): void => {
    if (late !== null) timers.clearTimeout(late);
    late = null;
  };
  const within = answerWithin(place);
  if (within !== null) {
    late = timers.setTimeout(() => {
      if (!open) return;
      open = false;
      late = null;
      settle(NOT_ANSWERED_IN_TIME);
    }, within);
  }
  let asked: Promise<ContentRead>;
  try {
    asked = read();
  } catch {
    asked = Promise.resolve<ContentRead>({ phase: 'failed', status: null });
  }
  asked.then(
    (r) => {
      if (!open) return;
      open = false;
      disarm();
      settle(r);
    },
    () => {
      if (!open) return;
      open = false;
      disarm();
      settle({ phase: 'failed', status: null });
    },
  );
  return () => {
    open = false;
    disarm();
  };
}

/** What a screen reader is told once a page read again (19.8): the words,
 *  and the count of the tellings, so that the same words are told again. */
export interface Told {
  text: string;
  at: number;
}

export const NOTHING_TOLD: Told = Object.freeze({ text: '', at: 0 });

/**
 * A contribution in its place (19.5 and 19.12): its content asked for when
 * the place opens, with the values the place hands over, and the state the
 * read is in - as chino-web's useContributionContent keeps it, apart from
 * the screen so a test drives it on a clock of its own.
 *
 * `account` is the account active now, asking nothing; `read` reads the
 * content for an account, with its bearer, or gives null where that account
 * isn't the one active any more: then nothing is asked. The read is the
 * account's it was asked for: an answer that comes once another account is
 * active shows nowhere. A place that closed, or asks again, settles nothing
 * with what an earlier read answers; its timers are stopped with it.
 *
 * A page that shows a progress reads itself again while the app is seen
 * (19.8, 19.C21; @/lib/contributionProgress readsAgain), and notes what a
 * screen reader is told of each read (`told`).
 */
export class ContentPlace {
  private readonly place: Place;
  private readonly addonTitle: string;
  private readonly timers: Timers;
  private readonly account: () => string | null;
  private readonly read: (account: string) => Promise<ContentRead | null>;
  private contentRead: ContentRead = LOADING;
  private waited = false;
  private stopRead: (() => void) | null = null;
  private stopBlocks: (() => void) | null = null;
  private current: Shown = SHOWS_NOTHING;
  private readonly listeners = new Set<() => void>();
  private readonly locale: string | undefined;
  /** The reading again of a page while something on it is on its way. */
  private pacer: ReadsAgain | null = null;
  /** Ends the pacer's read that is under way; null for none. */
  private pacing: (() => void) | null = null;
  /** A read again is under way: an action's, or the pacer's. */
  private rereading = false;
  private seenNow = true;
  /** The rows, or the page, as last shown; null while no content shows. */
  private things: ReturnType<typeof thingsOf> | null = null;
  private said: Told = NOTHING_TOLD;
  /** The list's rows as followed from read to read. */
  private followed: FollowedRows;
  private readonly seed: FollowedRows;

  constructor(opts: {
    place: Place;
    addonTitle: string;
    timers: Timers;
    account: () => string | null;
    read: (account: string) => Promise<ContentRead | null>;
    /** The person's language, for a value a screen reader is told. */
    locale?: string;
    /** The rows as the page was left, for the ones it shows again to keep
     *  their keys. */
    followFrom?: FollowedRows;
  }) {
    this.seed = opts.followFrom ?? followRows(null, []);
    this.followed = this.seed;
    this.locale = opts.locale;
    this.place = opts.place;
    this.addonTitle = opts.addonTitle;
    this.timers = opts.timers;
    this.account = opts.account;
    this.read = opts.read;
  }

  /** What the place shows now (19.12). */
  shown(): Shown {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private accountNow(): string | null {
    try {
      return this.account();
    } catch {
      return null;
    }
  }

  /** What a screen reader is told of the last read that changed a step or
   *  ended a progress. */
  told(): Told {
    return this.said;
  }

  /** The list's rows, each with its key; of the list last read. */
  rows(): FollowedRows {
    return this.followed;
  }

  /** Takes what a read came to: a list's rows are followed from the last. */
  private take(read: ContentRead): void {
    if (read !== this.contentRead && read.phase === 'answered' && read.content.template === 'list') {
      this.followed = followRows(this.followed, read.content.items);
    }
    this.contentRead = read;
  }

  /** The app is seen, or hidden: hidden, nothing is read again; seen again,
   *  a page with something on its way reads at once. */
  seen(seen: boolean): void {
    this.seenNow = seen;
    this.pacer?.seen(seen);
  }

  /** What shows sets the pace of reading again, and what changed is told. */
  private follow(next: Shown): void {
    if (this.place !== 'page') return;
    const now =
      next.shows === 'content'
        ? thingsOf(next.content, () => this.followed.keys.slice())
        : null;
    if (this.things && now) {
      const said = toldOnRead(this.things, now, this.locale);
      if (said.length > 0) this.said = { text: said.join('. '), at: this.said.at + 1 };
    }
    this.things = now;
    this.pacer?.shown(now);
  }

  private show(): void {
    const next = shownFor(this.place, this.contentRead, this.addonTitle, this.waited);
    if (sameShown(next, this.current)) return;
    this.current = next;
    this.follow(next);
    this.listeners.forEach((listener) => listener());
  }

  /** Asks for the content: the place loads, a page's blocks after 0.4
   *  seconds, then what the read came to. */
  open(): void {
    this.close();
    this.contentRead = LOADING;
    this.followed = this.seed;
    this.waited = false;
    this.show();
    if (this.place === 'page') {
      this.pacer = readsAgain(
        this.timers,
        (settled) => {
          // An action's read again is under way: it reads the same.
          if (this.rereading) settled();
          else this.reread(settled);
        },
        this.seenNow,
      );
    }
    const askedFor = this.accountNow();
    if (askedFor === null) return;
    this.stopBlocks = blocksAfter(this.timers, BLOCKS_AFTER_MS, () => {
      this.waited = true;
      this.show();
    });
    this.stopRead = askContent(
      this.place,
      this.timers,
      () => this.read(askedFor).then((r) => r ?? LOADING),
      (r) => {
        // Another account active meanwhile: its answer shows nowhere.
        if (this.accountNow() !== askedFor) return;
        // Answered: the blocks' timer has nothing left to do.
        if (this.stopBlocks) this.stopBlocks();
        this.stopBlocks = null;
        this.take(r);
        this.show();
      },
    );
  }

  /** "try again": asked once more. */
  retry(): void {
    this.open();
  }

  /**
   * Read again after an action (19.7): what shows stays until the new answer
   * is in - no blocks, no wait shown - and then shows what is true now: the
   * new content, or that the contribution is gone (404); a read again that
   * failed changes nothing. A later read again, or the place's own, settles
   * it in place of an earlier one; nothing is asked where nobody is active.
   */
  readAgain(): void {
    this.reread(null);
  }

  private reread(settled: (() => void) | null): void {
    const askedFor = this.accountNow();
    if (askedFor === null) {
      settled?.();
      return;
    }
    if (this.stopRead) this.stopRead();
    // The pacer's read this one takes the place of is over for the pacer.
    const superseded = this.pacing;
    this.pacing = settled;
    this.rereading = true;
    superseded?.();
    this.stopRead = askContent(
      this.place,
      this.timers,
      () => this.read(askedFor).then((r) => r ?? LOADING),
      (r) => {
        this.rereading = false;
        const done = this.pacing;
        this.pacing = null;
        if (this.accountNow() === askedFor) {
          this.take(afterReread(this.contentRead, r));
          this.show();
        }
        done?.();
      },
    );
  }

  /** The place went, or asks for other values: nothing answered after it
   *  settles it, and its timers stop. */
  close(): void {
    this.pacer?.stop();
    this.pacer = null;
    this.pacing = null;
    this.rereading = false;
    this.things = null;
    if (this.stopRead) this.stopRead();
    this.stopRead = null;
    if (this.stopBlocks) this.stopBlocks();
    this.stopBlocks = null;
  }
}

function sameShown(a: Shown, b: Shown): boolean {
  if (a === b) return true;
  if (a.shows !== b.shows) return false;
  switch (a.shows) {
    case 'content':
      return a.content === (b as typeof a).content;
    case 'empty':
      return a.sentence === (b as typeof a).sentence;
    case 'failed':
      return a.reason === (b as typeof a).reason;
    default:
      return true;
  }
}

// ─── times ───────────────────────────────────────────────────────────────────

/**
 * How long ago, short, as the bell has it (@/lib/notices ageText): now, 5m,
 * 3h, 2d - and from a week on its day, "28 Oct", with its year where it
 * isn't this one. A list's row says it beside its status. '' for a time that
 * isn't one. Spelled out rather than asked of the TV's Intl, whose month
 * names vary by model and firmware.
 */
export function agoText(time: string, now: number): string {
  return ageText(time, now);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A fact's time, as its day on the TV's clock: "28 Oct", with its year
 *  where it isn't this one, "28 Oct 2025"; '' for a time that isn't one. */
export function dayText(time: string, now: number): string {
  const t = Date.parse(time);
  if (Number.isNaN(t)) return '';
  const d = new Date(t);
  const day = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? day : `${day} ${d.getFullYear()}`;
}
