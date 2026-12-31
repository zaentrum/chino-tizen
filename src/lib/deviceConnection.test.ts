// node --test (type stripping, Node >= 22.18): the connection a TV keeps to the
// server (spec/portal/people.md, A person's own devices). Over the wire,
// against the stand-in of tests/fixtures/deviceServer.ts: what it sends, a cut
// in the middle of an event and of a letter, ": replaced", an ask read late, a
// TV whose clock is wrong or set. And its pauses, against a fake fetch and
// fake timers. Excluded from the app's tsc program.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { CONNECT_PATH, comment, deviceServer, framed, type Connection, type DeviceServer } from '../../tests/fixtures/deviceServer.ts';
import {
  DeviceConnection,
  LONGEST_REFUSED_MS,
  REFUSED_MS,
  RETRY_MS,
  SILENCE_MS,
  STOOD_MS,
  type ConnectionDeps,
} from './deviceConnection.ts';
import type { Ask } from './deviceStream.ts';

const BODY = { device: { id: '0123456789abcdef0123456789abcdef', name: 'TV', kind: 'tv' }, client: 'chino-tizen', shown: true, can: ['play'] };
const bytes = (text: string) => new TextEncoder().encode(text);
const tick = () => new Promise<void>((done) => setImmediate(done));

async function until(what: () => boolean, message = 'did not happen', ms = 5000): Promise<void> {
  const end = performance.now() + ms;
  while (!what()) {
    if (performance.now() > end) assert.fail(message);
    await new Promise<void>((done) => setTimeout(done, 5));
  }
}
const quiet = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** What the app does around a connection, with a TV's clocks that a test moves:
 *  `off.wall` sets the TV's clock, `passed` is time going by. */
function app(url: string, over: Partial<ConnectionDeps> = {}) {
  const seen = {
    asks: [] as { ask: Ask; holds: () => boolean }[],
    replaced: 0,
    renewals: 0,
    token: 'token-a' as string | null,
    off: { wall: 0, passed: 0 },
  };
  const connection = new DeviceConnection({
    url,
    fetch: (u, i) => fetch(u, i),
    bearer: () => seen.token,
    renewBearer: async () => {
      seen.renewals++;
      seen.token = `token-renewed-${seen.renewals}`;
      return seen.token;
    },
    body: () => BODY,
    clocks: () => ({ wall: Date.now() + seen.off.wall + seen.off.passed, steady: performance.now() + seen.off.passed }),
    random: () => 0,
    ask: (ask, holds) => seen.asks.push({ ask, holds }),
    replaced: () => seen.replaced++,
    ...over,
  });
  return { connection, seen };
}

/** A stand-in and an app that has connected to it, both gone when the test
 *  ends. */
async function wired(t: TestContext, set: (server: DeviceServer) => void = () => undefined) {
  const server = deviceServer();
  set(server);
  const base = await server.listen();
  const tv = app(base + CONNECT_PATH);
  t.after(async () => {
    tv.connection.stop();
    await server.close();
  });
  tv.connection.start();
  /** The nth connection (from 0), once it is there. */
  const nth = async (n: number): Promise<Connection> => {
    await until(() => server.connections.length > n, `no connection number ${n + 1}`);
    return server.connections[n];
  };
  return { server, nth, ...tv };
}

/** Sends an ask and waits for the app to have it: the stream was read to
 *  here. */
async function asked(c: Connection, seen: ReturnType<typeof app>['seen'], fields = {}): Promise<Ask> {
  const before = seen.asks.length;
  const id = c.ask({ do: 'pause', ...fields });
  await until(() => seen.asks.length > before && seen.asks[seen.asks.length - 1].ask.id === id, `ask ${id} not read`);
  return seen.asks[seen.asks.length - 1].ask;
}

test('it connects with its bearer and what it can, and hands on what is asked', async (t) => {
  const { nth, seen } = await wired(t);
  const c = await nth(0);
  assert.equal(c.authorization, 'Bearer token-a');
  assert.deepEqual(c.body, BODY);

  const ask = await asked(c, seen, { do: 'seek', positionSec: 90 });
  assert.equal(ask.from, "Alex's phone");
  assert.equal(ask.positionSec, 90);
  assert.equal(seen.asks[0].holds(), true);
  // The list of the others and the catalog's news are read and left.
  c.event('device', { ref: 'd_other' });
  c.event('gone', { ref: 'd_other' });
  c.event('catalog', { kind: 'item' });
  c.comment('hb');
  await asked(c, seen);
  assert.equal(seen.asks.length, 2);
});

