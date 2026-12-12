// What the server's addons add to the app (docs/chino, addons in the apps,
// 19.8 and change 19.C17): the list of the person's contributions, asked of
// portal-api's GET /api/portal/contributions/chino?schema=1, and kept.
//
// Asked only where the server says `features.extensions` in /api/config: a
// server without it is asked nothing. Asked once somebody is active, when the
// app is shown again, and every five minutes while it is shown
// (@/state/contributions), with the highest schema the app knows.
//
// The list is the person's on one server: it is kept for the server and the
// account it was answered for - one copy on the TV at a time, with the
// answer's tag - and dropped when either changes: another account chosen on
// who's watching, the account removed or signed out, another server
// connected. The copy is drawn at once while the list is asked again with
// its tag; a 304 keeps it, an answer replaces it, a 404 drops it, and an
// error keeps what shows.
//
// While the server can't be reached - a read of the list with no answer - no
// contribution shows; the copy stays for the next answer. Three ways, then:
// the server offers the list, offers none, or hasn't said in this session.
//
// Every read is the account's and the server's it was asked for: an answer
// that comes once another account is chosen, or after its own account left
// the TV, keeps nothing and drops nothing; only the read asked last keeps
// what it is answered. Nothing of a contribution's content is kept here: a
// place asks for it when it opens (@/lib/contributionContent).
//
// A contribution whose slot or template the app doesn't know is left out
// whole, as is one that isn't a contribution at all; a field the app doesn't
// know is ignored. Of each slot the app shows as many as schema 1 lets all
// addons show together, the first ones of the list (19.3.5). A title and an
// addon's name are plain text, cut at 40 characters, as every text of an
// addon is.
//
// Read as chino-web reads it (src/lib/contributions.ts); kept as Android TV
// keeps it (19.C16). Pure: contributions.test.ts runs it under node --test.

import { slotIconName, type SlotIconName } from './extensions.ts';

/** The highest schema of the section the app knows; the list is asked with it. */
export const CONTRIBUTIONS_SCHEMA = 1;

/** portal-api's list of the person's contributions; a contribution's content
 *  and its pictures are under it. */
export const CONTRIBUTIONS_PATH = '/api/portal/contributions/chino';

/** The list's path, asked with the highest schema the app knows. */
export const CONTRIBUTIONS_LIST_PATH = `${CONTRIBUTIONS_PATH}?schema=${CONTRIBUTIONS_SCHEMA}`;

/** How often the list is asked again while the app is shown. */
export const CONTRIBUTIONS_POLL_MS = 5 * 60_000;

/** Where the TV keeps its one copy of a list. */
export const KEPT_LIST_KEY = 'chino.contributions.v1';

/** The slots of schema 1, and the templates each takes (19.6). */
export type Slot = 'search.group' | 'title.section' | 'page' | 'detail';
export type Template = 'cards' | 'facts' | 'rows' | 'list' | 'detail';

export const SLOT_TEMPLATES: Readonly<Record<Slot, readonly Template[]>> = {
  'search.group': ['cards'],
  'title.section': ['facts', 'cards'],
  page: ['rows', 'list'],
  detail: ['detail'],
};

/** How many of a slot the app shows, of all addons together (19.3.5); a page
 *  for one thing is opened from its own addon's card, and has no such limit. */
export const SLOT_LIMITS: Readonly<Partial<Record<Slot, number>>> = {
  'search.group': 2,
  'title.section': 3,
  page: 4,
};

/** One contribution as the app keeps it. */
export interface Contribution {
  /** The addon's key, as portal-api names it in a contribution's routes. */
  addon: string;
  /** The addon's name, as the portal has it for its app: the heading's first
   *  part. Its key where the list gives none. */
  addonTitle: string;
  key: string;
  slot: Slot;
  template: Template;
  /** The heading's second part; '' for a page for one thing, which is named
   *  by what it shows. */
  title: string;
  /** A page's icon in a menu: a name of the portal's palette, else the puzzle. */
  icon: SlotIconName;
}

/** The list, as it was answered. */
export interface ContributionList {
  schema: number;
  /** When portal-api read it, RFC 3339; '' where it didn't say. */
  readAt: string;
  contributions: Contribution[];
  /** Those left out because they need a newer schema than the app knows. */
  newer: { addon: string; key: string }[];
}

/** An addon's key: a label of the platform's names. */
export const ADDON_KEY = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
/** A contribution's key (19.3.1), and an action's. */
export const CONTRIBUTION_KEY = /^[a-z][a-z0-9-]{0,31}$/;

/** How long a contribution's title is at the most, and its addon's name, as
 *  the app draws them in a heading (19.3.5: a title, 40 characters). */
