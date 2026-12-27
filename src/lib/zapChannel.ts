// What Zap does about a channel that does not play (change 10.C18, sections
// 10.5 and 17.8 of the specification): the source its stream token is asked
// from, the sentence for a token that does not come, and the words of a title
// that does not play. Pure: zapChannel.test.ts runs it under node --test.

import { finalStatus, SignInRefusedError, type PassSource } from './playPass.ts';
import { PLAYER_WORDS } from './playerWords.ts';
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

/** What the screen says of a title that does not play. `final`: trying again
 *  cannot help, so the way on is back. `gone`: nothing is there, so nothing
 *  failed either. */
export interface ChannelWords {
  words: string;
  sentence: string | null;
  final: boolean;
  gone: boolean;
}

/** The words of a channel Zap does not skip past, by what its master answered
 *  (null: no answer): the player's for a title (figure 11.12, sections 17.7,
 *  17.9 and 17.10). A master the server gives and the TV can't play counts as
 *  the server's answer that can't be read. */
export function channelWords(status: number | null): ChannelWords {
  const final = finalStatus(status);
  if (status === 404 || status === 410) return { words: ZAP_WORDS.removed, sentence: null, final, gone: true };
  if (status === 403) return { words: ZAP_WORDS.noAccess, sentence: null, final, gone: false };
  let sentence: string;
  if (status == null) sentence = CANT_REACH_SERVER;
  else sentence = status >= 400 ? zapSentence(new Error(`chino-api ${status}`)) : ZAP_WORDS.serverProblem;
  return { words: PLAYER_WORDS.unplayable, sentence, final, gone: false };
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