test('cut in the middle of an event: none of it is taken, and the next connection is whole', async (t) => {
  const { server, nth, seen } = await wired(t);
  const first = await nth(0);
  await asked(first, seen);
  first.write('event: ask\ndata: {"id":"half","from":"Alex\'s phone","until":' + (server.now() + 3000) + ',"do":"pla');
  await quiet(30);
  const cutAt = performance.now();
  first.cut();
  const second = await nth(1);
  const waited = performance.now() - cutAt;
  assert.ok(waited >= RETRY_MS[0] - 50 && waited < RETRY_MS[0] + 700, `came back after ${waited} ms`);
  await asked(second, seen);
  assert.deepEqual(
    seen.asks.map((a) => a.ask.id),
    ['ask-1', 'ask-2'],
  );
});

test('cut in the middle of a letter of several bytes', async (t) => {
  const { server, nth, seen } = await wired(t);
  const first = await nth(0);
  await asked(first, seen);
  const event = () => bytes(framed('ask', { id: 'letters', from: 'Zoë’s phone', until: server.now() + 3000, do: 'pause' }));
  // Inside "ë", which is two bytes: the rest comes, and it is that letter.
  let whole = event();
  const inside = whole.indexOf(0xc3) + 1;
  first.write(whole.slice(0, inside));
  await quiet(30);
  first.write(whole.slice(inside));
  await until(() => seen.asks.length === 2);
  assert.equal(seen.asks[1].ask.from, 'Zoë’s phone');
  // Inside "’", three bytes, and cut there: nothing of it is kept for what
  // comes after.
  whole = event();
  first.write(whole.slice(0, whole.indexOf(0xe2) + 2));
  await quiet(30);
  first.cut();
  const second = await nth(1);
  const next = await asked(second, seen, { from: 'Kim’s phone' });
  assert.equal(next.from, 'Kim’s phone');
  assert.equal(seen.asks.length, 3);
});

test('after ": replaced" it does not connect again', async (t) => {
  const { server, nth, seen, connection } = await wired(t);
  const first = await nth(0);
  await asked(first, seen);
  first.comment('replaced');
  await until(() => seen.replaced === 1);
  // Its own end of the stream is let go.
  await until(() => first.closed, 'the replaced stream stayed open');
  first.end();
  await quiet(RETRY_MS[0] + 400);
  assert.equal(server.connections.length, 1);
  // A new bearer or the network does not open it either; a new start does.
  connection.renew();
  await quiet(200);
  assert.equal(server.connections.length, 1);
  connection.start();
  await nth(1);
});

/** Without AbortController, as the TVs of 2018 and 2019 are. */
for (const engine of ['with AbortController', 'without AbortController']) {
  test(`stopped, its stream is let go (${engine})`, async (t) => {
    if (engine === 'without AbortController') {
      const real = globalThis.AbortController;
      const reach = globalThis as { AbortController?: unknown };
      const server = deviceServer();
      const base = await server.listen();
      reach.AbortController = undefined;
      t.after(async () => {
        reach.AbortController = real;
        await server.close();
      });
      const tv = app(base + CONNECT_PATH, {
        // What the engine's fetch is handed: no signal at all.
        fetch: (u, i) => {
          assert.equal('signal' in i, false);
          reach.AbortController = real;
          const sent = fetch(u, i);
          reach.AbortController = undefined;
          return sent;
        },
      });
      tv.connection.start();
      await until(() => server.connections.length === 1);
      await asked(server.connections[0], tv.seen);
      tv.connection.stop();
      await until(() => server.connections[0].closed, 'the stream stayed open');
      return;
    }
    const { nth, seen, connection } = await wired(t);
    const c = await nth(0);
    await asked(c, seen);
    connection.stop();
    await until(() => c.closed, 'the stream stayed open');
  });
}

/** A stand-in and an app on an engine without AbortController: what its fetch
 *  is handed carries no signal, so nothing ends a request that has no answer. */
