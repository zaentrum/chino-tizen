// An account's code before it opens (docs/chino, start, 3.5.5; change
// 3.C16). The server keeps the code and checks it (chino-api: `GET
// /api/v1/me` says whether an account has one, `POST /api/v1/me/lock/check`
// takes it); the TV keeps only that last answer, never a code.
//
// Pure, no browser: accountLock.test.ts runs it under node --test.

/** How long the whole check of a code may take, a renewed sign-in and a
 *  second sending included, as the phone app has it. */
export const CHECK_LIMIT_MS = 15_000;

/** How long after a busy server's answer the code is sent once more. */
export const BUSY_WAIT_MS = 1_000;

/** How long away from the front before who's watching asks again. */
export const AWAY_MS = 15 * 60_000;

/** A code has 4 to 8 digits. */
export const CODE_MIN = 4;
export const CODE_MAX = 8;

/** The app's installation id, as the check sends it: 16 random bytes in hex. */
export function installationIdOf(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) hex += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  return hex;
}

export function isInstallationId(value: string | null): value is string {
  return value !== null && /^[0-9a-f]{32}$/.test(value);
}

/** What the server said of an account's code: it has one, it has none, it
 *  refused the account's sign-in, or nothing. */
export type LockLearned = 'set' | 'none' | 'refused' | 'noAnswer';

/** What `GET /api/v1/me`'s answer says of the code of the account `sub`. A
 *  server from before codes says nothing of one: the account has none. Any
 *  other status says nothing, a 404 too: it may not be the server's. An
 *  answer for another account is none for this one. */
export function lockOfMe(status: number, body: unknown, sub: string): LockLearned {
  if (status !== 200 || !body || typeof body !== 'object') return 'noAnswer';
  const me = body as { sub?: unknown; lock?: unknown };
  if (me.sub !== sub) return 'noAnswer';
  if (me.lock === undefined) return 'none';
  const set = (me.lock as { set?: unknown } | null)?.set;
  return set === true ? 'set' : set === false ? 'none' : 'noAnswer';
}

/** The body of a busy server's 503, which is plain text. */
const BUSY_WORDS = 'account lock busy';

export type CheckAnswer =
  | { kind: 'right' }
  | { kind: 'noCode' }
  | { kind: 'wrong'; triesLeft: number }
  | { kind: 'locked'; seconds: number }
  | { kind: 'refused' }
  | { kind: 'busy' }
  | { kind: 'noAnswer' };

/** What `POST /api/v1/me/lock/check` answered. */
export function checkAnswer(status: number, body: unknown, retryAfter: string | null): CheckAnswer {
  const doc = body && typeof body === 'object' ? (body as { error?: unknown; values?: unknown }) : {};
  const values = doc.values && typeof doc.values === 'object' ? (doc.values as Record<string, unknown>) : {};
  if (status === 204) return { kind: 'right' };
  if (status === 401) return { kind: 'refused' };
  if (status === 409 && doc.error === 'no_code') return { kind: 'noCode' };
  if (status === 403 && doc.error === 'wrong_code' && typeof values.triesLeft === 'number' && values.triesLeft > 0) {
    return { kind: 'wrong', triesLeft: values.triesLeft };
  }
  if (status === 429) {
    const said = typeof values.retryAfterSeconds === 'number' ? values.retryAfterSeconds : Number(retryAfter);
    // The server stops the tries for 15 minutes.
    return { kind: 'locked', seconds: said > 0 ? said : 900 };
  }
  // Busy says when to come back; a server that keeps no codes at the moment
  // (no database) doesn't. A page from another origin isn't shown that
  // header, so the server's words say it too.
  if (status === 503 && (retryAfter !== null || body === BUSY_WORDS)) return { kind: 'busy' };
  return { kind: 'noAnswer' };
}

/** How a sign-in's renewal went. */
export type Renewal = 'renewed' | 'refused' | 'noAnswer';

/**
 * A code's check, whole: sent; with the sign-in renewed once where the server
 * didn't take it, and once more after a second where the server was busy;
 * within CHECK_LIMIT_MS, past which there is no answer. `after` runs a timer
 * and gives what stops it.
 */
export function checkCode(
  send: () => Promise<CheckAnswer>,
  renew: () => Promise<Renewal>,
  after: (ms: number, then: () => void) => () => void,
): Promise<CheckAnswer> {
  return new Promise((done) => {
    let over = false;
    const stopLimit = after(CHECK_LIMIT_MS, () => end({ kind: 'noAnswer' }));
    function end(answer: CheckAnswer): void {
      if (over) return;
      over = true;
      stopLimit();
      done(answer);
    }
    const run = async (): Promise<CheckAnswer> => {
      let answer = await send();
      if (answer.kind === 'refused') {
        const renewal = await renew();
        if (renewal !== 'renewed') return renewal === 'refused' ? answer : { kind: 'noAnswer' };
        // Renewed past the limit: the code isn't sent after it.
        if (over) return answer;
        answer = await send();
        // Renewed and still not taken: nothing a new sign-in of the TV cures.
        if (answer.kind === 'refused') return { kind: 'noAnswer' };
      }
      if (answer.kind === 'busy' && !over) {
        await new Promise<void>((waited) => after(BUSY_WAIT_MS, waited));
        if (over) return answer;
        answer = await send();
      }
      return answer.kind === 'busy' ? { kind: 'noAnswer' } : answer;
    };
    run().then(end, () => end({ kind: 'noAnswer' }));
  });
}

/** What choosing an account comes to: it opens, its code is asked, it signs
 *  in again, or it can't be chosen without the server. */
export type Opening = 'open' | 'code' | 'signIn' | 'needsServer';

/** `lockSet` is the last answer the TV keeps; `learned` what the server said
 *  now. */
export function openingOf(learned: LockLearned, lockSet: boolean | undefined): Opening {
  if (learned === 'set') return 'code';
  if (learned === 'none') return 'open';
  if (learned === 'refused') return 'signIn';
  return lockSet === false ? 'open' : 'needsServer';
}

/** Whether who's watching has to ask again when the app comes back to the
 *  front: after 15 minutes or more away, or with the clock now before the
 *  time it was hidden; where an account on the TV has a code, or one the
 *  server hasn't said of; and where the TV holds two or more, or nobody is
 *  `open`, so that nothing typed is left standing. */
export function awayAsks(
  accounts: readonly { lockSet?: boolean }[],
  hiddenAt: number | null,
  now: number,
  open: boolean,
): boolean {
  if (hiddenAt === null || (now >= hiddenAt && now - hiddenAt < AWAY_MS)) return false;
  return (accounts.length >= 2 || !open) && accounts.some((a) => a.lockSet !== false);
}

/** The minutes a stop of the tries still has to go, rounded up; 0 under a
 *  minute. */
export function minutesLeft(secondsLeft: number): number {
  return secondsLeft < 60 ? 0 : Math.ceil(secondsLeft / 60);
}
