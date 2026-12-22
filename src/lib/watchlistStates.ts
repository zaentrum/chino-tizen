// The watchlist's empty and couldn't-load states (docs/chino, chapter 8,
// section 8.10): their words, why something couldn't load (chapter 17's
// causes) and when a row that couldn't load is tried again by itself. What
// draws them is in screens/WatchlistScreen.tsx.
//
// Pure, no browser: watchlistStates.test.ts runs it under node --test.
import { CANT_REACH_SERVER, RequestNotAcceptedError } from './requests.ts';

export const COULDNT_LOAD_LISTS = "couldn't load your watchlists";

/** Where the Watchlist's titles come from, under it when empty. A title's page
 *  here has + alone, which adds to the Watchlist: the chapter's bookmark and
 *  its list picker aren't on this TV. */
export const EMPTY_WATCHLIST_LINE = "add: + on a title's page";

/** An empty list's title; the Watchlist's where `isDefault`. A list's name is as its owner wrote it. */
export function nothingYet(name: string, isDefault: boolean | undefined): string {
  return isDefault ? 'nothing in your Watchlist yet' : `nothing in ${name} yet`;
}

/** Where an empty list's titles come from; null for a list of one's own,
 *  which this TV can't add to. */
export function whereFrom(isDefault: boolean | undefined): string | null {
  return isDefault ? EMPTY_WATCHLIST_LINE : null;
}

/** Why something couldn't load: the sentence, and what stands under details;
 *  each null where the chapter has none. */
export interface Cause {
  sentence: string | null;
  details: string | null;
}

const UNREADABLE = "an answer that couldn't be read";

const REASONS: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  408: 'Request Timeout',
  409: 'Conflict',
  410: 'Gone',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
};

function sentenceFor(status: number): string | null {
  if (status === 408) return CANT_REACH_SERVER;
  // No access and a sign-in that no longer holds have no sentence.
  if (status === 401 || status === 403) return null;
  if (status === 429) return 'The server is busy.';
  if (status >= 400 && status < 500) return "The server didn't accept the request. Check for an app update.";
  return 'The server ran into a problem.';
}

/** The cause of what the API client threw: "chino-api 503" for a status, a
 *  SyntaxError for an answer that is no JSON; anything else got no answer. */
export function causeOf(error: unknown): Cause {
  // The sign-in service's 400 to a renewal: its sentence, not "no answer".
  if (error instanceof RequestNotAcceptedError) return { sentence: error.message, details: 'HTTP 400 Bad Request' };
  const e = error instanceof Error ? error : null;
  const status = e ? /^chino-api (\d{3})$/.exec(e.message) : null;
  if (status) {
    const n = Number(status[1]);
    const reason = REASONS[n];
    return { sentence: sentenceFor(n), details: reason ? `HTTP ${n} ${reason}` : `HTTP ${n}` };
  }
  if (e && e.name === 'SyntaxError') return { sentence: 'The server ran into a problem.', details: UNREADABLE };
  return { sentence: CANT_REACH_SERVER, details: null };
}

const RETRY_AFTER_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

/** How long after the last try a row that couldn't load is tried again: 5 s,
 *  then twice as long each time, a minute at most. */
export function retryDelayMs(tries: number): number {
  return RETRY_AFTER_MS[Math.min(tries, RETRY_AFTER_MS.length - 1)];
}
