// node --test (type stripping, Node >= 22.18): change 17.C2, a request to the
// server or its sign-in service gives up as Android TV's do - 10 seconds to
// connect and 20 to read: the answer's headers within 30 seconds, then its
// body with 20 seconds allowed without a byte - with the connection's case,
// "Can't reach the server.", against a fake fetch and fake timers. Excluded
// from the app's tsc program.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  boundedFetch,
  CANT_REACH_SERVER,
  CONNECT_LIMIT_MS,
  failedLine,
  HEADERS_LIMIT_MS,
  READ_LIMIT_MS,
  ServerUnreachableError, Stop } from './requests.ts';
import { deleteAccount } from './account.ts';
import { sendSlotAction } from './extensions.ts';
import { searchCatalog } from './search.ts';
import { fetchUserInfo, refreshTokens, startDeviceFlow } from '../auth/deviceFlow.ts';

const API = 'https://media.example.org/api';
const SIGN_IN = 'https://sign-in.example.org/realms/example/protocol/openid-connect';
const SERVER_CONFIG = {
  apiBase: API,
  issuer: 'https://sign-in.example.org/realms/example',
  clientId: 'chino',
  deviceAuthEndpoint: `${SIGN_IN}/auth/device`,
  tokenEndpoint: `${SIGN_IN}/token`,
  userinfoEndpoint: `${SIGN_IN}/userinfo`,
};

const aborted = () => new DOMException('The operation was aborted.', 'AbortError');
const bytes = (text: string) => new TextEncoder().encode(text);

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

/** A server that sends its status and headers at once, then its body as the
 *  test pushes it: `send` a part, `end` it. */
function streamingServer() {
  const signals: AbortSignal[] = [];
  let body: ReadableStreamDefaultController<Uint8Array> | null = null;
  const fetch = async (_url: string, init: RequestInit): Promise<Response> => {
    const signal = init.signal;
    if (signal) signals.push(signal);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        body = controller;
        signal?.addEventListener('abort', () => controller.error(aborted()));
      },
    });
    return new Response(stream, { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return {
    signals,
    fetch,
    send: (text: string) => body!.enqueue(bytes(text)),
    end: () => body!.close(),
  };
}

/** A server that answers after `ms`, as the test's clock goes. */
function lateServer(ms: number, json: object) {
  const fetch = (_url: string, init: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(Response.json(json)), ms);
      init.signal?.addEventListener('abort', () => {
        clearTimeout(timer);
        reject(aborted());
      });
    });
  return { fetch };
}

