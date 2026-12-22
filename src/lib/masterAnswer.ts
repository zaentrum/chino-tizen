// What a master answers, asked once more after a play that failed: AVPlay says
// no status. Pure: masterAnswer.test.ts runs it under node --test.

import { endedOf, retryAfterMs, type Ended } from './playSession.ts';
import { boundedFetch, type Fetch } from './requests.ts';

/** How long the check of a master waits for its answer. */
export const MASTER_CHECK_MS = 5_000;

/** How often a master the server could not check (503) is waited for. */
export const UNCHECKED_WAITS = 3;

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
