// The parts of a screen that were asked for and did not come - a row of home,
// what is like a title, a series' episodes - kept to be asked again when the
// network returns. A part is lost where the server gave no answer, or failed,
// and where the sign-in service didn't accept a renewal it did not refuse; an
// answer that says no (a 4xx but 408 and 429) is no lost part, and nothing is
// asked again.
// Each return asks every part that has not come, once. A part has one ask on
// its way at most: a return meanwhile waits for it, since every request ends in
// its time (@/lib/requests), and asks once more where it brought nothing.
// Pure: lostParts.test.ts runs it under node --test.

/** Whether what an ask threw leaves the part to be asked again: anything but
 *  a status of 4xx ("chino-api 404"). 408 and 429 say "not now" and count as
 *  no answer, as for a renewal of the sign-in (@/lib/renewal). A renewal that
 *  was not accepted is no word about the part either: it is tried again. */
export function isLost(error: unknown): boolean {
  const found = error instanceof Error ? /^chino-api (\d{3})$/.exec(error.message) : null;
  const status = found ? Number(found[1]) : 0;
  return status < 400 || status >= 500 || status === 408 || status === 429;
}

interface Part {
  get: () => Promise<unknown>;
  take: (value: unknown) => void;
  /** An ask is on its way. */
  waiting: boolean;
  /** The network returned meanwhile: ask once more if this one brings nothing. */
  once: boolean;
  /** Who waits for the ask on its way (soon). */
  heard: (() => void)[];
}

export class LostParts {
  private parts = new Map<string, Part>();
  private returns = 0;
  private loads = 0;

  /** The part's first ask, one of those a screen loads with: what came, else
   *  `otherwise` - and where it is lost, `take` gets it once it comes. */
  first<T>(key: string, get: () => Promise<T>, otherwise: T, take: (value: T) => void): Promise<T> {
    const { returns, loads } = this;
    return get().catch((error: unknown) => {
      if (loads === this.loads && isLost(error)) {
        const part = this.keep(key, get, take);
        // The network returned while this ask was on its way.
        if (returns !== this.returns) this.ask(key, part);
      }
      return otherwise;
    });
  }

  /** A part the screen now wants, outside what it loads with: asked at once,
   *  and again like the others where it gets no answer. */
  want<T>(key: string, get: () => Promise<T>, take: (value: T) => void): void {
    this.ask(key, this.keep(key, get, take));
  }

  /** Whether the part is still to come. */
  has(key: string): boolean {
    return this.parts.has(key);
  }

  /** A press wants the part before the network's return would ask for it: asked
   *  at once, or the ask on its way waited for. Ends as that ask does, with the
   *  part taken where it came; at once where none is kept. */
  soon(key: string): Promise<void> {
    const part = this.parts.get(key);
    if (!part) return Promise.resolve();
    return new Promise<void>((done) => {
      part.heard.push(done);
      if (!part.waiting) this.ask(key, part);
    });
  }

  /** The screen has something in the part's place: it is not asked again. */
  drop(key: string): void {
    this.parts.delete(key);
  }

  /** The network is back: every part that has not come is asked again. */
  back(): void {
    this.returns += 1;
    this.parts.forEach((part, key) => {
      if (part.waiting) part.once = true;
      else this.ask(key, part);
    });
  }

  /** The screen loads anew, or goes: nothing of before is asked or taken. */
  clear(): void {
    this.parts.clear();
    this.loads += 1;
  }

  private keep<T>(key: string, get: () => Promise<T>, take: (value: T) => void): Part {
    const part: Part = { get, take: take as (value: unknown) => void, waiting: false, once: false, heard: [] };
    this.parts.set(key, part);
    return part;
  }

  private ask(key: string, part: Part): void {
    part.waiting = true;
    part.once = false;
    const tell = (): void => part.heard.splice(0).forEach((done) => done());
    part.get().then(
      (value) => {
        if (this.parts.get(key) === part) {
          this.parts.delete(key);
          part.take(value);
        }
        tell();
      },
      (error: unknown) => {
        if (this.parts.get(key) === part) {
          part.waiting = false;
          // The network returned since this ask was sent: what it brought is old
          // by now, a "no" too, and the next ask's answer counts.
          if (part.once) return this.ask(key, part);
          if (!isLost(error)) this.parts.delete(key);
        }
        tell();
      },
    );
  }
}
