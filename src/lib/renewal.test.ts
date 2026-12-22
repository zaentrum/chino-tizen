// node --test: a renewal of the sign-in that the sign-in service refused, and
// one it gave no answer to. Only the first says the sign-in no longer holds.
// Excluded from the app's tsc program.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { refreshTokens } from '../auth/deviceFlow.ts';
import type { Tokens } from '../auth/types.ts';
import {
  FIRST_PAUSE_MS,
  LONGEST_PAUSE_MS,
  Renewals,
  Retries,
  withRenewal,
  type Answer,
  type Renewed,
  type Renewing,
} from './renewal.ts';
import { HEADERS_LIMIT_MS, ServerUnreachableError } from './requests.ts';

const CFG = { tokenEndpoint: 'https://sign-in.example.org/token', clientId: 'chino' };

test('a renewal is refused only where the sign-in service says the refresh token does not hold', async (t) => {
  const service = t.mock.method(globalThis, 'fetch');
  const answers: [number, string, 'refused' | 'unaccepted' | null][] = [
    [400, '{"error":"invalid_grant"}', 'refused'],
    [401, '{"error":"invalid_grant"}', 'refused'],
    // A 401 that says anything else, or nothing that can be read - the client's
    // own fault, or something in front of the service - is no answer about the
    // refresh token.
    [401, '{"error":"invalid_client"}', null],
    [401, '{"error":"unauthorized_client"}', null],
    [401, '', null],
    [401, '<html>', null],
    [401, '{}', null],
    [401, 'null', null],
    // A 400 that says anything else: the request is not accepted.
    [400, '{"error":"invalid_client"}', 'unaccepted'],
    [400, '<html>', 'unaccepted'],
    [403, '<html>', null],
    [404, '', null],
    [408, '', null],
    [429, '', null],
    [500, '{"error":"invalid_grant"}', null],
    [502, '<html>', null],
    [503, '', null],
    // A success that carries no tokens is a page put in the answer's place.
    [200, '<html>', null],
    [200, '{}', null],
  ];
  for (const [status, body, expected] of answers) {
    service.mock.mockImplementation(async () => new Response(body, { status }));
    assert.equal(await refreshTokens(CFG, 'refresh-1'), expected, `HTTP ${status} ${body}`);
  }
  service.mock.mockImplementation(async () => {
    throw new TypeError('Failed to fetch');
  });
  assert.equal(await refreshTokens(CFG, 'refresh-1'), null, 'no answer');
});

/** Retries whose tries are written down, each answered by none. */
function retries() {
  const tried: string[] = [];
  const r: Retries = new Retries((sub) => {
    tried.push(sub);
    r.noAnswer(sub);
  });
  return { r, tried };
}

test('a renewal nobody answers is tried again after pauses that double, up to the longest', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(FIRST_PAUSE_MS, 5_000);
  assert.equal(LONGEST_PAUSE_MS, 60_000);
  const { r, tried } = retries();
  assert.equal(r.waiting('a'), false);
  r.noAnswer('a');
  assert.equal(r.waiting('a'), true);
  // What else gets no answer meanwhile neither adds a try nor lengthens the pause.
  r.noAnswer('a');
  r.noAnswer('a');
  let tries = 0;
  for (const pause of [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]) {
    t.mock.timers.tick(pause - 1);
    assert.equal(tried.length, tries, `before ${pause} ms`);
    t.mock.timers.tick(1);
    assert.equal(tried.length, ++tries, `after ${pause} ms`);
  }
  r.answered('a');
  assert.equal(r.waiting('a'), false);
  t.mock.timers.tick(10 * LONGEST_PAUSE_MS);
  assert.equal(tried.length, tries);
});

/** A server that takes only `good`, and a session whose renewal is `renewal`
 *  (the new token is then the account's). */
