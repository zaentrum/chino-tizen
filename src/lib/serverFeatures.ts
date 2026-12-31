// What the connected server offers that the TV shows only where it does
// (GET /api/config, its `features`): for now, what the server's addons add
// to the app (`features.extensions`, docs/chino, addons in the apps 19.4.1),
// whether it keeps the choice of home's rows (`features.home_rows`, 16.C28)
// and Separate movies and shows (`features.watchlist_kinds`, 16.C25),
// whether it takes bug reports (`features.feedback`, 16.C7), and a viewer's
// word that a title is another one (`features.wrongTitle`, 6.C31).
// Only an explicit true switches it on: a server that predates the flag, or
// sends anything else, offers nothing.
//
// Asked once a session for the server connected: the first answer holds
// until the app restarts or another server is connected, or it is asked anew
// (config(), for the account's settings, which a server may start or stop
// keeping while the app runs). Nothing of it is kept on the TV. A request that
// fails is no answer for now - the server hasn't said - and is asked again
// next time.
//
// Pure: serverFeatures.test.ts runs it under node --test.

/** Whether /api/config's answer says `features.extensions: true`. */
export function extensionsOffered(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const features = (raw as { features?: unknown }).features;
  if (!features || typeof features !== 'object') return false;
  return (features as { extensions?: unknown }).extensions === true;
}

/** Whether /api/config's answer says `features.home_rows: true` (16.C28):
 *  the server keeps the choice of home's rows. */
export function homeRowsOffered(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const features = (raw as { features?: unknown }).features;
  if (!features || typeof features !== 'object') return false;
  return (features as { home_rows?: unknown }).home_rows === true;
}

/** Whether /api/config's answer says `features.watchlist_kinds: true` (16.C25):
 *  the server keeps Separate movies and shows and can fill a list by kind. */
export function watchlistKindsOffered(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const features = (raw as { features?: unknown }).features;
  if (!features || typeof features !== 'object') return false;
  return (features as { watchlist_kinds?: unknown }).watchlist_kinds === true;
}

/** Whether /api/config's answer says `features.devices: true` (14.7): the
 *  server tells a person's devices of each other. */
export function devicesOffered(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const features = (raw as { features?: unknown }).features;
  if (!features || typeof features !== 'object') return false;
  return (features as { devices?: unknown }).devices === true;
}

/** Whether /api/config's answer says `features.feedback: true` (16.C7): the
 *  server takes bug reports. */
export function feedbackOffered(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const features = (raw as { features?: unknown }).features;
  if (!features || typeof features !== 'object') return false;
  return (features as { feedback?: unknown }).feedback === true;
}

/** Whether /api/config's answer says `features.wrongTitle: true` (6.C31): the
 *  server takes a viewer's word that a title is another one than its page
 *  says. In camel case, unlike the other flags. */
export function wrongTitleOffered(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const features = (raw as { features?: unknown }).features;
  if (!features || typeof features !== 'object') return false;
  return (features as { wrongTitle?: unknown }).wrongTitle === true;
}

export class ServerFeatures {
  private readonly apiBase: () => string | null;
  private readonly fetchConfig: (apiBase: string) => Promise<unknown>;
  // The server's answer, for the API base it was asked of.
  private answer: { apiBase: string; extensions: boolean; homeRows: boolean; watchlistKinds: boolean; feedback: boolean; devices: boolean; wrongTitle: boolean } | null = null;
  private asking: { apiBase: string; done: Promise<unknown> } | null = null;

  constructor(apiBase: () => string | null, fetchConfig: (apiBase: string) => Promise<unknown>) {
    this.apiBase = apiBase;
    this.fetchConfig = fetchConfig;
  }

  private base(): string | null {
    try {
      return this.apiBase();
    } catch {
      return null;
    }
  }

  /** Whether the server serves what its addons add, asking nothing: true
   *  where it said so in this session, false where it answered without it,
   *  null where it hasn't answered yet. */
  extensions(): boolean | null {
    const base = this.base();
    return this.answer && base !== null && this.answer.apiBase === base ? this.answer.extensions : null;
  }

  /** Whether the server keeps the choice of home's rows (`features.home_rows`),
   *  asking nothing: null where it hasn't answered yet. */
  homeRows(): boolean | null {
    const base = this.base();
    return this.answer && base !== null && this.answer.apiBase === base ? this.answer.homeRows : null;
  }

  /** Whether the server keeps Separate movies and shows (`features.watchlist_kinds`),
   *  asking nothing: null where it hasn't answered yet. */
  watchlistKinds(): boolean | null {
    const base = this.base();
    return this.answer && base !== null && this.answer.apiBase === base ? this.answer.watchlistKinds : null;
  }

  /** Whether the server takes bug reports (`features.feedback`), asking
   *  nothing: null where it hasn't answered yet. */
  feedback(): boolean | null {
    const base = this.base();
    return this.answer && base !== null && this.answer.apiBase === base ? this.answer.feedback : null;
  }

  /** Whether the server tells a person's devices of each other
   *  (`features.devices`), asking nothing: null where it hasn't answered
   *  yet. */
  devices(): boolean | null {
    const base = this.base();
    return this.answer && base !== null && this.answer.apiBase === base ? this.answer.devices : null;
  }

  /** Whether the server takes a viewer's word on a title
   *  (`features.wrongTitle`), asking nothing: null where it hasn't answered
   *  yet. */
  wrongTitle(): boolean | null {
    const base = this.base();
    return this.answer && base !== null && this.answer.apiBase === base ? this.answer.wrongTitle : null;
  }

  /** Asks the server, where it hasn't answered in this session; one ask at a
   *  time. Never rejects. */
  learn(): Promise<void> {
    const base = this.base();
    if (base === null || this.extensions() !== null) return Promise.resolve();
    return this.config().then(
      () => undefined,
      () => undefined, // No answer: asked again next time.
    );
  }

  /** The server's answer to a new ask, or to the one already out; rejects
   *  where none came. */
  config(): Promise<unknown> {
    const base = this.base();
    if (base === null) return Promise.reject(new Error('no server'));
    if (this.asking && this.asking.apiBase === base) return this.asking.done;
    const ask = { apiBase: base, done: new Promise<unknown>((resolve) => resolve(this.fetchConfig(base))) };
    this.asking = ask;
    const over = () => {
      if (this.asking === ask) this.asking = null;
    };
    ask.done.then((raw) => {
      over();
      // Another server connected meanwhile: the answer is the old one's.
      if (this.base() === base) this.answer = { apiBase: base, extensions: extensionsOffered(raw), homeRows: homeRowsOffered(raw), watchlistKinds: watchlistKindsOffered(raw), feedback: feedbackOffered(raw), devices: devicesOffered(raw), wrongTitle: wrongTitleOffered(raw) };
    }, over);
    return ask.done;
  }
}
