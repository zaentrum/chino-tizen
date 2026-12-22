// A renewal of the sign-in can end three ways: renewed, refused by the sign-in
// service, or not answered (no answer in time, 408, 429, a 5xx, a 401 that
// says nothing of the refresh token, a page in the answer's place). Only a
// refusal says the sign-in no longer holds. One not answered is the
// connection's case: it is tried again after pauses that grow, and when the
// network returns. Pure: renewal.test.ts runs it under node --test.

import { HEADERS_LIMIT_MS, type Fetch } from './requests.ts';

/** Whether the token endpoint's answer to a renewal says the refresh token no
 *  longer holds: the OAuth error `invalid_grant` (RFC 6749, 5.2), answered
 *  400 or 401. A 401 for anything else - the client's own fault, or something
 *  in front of the service - says nothing about the token. */
export function signInRefused(status: number, body: unknown): boolean {
  if (status !== 400 && status !== 401) return false;
  return !!body && typeof body === 'object' && (body as { error?: unknown }).error === 'invalid_grant';
}

/** The pause before a renewal nobody answered is tried again, doubled after
 *  each try that gets none either, up to the longest. */
export const FIRST_PAUSE_MS = 5_000;
export const LONGEST_PAUSE_MS = 60_000;

/**
 * How long a renewal's own request has, from when it is sent to the end of its
 * answer, on every engine. It is longer than another request's limit: a refresh
 * token is taken once, so an answer given up on may carry the only token that
 * still holds. 3 minutes is well past the minute or so a gateway usually keeps
 * a request open, and short of the 5 an access token usually lasts.
 *
 * Past it the request is aborted where the engine has an AbortController, and
 * otherwise runs on; either way a new renewal may go. The trade-off: it carries
 * the same token, so where the given-up one did reach the service it is
 * refused, and a service that revokes on reuse ends the sign-in. Waiting for
 * ever renews nothing until the app is started anew, which sends that token
 * again too.
 */
export const RENEWAL_LIMIT_MS = 3 * 60_000;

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

/** What the sign-in service answered to a renewal: the new tokens, that the
 *  refresh token doesn't hold, that it didn't accept the request (a 400 for
 *  another reason), or null where it didn't answer. */
export type Answer<T> = T | 'refused' | 'unaccepted' | null;

/** A renewal's outcome: the account's access token, or why there is none. */
export interface Renewed {
  token: string | null;
  failed?: 'unanswered' | 'unaccepted';
}

/** What the renewals need of the session (@/auth/session). */
export interface SignIns<T> {
  /** The account's tokens as they are now; undefined where it left. */
  held(sub: string): { accessToken: string; refreshToken?: string } | undefined;
  send(refreshToken: string): Promise<Answer<T>>;
  /** Stores the new tokens; the new access token. */
  keep(sub: string, tokens: T): string | null;
  /** A renewal that had failed for lack of an answer got one. */
  back(): void;
  /** The service refused the sign-in the account still holds: it is over,
   *  and only a new one brings a token. */
  ended(sub: string): void;
}