export const LIST_TITLE_LIMIT = 40;

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// ─── text ────────────────────────────────────────────────────────────────────

/** The mark a text cut at its limit ends with. */
export const CUT = '…';

/**
 * A control character (Unicode's Cc: U+0000 to U+001F and U+007F to U+009F),
 * a bidirectional formatting character, or a line or paragraph separator:
 * written as a space. Spelled out as ranges rather than as Unicode's property
 * escape: the oldest TVs' engines don't know those, and a pattern they can't read
 * would stop the whole bundle.
 */
export const NOT_SHOWN = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/g;

/**
 * A text of the server's addons as the TV draws it (19.3.3): plain, each
 * character that would steer the text rather than be in it a space, at most
 * `limit` characters with the last of them "…", counted in code points. ''
 * for anything that isn't a string, or says nothing.
 */
export function plainText(v: unknown, limit: number): string {
  if (typeof v !== 'string') return '';
  const s = v.replace(NOT_SHOWN, ' ');
  if (!s.trim()) return '';
  const chars = Array.from(s);
  return chars.length > limit ? chars.slice(0, limit - 1).join('') + CUT : s;
}

function isSlot(v: unknown): v is Slot {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(SLOT_TEMPLATES, v);
}

/** Whether the TV draws `template` in `slot`. */
export function drawn(slot: unknown, template: unknown): boolean {
  return isSlot(slot) && (SLOT_TEMPLATES[slot] as readonly unknown[]).indexOf(template) >= 0;
}

/**
 * The list in an answer of GET /api/portal/contributions/chino?schema=1, read
 * defensively; null where the answer is none the TV can read: no object, or
 * a schema that isn't one from 1 to the one it asked with. What isn't a
 * contribution the TV knows is left out whole: no addon or key of their
 * shapes, a slot or a template it doesn't know, a group, a section or a page
 * without a title, one named twice. Of a slot, as many as the TV shows.
 */
export function contributionListOf(raw: unknown, asked: number = CONTRIBUTIONS_SCHEMA): ContributionList | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const doc = raw as { schema?: unknown; readAt?: unknown; contributions?: unknown; newer?: unknown };
  const schema = doc.schema;
  if (typeof schema !== 'number' || !Number.isInteger(schema) || schema < 1 || schema > asked) return null;
  const contributions: Contribution[] = [];
  const seen = new Set<string>();
  const shown = new Map<Slot, number>();
  if (Array.isArray(doc.contributions)) {
    for (const c of doc.contributions as Record<string, unknown>[]) {
      if (!c || typeof c !== 'object') continue;
      const addon = str(c.addon);
      const key = str(c.key);
      if (!ADDON_KEY.test(addon) || !CONTRIBUTION_KEY.test(key)) continue;
      if (!drawn(c.slot, c.template)) continue;
      const slot = c.slot as Slot;
      const title = plainText(c.title, LIST_TITLE_LIMIT).trim();
      if (slot !== 'detail' && !title) continue;
      const id = `${addon}/${key}`;
      if (seen.has(id)) continue;
      const limit = SLOT_LIMITS[slot];
      if (limit !== undefined && (shown.get(slot) ?? 0) >= limit) continue;
      seen.add(id);
      shown.set(slot, (shown.get(slot) ?? 0) + 1);
      contributions.push({
        addon,
        addonTitle: plainText(c.addonTitle, LIST_TITLE_LIMIT).trim() || addon,
        key,
        slot,
        template: c.template as Template,
        title: slot === 'detail' ? '' : title,
        icon: slotIconName(c.icon),
      });
    }
  }
  const newer: ContributionList['newer'] = [];
  if (Array.isArray(doc.newer)) {
    for (const n of doc.newer as Record<string, unknown>[]) {
      if (n && typeof n === 'object' && str(n.addon) && str(n.key)) newer.push({ addon: str(n.addon), key: str(n.key) });
    }
  }
  return { schema, readAt: str(doc.readAt), contributions, newer };
}

/** The contributions to `slot`, in the order the list gives them. */
export function inSlot(list: readonly Contribution[], slot: Slot): Contribution[] {
  return list.filter((c) => c.slot === slot);
}

/** The contribution of `addon` named `key`, of the list the TV shows; null
 *  where it has none (19.8: a page is looked up in the connected server's
 *  list alone). */
export function findContribution(list: readonly Contribution[], addon: string, key: string): Contribution | null {
  for (const c of list) if (c.addon === addon && c.key === key) return c;
  return null;
}

// ─── keeping ─────────────────────────────────────────────────────────────────