function signedIn(renewal: () => Promise<string | null>, good = 'new') {
  const sent: (string | null)[] = [];
  const session = {
    sub: 'a' as string | null,
    token: 'old',
    renewals: 0,
    getActiveAccount: () => (session.sub ? { sub: session.sub } : null),
    tokenOf: () => session.token,
    async renew() {
      session.renewals += 1;
      const token = await renewal();
      if (token) session.token = token;
      return token;
    },
  } satisfies Renewing & Record<string, unknown>;
  const fetch = async (_url: string, init: RequestInit) => {
    const authorization = new Headers(init.headers).get('Authorization');
    sent.push(authorization);
    return new Response(null, { status: authorization === `Bearer ${good}` ? 200 : 401 });
  };
  const get = (token: string | null) =>
    withRenewal(session, fetch)('/api/v1/items', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { session, sent, get };
}

test('a request refused 401 renews the sign-in and goes once more', async () => {
  const s = signedIn(async () => 'new');
  assert.equal((await s.get('old')).status, 200);
  assert.deepEqual(s.sent, ['Bearer old', 'Bearer new']);
  assert.equal(s.session.renewals, 1);
});

test('refused again with the new token, the 401 is the answer, and no second renewal follows', async () => {
  const s = signedIn(async () => 'new', 'none');
  assert.equal((await s.get('old')).status, 401);
  assert.equal(s.session.renewals, 1);
  assert.equal(s.sent.length, 2);
});

test('where the sign-in service refuses the renewal, the 401 is the answer', async () => {
  const s = signedIn(async () => null);
  assert.equal((await s.get('old')).status, 401);
  assert.equal(s.sent.length, 1);
});

test('a renewal nobody answered fails the request as a server not reached, never as a 401', async () => {
  const s = signedIn(async () => {
    throw new ServerUnreachableError();
  });
  await assert.rejects(s.get('old'), ServerUnreachableError);
  assert.equal(s.sent.length, 1);
});

test('a request refused with a token renewed meanwhile goes with the new one, without another renewal', async () => {
  const s = signedIn(async () => 'newer');
  s.session.token = 'new';
  assert.equal((await s.get('old')).status, 200);
  assert.deepEqual(s.sent, ['Bearer old', 'Bearer new']);
  assert.equal(s.session.renewals, 0);
});

test('a request without the bearer, or without an account, renews nothing', async () => {
  const s = signedIn(async () => 'new');
  assert.equal((await s.get(null)).status, 401);
  s.session.sub = null;
  assert.equal((await s.get('old')).status, 401);
  assert.equal(s.session.renewals, 0);
});

test('the network back, what waits is tried at once and its pauses start anew', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { r, tried } = retries();
  r.networkBack();
  assert.deepEqual(tried, [], 'nothing waits');
  r.noAnswer('a');
  t.mock.timers.tick(5_000);
  t.mock.timers.tick(10_000);
  r.noAnswer('b');
  tried.length = 0;
  r.networkBack();
  assert.deepEqual(tried, ['a', 'b']);
  t.mock.timers.tick(FIRST_PAUSE_MS - 1);
  assert.deepEqual(tried, ['a', 'b']);
  t.mock.timers.tick(1);
  assert.deepEqual(tried, ['a', 'b', 'a', 'b']);
});

/** What is queued runs; only setTimeout is mocked. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

type New = { access: string; refresh: string };
const NEW: New = { access: 'access-2', refresh: 'refresh-2' };

/** One account, and a sign-in service that answers when the test says. */
function signIns() {
  const kept = { a: { accessToken: 'access-1', refreshToken: 'refresh-1' } as { accessToken: string; refreshToken?: string } | undefined };
  const sent: string[] = [];
  const answers: ((a: Answer<New>) => void)[] = [];
  const seen = { back: 0 };
  const renewals: Renewals<New> = new Renewals<New>({
    held: () => kept.a,
    send: (refreshToken) => {
      sent.push(refreshToken);
      return new Promise((resolve) => answers.push(resolve));
    },
    keep: (_sub, tokens) => {
      kept.a = { accessToken: tokens.access, refreshToken: tokens.refresh };
      return tokens.access;
    },
    back: () => {
      seen.back += 1;
    },
  });
  /** A renewal, and what it came to so far. */
  const renew = () => {
    const got: { is?: Renewed } = {};
    void renewals.renew('a').then((r) => (got.is = r));
    return got;
  };
  return { renewals, renew, kept, sent, answers, seen };
}

