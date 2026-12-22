// The account's Separate movies and shows (settings' group watchlist, 16.4.7,
// change 16.C25), wired to the server by state/watchlistKind.ts. The choice is
// kept by the account as `watchlist_by_kind` (GET and PATCH
// /api/v1/me/settings), off at first. The TV keeps the last choice it knew for
// each account, to draw the switch with while the server is asked, and forgets
// it when the account leaves the TV. What the lists do with it (8.C18, section
// 8.8.1) is in screens/WatchlistScreen.tsx.
//
// Pure, no browser: watchlistKind.test.ts runs it under node --test.
import type { Cause } from './watchlistStates.ts';

/** The group's heading, the switch and its line (16.4.7, 16.9). */
export const WATCHLIST_GROUP = 'Watchlist';
export const WATCHLIST_SWITCH = 'Separate movies and shows';
export const WATCHLIST_LINE =
  'Every list shows its movies in one row and its shows in another. Your choice goes with your account, to every device you sign in on.';
export const WATCHLIST_SAVE_FAILED = "Couldn't save the setting.";

/** The rows of a list by kind and the sentence of one that couldn't load (8.8.1, 8.11). */
export const MOVIES_ROW = 'movies';
export const SHOWS_ROW = 'shows';
export const KIND_ROW_FAILED = "couldn't load this list";

/** The name of a row of a list by kind: "movies · 4", without a count where
 *  it has none. */
export function kindRowName(name: string, count: number | null): string {
  return count == null ? name : `${name} · ${count}`;
}

/** One row of a list by kind, as its answer left it. */
export interface KindPart<T> {
  state: 'loading' | 'ready' | 'failed';
  items: T[];
  /** The titles its answer named (its own count), where it came. */
  count: number | null;
  /** Why it didn't come, where it couldn't load. */
  cause?: Cause;
}

/** What a list by kind shows, in the order movies then shows (8.8.1): a row
 *  that came with nothing, or with no card to draw, is left out; one that
 *  couldn't load stays, under its name; one still loading shows as loading
 *  once the movies came. `loading` is the list while its movies are asked
 *  for; `empty` a list with nothing to show, which draws as with the setting
 *  off. */
export function kindRowsShown<T>(movies: KindPart<T>, shows: KindPart<T>): { loading: boolean; rows: ('movies' | 'shows')[] } {
  if (movies.state === 'loading') return { loading: true, rows: [] };
  const shown = (p: KindPart<T>) => p.state !== 'ready' || p.items.length > 0;
  const rows: ('movies' | 'shows')[] = [];
  if (shown(movies)) rows.push('movies');
  if (shown(shows)) rows.push('shows');
  return { loading: false, rows };
}

/** The choice in a settings answer, or null where the answer has none (a
 *  server that keeps none, a wrong shape). */
export function watchlistByKindOf(raw: unknown): boolean | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = (raw as { watchlist_by_kind?: unknown }).watchlist_by_kind;
  return typeof v === 'boolean' ? v : null;
}

/** Where the last known choice is kept for an account, on the device. */
export interface WatchlistKindDevice {
  get(sub: string): boolean | null;
  set(sub: string, on: boolean): void;
  remove(sub: string): void;
}

export interface WatchlistKindState {
  /** The choice as the switch shows it. */
  on: boolean;
  /** Whether the server keeps the choice (`features.watchlist_kinds`); null until it said. */
  offered: boolean | null;
  /** The server is being asked for the choice. */
  reading: boolean;
  /** A change is on its way to the server. */
  saving: boolean;
  /** The last save failed: the switch went back. Cleared by the next press or a read. */
  failed: boolean;
}

interface Parts {
  account: () => string | null;
  server: {
    read(): Promise<unknown>;
    write(patch: { watchlist_by_kind: boolean }): Promise<unknown>;
  };
  device: WatchlistKindDevice;
  features: { offered(): boolean | null; learn(): Promise<void> };
}

export class WatchlistKindChoice {
  private readonly parts: Parts;
  private readonly listeners = new Set<() => void>();
  private sub: string | null;
  private saved: boolean;
  private state: WatchlistKindState;

  constructor(parts: Parts) {
    this.parts = parts;
    this.sub = parts.account();
    this.saved = this.known();
    this.state = { on: this.saved, offered: parts.features.offered(), reading: false, saving: false, failed: false };
  }

  private known(): boolean {
    return this.sub ? (this.parts.device.get(this.sub) ?? false) : false;
  }

  get(): WatchlistKindState {
    return this.state;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private change(patch: Partial<WatchlistKindState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** The account on the TV changed: show what is known for it. */
  follow(): void {
    const now = this.parts.account();
    if (now === this.sub) return;
    this.sub = now;
    this.saved = this.known();
    this.change({ on: this.saved, reading: false, saving: false, failed: false });
  }

  /** Forgets what the device knew of an account that has left it. */
  forget(sub: string): void {
    this.parts.device.remove(sub);
    if (sub === this.sub) {
      this.saved = false;
      this.change({ on: false, saving: false });
    }
  }

  /** Asks the server for the choice. Never rejects: where it can't be read,
   *  the last known choice stays and works. */
  async read(): Promise<void> {
    this.follow();
    const sub = this.sub;
    if (!sub || this.state.reading || this.state.saving) return;
    this.change({ reading: true });
    await this.parts.features.learn();
    if (this.sub !== sub) return;
    if (this.parts.features.offered() !== true) {
      this.change({ reading: false, offered: this.parts.features.offered() });
      return;
    }
    this.change({ offered: true });
    let on: boolean | null;
    try {
      on = watchlistByKindOf(await this.parts.server.read());
    } catch {
      on = null;
    }
    if (this.sub !== sub) return;
    if (on !== null) {
      this.saved = on;
      this.parts.device.set(sub, on);
    }
    this.change({ reading: false, on: this.saved, failed: on !== null ? false : this.state.failed });
  }

  /** Sets the choice: shown at once, then saved. A busy switch takes no press.
   *  A failure takes the switch back to the last saved choice. */
  async set(on: boolean): Promise<void> {
    const sub = this.sub;
    if (!sub || this.state.reading || this.state.saving) return;
    this.change({ on, saving: true, failed: false });
    let kept: boolean | null;
    try {
      kept = watchlistByKindOf(await this.parts.server.write({ watchlist_by_kind: on }));
    } catch {
      kept = null;
    }
    if (this.sub !== sub) return;
    if (kept === null) {
      this.change({ on: this.saved, saving: false, failed: true });
      return;
    }
    this.saved = kept;
    this.parts.device.set(sub, kept);
    this.change({ on: kept, saving: false });
  }
}