/** Whose list: the server the TV is connected to (its API base), and the
 *  account active on it - its OpenID subject. */
export interface ListSubject {
  server: string;
  account: string;
}

export function sameSubject(a: ListSubject | null, b: ListSubject | null): boolean {
  if (!a || !b) return a === b;
  return a.server === b.server && a.account === b.account;
}

/** The copy the TV keeps: whose list it is, the answer's tag, and the answer
 *  as it came. */
export interface KeptList extends ListSubject {
  /** The answer's ETag, as it came; '' where it had none. */
  tag: string;
  body: unknown;
}

/** Where the TV keeps its one copy of a list. Each may throw: the store
 *  holds every call in a try. */
export interface KeptLists {
  /** The copy kept, of whichever server and account; null for none. */
  read(): KeptList | null;
  /** Keeps `copy`, in the place of any other. */
  keep(copy: KeptList): void;
  /** Drops the copy kept where it is `subject`'s. */
  drop(subject: ListSubject): void;
  /** Drops the copy kept where it is anyone's but `subject`'s. */
  dropAllBut(subject: ListSubject | null): void;
}

type ListStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The copy kept in `local`, null where there is none or it isn't one. */
function keptIn(local: ListStorage): KeptList | null {
  const raw = local.getItem(KEPT_LIST_KEY);
  if (!raw) return null;
  try {
    const doc = JSON.parse(raw) as Partial<KeptList> | null;
    if (!doc || typeof doc.server !== 'string' || typeof doc.account !== 'string') return null;
    return { server: doc.server, account: doc.account, tag: str(doc.tag), body: doc.body };
  } catch {
    return null;
  }
}

/** The TV's one copy, in localStorage under KEPT_LIST_KEY. */
export function keptListsIn(local: ListStorage): KeptLists {
  return {
    read: () => keptIn(local),
    keep(copy) {
      local.setItem(
        KEPT_LIST_KEY,
        JSON.stringify({ server: copy.server, account: copy.account, tag: copy.tag, body: copy.body }),
      );
    },
    drop(subject) {
      const kept = keptIn(local);
      if (kept && sameSubject(kept, subject)) local.removeItem(KEPT_LIST_KEY);
    },
    dropAllBut(subject) {
      const raw = local.getItem(KEPT_LIST_KEY);
      if (raw === null) return;
      const kept = keptIn(local);
      // A copy the TV can't read is nobody's: it goes too.
      if (!kept || !subject || !sameSubject(kept, subject)) local.removeItem(KEPT_LIST_KEY);
    },
  };
}

// ─── the store ───────────────────────────────────────────────────────────────

/** What a read of the list came to, where something answered: the status,
 *  and for a 200 the answer's ETag and its body. A body that couldn't be
 *  read is status 0. A read that nothing answered rejects. */
export type ListAnswer = { status: 200; tag: string; body: unknown } | { status: number };

/** What the TV knows of the list for the account active. */
export type ListKnown =
  /** Not answered yet. */
  | { kind: 'waiting' }
  /** Answered with the list, an unchanged one, or none: after it an error
   *  keeps what shows. */
  | { kind: 'answered' }
  /** The server offers no list (features.extensions isn't true). */
  | { kind: 'off' }
  /** The server can't be reached: nothing shows. */
  | { kind: 'unreachable' }
  /** Before any answer, a read the server answered with an error, or with an
   *  answer that isn't a list (status 0). */
  | { kind: 'failed'; status: number };

/** What the TV shows of the list, for the account active. */
export interface ContributionsView {
  contributions: readonly Contribution[];
  /** When portal-api read the list shown; '' for none. */
  readAt: string;
  known: ListKnown;
}

/** What shows where nothing does. */
export const NO_CONTRIBUTIONS: ContributionsView = Object.freeze({
  contributions: Object.freeze([]) as readonly Contribution[],
  readAt: '',
  known: Object.freeze({ kind: 'waiting' }) as ListKnown,
});

/** The parts of the TV a store reads through. */
export interface ContributionsParts {
  /** What the server says of features.extensions in /api/config: true where
   *  it says so, false where it answered without it, null where it hasn't
   *  answered in this session - a start without the server. */
  offered(): boolean | null;
  /** Asks the server what it offers where it hasn't said yet. */
  learnOffered(): Promise<void>;
  /** The server and the account active now; null for no account. */
  subject(): ListSubject | null;
  /** GET /api/portal/contributions/chino?schema=1 under `account`, with its
   *  bearer, naming the copy's `tag` where there is one. Rejects where
   *  nothing answered - `account` signed out meanwhile among it. */
  fetch(account: string, tag: string | null): Promise<ListAnswer>;
  kept: KeptLists;
}