test('a renewal with no answer in time stays the one under way, and its late answer is kept', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = signIns();
  const first = s.renew();
  t.mock.timers.tick(HEADERS_LIMIT_MS - 1);
  await settle();
  assert.equal(first.is, undefined);
  t.mock.timers.tick(1);
  await settle();
  assert.deepEqual(first.is, { token: null, failed: 'unanswered' });
  assert.equal(s.renewals.waiting('a'), true);
  // The pauses pass, the network returns, something else asks: nothing more goes out.
  t.mock.timers.tick(LONGEST_PAUSE_MS);
  s.renewals.networkBack();
  const second = s.renew();
  await settle();
  assert.deepEqual(second.is, { token: null, failed: 'unanswered' });
  assert.deepEqual(s.sent, ['refresh-1']);
  assert.equal(s.seen.back, 0);
  s.answers[0](NEW);
  await settle();
  assert.equal(s.kept.a?.refreshToken, 'refresh-2');
  assert.equal(s.renewals.waiting('a'), false);
  assert.equal(s.seen.back, 1);
  t.mock.timers.tick(10 * LONGEST_PAUSE_MS);
  assert.deepEqual(s.sent, ['refresh-1']);
});

test('renewals asked at the same time are one, and one answered at once says nothing came back', async () => {
  const s = signIns();
  const first = s.renew();
  const second = s.renew();
  s.answers[0](NEW);
  await settle();
  assert.deepEqual(first.is, { token: 'access-2' });
  assert.deepEqual(second.is, { token: 'access-2' });
  assert.deepEqual(s.sent, ['refresh-1']);
  assert.equal(s.seen.back, 0);
});

test('an answer about a sign-in replaced meanwhile changes nothing, and the new one renews by itself', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const answer of [NEW, 'refused', 'unaccepted', null] as const) {
    const s = signIns();
    const old = s.renew();
    s.kept.a = { accessToken: 'signed-in', refreshToken: 'signed-in-refresh' };
    s.renewals.signedIn('a');
    const fresh = s.renew();
    assert.deepEqual(s.sent, ['refresh-1', 'signed-in-refresh'], 'the new sign-in does not wait for the old renewal');
    s.answers[0](answer);
    await settle();
    assert.deepEqual(s.kept.a, { accessToken: 'signed-in', refreshToken: 'signed-in-refresh' }, String(answer));
    assert.deepEqual(old.is, { token: 'signed-in' }, String(answer));
    assert.equal(s.renewals.waiting('a'), false, String(answer));
    // The old one's end leaves the new one under way.
    s.renew();
    assert.equal(s.sent.length, 2, String(answer));
    s.answers[1](NEW);
    await settle();
    assert.deepEqual(fresh.is, { token: 'access-2' });
  }
});

test('an account that left while its renewal was under way is given nothing', async () => {
  const s = signIns();
  const first = s.renew();
  s.kept.a = undefined;
  s.answers[0](NEW);
  await settle();
  assert.deepEqual(first.is, { token: null });
  assert.equal(s.kept.a, undefined);
});

test('a refused refresh token is not sent again; a new sign-in is', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = signIns();
  const first = s.renew();
  s.answers[0]('refused');
  await settle();
  assert.deepEqual(first.is, { token: null });
  assert.equal(s.renewals.waiting('a'), false);
  const again = s.renew();
  t.mock.timers.tick(10 * LONGEST_PAUSE_MS);
  await settle();
  assert.deepEqual(again.is, { token: null });
  assert.deepEqual(s.sent, ['refresh-1']);
  s.kept.a = { accessToken: 'signed-in', refreshToken: 'signed-in-refresh' };
  s.renew();
  assert.deepEqual(s.sent, ['refresh-1', 'signed-in-refresh']);
});

