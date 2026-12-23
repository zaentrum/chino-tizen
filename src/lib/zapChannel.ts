// What Zap does about a channel that does not play (change 10.C18, sections
// 10.5 and 17.8 of the specification): the source its stream token is asked
// from, and the sentence for a token that does not come. Pure:
// zapChannel.test.ts runs it under node --test.

import { SignInRefusedError, type PassSource } from './playPass.ts';
import { CANT_REACH_SERVER, RequestNotAcceptedError, ServerUnreachableError } from './requests.ts';
import { ZAP_WORDS } from './zapWords.ts';

/** How many channels that don't play are skipped one after the other. */
export const MAX_DEAD_CHANNELS_IN_A_ROW = 6;

/** What the source of Zap's stream token is made from. */
export interface ZapSignIn {
  /** The account signed in now. */
  active: () => string | undefined;
  /** Renews that account's sign-in; null where the service refused it. */
  renew: (sub: string) => Promise<string | null>;
  /** Asks for a stream token with the signed-in account's bearer. */
  mint: () => Promise<string>;
  /** Whether Zap was left. */
  left: () => boolean;
}

/** The stream token of one visit to Zap, asked for the account the visit is
 *  for and no other; nothing is asked once Zap was left. */
export function zapPassSource(account: string | undefined, from: ZapSignIn): PassSource {
  const stands = (): boolean => !from.left() && from.active() === account;
  return {
    mint: () => (stands() ? from.mint() : Promise.reject(new Error('left'))),
    renewSignIn: async () => !!account && stands() && !!(await from.renew(account)),
  };
}

/** Why a channel with nowhere to skip to did not play, by what its master
 *  answered (null: no answer), in chapter 17's sentence for the cause. A
 *  master the server gives and the TV can't play counts as the server's
 *  answer that can't be read. */
export function channelSentence(status: number | null): string {
  if (status == null) return CANT_REACH_SERVER;
  return status >= 400 ? zapSentence(new Error(`chino-api ${status}`)) : ZAP_WORDS.serverProblem;
}

/** Why no stream token came, in chapter 17's sentence for the cause. Never
 *  the error's own words: they are not the app's. */
export function zapSentence(error: unknown): string {
  if (error instanceof SignInRefusedError) return ZAP_WORDS.signInRefused;
  if (error instanceof ServerUnreachableError) return CANT_REACH_SERVER;
  if (error instanceof RequestNotAcceptedError) return error.message;
  // What fetch throws where nothing answered.
  if (error instanceof TypeError) return CANT_REACH_SERVER;
  const found = error instanceof Error ? /^chino-api (\d{3})$/.exec(error.message) : null;
  const status = found ? Number(found[1]) : 0;
  if (status === 408) return CANT_REACH_SERVER;
  if (status === 429) return ZAP_WORDS.busy;
  if (status >= 400 && status < 500) return ZAP_WORDS.notAccepted;
  return ZAP_WORDS.serverProblem;
}