/** `run`'s result, or `fallback` where it throws. */
function quietly<T>(run: () => T, fallback: T): T {
  try {
    return run();
  } catch {
    return fallback;
  }
}

const subjectKey = (s: ListSubject): string => JSON.stringify([s.server, s.account]);

/**
 * The store of the list for the TV's server and its account active: view()
 * is what shows; read() asks for the list again; forget() drops an account's
 * list as it leaves the TV; accountChanged() says that the account active,
 * or the server, changed. Every part it is handed is called inside a try:
 * none of them makes a read, or a change, throw.
 */
export class ContributionsStore {
  private readonly parts: ContributionsParts;

  // The copy of the subject the TV is with now, as answered or kept;
  // another subject's is never held.
  private answered: KeptList | null = null;

  // Per subject: the count of the read asked last, which alone keeps what it
  // is answered; and the count at the account's leaving, before which no
  // read keeps anything.
  private asks = 0;
  private readonly lastAsked = new Map<string, number>();
  private readonly leftAt = new Map<string, number>();

  // The server didn't answer the last read: nothing shows until one does.
  private unreachable = false;

  // The subjects whose list was answered; and why a read failed before one was.
  private readonly settled = new Set<string>();
  private readonly failedAs = new Map<string, number>();

  // The subject the store was last told it is with.
  private current: ListSubject | null = null;

  private published: ContributionsView = NO_CONTRIBUTIONS;
  private readonly listeners = new Set<() => void>();

  // The copy last read into a list, so an unchanged one is read once.
  private parsed: { copy: KeptList; list: ContributionList | null } | null = null;

  constructor(parts: ContributionsParts) {
    this.parts = parts;
  }