test('a request the sign-in service does not accept is said as that, and tried again after a pause', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = signIns();
  const first = s.renew();
  s.answers[0]('unaccepted');
  await settle();
  assert.deepEqual(first.is, { token: null, failed: 'unaccepted' });
  assert.equal(s.renewals.waiting('a'), true);
  t.mock.timers.tick(FIRST_PAUSE_MS);
  assert.deepEqual(s.sent, ['refresh-1', 'refresh-1']);
  s.answers[1](NEW);
  await settle();
  assert.equal(s.seen.back, 1);
});

/** How long a renewal's own request has. */
const LIMIT = 3 * 60_000;

/** Runs the mocked clock on by `ms`, second by second, what is queued in
 *  between. */
async function pass(t: TestContext, ms: number) {
  await settle();
  for (let left = ms; left > 0; left -= 1_000) {
    t.mock.timers.tick(Math.min(left, 1_000));
    await settle();
  }
}

/** The test runs on an engine with, or without, AbortController. */
function engine(t: TestContext, abortController: boolean) {
  if (abortController) return;
  const kept = globalThis.AbortController;
  delete (globalThis as { AbortController?: unknown }).AbortController;
  t.after(() => {
    globalThis.AbortController = kept;
  });
}

/** A sign-in service that takes each refresh token once, behind the engine's
 *  fetch: its status and headers after `headers` ms, the body `body` ms later. */
function oneUseService(t: TestContext, headers: number, body = 0) {
  const sent: string[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  let n = 1;
  t.mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => {
    const token = new URLSearchParams(String(init.body)).get('refresh_token')!;
    const used = sent.includes(token);
    sent.push(token);
    signals.push(init.signal);
    const text = used
      ? '{"error":"invalid_grant"}'
      : JSON.stringify({ access_token: `access-${++n}`, refresh_token: `refresh-${n}`, expires_in: 300 });
    return new Promise<Response>((resolve, reject) => {
      let stream!: ReadableStreamDefaultController<Uint8Array>;
      const content = new ReadableStream<Uint8Array>({
        start: (controller) => {
          stream = controller;
        },
      });
      setTimeout(() => {
        resolve(new Response(content, { status: used ? 400 : 200 }));
        setTimeout(() => {
          if (init.signal?.aborted) return;
          stream.enqueue(new TextEncoder().encode(text));
          stream.close();
        }, body);
      }, headers);
      init.signal?.addEventListener('abort', () => {
        const gone = new DOMException('The operation was aborted.', 'AbortError');
        reject(gone);
        stream.error(gone);
      });
    });
  });
  return { sent, signals };
}

/** An account on a TV, its renewals sent as the app sends them. */
function onATv() {
  const kept = { a: { accessToken: 'access-1', refreshToken: 'refresh-1' } };
  const renewals = new Renewals<Tokens>({
    held: () => kept.a,
    send: (refreshToken) => refreshTokens(CFG, refreshToken),
    keep: (_sub, tokens) => {
      kept.a = { accessToken: tokens.access_token, refreshToken: tokens.refresh_token! };
      return tokens.access_token;
    },
    back: () => undefined,
  });
  return { kept, renewals };
}

const late: [string, number, number][] = [
  ['answered after 31 seconds', 31_000, 0],
  ['answered after 2 minutes', 120_000, 0],
  ['whose body comes 45 seconds after its headers', 1_000, 45_000],
];

for (const abortController of [true, false]) {
  const on = abortController ? 'with AbortController' : 'without AbortController';
  for (const [name, headers, body] of late) {
    test(`a renewal ${name} is taken, and its token is sent once (${on})`, async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      engine(t, abortController);
      const service = oneUseService(t, headers, body);
      const tv = onATv();
      void tv.renewals.renew('a');
      await pass(t, 2 * LIMIT);
      assert.deepEqual(service.sent, ['refresh-1']);
      assert.deepEqual(tv.kept.a, { accessToken: 'access-2', refreshToken: 'refresh-2' });
      assert.equal(tv.renewals.waiting('a'), false);
    });
  }
}