async function unabortable(t: TestContext, set: (server: DeviceServer) => void) {
  const real = globalThis.AbortController;
  const reach = globalThis as { AbortController?: unknown };
  const server = deviceServer();
  set(server);
  const base = await server.listen();
  reach.AbortController = undefined;
  const connections: DeviceConnection[] = [];
  t.after(async () => {
    reach.AbortController = real;
    connections.forEach((c) => c.stop());
    await server.close();
  });
  const another = () => {
    const tv = app(base + CONNECT_PATH, {
      // Node's own fetch needs the class.
      fetch: (u, i) => {
        assert.equal('signal' in i, false);
        reach.AbortController = real;
        const sent = fetch(u, i);
        reach.AbortController = undefined;
        return sent;
      },
    });
    connections.push(tv.connection);
    tv.connection.start();
    return tv;
  };
  return { server, another };
}

const soon = () => new Promise((done) => setTimeout(done, 150));

test('without AbortController, a request without an answer: no further one until it ends or answers', async (t) => {
  const { server, another } = await unabortable(t, (s) => (s.mute = true));
  const tv = another();
  await until(() => server.connections.length === 1);
  for (let i = 0; i < 5; i++) tv.connection.renew();
  tv.connection.stop();
  tv.connection.start();
  // Another account's, on the same server.
  another().connection.renew();
  await soon();
  assert.equal(server.connections.length, 1);
  // It answers: its body is let go, and the next try follows.
  server.mute = false;
  server.connections[0].answer();
  await until(() => server.connections[0].closed, 'the late stream stayed open');
  await until(() => server.connections.length >= 2, 'no try followed');
});

test('without AbortController, a request that ends without an answer: the next try follows', async (t) => {
  const { server, another } = await unabortable(t, (s) => (s.mute = true));
  const tv = another();
  await until(() => server.connections.length === 1);
  tv.connection.renew();
  server.mute = false;
  server.connections[0].cut();
  await until(() => server.connections.length === 2, 'no try followed');
  await asked(server.connections[1], tv.seen);
});

test('stopped, an ask that was handed on holds no longer', async (t) => {
  const { nth, seen, connection } = await wired(t);
  await asked(await nth(0), seen);
  const { holds } = seen.asks[0];
  assert.equal(holds(), true);
  connection.stop();
  assert.equal(holds(), false);
});

test('a hello lets a later 401 have a new bearer again', async (t) => {
  const { last, flush, pass, seen } = timed(t);
  last().answer(401);
  await flush();
  assert.equal(seen.renewals, 1);
  const stream = last().stream();
  stream.say(HELLO);
  await flush();
  stream.close();
  await flush();
  await pass(1_000);
  last().answer(401);
  await flush();
  assert.equal(seen.renewals, 2);
});

test('a 401: a new bearer and one more try at once', async (t) => {
  const { server, seen } = await wired(t, (s) => s.refusals.push({ status: 401, body: { error: 'invalid_token' } }));
  await until(() => server.connections.length === 2, 'no second try', 700);
  assert.equal(server.connections[1].authorization, 'Bearer token-renewed-1');
  assert.equal(seen.renewals, 1);
  await asked(server.connections[1], seen);
});

test('refused over the wire, 403, 404 and 429: each waited out as Retry-After says, then the stream', async (t) => {
  const started = performance.now();
  const { server, nth, seen } = await wired(t, (s) =>
    s.refusals.push(
      { status: 403, headers: { 'Retry-After': '1' } },
      { status: 404, headers: { 'Retry-After': '1' }, body: { error: 'devices_off' } },
      { status: 429, headers: { 'Retry-After': '1' }, body: { error: 'too_many_devices' } },
    ),
  );
  const fourth = await nth(3);
  assert.ok(performance.now() - started >= 2_900, 'did not wait');
  assert.equal(server.connections.length, 4);
  assert.equal(seen.renewals, 0);
  await asked(fourth, seen);
});

test('an ask past its until, without one, or before hello is not handed on', async (t) => {
  const { server, nth, seen } = await wired(t, (s) => (s.greets = false));
  const c = await nth(0);
  // Before hello nothing says how the clocks stand.
  c.ask({ do: 'play' });
  c.hello();
  c.ask({ do: 'play', until: server.now() - 1 });
  c.ask({ do: 'play', until: null });
  const taken = await asked(c, seen, { do: 'stop' });
  assert.deepEqual([seen.asks.length, taken.do], [1, 'stop']);
});

test('a hello without arrived: no ask holds', async (t) => {
  const { nth, seen } = await wired(t, (s) => (s.greets = false));
  const c = await nth(0);
  c.hello({ arrived: undefined });
  c.ask({ do: 'play' });
  c.comment('replaced');
  await until(() => seen.replaced === 1);
  assert.equal(seen.asks.length, 0);
});

