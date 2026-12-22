// The pass of a play: what its links carry as ?stream=, in the master, the
// segments, the subtitles and the scrub previews. It is got here and nowhere
// else in the player: today it is chino-api's stream token (POST
// /me/stream-token); a play session's pass would take its place here.
//
// The server can refuse a pass (401): it ran out, or the server's signing key
// changed. The play then gets a new one and goes on. The ask for one carries
// the sign-in's bearer, which the server may hold run out while the TV does
// not: the sign-in is then renewed first. Pure: playPass.test.ts runs it
// under node --test.

/** A refusal this soon after a new pass is not followed by another: the
 *  server does not take what it gives. Android TV waits as long. */
export const RENEW_AGAIN_MS = 10 * 60_000;

/** What a pass is got from. */
export interface PassSource {
  /** Asks for a stream token; throws "chino-api <status>". */
  mint: () => Promise<string>;
  /** Renews the sign-in; false where no new one is given. */
  renewSignIn: () => Promise<boolean>;
  /** The sign-in's token as it is now, where the source can tell: one that
   *  another renewal has replaced meanwhile needs none. */
  token?: () => string | null;
}

/** The server does not take the sign-in, and a renewal did not mend it. */
export class SignInRefusedError extends Error {
  constructor() {
    super('sign-in refused');
    this.name = 'SignInRefusedError';
  }
}

const refused = (e: unknown): boolean => e instanceof Error && e.message === 'chino-api 401';

/** A pass, with the sign-in renewed once where the server refuses it. */
export async function playPass(source: PassSource): Promise<string> {
  const sent = source.token?.();
  try {
    return await source.mint();
  } catch (e) {
    if (!refused(e)) throw e;
  }
  const renewed = source.token !== undefined && source.token() !== sent;
  if (!renewed && !(await source.renewSignIn())) throw new SignInRefusedError();
  try {
    return await source.mint();
  } catch (e) {
    throw refused(e) ? new SignInRefusedError() : e;
  }
}

/** Whether a refused pass may be got anew: `renewedAt` is when one last was
 *  (null: not yet), `now` the same clock, in milliseconds. */
export function mayRenewPass(renewedAt: number | null, now: number): boolean {
  return renewedAt == null || now - renewedAt >= RENEW_AGAIN_MS;
}

/** A status no new try mends: not allowed (403), or not there (400, 404,
 *  410). Null is no answer. */
export function finalStatus(status: number | null): boolean {
  return status === 400 || status === 403 || status === 404 || status === 410;
}

/** The same of an error the client throws: "chino-api 404". */
export function isFinalError(e: unknown): boolean {
  const found = e instanceof Error ? /^chino-api (\d{3})$/.exec(e.message) : null;
  return !!found && finalStatus(Number(found[1]));
}