test("a renewal's request is aborted at its limit and not before, then tried again", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const service = oneUseService(t, 2 * LIMIT);
  const tv = onATv();
  void tv.renewals.renew('a');
  await pass(t, LIMIT - 1_000);
  assert.equal(service.signals[0]?.aborted, false);
  assert.deepEqual(service.sent, ['refresh-1']);
  await pass(t, 1_000);
  assert.equal(service.signals[0]?.aborted, true);
  await pass(t, LONGEST_PAUSE_MS);
  assert.deepEqual(service.sent, ['refresh-1', 'refresh-1']);
});

test('without AbortController, a renewal whose request never ends does not hold up the next one past the limit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  engine(t, false);
  let asked = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    asked += 1;
    if (asked === 1) return new Promise<Response>(() => undefined);
    return Response.json({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 300 });
  });
  const tv = onATv();
  void tv.renewals.renew('a');
  await pass(t, LIMIT - 1_000);
  tv.renewals.networkBack();
  void tv.renewals.renew('a');
  await pass(t, 0);
  assert.equal(asked, 1, 'one at a time up to the limit');
  // Nothing asks: the next try is made by itself.
  await pass(t, 1_000 + LONGEST_PAUSE_MS);
  assert.equal(asked, 2);
  assert.deepEqual(tv.kept.a, { accessToken: 'access-2', refreshToken: 'refresh-2' });
  assert.equal(tv.renewals.waiting('a'), false);
});

/** A renewal given up at the limit, and the next one, both with refresh-1 and
 *  both still to be answered. */
async function givenUp(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = signIns();
  s.renew();
  await pass(t, LIMIT);
  const next = s.renew();
  assert.deepEqual(s.sent, ['refresh-1', 'refresh-1'], 'asked after the limit, a new one goes at once');
  return { ...s, next };
}

test('the given-up renewal is answered with a token after the next one was refused: it is taken', async (t) => {
  const s = await givenUp(t);
  s.answers[1]('refused');
  await settle();
  assert.deepEqual(s.next.is, { token: null });
  s.answers[0](NEW);
  await settle();
  assert.deepEqual(s.kept.a, { accessToken: 'access-2', refreshToken: 'refresh-2' });
  assert.equal(s.seen.back, 1, 'what failed meanwhile loads again');
  s.renew();
  assert.deepEqual(s.sent, ['refresh-1', 'refresh-1', 'refresh-2']);
});

test('the given-up renewal is answered with a token while the next one is under way: it is taken', async (t) => {
  const s = await givenUp(t);
  s.answers[0](NEW);
  await settle();
  assert.equal(s.kept.a?.refreshToken, 'refresh-2');
  assert.equal(s.renewals.waiting('a'), false);
  assert.equal(s.seen.back, 1);
  s.answers[1]('refused');
  await settle();
  assert.deepEqual(s.next.is, { token: 'access-2' });
  assert.equal(s.kept.a?.refreshToken, 'refresh-2');
  await pass(t, 2 * LIMIT);
  assert.deepEqual(s.sent, ['refresh-1', 'refresh-1']);
});

test('the given-up renewal answered after the next one brought a token changes nothing', async (t) => {
  for (const answer of [{ access: 'access-9', refresh: 'refresh-9' }, 'refused', 'unaccepted', null] as const) {
    const s = await givenUp(t);
    s.answers[1](NEW);
    await settle();
    s.answers[0](answer);
    await pass(t, 2 * LIMIT);
    assert.deepEqual(s.kept.a, { accessToken: 'access-2', refreshToken: 'refresh-2' }, String(answer));
    assert.equal(s.renewals.waiting('a'), false, String(answer));
    assert.equal(s.sent.length, 2, String(answer));
    t.mock.timers.reset();
  }
});