test('an ask read 30 seconds late, alone', async (t) => {
  const { nth, seen } = await wired(t);
  const c = await nth(0);
  await asked(c, seen);
  // The TV was held still: 30 seconds go by before it reads what was sent in
  // the first of them. Both clocks went on.
  const sentIn = Date.now();
  seen.off.passed = 30_000;
  c.ask({ do: 'play', until: sentIn + 3000 });
  c.comment('hb');
  // One sent now is read all the same, and holds.
  const fresh = await asked(c, seen, { do: 'stop', until: Date.now() + 30_000 + 3000 });
  assert.equal(fresh.do, 'stop');
  assert.equal(seen.asks.length, 2);
});

test('an ask read 30 seconds late, behind hello in one piece', async (t) => {
  const { server, nth, seen } = await wired(t, (s) => (s.greets = false));
  const c = await nth(0);
  seen.off.passed = 30_000;
  c.write(
    framed('hello', { arrived: c.arrived, ref: 'd_thisTV', devices: [] }) +
      framed('ask', { id: 'old', from: null, until: c.arrived + 3000, do: 'play' }),
  );
  const fresh = await asked(c, seen, { do: 'stop', until: server.now() + 30_000 + 3000 });
  assert.equal(fresh.do, 'stop');
  assert.equal(seen.asks.length, 1);
});

for (const [name, wrong] of [
  ['an hour ahead', 3_600_000],
  ['an hour behind', -3_600_000],
] as const) {
  test(`the TV's clock ${name}: asks hold as long as they should`, async (t) => {
    const server = deviceServer();
    const base = await server.listen();
    const tv = app(base + CONNECT_PATH);
    tv.seen.off.wall = wrong;
    t.after(async () => {
      tv.connection.stop();
      await server.close();
    });
    tv.connection.start();
    await until(() => server.connections.length === 1);
    const c = server.connections[0];
    await asked(c, tv.seen);
    const { holds } = tv.seen.asks[0];
    assert.equal(holds(), true);
    // Three seconds later it holds no more, though nothing was set.
    tv.seen.off.passed = 3_200;
    assert.equal(holds(), false);
    c.ask({ do: 'play', until: c.arrived + 3000 });
    c.comment('replaced');
    await until(() => tv.seen.replaced === 1);
    assert.equal(tv.seen.asks.length, 1);
  });
}

for (const [name, set] of [
  ['on by an hour', 3_600_000],
  ['back by an hour', -3_600_000],
] as const) {
  test(`the clock set ${name} meanwhile: the ask is left and the connection opened anew`, async (t) => {
    const { server, nth, seen } = await wired(t);
    const first = await nth(0);
    await asked(first, seen);
    const before = seen.asks[0].holds;
    seen.off.wall = set;
    // An ask read but not yet done holds no more either.
    assert.equal(before(), false);
    // Set back, what was sent long ago would seem to hold for an hour.
    first.ask({ do: 'play' });
    const second = await nth(1);
    await until(() => first.closed, 'the old stream stayed open');
    assert.equal(seen.asks.length, 1);
    server.ahead = 0;
    await asked(second, seen);
    assert.equal(seen.asks[1].holds(), true);
  });
}

// ---- its pauses, with the clock in hand ---------------------------------------

/** One try to connect, answered by the test. */
interface Try {
  at: number;
  authorization: string;
  answer(status: number, headers?: Record<string, string>, body?: string): void;
  fail(): void;
  /** The stream, answered and open. */
  stream(): { say(text: string): void; close(): void; cancelled(): boolean };
}

