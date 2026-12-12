// What the connected server offers that the TV shows only where it does
// (GET /api/config, its `features`): for now, what the server's addons add
// to the app (`features.extensions`, docs/chino, addons in the apps 19.4.1).
// Only an explicit true switches it on: a server that predates the flag, or
// sends anything else, offers nothing.
//
// Asked once a session for the server connected: the first answer holds
// until the app restarts or another server is connected. Nothing of it is
// kept on the TV. A request that fails is no answer for now - the server
// hasn't said - and is asked again next time.
//
// Pure: serverFeatures.test.ts runs it under node --test.

/** Whether /api/config's answer says `features.extensions: true`. */
export function extensionsOffered(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const features = (raw as { features?: unknown }).features;
  if (!features || typeof features !== 'object') return false;
  return (features as { extensions?: unknown }).extensions === true;
}

export class ServerFeatures {
  private readonly apiBase: () => string | null;
  private readonly fetchConfig: (apiBase: string) => Promise<unknown>;
  // The server's answer, for the API base it was asked of.
  private answer: { apiBase: string; extensions: boolean } | null = null;
  private asking: { apiBase: string; done: Promise<void> } | null = null;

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

  /** Asks the server, where it hasn't answered in this session; one ask at a
   *  time. Never rejects. */
  learn(): Promise<void> {
    const base = this.base();
    if (base === null || this.extensions() !== null) return Promise.resolve();
    if (this.asking && this.asking.apiBase === base) return this.asking.done;
    const ask = { apiBase: base, done: Promise.resolve() };
    this.asking = ask;
    ask.done = this.ask(base).then(() => {
      if (this.asking === ask) this.asking = null;
    });
    return ask.done;
  }

  private async ask(base: string): Promise<void> {
    try {
      const raw = await this.fetchConfig(base);
      // Another server connected meanwhile: the answer is the old one's.
      if (this.base() === base) this.answer = { apiBase: base, extensions: extensionsOffered(raw) };
    } catch {
      /* no answer: asked again next time */
    }
  }
}