test("the limit of an old sign-in's renewal leaves the new one's under way", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = signIns();
  s.renew();
  await pass(t, 60_000);
  s.kept.a = { accessToken: 'signed-in', refreshToken: 'signed-in-refresh' };
  s.renewals.signedIn('a');
  s.renew();
  // The old one's limit passes, not yet the new one's.
  await pass(t, LIMIT - 30_000);
  s.renew();
  assert.deepEqual(s.sent, ['refresh-1', 'signed-in-refresh']);
});

// The network lost and back while a renewal is under way.

for (const abortController of [true, false]) {
  const on = abortController ? 'with AbortController' : 'without AbortController';
  for (const [back, mended] of [
    [10, 40],
    [40, 50],
    [100, 110],
  ]) {
    test(`a renewal lost with the network, back after ${back} s, is mended after ${mended} s (${on})`, async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      engine(t, abortController);
      const signals: (AbortSignal | null | undefined)[] = [];
      t.mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => {
        signals.push(init.signal);
        if (signals.length > 1) {
          return Promise.resolve(Response.json({ access_token: 'access-2', refresh_token: 'refresh-2', expires_in: 300 }));
        }
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
      });
      const tv = onATv();
      void tv.renewals.renew('a');
      await pass(t, back * 1_000);
      tv.renewals.networkBack();
      await pass(t, (mended - back) * 1_000 - 1_000);
      assert.equal(signals.length, 1);
      await pass(t, 1_000);
      assert.equal(signals.length, 2);
      assert.equal(tv.kept.a.refreshToken, 'refresh-2');
      assert.notEqual(signals[0]?.aborted, true, 'the first one is left open');
      await pass(t, 2 * LIMIT);
      assert.equal(signals.length, 2);
      assert.equal(tv.renewals.waiting('a'), false);
    });
  }
}

test('one more per loss, however often the network says it is back meanwhile', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = signIns();
  s.renew();
  await pass(t, 40_000);
  s.renewals.networkBack();
  await pass(t, 5_000);
  s.renewals.networkBack();
  await pass(t, 4_000);
  assert.equal(s.sent.length, 1);
  await pass(t, 1_000);
  assert.equal(s.sent.length, 2);
  await pass(t, 60_000);
  assert.equal(s.sent.length, 2);
  // Lost and back once more: the one under way now is old enough.
  s.renewals.networkBack();
  await pass(t, 10_000);
  assert.equal(s.sent.length, 3);
});

test('a renewal answered before the new one would go sends nothing more', async (t) => {
  for (const answer of [NEW, 'refused'] as const) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const s = signIns();
    s.renew();
    await pass(t, 40_000);
    s.renewals.networkBack();
    await pass(t, 9_000);
    s.answers[0](answer);
    await pass(t, 60_000);
    assert.deepEqual(s.sent, ['refresh-1'], JSON.stringify(answer));
    t.mock.timers.reset();
  }
});

test('the network back after a sign-in is gone sends nothing for it', async (t) => {
  for (const now of [undefined, { accessToken: 'signed-in', refreshToken: 'signed-in-refresh' }]) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const s = signIns();
    s.renew();
    await pass(t, 40_000);
    s.renewals.networkBack();
    s.kept.a = now;
    if (now) s.renewals.signedIn('a');
    await pass(t, 60_000);
    assert.deepEqual(s.sent, ['refresh-1']);
    t.mock.timers.reset();
  }
});

test("the try the network's return sets off is not one the loss may have taken", async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = signIns();
  s.renew();
  s.answers[0](null);
  await settle();
  s.renewals.networkBack();
  assert.equal(s.sent.length, 2, 'at once, as nothing is under way');
  await pass(t, 60_000);
  assert.equal(s.sent.length, 2);
});

/** Two renewals with refresh-1 under way, the second sent after the network
 *  returned, or after the first one's limit. */
async function twoOpen(t: TestContext, after: 'the network returns' | 'the limit') {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = signIns();
  s.renew();
  if (after === 'the limit') {
    await pass(t, LIMIT);
    s.renew();
  } else {
    s.renewals.networkBack();
    await pass(t, 40_000);
  }
  assert.deepEqual(s.sent, ['refresh-1', 'refresh-1']);
  return s;
}