/** A connection over a fake fetch, on a clock the test moves. */
function timed(t: TestContext, over: Partial<ConnectionDeps> = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  const tries: Try[] = [];
  const seen = { renewals: 0, token: 'token-a', asks: [] as Ask[] };
  const connection = new DeviceConnection({
    url: 'https://media.example.org/api/v1/me/devices/connect',
    fetch: (_url, init) =>
      new Promise<Response>((resolve, reject) => {
        tries.push({
          at: now,
          authorization: (init.headers as Record<string, string>).Authorization,
          answer: (status, headers = {}, body = '') => resolve(new Response(body, { status, headers })),
          fail: () => reject(new TypeError('Failed to fetch')),
          stream() {
            let cancelled = false;
            let out!: ReadableStreamDefaultController<Uint8Array>;
            const stream = new ReadableStream<Uint8Array>({
              start: (controller) => {
                out = controller;
              },
              cancel: () => {
                cancelled = true;
              },
            });
            resolve(new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream' } }));
            return {
              say: (text) => out.enqueue(bytes(text)),
              close: () => out.close(),
              cancelled: () => cancelled,
            };
          },
        });
      }),
    bearer: () => seen.token,
    renewBearer: async () => (seen.token = `token-renewed-${++seen.renewals}`),
    body: () => BODY,
    clocks: () => ({ wall: now, steady: now }),
    random: () => 0,
    ask: (ask) => seen.asks.push(ask),
    replaced: () => undefined,
    ...over,
  });
  const flush = async () => {
    for (let i = 0; i < 20; i++) await tick();
  };
  /** Time goes by, in steps, so that what a timer starts runs. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; ) {
      const step = Math.min(left, 500);
      now += step;
      left -= step;
      t.mock.timers.tick(step);
      await flush();
    }
  };
  /** How long until the next try, from now. */
  const next = async (most = LONGEST_REFUSED_MS + 60_000): Promise<number> => {
    const from = now;
    const had = tries.length;
    await flush();
    while (tries.length === had && now - from <= most) await pass(500);
    return tries[tries.length - 1].at - from;
  };
  t.after(() => connection.stop());
  connection.start();
  return { connection, tries, seen, pass, next, flush, last: () => tries[tries.length - 1] };
}

const HELLO = framed('hello', { arrived: 0, ref: 'd_thisTV', devices: [] });

test('cut or unanswered: after 1, 2, 4 and then every 8 seconds', async (t) => {
  const { next, last, tries } = timed(t);
  const waits: number[] = [];
  for (let i = 0; i < 6; i++) {
    last().fail();
    waits.push(await next());
  }
  assert.deepEqual(waits, [1000, 2000, 4000, 8000, 8000, 8000]);
  assert.equal(tries.length, 7);
});

test('a little different for each app: up to a quarter more, never less', async (t) => {
  const { next, last } = timed(t, { random: () => 0.999 });
  const waits: number[] = [];
  for (let i = 0; i < 4; i++) {
    last().fail();
    waits.push(await next());
  }
  // The clock here goes in steps of half a second.
  assert.deepEqual(waits, [1500, 2500, 5000, 10000]);
});

test('the pauses start at 1 second again only after a connection stood a minute', async (t) => {
  const { next, last, pass, flush } = timed(t);
  const stood = async (ms: number) => {
    const s = last().stream();
    await flush();
    s.say(HELLO);
    // Read before the clock goes on: the minute counts from here.
    await flush();
    for (let left = ms; left > 0; left -= 20_000) {
      await pass(Math.min(20_000, left));
      s.say(comment('hb'));
      await flush();
    }
    s.close();
    return next();
  };
  // Greeted and closed at once, again and again: the pauses grow.
  assert.equal(await stood(500), 1000);
  assert.equal(await stood(500), 2000);
  assert.equal(await stood(STOOD_MS - 500), 4000);
  assert.equal(await stood(STOOD_MS), 1000);
});

test('refused: what Retry-After says, at most five minutes, else a minute', async (t) => {
  const { next, last } = timed(t);
  const after = async (status: number, header?: string, body?: string) => {
    last().answer(status, header === undefined ? {} : { 'Retry-After': header }, body);
    return next();
  };
  assert.equal(await after(403), REFUSED_MS);
  assert.equal(await after(404, undefined, '{"error":"devices_off"}'), REFUSED_MS);
  assert.equal(await after(429, undefined, '{"error":"too_many_devices"}'), REFUSED_MS);
  assert.equal(await after(502), REFUSED_MS);
  assert.equal(await after(503, '7', '{"error":"devices_not_now"}'), 7000);
  assert.equal(await after(503, '1'), 1000);
  assert.equal(await after(503, '0'), REFUSED_MS);
  assert.equal(await after(503, 'Wed, 21 Oct 2026 07:28:00 GMT'), REFUSED_MS);
  assert.equal(await after(503, '3600'), LONGEST_REFUSED_MS);
  // An answer of 200 that is not the stream: a sign-in page in the way.
  assert.equal(await after(200, undefined, '<html>'), REFUSED_MS);
});

test("a refusal's wait has no spread, and nothing cuts it short", async (t) => {
  const { connection, last, next, pass, flush, tries } = timed(t, { random: () => 0.999 });
  last().answer(429, { 'Retry-After': '300' });
  await flush();
  await pass(1000);
  connection.renew();
  connection.start();
  await pass(1000);
  assert.equal(tries.length, 1);
  assert.equal((await next()) + 2000, LONGEST_REFUSED_MS);
});

test("a cut's pause is cut short by the network or a new bearer", async (t) => {
  const { connection, last, flush, tries, next } = timed(t);
  last().fail();
  await next();
  last().fail();
  await flush();
  connection.renew();
  await flush();
  assert.equal(tries.length, 3);
  // And they begin anew.
  last().fail();
  assert.equal(await next(), 1000);
});

test('401 twice: one new bearer, one try at once, then the minute', async (t) => {
  const { last, next, seen, tries, flush } = timed(t);
  last().answer(401);
  await flush();
  assert.equal(tries.length, 2);
  assert.equal(tries[1].at, 0);
  assert.equal(last().authorization, 'Bearer token-renewed-1');
  last().answer(401);
  assert.equal(await next(), REFUSED_MS);
  assert.equal(seen.renewals, 1);
});

test('401 account_deleted: no more', async (t) => {
  const { last, pass, tries, seen } = timed(t);
  last().answer(401, {}, '{"error":"account_deleted"}');
  await pass(LONGEST_REFUSED_MS + 60_000);
  assert.equal(tries.length, 1);
  assert.equal(seen.renewals, 0);
});

test('45 seconds without a word: given up and opened anew', async (t) => {
  const { last, pass, flush, tries } = timed(t);
  const s = last().stream();
  await flush();
  s.say(HELLO);
  // The server's comments every 20 seconds keep it.
  for (let i = 0; i < 6; i++) {
    await pass(20_000);
    s.say(comment('hb'));
    await flush();
  }
  assert.equal(tries.length, 1);
  await pass(SILENCE_MS - 500);
  assert.equal(s.cancelled(), false);
  await pass(500);
  assert.equal(s.cancelled(), true);
  await pass(1000);
  assert.equal(tries.length, 2);
});

test('45 seconds without an answer: the same', async (t) => {
  const { pass, tries, flush } = timed(t);
  await pass(SILENCE_MS + 1000);
  await flush();
  assert.equal(tries.length, 2);
  // What the first gets later is let go unread.
  const late = tries[0].stream();
  await flush();
  assert.equal(late.cancelled(), true);
  assert.equal(tries.length, 2);
});

test("a stream that breaks leaves no rejection unheard, its reader's `closed` among them", async (t) => {
  // Chromium 56 rejects `closed` as well as the pending read, and counts one
  // that nothing listens to as an error of the page. Node's streams don't, so
  // a reader of that kind stands in; this runner fails a test on such a one.
  let snap: (() => void) | null = null;
  let opened = 0;
  const reader = () => {
    let failRead!: (e: Error) => void;
    let failClosed!: (e: Error) => void;
    const closed = new Promise<never>((_, reject) => (failClosed = reject));
    const read = new Promise<never>((_, reject) => (failRead = reject));
    snap = () => {
      failRead(new TypeError('network error'));
      failClosed(new TypeError('network error'));
    };
    return { closed, read: () => read, cancel: async () => undefined };
  };
  const { pass, flush } = timed(t, {
    fetch: async () => {
      opened++;
      const headers = new Headers({ 'Content-Type': 'text/event-stream' });
      return { ok: true, status: 200, headers, body: { getReader: reader } } as unknown as Response;
    },
  });
  await flush();
  snap!();
  await flush();
  await pass(1_000);
  assert.equal(opened, 2);
});

test('stopped, or opened anew: what an earlier connection says is not heard', async (t) => {
  const { connection, last, flush, seen, tries, pass } = timed(t);
  const s = last().stream();
  await flush();
  s.say(HELLO);
  await flush();
  connection.renew();
  await flush();
  assert.equal(s.cancelled(), true);
  assert.equal(tries.length, 2);
  connection.stop();
  await pass(SILENCE_MS * 2);
  assert.equal(tries.length, 2);
  assert.equal(seen.asks.length, 0);
});

test('without a bearer nothing is sent', async (t) => {
  const { tries, pass } = timed(t, { bearer: () => null });
  await pass(20_000);
  assert.equal(tries.length, 0);
});
