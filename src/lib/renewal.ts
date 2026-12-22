// A renewal of the sign-in can end three ways: renewed, refused by the sign-in
// service, or not answered (no answer in time, 408, 429, a 5xx, a page in the
// answer's place). Only a refusal says the sign-in no longer holds. One not
// answered is the connection's case: it is tried again after pauses that grow,
// and when the network returns. Pure: renewal.test.ts runs it under
// node --test.

/** Whether the token endpoint's answer to a renewal says the refresh token no
 *  longer holds: a 401, or a 400 whose OAuth error is `invalid_grant`
 *  (RFC 6749, 5.2), as Android TV reads it. */
export function signInRefused(status: number, body: unknown): boolean {
  if (status === 401) return true;
  return status === 400 && !!body && typeof body === 'object' && (body as { error?: unknown }).error === 'invalid_grant';
}

/** The pause before a renewal nobody answered is tried again, doubled after
 *  each try that gets none either, up to the longest. */
export const FIRST_PAUSE_MS = 5_000;
export const LONGEST_PAUSE_MS = 60_000;

interface Waiting {
  /** The last pause; 0 before the first. */
  pause: number;
  /** Set while a try is set up. */
  timer?: ReturnType<typeof setTimeout>;
}

/** The accounts whose renewal waits for an answer, and their next tries. */
export class Retries {
  private readonly waits = new Map<string, Waiting>();
  private readonly again: (sub: string) => void;

  /** `again` renews the account's sign-in, and says here how it went. */
  constructor(again: (sub: string) => void) {
    this.again = again;
  }

  /** Whether the account's last renewal got no answer. */
  waiting(sub: string): boolean {
    return this.waits.has(sub);
  }

  /** A renewal got no answer: a try is set up, unless one is already - what
   *  else is asked meanwhile doesn't lengthen the pause. */
  noAnswer(sub: string): void {
    const at = this.waits.get(sub) ?? { pause: 0 };
    this.waits.set(sub, at);
    if (at.timer !== undefined) return;
    at.pause = at.pause ? Math.min(at.pause * 2, LONGEST_PAUSE_MS) : FIRST_PAUSE_MS;
    at.timer = setTimeout(() => {
      at.timer = undefined;
      this.again(sub);
    }, at.pause);
  }

  /** The sign-in service answered, either way, or there is nothing left to
   *  renew. */
  answered(sub: string): void {
    clearTimeout(this.waits.get(sub)?.timer);
    this.waits.delete(sub);
  }

  /** The network is back: what waits is tried at once, its pauses anew. */
  networkBack(): void {
    for (const [sub, at] of Array.from(this.waits)) {
      clearTimeout(at.timer);
      at.timer = undefined;
      at.pause = 0;
      this.again(sub);
    }
  }
}
