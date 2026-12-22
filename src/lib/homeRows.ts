// The rows of home a person can switch off (docs/chino, 4.6.2, change 4.C26;
// settings' group home, 16.C28). The choice is kept by the account on the
// server as `home_rows_hidden` (GET and PATCH /api/v1/me/settings): the list
// of the ids of the rows that are switched OFF; the empty list shows every
// row. The TV keeps the last list it knew for each account, to draw home and
// the switches with while the server is being asked, and forgets it when the
// account leaves the TV.
//
// Pure, no browser: homeRows.test.ts runs it under node --test.

/** A row of home, by the id the server keeps it under and the name settings
 *  gives its switch (4.6.2's names). The ids are the TV's proposal. */
export interface HomeRow {
  id: string;
  name: string;
}

export const HOME_ROWS: readonly HomeRow[] = [
  { id: 'continue-watching', name: 'continue watching' },
  { id: 'next-up', name: 'next up' },
  { id: 'recently-added-movies', name: 'recently added movies' },
  { id: 'recently-added-shows', name: 'recently added shows' },
  { id: 'top-rated', name: 'top rated' },
];

/** The one line under the group's heading (16.4.8). */
export const HOME_ROWS_LINE =
  'Choose which rows home shows. Your choice goes with your account, to every device you sign in on.';
/** The list home draws with: where the server doesn't keep the choice
 *  (`features.home_rows` absent), every row shows. */
export function hiddenInUse(state: { hidden: string[]; offered: boolean | null }): string[] {
  return state.offered === false ? [] : state.hidden;
}

export const SAVE_FAILED = "Couldn't save the setting.";

/** The list of switched-off ids in a settings answer, or null where the
 *  answer has no such list (a server that keeps none, a wrong shape). */
export function hiddenOf(raw: unknown): string[] | null {
  if (!raw || typeof raw !== 'object') return null;
  const list = (raw as { home_rows_hidden?: unknown }).home_rows_hidden;
  if (!Array.isArray(list)) return null;
  return list.filter((id): id is string => typeof id === 'string');
}

/** Whether home draws the row: every row whose id is not switched off. */
export function rowShown(hidden: readonly string[], id: string): boolean {
  return hidden.indexOf(id) < 0;
}

/** The change a switch makes, as the PATCH sends it: only that row. */
export function patchOf(id: string, on: boolean): { home_rows_hidden: { add: string[]; remove: string[] } } {
  return { home_rows_hidden: on ? { add: [], remove: [id] } : { add: [id], remove: [] } };
}

/** The list with the row switched on or off; ids it doesn't know stay. */
export function withRow(hidden: readonly string[], id: string, on: boolean): string[] {
  const rest = hidden.filter((h) => h !== id);
  return on ? rest : [...rest, id];
}

/** Where the last known list is kept for an account, on the device. */
export interface HomeRowsDevice {
  get(sub: string): string[] | null;
  set(sub: string, hidden: string[]): void;
  remove(sub: string): void;
}

export interface HomeRowsState {
  /** The ids switched off, as the switches and home show them: the last saved
   *  choice with the changes still on their way. */
  hidden: string[];
  /** Whether the server keeps the choice (`features.home_rows`); null until it said. */
  offered: boolean | null;
  /** The server is being asked for the list. */
  reading: boolean;
  /** A change is on its way to the server. */
  saving: boolean;
  /** The last save failed: the switches and home went back to the last saved
   *  choice. Cleared by the next change or a read. */
  failed: boolean;
}

type Change = { id: string; on: boolean };

/** What the account has chosen for home, as the TV knows it. */
export class HomeRowsChoice {
  private readonly account: () => string | null;
  private readonly server: {
    read(): Promise<unknown>;
    write(patch: { home_rows_hidden: { add: string[]; remove: string[] } }): Promise<unknown>;
  };
  private readonly device: HomeRowsDevice;
  private readonly features: { offered(): boolean | null; learn(): Promise<void> };
  private readonly listeners = new Set<() => void>();
  private sub: string | null;
  private state: HomeRowsState;
  // The last saved choice, and the changes not yet saved, in order.
  private saved: string[];
  private queue: Change[] = [];
  // A new visit starts whenever the queue is emptied for another account. What
  // was asked in an earlier visit, also of the same account, answers for
  // nothing now, and doesn't hold this visit's requests up.
  private visit = 0;
  /** The visit whose changes are being sent, or null. */
  private pumping: number | null = null;

