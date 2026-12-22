// The parts of a screen that were asked for and did not come - a row of home,
// what is like a title, a series' episodes - kept to be asked again when the
// network returns. A part is lost where the server gave no answer, or failed,
// and where the sign-in service didn't accept a renewal it did not refuse; an
// answer that says no (a 4xx but 408 and 429) is no lost part, and nothing is
// asked again.
// Each return asks every part that has not come, once; the first answer is
// taken and no later one, so a part asked twice comes once.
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
  /** How often it was asked again: only the newest ask's failure says more. */
  asks: number;
  /** An ask is on its way, sent since the network was last lost. */
  waiting: boolean;
  /** The network returned meanwhile: ask once more if this one comes to nothing. */
  once: boolean;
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

  /** The network is lost: what is on its way may never come, and the next
   *  return asks anew. */
  lost(): void {
    this.parts.forEach((part) => {
      part.waiting = false;
      part.once = false;
    });
  }

  /** The screen loads anew, or goes: nothing of before is asked or taken. */
  clear(): void {
    this.parts.clear();
    this.loads += 1;
  }

  private keep<T>(key: string, get: () => Promise<T>, take: (value: T) => void): Part {
    const part: Part = { get, take: take as (value: unknown) => void, asks: 0, waiting: false, once: false };
    this.parts.set(key, part);
    return part;
  }

  private ask(key: string, part: Part): void {
    const nth = ++part.asks;
    part.waiting = true;
    part.once = false;
    part.get().then(
      (value) => {
        if (this.parts.get(key) !== part) return;
        this.parts.delete(key);
        part.take(value);
      },
      (error: unknown) => {
        if (this.parts.get(key) !== part) return;
        if (!isLost(error)) {
          this.parts.delete(key);
          return;
        }
        if (nth !== part.asks) return;
        part.waiting = false;
        if (part.once) this.ask(key, part);
      },
    );
  }
}