/** `run`, or `late()` where it has nothing after `ms`; `run` goes on. */
function within<T>(run: Promise<T>, ms: number, late: () => T): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => resolve(late()), ms);
    run.then(
      (got) => {
        clearTimeout(timer);
        resolve(got);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * The renewals of the accounts' sign-ins. One is under way at a time for a
 * refresh token: who asks meanwhile gets it too. It is waited for as long as a
 * request may take, then it counts as not answered - but it stays under way
 * until it ends or RENEWAL_LIMIT_MS have passed, so its late answer is kept and
 * no second one carries the same token. An answer is taken only while the
 * account still holds the token it was made with, the late answer of one given
 * up at the limit too.
 */
export class Renewals<T> {
  private readonly underway = new Map<string, { sent: string; heard: Promise<Renewed> }>();
  // The refresh token the service refused, by account: never sent again.
  private readonly refused = new Map<string, string>();
  private readonly retries = new Retries((sub) => void this.renew(sub));
  private readonly parts: SignIns<T>;

  constructor(parts: SignIns<T>) {
    this.parts = parts;
  }

  renew(sub: string): Promise<Renewed> {
    const sent = this.parts.held(sub)?.refreshToken;
    if (!sent || this.refused.get(sub) === sent) {
      this.retries.answered(sub); // nothing to renew with: nothing to try again
      return Promise.resolve({ token: null });
    }
    const under = this.underway.get(sub);
    if (under && under.sent === sent) return under.heard;
    const run = this.parts.send(sent).then((answer) => this.took(sub, sent, answer));
    const heard = within(run, HEADERS_LIMIT_MS, (): Renewed => {
      if (this.parts.held(sub)?.refreshToken === sent) this.retries.noAnswer(sub);
      return { token: null, failed: 'unanswered' };
    });
    const entry = { sent, heard };
    this.underway.set(sub, entry);
    // At the limit it is given up: a try is set up, and `run` is still heard.
    const limit = setTimeout(() => {
      if (this.underway.get(sub) !== entry) return;
      this.underway.delete(sub);
      if (this.parts.held(sub)?.refreshToken === sent) this.retries.noAnswer(sub);
    }, RENEWAL_LIMIT_MS);
    const over = (): void => {
      clearTimeout(limit);
      if (this.underway.get(sub) === entry) this.underway.delete(sub);
    };
    void run.then(over, over);
    return heard;
  }

  private took(sub: string, sent: string, answer: Answer<T>): Renewed {
    if (answer === 'refused') this.refused.set(sub, sent);
    const held = this.parts.held(sub);
    // The account left, or signed in again meanwhile: the answer is about a
    // sign-in that is gone.
    if (!held || held.refreshToken !== sent) return { token: held?.accessToken ?? null };
    // Not accepted keeps the sign-in too, and is tried again in the same way.
    if (answer === null || answer === 'unaccepted') {
      this.retries.noAnswer(sub);
      return { token: null, failed: answer === null ? 'unanswered' : 'unaccepted' };
    }
    // Refused here for a token that now arrives: the next renewal after one
    // given up at the limit was refused, and then the given-up one answered.
    const failedBefore = this.retries.waiting(sub) || this.refused.get(sub) === sent;
    this.retries.answered(sub);
    if (answer === 'refused') {
      this.parts.ended(sub);
      return { token: null };
    }
    const token = this.parts.keep(sub, answer);
    if (failedBefore) this.parts.back();
    return { token };
  }

  /** The account signed in anew: nothing waits for its old sign-in. */
  signedIn(sub: string): void {
    this.retries.answered(sub);
  }

  /** Whether the account's last renewal failed for lack of an answer. */
  waiting(sub: string): boolean {
    return this.retries.waiting(sub);
  }

  /** The network is back: what waits for an answer is asked again at once. */
  networkBack(): void {
    this.retries.networkBack();
  }
}

/** The part of the session a request answered 401 needs (@/auth/session). */
export interface Renewing {
  getActiveAccount(): { sub: string } | null;
  tokenOf(sub: string): string | null;
  /** The account's new token; null where the sign-in service refused it;
   *  rejects where it gave no answer. */
  renew(sub: string): Promise<string | null>;
}

/**
 * `doFetch`, and a request with the bearer that is answered 401 renews the
 * sign-in and goes once more. Refused, the 401 is the answer. Not answered,
 * the request fails with the renewal's error: the server wasn't reached, and
 * nobody is signed out. A request whose token another renewal has replaced
 * meanwhile goes with that one, so no second renewal is made for it.
 */
export function withRenewal(session: Renewing, doFetch: Fetch): Fetch {
  return async (input, init) => {
    // Read before anything is awaited: the account this request goes out for.
    const sub = session.getActiveAccount()?.sub;
    const answer = await doFetch(input, init);
    if (answer.status !== 401 || !sub || !init.headers) return answer;
    const headers = new Headers(init.headers);
    const sent = headers.get('Authorization');
    const held = session.tokenOf(sub);
    if (!sent || !held) return answer;
    const token = sent === `Bearer ${held}` ? await session.renew(sub) : held;
    if (!token) return answer;
    headers.set('Authorization', `Bearer ${token}`);
    return doFetch(input, { ...init, headers });
  };
}