  constructor(parts: {
    account: () => string | null;
    server: {
      read(): Promise<unknown>;
      write(patch: { home_rows_hidden: { add: string[]; remove: string[] } }): Promise<unknown>;
    };
    device: HomeRowsDevice;
    features: { offered(): boolean | null; learn(): Promise<void> };
  }) {
    this.account = parts.account;
    this.server = parts.server;
    this.device = parts.device;
    this.features = parts.features;
    this.sub = this.account();
    this.saved = this.known();
    this.state = { hidden: this.saved, offered: this.features.offered(), reading: false, saving: false, failed: false };
  }

  private known(): string[] {
    return this.sub ? (this.device.get(this.sub) ?? []) : [];
  }

  get(): HomeRowsState {
    return this.state;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private change(patch: Partial<HomeRowsState>): void {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  /** The saved choice with the changes still on their way. */
  private shown(): string[] {
    return this.queue.reduce((list, c) => withRow(list, c.id, c.on), this.saved);
  }

  /** The account on the TV changed: show what is known for it. */
  follow(): void {
    const now = this.account();
    if (now === this.sub) return;
    this.sub = now;
    this.visit++;
    this.queue = [];
    this.saved = this.known();
    this.change({ hidden: this.saved, reading: false, saving: false, failed: false });
  }

  /** Forgets what the device knew of an account that has left it. */
  forget(sub: string): void {
    this.device.remove(sub);
    if (sub === this.sub) {
      this.visit++;
      this.queue = [];
      this.saved = [];
      this.change({ hidden: [], saving: false });
    }
  }

  /** Asks the server for the list. Never rejects: where it can't be read,
   *  the last known list stays. Not while a change is on its way. */
  async read(): Promise<void> {
    this.follow();
    const sub = this.sub;
    const visit = this.visit;
    if (!sub || this.state.reading || this.pumping === visit) return;
    this.change({ reading: true });
    await this.features.learn();
    if (this.visit !== visit) return;
    if (this.features.offered() !== true) {
      // A server that doesn't keep the choice: nothing to read, every row shows.
      this.change({ reading: false, offered: this.features.offered() });
      return;
    }
    this.change({ offered: true });
    let list: string[] | null = null;
    try {
      list = hiddenOf(await this.server.read());
    } catch {
      list = null;
    }
    if (this.visit !== visit) return;
    if (list) {
      this.saved = list;
      this.device.set(sub, list);
    }
    this.change({ reading: false, hidden: this.shown(), failed: list ? false : this.state.failed });
  }

  /** Switches a row on or off: on the device at once, then sent alone, after
   *  the changes before it. A failure takes it and the ones after it back to
   *  the last saved choice. */
  set(id: string, on: boolean): void {
    if (!this.sub || this.state.reading) return;
    this.queue.push({ id, on });
    this.change({ hidden: this.shown(), saving: true, failed: false });
    void this.pump();
  }

  private async pump(): Promise<void> {
    const visit = this.visit;
    if (this.pumping === visit) return;
    this.pumping = visit;
    const sub = this.sub;
    while (this.queue.length > 0 && this.visit === visit && sub) {
      const next = this.queue[0];
      let kept: string[] | null = null;
      try {
        kept = hiddenOf(await this.server.write(patchOf(next.id, next.on)));
      } catch {
        kept = null;
      }
      if (this.visit !== visit) break;
      if (!kept) {
        this.queue = [];
        this.change({ hidden: this.saved, saving: false, failed: true });
        break;
      }
      this.queue.shift();
      this.saved = kept;
      this.device.set(sub, kept);
      this.change({ hidden: this.shown(), saving: this.queue.length > 0 });
    }
    if (this.pumping === visit) this.pumping = null;
  }

  /** Waits for the changes on their way: for tests. */
  async settled(): Promise<void> {
    while (this.pumping === this.visit) await new Promise((done) => setTimeout(done, 0));
  }
}
