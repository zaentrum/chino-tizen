// A viewer's word that a title is another one than its page says: **wrong
// movie**, **wrong show**, **wrong episode** (change 6.C31; docs/chino, title
// actions, 6.5.5). What the item says for an account and a title, what a press
// sends and what a read may change of it, and where the menu stands. Kept in
// memory while the app runs, by account and title: a row drawn again, a season
// shut and opened or another account on the TV takes over nothing that isn't
// its own. Nothing of a press is logged.
//
// Pure: wrongTitle.test.ts runs it under node --test.

import { Stop, boundedFetch, type Fetch } from './requests.ts';
import { withRenewal, type Renewing } from './renewal.ts';

/** How long a press waits for its answer, as chino-web's. */
export const PRESS_LIMIT_MS = 15_000;

/** What the server keeps of a viewer's word; null for none. */
export type Said = 'reported' | 'corrected' | 'checked' | null;

/** What the item calls the title. */
export type Kind = 'movie' | 'show' | 'episode';

export const WRONG_WORDS = {
  movie: 'wrong movie',
  show: 'wrong show',
  episode: 'wrong episode',
  reported: 'reported',
  corrected: 'corrected',
  checked: 'checked',
  notSent: 'not sent',
  moreFor: 'more for',
} as const;

/** The item's kind for a title of `type`; null where it has no item. */
export function kindOf(type: string): Kind | null {
  if (type === 'movie') return 'movie';
  if (type === 'series') return 'show';
  return type === 'episode' ? 'episode' : null;
}

/** What a screen reader calls the button and its menu. */
export const moreFor = (name: string): string => `${WRONG_WORDS.moreFor} ${name}`;

/** A title's word as the item shows it; `failed` where the last press was not
 *  sent. */
export interface WrongShown {
  readonly said: Said;
  readonly failed: boolean;
}

const NOTHING: WrongShown = { said: null, failed: false };

/** The item's words: the kind, then the state, then "not sent". */
export function itemText(kind: Kind, shown: WrongShown): string {
  const words: string[] = [WRONG_WORDS[kind]];
  if (shown.said) words.push(WRONG_WORDS[shown.said]);
  if (shown.failed) words.push(WRONG_WORDS.notSent);
  return words.join(' · ');
}

/** Whether `wrong`, as a read has it, says anything: a field left out, or a
 *  word unknown here, does not. */
function isSaid(wrong: unknown): wrong is Said {
  return wrong === null || wrong === 'reported' || wrong === 'corrected' || wrong === 'checked';
}

/** A read as it was asked: for which account, and when. */
export interface Read {
  readonly sub: string | null;
  readonly at: number;
}

interface Entry {
  shown: WrongShown;
  /** Set while a press is out: what showed before it, and what the newest
   *  read said meanwhile. */
  press: { readonly before: Said; read?: Said } | null;
  /** When the newest read taken was asked, and when a press was last
   *  answered: what was asked before either says nothing any more. */
  readAt: number;
  answeredAt: number;
}

/** Sends the word of the account `sub` for the title, or takes it back; gives
 *  what the server then holds, and rejects where it wasn't sent. */
export type Send = (sub: string, id: string, say: boolean, stop: Stop) => Promise<Said>;

export class WrongTitles {
  private readonly accounts = new Map<string, Map<string, Entry>>();
  // When each account last left the TV.
  private readonly left = new Map<string, number>();
  private readonly listeners = new Set<() => void>();
  // Counts reads asked, presses answered and accounts gone, to order them.
  private clock = 0;
  private readonly account: () => string | null;
  private readonly send: Send;

  constructor(parts: { account: () => string | null; send: Send }) {
    this.account = parts.account;
    this.send = parts.send;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** Tells the listeners: another account may be the active one. */
  changed(): void {
    this.listeners.forEach((listener) => listener());
  }

  /** The title's word for the account active now. The same object until it
   *  changes. */
  shown(id: string): WrongShown {
    const sub = this.account();
    return (sub === null ? undefined : this.accounts.get(sub)?.get(id)?.shown) ?? NOTHING;
  }

  /** A read is asked now, for the account active. */
  reading(): Read {
    return { sub: this.account(), at: ++this.clock };
  }

  /** What the read `read` says of the title. */
  take(read: Read, id: string, wrong: unknown): void {
    if (read.sub === null || !isSaid(wrong)) return;
    if (read.at < (this.left.get(read.sub) ?? 0)) return;
    const entry = this.entry(read.sub, id);
    if (read.at < entry.readAt || read.at < entry.answeredAt) return;
    entry.readAt = read.at;
    // While a press runs it is not shown: it counts only if the press fails.
    if (entry.press) entry.press.read = wrong;
    else if (wrong !== entry.shown.said) this.show(entry, { said: wrong, failed: false });
  }

  /** Runs a read and takes what it says of each title's word. */
  read<T>(ask: () => Promise<T>, titles: (got: T) => readonly { id: string; wrong?: unknown }[]): Promise<T> {
    const read = this.reading();
    return ask().then((got) => {
      for (const title of titles(got)) this.take(read, title.id, title.wrong);
      return got;
    });
  }

  /** The item pressed: takes a reported word back, else reports. One request
   *  for a title at a time. */
  press(id: string): void {
    const sub = this.account();
    if (sub === null) return;
    const entry = this.entry(sub, id);
    if (entry.press) return;
    const say = entry.shown.said !== 'reported';
    const press: NonNullable<Entry['press']> = { before: entry.shown.said };
    entry.press = press;
    this.show(entry, { said: say ? 'reported' : null, failed: false });

    const stop = new Stop();
    let over = false;
    const end = (answer: { said: Said } | null): void => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      entry.press = null;
      if (answer) {
        entry.answeredAt = ++this.clock;
        this.show(entry, { said: answer.said, failed: false });
        return;
      }
      stop.stop();
      if (press.read !== undefined && press.read !== press.before) this.show(entry, { said: press.read, failed: false });
      else this.show(entry, { said: press.before, failed: true });
    };
    const timer = setTimeout(() => end(null), PRESS_LIMIT_MS);
    this.send(sub, id, say, stop).then(
      (said) => end({ said }),
      () => end(null),
    );
  }

