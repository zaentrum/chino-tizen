// An account's code, asked of the server (docs/chino, start, 3.5.5): whether an
// account has one, and whether a typed one is its own. Both calls go with that
// account's sign-in, open or not; the rules are @/lib/accountLock's.

import { authStore } from '@/auth/session';
import { boundedFetch } from '@/lib/requests';
import {
  CHECK_LIMIT_MS,
  checkAnswer,
  checkCode,
  installationIdOf,
  isInstallationId,
  lockOfMe,
  openingOf,
  type CheckAnswer,
  type LockLearned,
  type Opening,
  type Renewal,
} from '@/lib/accountLock';

const INSTALLATION_KEY = 'chino.installation';

/** The id as made in this run, for a TV whose storage takes nothing. */
let madeNow: string | null = null;

/** This installation of the app, as the server counts wrong codes by it: made
 *  once, and kept over sign-outs and another server. */
function installationId(): string {
  try {
    const held = localStorage.getItem(INSTALLATION_KEY);
    if (isInstallationId(held)) return held;
  } catch {
    /* storage disabled: one for this run */
  }
  if (!madeNow) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    madeNow = installationIdOf(bytes);
  }
  try {
    localStorage.setItem(INSTALLATION_KEY, madeNow);
  } catch {
    /* as above */
  }
  return madeNow;
}

/** setTimeout, giving what stops it. */
function after(ms: number, then: () => void): () => void {
  const id = window.setTimeout(then, ms);
  return () => window.clearTimeout(id);
}

async function askLock(sub: string): Promise<LockLearned> {
  const base = authStore.getApiBase();
  if (!base) return 'noAnswer';
  let signIn = await authStore.signInOf(sub);
  for (let renewed = false; ; renewed = true) {
    if (signIn === 'refused') return 'refused';
    if (!signIn) return 'noAnswer';
    const res = await boundedFetch(`${base}/v1/me`, { headers: { Authorization: `Bearer ${signIn.token}` } });
    if (res.status !== 401) return lockOfMe(res.status, res.status === 200 ? await res.json() : null, sub);
    if (renewed) return 'noAnswer';
    signIn = await authStore.signInOf(sub, true);
  }
}

/** What the server says now of the code of the account `sub`, within the
 *  check's time limit; an answer is kept with the account. */
export function learnLock(sub: string): Promise<LockLearned> {
  return new Promise<LockLearned>((done) => {
    const stop = after(CHECK_LIMIT_MS, () => done('noAnswer'));
    askLock(sub)
      .catch((): LockLearned => 'noAnswer')
      .then((learned) => {
        stop();
        if (learned === 'set' || learned === 'none') authStore.setLock(sub, learned === 'set');
        done(learned);
      });
  });
}

/** What choosing the account `sub` comes to. One whose sign-in has ended is
 *  signed in again. The last account on the TV is asked for its code as any
 *  other: whoever stands before who's watching may not be its person. */
export async function howToOpen(sub: string): Promise<Opening> {
  if (authStore.getAccounts().find((a) => a.sub === sub)?.ended) return 'signIn';
  const learned = await learnLock(sub);
  return openingOf(learned, authStore.getAccounts().find((a) => a.sub === sub)?.lockSet);
}

/** An answer's body: what its JSON says, else its text. */
function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text.trim();
  }
}

async function sendCode(sub: string, code: string): Promise<CheckAnswer> {
  const base = authStore.getApiBase();
  const token = authStore.tokenOf(sub);
  if (!base || !token) return { kind: 'noAnswer' };
  const res = await boundedFetch(`${base}/v1/me/lock/check`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, device: installationId() }),
  });
  const text = res.status === 204 ? '' : await res.text();
  return checkAnswer(res.status, parsed(text), res.headers.get('Retry-After'));
}

async function renewal(sub: string): Promise<Renewal> {
  const signIn = await authStore.signInOf(sub, true);
  if (signIn === 'refused') return 'refused';
  return signIn ? 'renewed' : 'noAnswer';
}

/** Whether `code` is the code of the account `sub`, as the server says. */
export async function checkCodeFor(sub: string, code: string): Promise<CheckAnswer> {
  const answer = await checkCode(
    () => sendCode(sub, code),
    () => renewal(sub),
    after,
  );
  if (answer.kind === 'right' || answer.kind === 'noCode') authStore.setLock(sub, answer.kind === 'right');
  return answer;
}