  /** The list for the account active, and what the TV knows of it; the same
   *  object while unchanged. */
  view(): ContributionsView {
    return this.published;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private offered(): boolean | null {
    return quietly(() => this.parts.offered(), null);
  }

  private subject(): ListSubject | null {
    return quietly(() => this.parts.subject(), null);
  }

  private copyOf(subject: ListSubject): KeptList | null {
    if (this.answered && sameSubject(this.answered, subject)) return this.answered;
    const kept = quietly(() => this.parts.kept.read(), null);
    return kept && sameSubject(kept, subject) ? kept : null;
  }

  private known(subject: ListSubject | null): ListKnown {
    if (this.offered() === false) return { kind: 'off' };
    if (!subject) return { kind: 'waiting' };
    if (this.unreachable) return { kind: 'unreachable' };
    const key = subjectKey(subject);
    if (this.settled.has(key)) return { kind: 'answered' };
    const status = this.failedAs.get(key);
    return status === undefined ? { kind: 'waiting' } : { kind: 'failed', status };
  }

  private listIn(copy: KeptList | null): ContributionList | null {
    if (!copy) return null;
    if (this.parsed && this.parsed.copy === copy) return this.parsed.list;
    const list = quietly(() => contributionListOf(copy.body), null);
    this.parsed = { copy, list };
    return list;
  }

  /** What shows now: the copy of the account active, where the server offers
   *  the list and can be reached. */
  viewNow(): ContributionsView {
    const subject = this.subject();
    const known = this.known(subject);
    const list =
      !subject || known.kind === 'off' || known.kind === 'unreachable' ? null : this.listIn(this.copyOf(subject));
    return { contributions: list ? list.contributions : [], readAt: list ? list.readAt : '', known };
  }

  private publish(): void {
    const next = this.viewNow();
    if (sameView(this.published, next)) return;
    this.published = next;
    this.listeners.forEach((listener) => {
      try {
        listener();
      } catch {
        /* a listener's failure is its own */
      }
    });
  }

  /**
   * The account active, or the server, changed: the copy of anyone else goes
   * - from the TV, and from what the store holds - and what shows is the new
   * account's, nothing until its list is answered.
   */
  accountChanged(): void {
    const subject = this.subject();
    if (!sameSubject(subject, this.current)) {
      // Nothing of the one before holds for this one: not its list, nor that
      // it was answered. A server that didn't answer is out of reach for this
      // one too, until it does.
      this.current = subject;
      this.settled.clear();
      this.failedAs.clear();
    }
    if (this.answered && !sameSubject(this.answered, subject)) this.answered = null;
    quietly(() => this.parts.kept.dropAllBut(subject), undefined);
    this.publish();
  }

  /**
   * Asks for the list again, for the account active; nothing where the
   * server doesn't offer it - and a copy kept from before it stopped offering
   * it goes - and nothing without an account active. Where the server hasn't
   * said yet and doesn't answer the question, the copy stays for when it
   * does, and nothing shows meanwhile: the server can't be reached. Never
   * rejects.
   */
  async read(): Promise<void> {
    const before = this.subject();
    if (this.offered() === null) {
      try {
        await this.parts.learnOffered();
      } catch {
        /* still unsaid: unreachable, below */
      }
    }
    const me = this.subject();
    const offered = this.offered();
    if (offered === false) {
      if (me) {
        if (this.answered && sameSubject(this.answered, me)) this.answered = null;
        quietly(() => this.parts.kept.drop(me), undefined);
      }
      this.publish();
      return;
    }
    if (offered === null) {
      // Another server connected meanwhile: it was the one before that didn't
      // answer, and this one's own read asks it.
      if (me && (!before || before.server !== me.server)) return;
      this.unreachable = true;
      this.publish();
      return;
    }
    if (!me) return;
    const key = subjectKey(me);
    const mine = ++this.asks;
    this.lastAsked.set(key, mine);
    const copy = this.copyOf(me);
    let answer: ListAnswer;
    try {
      answer = await this.parts.fetch(me.account, copy && copy.tag ? copy.tag : null);
    } catch {
      // As an answer: a later read, the account gone meanwhile, or another
      // active - this one marks nothing.
      if (!this.stillMine(me, key, mine)) return;
      if (!this.unreachable) {
        this.unreachable = true;
        this.publish();
      }
      return;
    }
    // A later read answers, or the account left meanwhile, or another is
    // active now, or the TV is with another server: this one keeps nothing,
    // and drops nothing.
    if (!this.stillMine(me, key, mine)) return;
    this.unreachable = false;
    const body = answer.status === 200 && 'body' in answer ? answer.body : null;
    const tag = answer.status === 200 && 'tag' in answer ? answer.tag : '';
    const list = body === null ? null : quietly(() => contributionListOf(body), null);
    if (list || answer.status === 304 || answer.status === 404) {
      this.settled.add(key);
      this.failedAs.delete(key);
    } else if (!this.settled.has(key)) {
      // A body that isn't a list is the server's failure.
      this.failedAs.set(key, answer.status === 200 ? 0 : answer.status);
    }
    if (list) {
      const kept: KeptList = { server: me.server, account: me.account, tag, body };
      this.answered = kept;
      quietly(() => this.parts.kept.keep(kept), undefined);
    } else if (answer.status === 304) {
      // The copy is the list.
      if (copy) this.answered = copy;
    } else if (answer.status === 404) {
      // No list here: a server that serves none, whatever it said.
      this.answered = null;
      quietly(() => this.parts.kept.drop(me), undefined);
    }
    this.publish();
  }

  private stillMine(me: ListSubject, key: string, mine: number): boolean {
    if (this.lastAsked.get(key) !== mine || (this.leftAt.get(key) ?? 0) >= mine) return false;
    return sameSubject(this.subject(), me);
  }

  /** The account `account` left the TV - removed on who's watching, signed
   *  out, or cleared by Change server: its list goes, held and kept, and no
   *  read asked before keeps anything. */
  forget(account: string): void {
    // The copy kept from an earlier start too, which no read of this one may
    // have touched.
    const keptBefore = quietly(() => this.parts.kept.read(), null);
    const subjects = new Map<string, ListSubject>();
    const add = (s: ListSubject | null): void => {
      if (s && s.account === account) subjects.set(subjectKey(s), { server: s.server, account: s.account });
    };
    const fromKey = (key: string): ListSubject => {
      const [server, acct] = JSON.parse(key) as [string, string];
      return { server, account: acct };
    };
    this.lastAsked.forEach((_, key) => add(fromKey(key)));
    this.settled.forEach((key) => add(fromKey(key)));
    this.failedAs.forEach((_, key) => add(fromKey(key)));
    add(this.answered);
    add(this.subject());
    add(keptBefore);
    subjects.forEach((s, key) => {
      this.settled.delete(key);
      this.failedAs.delete(key);
      this.leftAt.set(key, ++this.asks);
      quietly(() => this.parts.kept.drop(s), undefined);
    });
    if (this.answered && this.answered.account === account) this.answered = null;
    this.publish();
  }
}

function sameKnown(a: ListKnown, b: ListKnown): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== 'failed' || a.status === (b as { status: number }).status;
}

function sameView(a: ContributionsView, b: ContributionsView): boolean {
  if (a === b) return true;
  return (
    a.readAt === b.readAt &&
    sameKnown(a.known, b.known) &&
    JSON.stringify(a.contributions) === JSON.stringify(b.contributions)
  );
}