  /** The account left the TV: what was said goes with it, and no answer or
   *  read still out is kept. */
  forget(sub: string): void {
    this.accounts.delete(sub);
    this.left.set(sub, ++this.clock);
    this.changed();
  }

  private entry(sub: string, id: string): Entry {
    let titles = this.accounts.get(sub);
    if (!titles) this.accounts.set(sub, (titles = new Map()));
    let entry = titles.get(id);
    if (!entry) titles.set(id, (entry = { shown: NOTHING, press: null, readAt: 0, answeredAt: 0 }));
    return entry;
  }

  private show(entry: Entry, next: WrongShown): void {
    if (next.said === entry.shown.said && next.failed === entry.shown.failed) return;
    entry.shown = next;
    this.changed();
  }
}

/** Keeps `titles` to the TV's accounts: one that leaves is forgotten, and a
 *  switch is told. */
export function follow(
  titles: WrongTitles,
  session: { getAccounts(): readonly { sub: string }[]; subscribe(fn: () => void): unknown },
): void {
  let held = session.getAccounts().map((a) => a.sub);
  session.subscribe(() => {
    const now = session.getAccounts().map((a) => a.sub);
    for (const sub of held) if (now.indexOf(sub) < 0) titles.forget(sub);
    held = now;
    titles.changed();
  });
}

/**
 * PUT or DELETE /v1/items/{id}/wrong, without a body, with the bearer of the
 * account `sub`; a 401 renews that account's sign-in and goes once more. Only
 * a 200 whose state is `reported` or null is an answer. Once `stop` is
 * stopped nothing more is sent.
 */
export async function sendWrong(
  to: { apiBase: string; session: Renewing; doFetch?: Fetch },
  sub: string,
  id: string,
  say: boolean,
  stop: Stop,
): Promise<Said> {
  const session: Renewing = {
    getActiveAccount: () => ({ sub }),
    tokenOf: (of) => to.session.tokenOf(of),
    renew: (of) => to.session.renew(of),
  };
  const send = withRenewal(session, (input, init) =>
    stop.stopped ? Promise.reject(new Error('given up')) : boundedFetch(input, init, to.doFetch, stop),
  );
  const res = await send(`${to.apiBase.replace(/\/+$/, '')}/v1/items/${encodeURIComponent(id)}/wrong`, {
    method: say ? 'PUT' : 'DELETE',
    headers: { Authorization: `Bearer ${to.session.tokenOf(sub) ?? ''}` },
  });
  if (res.status !== 200) throw new Error(`chino-api ${res.status}`);
  const body = (await res.json()) as { state?: unknown } | null;
  const state = body ? body.state : undefined;
  if (state !== 'reported' && state !== null) throw new Error('unreadable answer');
  return state;
}

/** The TV's safe area, in CSS px of the 1920 × 1080 page, and the space
 *  between a button and its menu. */
export const SAFE_X = 96;
export const SAFE_Y = 54;
const UNDER = 8;

/** Where the menu's card stands: under its button, their right edges in line,
 *  moved in from the screen's sides; above the button where under it there is
 *  no room. */
export function menuPlace(
  button: { left: number; right: number; top: number; bottom: number },
  card: { width: number; height: number },
  view: { width: number; height: number },
): { left: number; top: number } {
  const left = Math.max(SAFE_X, Math.min(button.right - card.width, view.width - SAFE_X - card.width));
  const under = button.bottom + UNDER;
  const top = under + card.height <= view.height - SAFE_Y ? under : button.top - UNDER - card.height;
  return { left, top: Math.max(SAFE_Y, top) };
}
