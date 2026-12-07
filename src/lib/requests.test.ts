// node --test (type stripping, Node >= 22.18): change 17.C2, a request to the
// server gives up - 10 seconds to connect, counted until the answer's
// headers, and 20 to read its body - with the connection's case, "Can't
// reach the server.", against a fake fetch and fake timers. Excluded from the
// app's tsc program.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  boundedFetch,
  CANT_REACH_SERVER,
  CONNECT_LIMIT_MS,
  READ_LIMIT_MS,
  ServerUnreachableError,
} from './requests.ts';
import { deleteAccount } from './account.ts';
import { sendSlotAction } from './extensions.ts';
import { searchCatalog } from './search.ts';

const API = 'https://media.example.org/api';

const aborted = () => new DOMException('The operation was aborted.', 'AbortError');

/** A server that takes the request and never answers. As a browser's fetch
 *  does, the request rejects with an AbortError once its signal aborts. */
function silentServer() {
  const signals: AbortSignal[] = [];
  const fetch = (_url: string, init: RequestInit): Promise<Response> =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init.signal;
      if (!signal) return;
      signals.push(signal);
      signal.addEventListener('abort', () => reject(aborted()));
    });
  return { signals, fetch };
}

/** A server that sends its status and headers, then none of the body. */
function stalledBody() {
  const signals: AbortSignal[] = [];
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    const signal = init.signal;
    if (signal) signals.push(signal);
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        signal?.addEventListener('abort', () => stream.error(aborted()));
      },
    });
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { signals, fetch };
}

/** Lets the promises that are due settle. setImmediate is not faked. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Where a promise stands, for asserting it before and after a tick. */
function watch<T>(p: Promise<T>) {
  const seen: { state: 'pending' | 'resolved' | 'rejected'; value?: T; error?: unknown } = { state: 'pending' };
  p.then(
    (value) => Object.assign(seen, { state: 'resolved', value }),
    (error: unknown) => Object.assign(seen, { state: 'rejected', error }),
  );
  return seen;
}

function fakeTimers(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return t.mock.timers;
}

function assertCantReach(error: unknown) {
  assert.ok(error instanceof ServerUnreachableError, String(error));
  assert.equal((error as Error).message, "Can't reach the server.");
}

test('17.C2: the limits are 10 seconds to connect and 20 to read, as on Android TV', () => {
  assert.equal(CONNECT_LIMIT_MS, 10_000);
  assert.equal(READ_LIMIT_MS, 20_000);
  assert.equal(CANT_REACH_SERVER, "Can't reach the server.");
});

test("17.C2: a request with no answer gives up after 10 seconds with “Can't reach the server.”", async (t) => {
  const timers = fakeTimers(t);
  const server = silentServer();
  const request = watch(boundedFetch(`${API}/v1/items`, {}, server.fetch));

  timers.tick(CONNECT_LIMIT_MS - 1);
  await settle();
  assert.equal(request.state, 'pending');
  assert.equal(server.signals[0].aborted, false);

  timers.tick(1);
  await settle();
  assert.equal(request.state, 'rejected');
  assertCantReach(request.error);
  assert.equal(server.signals[0].aborted, true, 'the request itself is aborted');
});

test('17.C2: an answer whose body stops coming gives up after 20 seconds of reading', async (t) => {
  const timers = fakeTimers(t);
  const server = stalledBody();
  const res = await boundedFetch(`${API}/v1/items`, {}, server.fetch);
  assert.equal(res.status, 200);

  const body = watch(res.json());
  timers.tick(READ_LIMIT_MS - 1);
  await settle();
  assert.equal(body.state, 'pending');

  timers.tick(1);
  await settle();
  assert.equal(body.state, 'rejected');
  assertCantReach(body.error);
  assert.equal(server.signals[0].aborted, true, 'the read itself is aborted');
});

test('17.C2: an answer in time is read as it came, and nothing gives up later', async (t) => {
  const timers = fakeTimers(t);
  let answer: (res: Response) => void = () => undefined;
  const slow = (_url: string, _init: RequestInit) => new Promise<Response>((resolve) => (answer = resolve));
  const request = watch(boundedFetch(`${API}/v1/genres`, { headers: { Authorization: 'Bearer t' } }, slow));

  timers.tick(CONNECT_LIMIT_MS - 1);
  answer(new Response(JSON.stringify({ genres: ['Drama'] }), { status: 200 }));
  await settle();
  assert.equal(request.state, 'resolved');
  const json = watch(request.value!.json());
  await settle();
  timers.tick(READ_LIMIT_MS + CONNECT_LIMIT_MS);
  await settle();
  assert.equal(json.state, 'resolved');
  assert.deepEqual(json.value, { genres: ['Drama'] });
});

test('17.C2: a server that answers no is not a timeout: the status comes through', async () => {
  const res = await boundedFetch(`${API}/v1/items/x`, {}, async () => new Response(null, { status: 503 }));
  assert.equal(res.status, 503);
});

test('17.C2: a request that fails before the limit keeps its own error', async () => {
  const offline = async (): Promise<Response> => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(boundedFetch(`${API}/v1/items`, {}, offline), { name: 'TypeError', message: 'Failed to fetch' });
});

test('17.C2: a TV engine without AbortController still gives up after 10 seconds', async (t) => {
  const timers = fakeTimers(t);
  const kept = globalThis.AbortController;
  // An engine of 2018 or 2019 has none.
  delete (globalThis as { AbortController?: unknown }).AbortController;
  t.after(() => {
    globalThis.AbortController = kept;
  });
  let sentSignal: AbortSignal | null | undefined = null;
  const never = (_url: string, init: RequestInit) => {
    sentSignal = init.signal;
    return new Promise<Response>(() => undefined);
  };
  const request = watch(boundedFetch(`${API}/v1/items`, {}, never));
  timers.tick(CONNECT_LIMIT_MS);
  await settle();
  assert.equal(sentSignal, undefined);
  assertCantReach(request.error);
});

test("17.C2: a search with no answer gives up after 10 seconds with “Can't reach the server.”", async (t) => {
  const timers = fakeTimers(t);
  const search = watch(
    searchCatalog({
      apiBase: API,
      request: { q: 'long road', types: ['movie', 'series'], limit: 60, people: 12 },
      asBefore: async () => {
        throw new Error('searched as before');
      },
      fetch: silentServer().fetch,
    }),
  );
  timers.tick(CONNECT_LIMIT_MS);
  await settle();
  assert.equal(search.state, 'rejected');
  assertCantReach(search.error);
});

test('17.C2: deleting the account with no answer gives up after 10 seconds, a failure that keeps the account', async (t) => {
  const timers = fakeTimers(t);
  const answer = watch(deleteAccount({ url: `${API}/v1/me`, token: 't', fetch: silentServer().fetch }));
  timers.tick(CONNECT_LIMIT_MS - 1);
  await settle();
  assert.equal(answer.state, 'pending');
  timers.tick(1);
  await settle();
  assert.equal(answer.value?.kind, 'failed');
});

test("17.C2: an addon's action with no answer gives up after 10 seconds and fails", async (t) => {
  const timers = fakeTimers(t);
  const sent = watch(
    sendSlotAction({ href: 'https://media.example.org/api/portal/apps/example/x', token: 't', fetch: silentServer().fetch }),
  );
  timers.tick(CONNECT_LIMIT_MS);
  await settle();
  assert.equal(sent.value, 'failed');
});
