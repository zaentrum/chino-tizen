// What a master answers, asked once more after a play that failed: AVPlay says
// no status. Pure: masterAnswer.test.ts runs it under node --test.

import { endedOf, retryAfterMs, type Ended } from './playSession.ts';
import { boundedFetch, type Fetch } from './requests.ts';

/** How long the check of a master waits for its answer. */
export const MASTER_CHECK_MS = 5_000;

/** How long the player waits in all, start after start, for a server that
 *  can't check the session (503), before the play has failed. */
export const UNCHECKED_TOTAL_MS = 60_000;
/** The longest of these pauses. */
const UNCHECKED_PAUSE_MS = 16_000;

/** The pause before the next start, after `tries` of them that waited `waited`
 *  ms in all: what the server asks, doubled each time. null once a minute has
 *  gone. */
export function uncheckedPause(asked: number, tries: number, waited: number): number | null {
  const left = UNCHECKED_TOTAL_MS - waited;
  if (left <= 0) return null;
  return Math.min(left, UNCHECKED_PAUSE_MS, Math.max(asked, 1_000) * Math.pow(2, tries));
}

export interface MasterAnswer {
  /** null where nothing answers in time. */
  status: number | null;
  /** Of a 410: who ended the play session. */
  ended: Ended;
  /** Of a 503: the wait its Retry-After asks for. */
  wait: number | null;
}

const NO_ANSWER: MasterAnswer = { status: null, ended: {}, wait: null };

export function masterAnswer(url: string, doFetch?: Fetch): Promise<MasterAnswer> {
  const asked = boundedFetch(url, {}, doFetch)
    .then(async (r) => ({
      status: r.status,
      ended: r.status === 410 ? await endedOf(r) : {},
      wait: r.status === 503 ? retryAfterMs(r.headers.get('Retry-After')) : null,
    }))
    .catch(() => NO_ANSWER);
  return new Promise((resolve) => {
    const limit = setTimeout(() => resolve(NO_ANSWER), MASTER_CHECK_MS);
    void asked.then((answer) => {
      clearTimeout(limit);
      resolve(answer);
    });
  });
}