/** Lets the promises that are due settle. setImmediate is not faked. */
const settle = async (turns = 1) => {
  for (let i = 0; i < turns; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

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

test('17.C2: 10 seconds to connect and 20 to read, as on Android TV: the headers within 30', () => {
  assert.equal(CONNECT_LIMIT_MS, 10_000);
  assert.equal(READ_LIMIT_MS, 20_000);
  assert.equal(HEADERS_LIMIT_MS, 30_000);
  assert.equal(CANT_REACH_SERVER, "Can't reach the server.");
});

test("17.C2: a request with no answer gives up after 30 seconds with “Can't reach the server.”", async (t) => {
  const timers = fakeTimers(t);
  const server = silentServer();
  const request = watch(boundedFetch(`${API}/v1/items`, {}, server.fetch));

  timers.tick(HEADERS_LIMIT_MS - 1);
  await settle();
  assert.equal(request.state, 'pending');
  assert.equal(server.signals[0].aborted, false);

  timers.tick(1);
  await settle();
  assert.equal(request.state, 'rejected');
  assertCantReach(request.error);
  assert.equal(server.signals[0].aborted, true, 'the request itself is aborted');
});

test('17.C2: a first answer after 25 seconds comes through', async (t) => {
  const timers = fakeTimers(t);
  const request = watch(boundedFetch(`${API}/v1/genres`, {}, lateServer(25_000, { genres: ['Drama'] }).fetch));
  timers.tick(25_000);
  await settle();
  assert.equal(request.state, 'resolved');
  assert.deepEqual(await request.value!.json(), { genres: ['Drama'] });
});

test('17.C2: a first answer after 31 seconds is too late: the request gave up at 30', async (t) => {
  const timers = fakeTimers(t);
  const request = watch(boundedFetch(`${API}/v1/genres`, {}, lateServer(31_000, { genres: ['Drama'] }).fetch));
  timers.tick(HEADERS_LIMIT_MS);
  await settle();
  assertCantReach(request.error);
  timers.tick(1_000);
  await settle();
  assertCantReach(request.error);
});

test('17.C2: a long body that keeps coming for 60 seconds is read to its end', async (t) => {
  const timers = fakeTimers(t);
  const server = streamingServer();
  const res = await boundedFetch(`${API}/v1/items`, {}, server.fetch);
  const body = watch(res.json());
  const ids: string[] = [];
  server.send('{"items":[');
  for (let second = 5; second <= 60; second += 5) {
    timers.tick(5_000);
    const id = `"t${second}"`;
    server.send(ids.length ? `,${id}` : id);
    ids.push(id);
    await settle();
    assert.equal(body.state, 'pending', `still reading at ${second} s`);
  }
  server.send(']}');
  server.end();
  await settle(3);
  assert.equal(body.state, 'resolved');
  assert.equal((body.value as { items: string[] }).items.length, 12);
  assert.equal(server.signals[0].aborted, false);
});

test('17.C2: a body that stops coming gives up after 20 seconds without a byte', async (t) => {
  const timers = fakeTimers(t);
  const server = streamingServer();
  const res = await boundedFetch(`${API}/v1/items`, {}, server.fetch);
  const body = watch(res.text());

  timers.tick(15_000);
  server.send('{"items":[');
  await settle();
  timers.tick(READ_LIMIT_MS - 1);
  await settle();
  assert.equal(body.state, 'pending', 'the wait counts again from the last part');

  timers.tick(1);
  await settle();
  assert.equal(body.state, 'rejected');
  assertCantReach(body.error);
  assert.equal(server.signals[0].aborted, true, 'the read itself is aborted');
});

test('17.C2: an answer in time is read as it came, and nothing gives up later', async (t) => {
  const timers = fakeTimers(t);
  const request = watch(boundedFetch(`${API}/v1/genres`, {}, async () => Response.json({ genres: ['Drama'] })));
  await settle();
  const json = watch(request.value!.json());
  await settle(2);
  timers.tick(HEADERS_LIMIT_MS + READ_LIMIT_MS);
  await settle();
  assert.equal(json.state, 'resolved');
  assert.deepEqual(json.value, { genres: ['Drama'] });
});

test('17.C2: a server that answers no is not a timeout: the status and an empty body come through', async () => {
  const res = await boundedFetch(`${API}/v1/items/x`, {}, async () => new Response(null, { status: 503 }));
  assert.equal(res.status, 503);
  assert.equal(await res.text(), '');
});

test('17.C2: a request that fails before the limit keeps its own error', async () => {
  const offline = async (): Promise<Response> => {
    throw new TypeError('Failed to fetch');
  };
  await assert.rejects(boundedFetch(`${API}/v1/items`, {}, offline), { name: 'TypeError', message: 'Failed to fetch' });
  const broken = await boundedFetch(`${API}/v1/items`, {}, async () => new Response('<html>', { status: 200 }));
  await assert.rejects(broken.json(), SyntaxError);
});

test('17.C2: a TV engine without AbortController still gives up after 30 seconds', async (t) => {
  const timers = fakeTimers(t);
  const kept = globalThis.AbortController;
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
  timers.tick(HEADERS_LIMIT_MS);
  await settle();
  assert.equal(sentSignal, undefined);
  assertCantReach(request.error);
});

test("17.C2: a title that couldn't load says the sentence with one full stop", () => {
  assert.equal(failedLine('Could not load this title', CANT_REACH_SERVER), "Could not load this title: Can't reach the server.");
  assert.equal(failedLine('Could not load this title', 'chino-api 404'), 'Could not load this title: chino-api 404.');
  assert.equal(failedLine('Could not load this title', null), 'Could not load this title.');
});

test("17.C2: a search with no answer gives up after 30 seconds with “Can't reach the server.”", async (t) => {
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
  timers.tick(HEADERS_LIMIT_MS);
  await settle();
  assert.equal(search.state, 'rejected');
  assertCantReach(search.error);
});

test('17.C2: deleting the account with no answer gives up after 30 seconds, a failure that keeps the account', async (t) => {
  const timers = fakeTimers(t);
  const answer = watch(deleteAccount({ url: `${API}/v1/me`, token: 't', fetch: silentServer().fetch }));
  timers.tick(HEADERS_LIMIT_MS - 1);
  await settle();
  assert.equal(answer.state, 'pending');
  timers.tick(1);
  await settle();
  assert.equal(answer.value?.kind, 'failed');
});

test("17.C2: an addon's action with no answer gives up after 30 seconds and fails", async (t) => {
  const timers = fakeTimers(t);
  const sent = watch(
    sendSlotAction({ href: 'https://media.example.org/api/portal/apps/example/x', token: 't', fetch: silentServer().fetch }),
  );
  timers.tick(HEADERS_LIMIT_MS);
  await settle();
  assert.equal(sent.value, 'failed');
});

test("a renewal's request has a longer limit of its own: no answer by then, no new token", async (t) => {
  const timers = fakeTimers(t);
  const service = silentServer();
  t.mock.method(globalThis, 'fetch', service.fetch);
  const renewal = watch(refreshTokens({ tokenEndpoint: SERVER_CONFIG.tokenEndpoint, clientId: 'chino' }, 'refresh-1'));
  await settle();
  timers.tick(3 * 60_000 - 1);
  await settle();
  assert.equal(renewal.state, 'pending');
  timers.tick(1);
  await settle();
  assert.equal(renewal.state, 'resolved');
  assert.equal(renewal.value, null);
  assert.equal(service.signals[0].aborted, true);
});

test("a renewal whose answer stops coming is given up at its own limit, not after a request's 20 seconds", async (t) => {
  const timers = fakeTimers(t);
  const service = streamingServer();
  t.mock.method(globalThis, 'fetch', service.fetch);
  const renewal = watch(refreshTokens({ tokenEndpoint: SERVER_CONFIG.tokenEndpoint, clientId: 'chino' }, 'refresh-1'));
  await settle(2);
  service.send('{"access_token":');
  await settle();
  timers.tick(3 * 60_000 - 1);
  await settle(2);
  assert.equal(renewal.state, 'pending');
  timers.tick(1);
  await settle(2);
  assert.equal(renewal.state, 'resolved');
  assert.equal(renewal.value, null);
  assert.equal(service.signals[0].aborted, true);
});

test("17.C2: the sign-in's code with no answer gives up after 30 seconds with “Can't reach the server.”", async (t) => {
  const timers = fakeTimers(t);
  const service = silentServer();
  t.mock.method(globalThis, 'fetch', service.fetch);
  const started = watch(startDeviceFlow(SERVER_CONFIG));
  // The PKCE challenge is hashed off the main thread first: wait for the
  // request by the real clock (performance.now is not faked), up to 5 s.
  for (const end = performance.now() + 5_000; service.signals.length === 0 && performance.now() < end; ) {
    await settle();
  }
  assert.equal(service.signals.length, 1, 'the code was asked for');
  timers.tick(HEADERS_LIMIT_MS);
  await settle();
  assert.equal(started.state, 'rejected');
  assertCantReach(started.error);
});

test('17.C2: a poll with no answer gives up 30 seconds after it went out; its interval stays', async (t) => {
  const timers = fakeTimers(t);
  const polls: AbortSignal[] = [];
  t.mock.method(globalThis, 'fetch', (url: string, init: RequestInit) => {
    if (url === SERVER_CONFIG.deviceAuthEndpoint) {
      return Promise.resolve(
        Response.json({
          device_code: 'device-1',
          user_code: 'ABCD-EFGH',
          verification_uri: 'https://sign-in.example.org/device',
          expires_in: 600,
          interval: 5,
        }),
      );
    }
    // The token endpoint takes each poll and never answers.
    polls.push(init.signal!);
    return new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(aborted()));
    });
  });
  const handle = await startDeviceFlow(SERVER_CONFIG);
  assert.equal(handle.interval, 5);
  const poll = watch(handle.poll());
  timers.tick(4_999);
  await settle();
  assert.equal(polls.length, 0, 'nothing asked before the interval');
  timers.tick(1);
  await settle();
  assert.equal(polls.length, 1, 'asked after its interval');
  timers.tick(HEADERS_LIMIT_MS - 1);
  await settle();
  assert.equal(poll.state, 'pending');
  timers.tick(1);
  await settle();
  assertCantReach(poll.error);
});

test('17.C2: userinfo with no answer gives up after 30 seconds, with no name', async (t) => {
  const timers = fakeTimers(t);
  t.mock.method(globalThis, 'fetch', silentServer().fetch);
  const info = watch(fetchUserInfo(SERVER_CONFIG.userinfoEndpoint, 'access-1'));
  await settle();
  timers.tick(HEADERS_LIMIT_MS);
  await settle();
  assert.equal(info.state, 'resolved');
  assert.equal(info.value, null);
});

test('19.C17: a stop tells what waits on it once, at once where it is stopped already, and a throw among them stops none of the others', () => {
  const stop = new Stop();
  const told: string[] = [];
  stop.onStop(() => told.push('a'));
  stop.onStop(() => {
    throw new Error('abort broke');
  });
  stop.onStop(() => told.push('b'));
  assert.equal(stop.stopped, false);
  stop.stop();
  stop.stop();
  assert.equal(stop.stopped, true);
  assert.deepEqual(told, ['a', 'b']);
  stop.onStop(() => told.push('late'));
  assert.deepEqual(told, ['a', 'b', 'late']);
});