const NEWER: New = { access: 'access-3', refresh: 'refresh-3' };

for (const after of ['the network returns', 'the limit'] as const) {
  test(`two answers in every order, the second sent after ${after}: the later request's token wins`, async (t) => {
    const kinds = ['token', 'refused', 'unaccepted', null] as const;
    for (const between of ['nothing', 'left', 'signed in']) {
      for (const order of [[0, 1], [1, 0]]) {
        for (const first of kinds) {
          for (const second of kinds) {
            const row = `${between}, answered ${order.join(' then ')}: first ${first}, second ${second}`;
            const s = await twoOpen(t, after);
            const signedIn = { accessToken: 'signed-in', refreshToken: 'signed-in-refresh' };
            if (between === 'left') s.kept.a = undefined;
            if (between === 'signed in') {
              s.kept.a = signedIn;
              s.renewals.signedIn('a');
            }
            for (const i of order) {
              const kind = i ? second : first;
              s.answers[i](kind === 'token' ? (i ? NEWER : NEW) : kind);
              await settle();
            }
            if (between === 'left') assert.equal(s.kept.a, undefined, row);
            else if (between === 'signed in') assert.deepEqual(s.kept.a, signedIn, row);
            else {
              const held = second === 'token' ? 'refresh-3' : first === 'token' ? 'refresh-2' : 'refresh-1';
              assert.equal(s.kept.a?.refreshToken, held, row);
              if (held !== 'refresh-1') assert.equal(s.renewals.waiting('a'), false, row);
            }
            t.mock.timers.reset();
          }
        }
      }
    }
  });
}

test('where the service keeps the refresh token, the later request still wins', async (t) => {
  const old: New = { access: 'access-old', refresh: 'refresh-1' };
  const young: New = { access: 'access-new', refresh: 'refresh-1' };
  for (const order of [[0, 1], [1, 0]]) {
    const s = await twoOpen(t, 'the network returns');
    for (const i of order) {
      s.answers[i](i ? young : old);
      await settle();
    }
    assert.equal(s.kept.a?.accessToken, 'access-new', order.join(' then '));
    t.mock.timers.reset();
  }
  // Nor does the first one's failure, after the second's token, set up a try.
  for (const failed of [null, 'unaccepted', 'refused'] as const) {
    const s = await twoOpen(t, 'the network returns');
    s.answers[1](young);
    await settle();
    s.answers[0](failed);
    await pass(t, LIMIT);
    assert.equal(s.renewals.waiting('a'), false, String(failed));
    assert.equal(s.sent.length, 2, String(failed));
    s.renew();
    assert.equal(s.sent.length, 3, `${failed}: the token is still sent`);
    t.mock.timers.reset();
  }
});

test("a later renewal's tokens are not replaced by an earlier one's", async (t) => {
  const s = await twoOpen(t, 'the network returns');
  s.answers[0](NEW);
  await settle();
  s.renew();
  assert.deepEqual(s.sent, ['refresh-1', 'refresh-1', 'refresh-2']);
  s.answers[2]({ access: 'access-4', refresh: 'refresh-4' });
  await settle();
  s.answers[1](NEWER);
  await settle();
  assert.equal(s.kept.a?.refreshToken, 'refresh-4');
});

test('the limit passing for a sign-in that is gone sends nothing more', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const now of [undefined, { accessToken: 'signed-in', refreshToken: 'signed-in-refresh' }]) {
    const s = signIns();
    s.renew();
    s.kept.a = now;
    if (now) s.renewals.signedIn('a');
    await pass(t, 2 * LIMIT);
    assert.deepEqual(s.sent, ['refresh-1']);
    assert.equal(s.renewals.waiting('a'), false);
    // Its late token is not the account's.
    s.answers[0](NEW);
    await settle();
    assert.deepEqual(s.kept.a, now);
  }
});
