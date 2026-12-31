// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
//
// The play session of spec/portal/people.md (A play session), against a
// stand-in of chino-api's three routes, on a clock moved by hand.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import {
  BEAT_LIMIT_MS,
  CHANGE_GAP_MS,
  CLOSE_LIMIT_MS,
  HANDOVER_MS,
  OPEN_LIMIT_MS,
  PlaySession,
  REBUILD_GAP_MS,
  askAgain,
  closeWithAccount,
  handover,
  refusalCode,
  retryAfterMs,
  withoutPasses,
  type Handover,
  type PlayKind,
  type PlayReport,
  type PlaySessionState,
} from './playSession.ts';
import { listFailedSentence } from './addonPages.ts';
import { playPass } from './playPass.ts';
import { RequestNotAcceptedError } from './requests.ts';

const BASE = 'https://media.example/api';
const SESSIONS = `${BASE}/v1/play/sessions`;

interface Asked {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
  authorization: string | undefined;
  keepalive: boolean;
}

interface Answer {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** chino-api's session routes: opens s1, s2, …, beats and ends answer 204.
 *  `answer` overrides; 'silence' never answers, 'down' is no server. */
function server() {
  const asked: Asked[] = [];
  let opened = 0;
  const it = {
    asked,
    answer: null as null | ((a: Asked) => Answer | 'silence' | 'down' | Promise<Answer> | undefined),
    fetch: async (url: string, init: RequestInit): Promise<Response> => {
      const a: Asked = {
        method: init.method ?? 'GET',
        path: url,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
        authorization: (init.headers as Record<string, string>)?.Authorization,
        keepalive: init.keepalive === true,
      };
      asked.push(a);
      let answer = it.answer?.(a);
      if (answer === 'silence') return new Promise<never>(() => {});
      if (answer === 'down') throw new TypeError('Failed to fetch');
      if (!answer) {
        if (url === SESSIONS) {
          opened += 1;
          answer = { status: 201, body: { id: `s${opened}`, stream: `pass${opened}`, beatSeconds: 30, expiresAt: 'x' } };
        } else {
          answer = { status: 204 };
        }
      }
      const r = await answer;
      return new Response(r.status === 204 ? null : JSON.stringify(r.body ?? {}), { status: r.status, headers: r.headers });
    },
    paths: () => asked.map((a) => `${a.method} ${a.path.slice(SESSIONS.length) || '/'}`),
    beats: () => asked.filter((a) => a.path.endsWith('/beat')),
    openings: () => asked.filter((a) => a.path === SESSIONS),
  };
  return it;
}

type Server = ReturnType<typeof server>;

const DEVICE = { id: '0123456789abcdef0123456789abcdef', name: 'Living room', kind: 'tv' };

function player(
  srv: Server,
  o: { kind?: PlayKind; account?: string; handover?: Handover; renews?: boolean | 'unanswered' | 'unaccepted'; keepers?: Set<string> } = {},
) {
  const at = {
    bearer: 'bearer-1',
    renewals: 0,
    report: { state: 'playing', positionSec: 12, height: 1080 } as PlayReport,
    states: [] as PlaySessionState[],
    renewed: [] as (string | null)[],
  };
  const p = new PlaySession({
    kind: o.kind ?? 'play',
    fetch: srv.fetch,
    base: BASE,
    account: o.account ?? 'anna',
    bearer: () => at.bearer,
    renewSignIn: async () => {
      at.renewals += 1;
      if (o.renews === false) return false;
      // The sign-in service gave no answer: the store's renewal rejects.
      if (o.renews === 'unanswered') throw new Error('no answer');
      // It didn't accept the request: the store's renewal says so.
      if (o.renews === 'unaccepted') throw new RequestNotAcceptedError();
      at.bearer = `bearer-${at.renewals + 1}`;
      return true;
    },
    device: () => DEVICE,
    client: 'chino-tizen',
    handover: o.handover ?? handover(),
    keepers: o.keepers ?? new Set(),
  });
  p.report = () => at.report;
  p.onRenew = (next) => at.renewed.push(next);
  p.subscribe((s) => at.states.push(s));
  return { p, at };
}

/** What the answers on their way set in motion. */
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
};

function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  return async (ms: number) => {
    await settle();
    t.mock.timers.tick(ms);
    await settle();
  };
}

const ended = (by: string, name?: string): Answer => ({ status: 410, body: { error: 'session_ended', by, ...(name ? { name } : {}) } });
const isBeat = (a: Asked) => a.path.endsWith('/beat');

test('a player opens its session before it plays: the title, the TV and the app, the bearer in the header alone', async (t) => {
  clock(t);
  const srv = server();
  const { p } = player(srv);
  assert.deepEqual(p.state, { kind: 'opening' });
  await p.start({ itemId: 'title-1' });
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass1' });
  assert.equal(p.pass(), 'pass1');
  assert.deepEqual(srv.paths(), ['POST /']);
  assert.equal(srv.asked[0].path, 'https://media.example/api/v1/play/sessions');
  assert.equal(srv.asked[0].authorization, 'Bearer bearer-1');
  assert.deepEqual(srv.asked[0].body, { kind: 'play', itemId: 'title-1', extraId: null, device: DEVICE, client: 'chino-tizen' });
  p.close();
});

test('a beat every 30 s, playing or paused; another title is named at once, and only once', async (t) => {
  const pass = clock(t);
  const srv = server();
  const { p, at } = player(srv, { kind: 'zap' });
  await p.start({ itemId: 'title-1' });
  await pass(29_999);
  assert.equal(srv.beats().length, 0);
  await pass(1);
  assert.equal(srv.beats()[0].path, `${SESSIONS}/s1/beat`);
  assert.deepEqual(srv.beats()[0].body, { state: 'playing', positionSec: 12, height: 1080 });
  at.report = { state: 'paused' };
  await pass(30_000);
  assert.deepEqual(srv.beats()[1].body, { state: 'paused' });
  p.setTitle({ itemId: 'title-2', extraId: 'extra-9' });
  await settle();
  assert.deepEqual(srv.beats()[2].body, { state: 'paused', itemId: 'title-2', extraId: 'extra-9' });
  await pass(30_000);
  assert.deepEqual(srv.beats()[3].body, { state: 'paused' });
  assert.equal(srv.openings().length, 1);
  p.close();
});

test('a title named while a beat is on its way goes in the next one, at once', async (t) => {
  const pass = clock(t);
  const srv = server();
  let answer: (a: Answer) => void = () => {};
  let held = true;
  srv.answer = (a) => (isBeat(a) && held ? new Promise<Answer>((r) => (answer = r)) : undefined);
  const { p } = player(srv, { kind: 'zap' });
  await p.start({ itemId: 'title-1' });
  await pass(30_000);
  p.setTitle({ itemId: 'title-2' });
  await settle();
  held = false;
  answer({ status: 204 });
  await pass(1);
  assert.equal(srv.beats().length, 2);
  assert.equal(srv.beats()[1].body?.itemId, 'title-2');
  p.close();
});

test('a beat that is overdue goes on tick: a timer the TV held back does not lose the session', async (t) => {
  // Only the date moves: the beat's timer never fires.
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const srv = server();
  const { p } = player(srv);
  t.after(() => p.close());
  await p.start({ itemId: 'title-1' });
  t.mock.timers.tick(29_000);
  p.tick();
  await settle();
  assert.equal(srv.beats().length, 0);
  t.mock.timers.tick(1_000);
  p.tick();
  p.tick();
  await settle();
  assert.equal(srv.beats().length, 1);
});

for (const [name, answer] of [
  ['no server', 'down'],
  ['a failing server', { status: 500 }],
  ['a server with no database for sessions', { status: 503 }],
  ['a request the server does not allow', { status: 403 }],
  ['a server from before the sessions (404 without a code)', { status: 404, body: { error: 'not_found' } }],
] as const) {
  test(`${name}: the player plays without a session, and nothing more is asked`, async (t) => {
    const pass = clock(t);
    const srv = server();
    srv.answer = () => answer;
    const { p } = player(srv);
    await p.start({ itemId: 'title-1' });
    assert.deepEqual(p.state, { kind: 'none' });
    assert.equal(p.pass(), null);
    assert.equal(p.holds(), false);
    await pass(600_000);
    p.release();
    p.returned();
    p.resume();
    p.close();
    assert.equal(srv.asked.length, 1);
  });
}

test('an opening with no answer is waited for 5 s; a session that opens after that is closed again', async (t) => {
  const pass = clock(t);
  const srv = server();
  let answer: (a: Answer) => void = () => {};
  srv.answer = (a) => (a.method === 'POST' ? new Promise<Answer>((r) => (answer = r)) : undefined);
  const { p } = player(srv);
  const started = p.start({ itemId: 'title-1' });
  await pass(OPEN_LIMIT_MS - 1);
  assert.deepEqual(p.state, { kind: 'opening' });
  await pass(1);
  await started;
  assert.deepEqual(p.state, { kind: 'none' });
  answer({ status: 201, body: { id: 'late', stream: 'late-pass', beatSeconds: 30 } });
  await settle();
  assert.deepEqual(srv.paths(), ['POST /', 'DELETE /late']);
  assert.equal(p.pass(), null);
  p.close();
});

test('an opening answered 503 is sent once more after its Retry-After; one answered 401, with a renewed sign-in', async (t) => {
  const pass = clock(t);
  const srv = server();
  let n = 0;
  srv.answer = () => (n++ === 0 ? { status: 503, headers: { 'Retry-After': '1' } } : undefined);
  const { p } = player(srv);
  const started = p.start({ itemId: 'title-1' });
  await pass(999);
  assert.equal(srv.asked.length, 1);
  await pass(1);
  await started;
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass1' });
  p.close();

  const strict = server();
  strict.answer = (a) => (a.authorization === 'Bearer bearer-1' ? { status: 401 } : undefined);
  const renewed = player(strict);
  await renewed.p.start({ itemId: 'title-1' });
  assert.equal(renewed.at.renewals, 1);
  assert.equal(renewed.p.state.kind, 'open');
  renewed.p.close();
});

test('the two clear refusals: too many streams, with them listed; a title that is not there', async (t) => {
  clock(t);
  const srv = server();
  const sessions = [{ id: 'other', device: { name: 'Kitchen', kind: 'tablet' }, title: 'A title', state: 'playing', startedAt: 'x' }];
  srv.answer = () => ({ status: 409, body: { error: 'too_many_streams', maxStreams: 1, sessions } });
  const busy = player(srv);
  await busy.p.start({ itemId: 'title-1' });
  assert.deepEqual(busy.p.state, { kind: 'busy', maxStreams: 1, sessions });
  busy.p.close();
  srv.answer = () => ({ status: 404, body: { error: 'title_not_found' } });
  const gone = player(srv);
  await gone.p.start({ itemId: 'title-1' });
  assert.deepEqual(gone.p.state, { kind: 'missing' });
  // Zap goes on to the next card: that one is asked for.
  srv.answer = null;
  gone.p.setTitle({ itemId: 'title-2' });
  await settle();
  assert.deepEqual(gone.p.state, { kind: 'open', pass: 'pass1' });
  assert.equal(srv.asked[srv.asked.length - 1].body?.itemId, 'title-2');
  gone.p.close();
});

test("stopping one of the listed streams ends it and opens this player's session; a stop that fails leaves the dialog", async (t) => {
  clock(t);
  const srv = server();
  let full = true;
  srv.answer = (a) => {
    if (a.method === 'DELETE' && a.path.endsWith('/broken')) return { status: 500 };
    if (a.method === 'DELETE') {
      full = false;
      // Gone meanwhile is stopped all the same.
      return { status: 404 };
    }
    return full ? { status: 409, body: { error: 'too_many_streams', maxStreams: 1, sessions: [{ id: 'other' }] } } : undefined;
  };
  const { p } = player(srv);
  await p.start({ itemId: 'title-1' });
  assert.deepEqual(await p.stopStream('broken'), { ok: false, status: 500 });
  assert.equal(p.state.kind, 'busy');
  assert.deepEqual(await p.stopStream('other'), { ok: true });
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass1' });
  assert.deepEqual(srv.paths(), ['POST /', 'DELETE /broken', 'DELETE /other', 'POST /']);
  p.close();
});

for (const by of ['admin', 'self'] as const) {
  test(`410 by ${by}: the stream was stopped, and nothing starts it again`, async (t) => {
    const pass = clock(t);
    const srv = server();
    srv.answer = (a) => (isBeat(a) ? ended(by, by === 'admin' ? 'Alex Urban' : undefined) : undefined);
    const { p, at } = player(srv);
    await p.start({ itemId: 'title-1' });
    await pass(30_000);
    assert.deepEqual(p.state, { kind: 'stopped', by, name: by === 'admin' ? 'Alex Urban' : undefined });
    assert.equal(p.pass(), null);
    p.resume();
    assert.equal(await p.reopen(), 'ended');
    p.release();
    p.returned();
    p.resume();
    p.tick();
    p.setTitle({ itemId: 'title-2' });
    await p.gone();
    await pass(600_000);
    p.close();
    assert.deepEqual(srv.paths(), ['POST /', 'POST /s1/beat']);
    assert.deepEqual(at.renewed, []);
  });
}

test('410 timeout: another session is opened without a word, for the title that plays, and the new pass is told', async (t) => {
  const pass = clock(t);
  const srv = server();
  let ran = true;
  srv.answer = (a) => (isBeat(a) && ran ? ((ran = false), ended('timeout')) : undefined);
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  await pass(30_000);
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass2' });
  assert.deepEqual(at.renewed, ['pass2']);
  assert.deepEqual(at.states.map((s) => s.kind), ['open', 'open']);
  await pass(30_000);
  assert.equal(srv.asked[srv.asked.length - 1].path, `${SESSIONS}/s2/beat`);
  p.close();
});

test('a paused player whose session ran out takes no place back until it plays', async (t) => {
  const pass = clock(t);
  const srv = server();
  srv.answer = (a) => (a.path === `${SESSIONS}/s1/beat` ? ended('timeout') : undefined);
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  at.report = { state: 'paused' };
  await pass(30_000);
  assert.deepEqual(p.state, { kind: 'parked' });
  assert.equal(p.parked(), true);
  await pass(600_000);
  p.tick();
  assert.deepEqual(srv.paths(), ['POST /', 'POST /s1/beat']);
  assert.deepEqual(at.renewed, []);
  p.resume();
  await settle();
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass2' });
  assert.deepEqual(at.renewed, ['pass2']);
  p.close();
});

test('a session that runs out as soon as it opens, twice: without one, and asked again with growing pauses', async (t) => {
  const pass = clock(t);
  const srv = server();
  let runsOut = true;
  srv.answer = (a) => (isBeat(a) && runsOut ? ended('timeout') : undefined);
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  await p.gone();
  await pass(1_000);
  await p.gone();
  assert.deepEqual(p.state, { kind: 'none' });
  assert.deepEqual(at.renewed, ['pass2', null], 'plays on with the stream token');
  assert.equal(srv.openings().length, 2);
  runsOut = false;
  await pass(4_999);
  assert.equal(srv.openings().length, 2);
  await pass(1);
  assert.equal(srv.openings().length, 3);
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass3' });
  assert.deepEqual(at.renewed, ['pass2', null, 'pass3']);
  p.close();
});

test('a lost session is asked for again with growing pauses, up to a minute, and only while the player plays', async (t) => {
  const pass = clock(t);
  const srv = server();
  let down = false;
  srv.answer = (a) => {
    if (isBeat(a)) return down ? ended('timeout') : undefined;
    return down ? { status: 500 } : undefined;
  };
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  down = true;
  await pass(30_000);
  assert.deepEqual(p.state, { kind: 'none' });
  assert.deepEqual(at.renewed, [null]);
  // The reopening that found the server failing, then one after each pause.
  const openings = () => srv.openings().length;
  assert.equal(openings(), 2);
  for (const wait of [5_000, 10_000, 20_000, 40_000, 60_000, 60_000]) {
    const before = openings();
    await pass(wait - 1);
    assert.equal(openings(), before, `not before ${wait}`);
    await pass(1);
    assert.equal(openings(), before + 1, `after ${wait}`);
  }
  at.report = { state: 'paused' };
  const paused = openings();
  await pass(600_000);
  assert.equal(openings(), paused);
  down = false;
  at.report = { state: 'playing' };
  await pass(60_000);
  assert.equal(p.state.kind, 'open');
  assert.equal(at.renewed.length, 2);
  p.close();
});

const FULL: Answer = { status: 409, body: { error: 'too_many_streams', maxStreams: 1, sessions: [] } };

test('the limit is not applied to a title that plays: a background try that finds it reached changes nothing, and the tries go on', async (t) => {
  const pass = clock(t);
  const srv = server();
  let taken = false;
  srv.answer = (a) => {
    if (isBeat(a)) return taken ? ended('timeout') : undefined;
    return taken && a.method === 'POST' ? FULL : undefined;
  };
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  taken = true;
  await pass(30_000);
  assert.deepEqual(p.state, { kind: 'none' });
  assert.deepEqual(at.renewed, [null], 'plays on with the stream token');
  for (const wait of [5_000, 10_000]) {
    const before = srv.openings().length;
    await pass(wait - 1);
    assert.equal(srv.openings().length, before);
    await pass(1);
    assert.equal(srv.openings().length, before + 1);
  }
  assert.deepEqual(p.state, { kind: 'none' });
  taken = false;
  await pass(20_000);
  assert.equal(p.state.kind, 'open');
  assert.equal(at.states.some((s) => s.kind === 'busy'), false);
  p.close();
});

test('a retry that is answered title_not_found does not end a title that is playing', async (t) => {
  const pass = clock(t);
  const srv = server();
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  let gone = true;
  srv.answer = (a) => {
    if (a.path.endsWith('/beat')) return { status: 410, body: { error: 'session_ended', by: 'timeout' } };
    return gone && a.method === 'POST' ? { status: 404, body: { error: 'title_not_found' } } : undefined;
  };
  await pass(30_000);
  await settle();
  assert.deepEqual(p.state, { kind: 'none' });
  assert.deepEqual(at.renewed, [null]);
  // The tries go on.
  gone = false;
  await pass(10_000);
  assert.equal(p.state.kind, 'open');
  p.close();
});

test('a paused player that plays on to find the limit reached keeps playing', async (t) => {
  const pass = clock(t);
  const srv = server();
  let taken = false;
  srv.answer = (a) => {
    if (isBeat(a)) return taken ? ended('timeout') : undefined;
    return taken && a.method === 'POST' ? FULL : undefined;
  };
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  at.report = { state: 'paused' };
  taken = true;
  await pass(30_000);
  assert.deepEqual(p.state, { kind: 'parked' });
  at.report = { state: 'playing' };
  p.resume();
  await settle();
  assert.deepEqual(p.state, { kind: 'none' });
  assert.deepEqual(at.renewed, [null]);
  p.close();
});

for (const [name, silent] of [
  ['no answer in time', 'silence'],
  ['no server', 'down'],
  ['a server error', { status: 502 }],
] as const) {
  test(`a server known to keep sessions, ${name} at a first opening: the title plays, and the opening is tried again`, async (t) => {
    const pass = clock(t);
    const srv = server();
    const keepers = new Set<string>();
    const first = player(srv, { keepers });
    await first.p.start({ itemId: 'title-1' });
    first.p.close();
    let failing = true;
    srv.answer = (a) => (failing && a.method === 'POST' ? silent : undefined);
    const next = player(srv, { keepers });
    const started = next.p.start({ itemId: 'title-2' });
    await pass(silent === 'silence' ? OPEN_LIMIT_MS : 1);
    await started;
    assert.deepEqual(next.p.state, { kind: 'none' });
    assert.equal(next.p.holds(), true);
    failing = false;
    await pass(5_000);
    assert.equal(next.p.state.kind, 'open');
    assert.equal(next.at.renewed.length, 1);
    next.p.close();
  });
}

test('a refused bearer whose renewal gets no answer is an opening without an answer: it is tried again', async (t) => {
  const pass = clock(t);
  const srv = server();
  const keepers = new Set<string>();
  const first = player(srv, { keepers });
  await first.p.start({ itemId: 'title-1' });
  first.p.close();
  let failing = true;
  srv.answer = (a) => (failing && a.method === 'POST' ? { status: 401 } : undefined);
  const next = player(srv, { keepers, renews: 'unanswered' });
  await next.p.start({ itemId: 'title-2' });
  assert.deepEqual(next.p.state, { kind: 'none' });
  assert.equal(next.p.holds(), true);
  failing = false;
  await pass(5_000);
  assert.equal(next.p.state.kind, 'open');
  next.p.close();
});

test('a server that no longer has the routes is not known to keep sessions: nothing more is asked', async (t) => {
  const pass = clock(t);
  const srv = server();
  const keepers = new Set<string>();
  const first = player(srv, { keepers });
  await first.p.start({ itemId: 'title-1' });
  first.p.close();
  srv.answer = (a) => (a.method === 'POST' ? { status: 404 } : undefined);
  const older = player(srv, { keepers });
  await older.p.start({ itemId: 'title-2' });
  srv.answer = (a) => (a.method === 'POST' ? { status: 502 } : undefined);
  const after = player(srv, { keepers });
  await after.p.start({ itemId: 'title-3' });
  const asked = srv.openings().length;
  await pass(600_000);
  assert.equal(srv.openings().length, asked);
  older.p.close();
  after.p.close();
});

test('a lost beat: sent again 5 s later, a 503 after its Retry-After; the session stays', async (t) => {
  const pass = clock(t);
  const srv = server();
  const answers: (Answer | 'down')[] = ['down', { status: 503, headers: { 'Retry-After': '2' } }, { status: 204 }];
  srv.answer = (a) => (isBeat(a) ? answers.shift() : undefined);
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  await pass(30_000);
  await pass(4_999);
  assert.equal(srv.beats().length, 1);
  await pass(1);
  assert.equal(srv.beats().length, 2);
  await pass(1_999);
  assert.equal(srv.beats().length, 2);
  await pass(1);
  assert.equal(srv.beats().length, 3);
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass1' });
  assert.deepEqual(at.renewed, []);
  p.close();
});

test('a beat with no answer is given up after 5 s, and the next one goes', async (t) => {
  const pass = clock(t);
  const srv = server();
  let silent = true;
  srv.answer = (a) => (isBeat(a) && silent ? 'silence' : undefined);
  const { p } = player(srv);
  await p.start({ itemId: 'title-1' });
  await pass(30_000);
  await pass(BEAT_LIMIT_MS);
  silent = false;
  await pass(5_000);
  assert.equal(srv.beats().length, 2);
  p.close();
});

test('a beat refused again and again goes back to every 30 s after a few tries; a 401 renews the sign-in', async (t) => {
  for (const status of [500, 401]) {
    await t.test(`${status}`, async (t) => {
      const pass = clock(t);
      const srv = server();
      srv.answer = (a) => (isBeat(a) ? { status } : undefined);
      const { p, at } = player(srv);
      await p.start({ itemId: 'title-1' });
      await pass(30_000);
      for (let n = 2; n <= 4; n++) {
        await pass(5_000);
        assert.equal(srv.beats().length, n);
      }
      await pass(29_999);
      assert.equal(srv.beats().length, 4);
      await pass(1);
      assert.equal(srv.beats().length, 5);
      assert.equal(at.renewals > 0, status === 401);
      if (status === 401) assert.notEqual(srv.beats()[4].authorization, 'Bearer bearer-1');
      p.close();
    });
  }
});

test('a server that keeps no sessions any more (beat 404): plays on with the stream token, and asks again with growing pauses', async (t) => {
  const pass = clock(t);
  const srv = server();
  let gone = false;
  srv.answer = (a) => {
    if (isBeat(a)) gone = true;
    return gone ? { status: 404 } : undefined;
  };
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  await pass(30_000);
  assert.deepEqual(p.state, { kind: 'none' });
  assert.deepEqual(at.renewed, [null]);
  await pass(5_000);
  assert.equal(srv.openings().length, 2);
  await pass(9_000);
  assert.equal(srv.openings().length, 2);
  await pass(1_000);
  assert.equal(srv.openings().length, 3);
  // The server has them again: the player is back in one.
  srv.answer = null;
  await pass(20_000);
  assert.equal(p.state.kind, 'open');
  p.close();
});

test('leaving ends the session, with its own bearer and keepalive, once; an opening that answers after that is ended too', async (t) => {
  clock(t);
  const srv = server();
  const { p } = player(srv);
  await p.start({ itemId: 'title-1' });
  p.close();
  p.close();
  await settle();
  assert.deepEqual(srv.paths(), ['POST /', 'DELETE /s1']);
  assert.equal(srv.asked[1].keepalive, true);
  assert.equal(srv.asked[1].authorization, 'Bearer bearer-1');

  const slow = server();
  let answer: (a: Answer) => void = () => {};
  slow.answer = (a) => (a.method === 'POST' ? new Promise<Answer>((r) => (answer = r)) : undefined);
  const left = player(slow);
  const started = left.p.start({ itemId: 'title-1' });
  await settle();
  left.p.close();
  answer({ status: 201, body: { id: 's9', stream: 'p9', beatSeconds: 30 } });
  await started;
  await settle();
  assert.deepEqual(slow.paths(), ['POST /', 'DELETE /s9']);
});

test('a player that leaves before it asked opens nothing', async (t) => {
  clock(t);
  const srv = server();
  const { p } = player(srv);
  const started = p.start({ itemId: 'title-1' });
  p.close();
  await started;
  assert.equal(srv.asked.length, 0);
});

test('the app hidden: the session ends at once and nothing beats; back and playing, another one with a new pass', async (t) => {
  const pass = clock(t);
  const srv = server();
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  p.release();
  await settle();
  assert.deepEqual(srv.paths(), ['POST /', 'DELETE /s1']);
  assert.deepEqual(p.state, { kind: 'parked' });
  await pass(600_000);
  p.tick();
  // Nothing is opened for an app nobody sees.
  p.resume();
  await settle();
  assert.equal(srv.asked.length, 2);
  p.returned();
  await pass(600_000);
  assert.equal(srv.asked.length, 2, 'not before the player plays');
  p.resume();
  await settle();
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass2' });
  assert.deepEqual(at.renewed, ['pass2']);
  p.close();
});

test('the app hidden while the opening is under way: the late session is ended, and opened again once back', async (t) => {
  clock(t);
  const srv = server();
  let answer: ((a: Answer) => void) | null = null;
  srv.answer = (a) => (a.method === 'POST' && !answer ? new Promise<Answer>((r) => (answer = r)) : undefined);
  const { p } = player(srv);
  const started = p.start({ itemId: 'title-1' });
  await settle();
  p.release();
  answer!({ status: 201, body: { id: 's9', stream: 'p9', beatSeconds: 30 } });
  await started;
  await settle();
  assert.deepEqual(srv.paths(), ['POST /', 'DELETE /s9']);
  assert.deepEqual(p.state, { kind: 'parked' });
  p.returned();
  p.resume();
  await settle();
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass1' });
  p.close();
});

test('switching who is watching, and signing out, end the session with its own bearer', async (t) => {
  clock(t);
  for (const next of ['ben', null]) {
    const srv = server();
    const { p } = player(srv);
    let active: string | null = 'anna';
    let changed = () => {};
    let seen = 0;
    const store = {
      subscribe: (listener: () => void) => {
        changed = listener;
        return () => {};
      },
      getActiveAccount: () => (active ? { sub: active } : null),
    };
    closeWithAccount(p, store, 'anna', () => (seen += 1));
    await p.start({ itemId: 'title-1' });
    // A renewed sign-in of the same account is no switch.
    changed();
    await settle();
    assert.deepEqual(srv.paths(), ['POST /']);
    active = next;
    changed();
    await settle();
    assert.deepEqual(srv.paths(), ['POST /', 'DELETE /s1']);
    assert.equal(srv.asked[1].authorization, 'Bearer bearer-1');
    assert.equal(seen, 2);
  }
});

test('a player built while the app is hidden opens nothing until the app is back', async (t) => {
  clock(t);
  const srv = server();
  const { p } = player(srv);
  p.release();
  await p.start({ itemId: 'title-1' });
  assert.deepEqual(srv.paths(), []);
  assert.deepEqual(p.state, { kind: 'parked' });
  p.returned();
  p.resume();
  await settle();
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass1' });
  p.close();
});

test('a stream stopped from the dialog as the app is hidden: no session is opened until the app is back', async (t) => {
  clock(t);
  const srv = server();
  let full = true;
  srv.answer = (a) => (a.method === 'POST' && full ? { status: 409, body: { error: 'too_many_streams', maxStreams: 1, sessions: [] } } : undefined);
  const { p } = player(srv);
  await p.start({ itemId: 'title-1' });
  const stopping = p.stopStream('other');
  p.release();
  full = false;
  await stopping;
  assert.deepEqual(srv.paths(), ['POST /', 'DELETE /other']);
  assert.deepEqual(p.state, { kind: 'parked' });
  p.returned();
  p.resume();
  await settle();
  assert.equal(p.state.kind, 'open');
  p.close();
});

test('a session handed over to a player built while the app is hidden is ended at once', async (t) => {
  clock(t);
  const srv = server();
  const tv = handover();
  const first = player(srv, { handover: tv });
  await first.p.start({ itemId: 'episode-1' });
  first.p.handOver();
  first.p.close();
  const next = player(srv, { handover: tv });
  next.p.release();
  await next.p.start({ itemId: 'episode-2' });
  await settle();
  assert.deepEqual(srv.paths(), ['POST /', 'DELETE /s1']);
  assert.deepEqual(next.p.state, { kind: 'parked' });
  next.p.close();
});

for (const [name, first] of [
  ['answered', { status: 201, body: { id: 's9', stream: 'p9', beatSeconds: 30 } }],
  ['failed', { status: 502 }],
] as const) {
  test(`a first opening that ${name} while the app was hidden: the title never played, and the limit applies once back`, async (t) => {
    clock(t);
    const srv = server();
    let answer: ((a: Answer) => void) | null = null;
    srv.answer = (a) => (a.method === 'POST' && !answer ? new Promise<Answer>((r) => (answer = r)) : undefined);
    const { p } = player(srv, { keepers: new Set([BASE]) });
    const started = p.start({ itemId: 'title-1' });
    await settle();
    p.release();
    answer!(first);
    await started;
    await settle();
    srv.answer = (a) => (a.method === 'POST' ? { status: 409, body: { error: 'too_many_streams', maxStreams: 1, sessions: [] } } : undefined);
    p.returned();
    p.resume();
    await settle();
    assert.equal(p.state.kind, 'busy');
    p.close();
  });
}

test('a beat on its way as the session is opened anew: what it answers of the old one is ignored', async (t) => {
  const pass = clock(t);
  const srv = server();
  let beat: ((a: Answer) => void) | null = null;
  let opening: ((a: Answer) => void) | null = null;
  const { p } = player(srv);
  await p.start({ itemId: 'title-1' });
  srv.answer = (a) =>
    a.path.endsWith('/beat') ? new Promise<Answer>((r) => (beat = r)) : new Promise<Answer>((r) => (opening = r));
  await pass(30_000);
  const reopened = p.reopen();
  await settle();
  // The server ended the old one as the same device asked for the next.
  beat!({ status: 410, body: { error: 'session_ended', by: 'self' } });
  await settle();
  assert.notEqual(p.state.kind, 'stopped');
  opening!({ status: 201, body: { id: 's2', stream: 'pass2', beatSeconds: 30 } });
  await reopened;
  assert.deepEqual(p.state, { kind: 'open', pass: 'pass2' });
  p.close();
});

for (const shown of [false, true]) {
  test(`hidden ${shown ? 'after' : 'before'} the first picture: ${shown ? 'the limit is not applied' : 'the limit applies'} as the title comes back`, async (t) => {
    clock(t);
    const srv = server();
    const { p } = player(srv);
    await p.start({ itemId: 'title-1' });
    p.release(shown);
    await settle();
    srv.answer = (a) => (a.method === 'POST' ? FULL : undefined);
    p.returned();
    p.resume();
    await settle();
    assert.equal(p.state.kind, shown ? 'none' : 'busy');
    p.close();
  });
}

test('a session handed over to a player built while the app is hidden: its title never played, and the limit applies once back', async (t) => {
  clock(t);
  const srv = server();
  const shared = handover();
  const before = player(srv, { handover: shared });
  await before.p.start({ itemId: 'title-1' });
  before.p.handOver();
  before.p.close();
  const { p } = player(srv, { handover: shared });
  p.release();
  await p.start({ itemId: 'title-2' });
  await settle();
  srv.answer = (a) => (a.method === 'POST' ? FULL : undefined);
  p.returned();
  p.resume();
  await settle();
  assert.equal(p.state.kind, 'busy');
  p.close();
});

for (const first of ['the beat', 'the opening']) {
  test(`an admin's stop answered to a beat while a session is on its way, ${first} answered first: stopped`, async (t) => {
    const pass = clock(t);
    const srv = server();
    let beat: ((a: Answer) => void) | null = null;
    let opening: ((a: Answer) => void) | null = null;
    const { p } = player(srv);
    await p.start({ itemId: 'title-1' });
    srv.answer = (a) => {
      if (isBeat(a)) return new Promise<Answer>((r) => (beat = r));
      return a.method === 'POST' ? new Promise<Answer>((r) => (opening = r)) : undefined;
    };
    await pass(30_000);
    const reopened = p.reopen();
    await settle();
    const stop = () => beat!(ended('admin'));
    const open = () => opening!({ status: 201, body: { id: 's2', stream: 'pass2', beatSeconds: 30 } });
    for (const answer of first === 'the beat' ? [stop, open] : [open, stop]) {
      answer();
      await settle();
    }
    await reopened;
    await settle();
    assert.equal(p.state.kind, 'stopped');
    // The session that opened all the same is ended.
    assert.deepEqual(srv.paths(), ['POST /', 'POST /s1/beat', 'POST /', 'DELETE /s2']);
    p.close();
  });
}

test('a first opening that was overtaken by a newer one: the title plays, and it is asked again with growing pauses, only while it plays', async (t) => {
  const pass = clock(t);
  const srv = server();
  let overtaken = true;
  srv.answer = (a) => (overtaken && a.method === 'POST' ? ended('self') : undefined);
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  assert.deepEqual(p.state, { kind: 'none' });
  await pass(4_999);
  assert.equal(srv.openings().length, 1);
  await pass(1);
  assert.equal(srv.openings().length, 2);
  await pass(9_999);
  assert.equal(srv.openings().length, 2);
  await pass(1);
  assert.equal(srv.openings().length, 3);
  // A paused player takes no place.
  at.report = { state: 'paused' };
  await pass(120_000);
  assert.equal(srv.openings().length, 3);
  at.report = { state: 'playing' };
  overtaken = false;
  await pass(60_000);
  assert.equal(p.state.kind, 'open');
  // It showed nothing and ended nothing.
  assert.equal(at.states.some((s) => s.kind === 'stopped'), false);
  assert.equal(srv.asked.some((a) => a.method === 'DELETE'), false);
  p.close();
});

for (const first of ["the player's", "the session's"]) {
  test(`two refusals at the start of a play lead to one renewal of the sign-in: ${first} answered first`, async (t) => {
    clock(t);
    const srv = server();
    let refuseOpening: (a: Answer) => void = () => {};
    srv.answer = (a) =>
      a.method === 'POST' && a.authorization === 'Bearer bearer-1' ? new Promise<Answer>((r) => (refuseOpening = r)) : undefined;
    const { p, at } = player(srv);
    let refusePass: () => void = () => {};
    const passRefused = new Promise<void>((r) => (refusePass = r));
    let ofPlayer = 0;
    const started = p.start({ itemId: 'title-1' });
    await settle();
    // The player's own ask goes with the same bearer.
    const pass = playPass({
      token: () => at.bearer,
      mint: async () => {
        if (at.bearer !== 'bearer-1') return 'stream-2';
        await passRefused;
        throw new Error('chino-api 401');
      },
      renewSignIn: async () => {
        ofPlayer += 1;
        at.bearer = 'bearer-2';
        return true;
      },
    });
    await settle();
    const session = () => refuseOpening({ status: 401 });
    for (const answer of first === "the player's" ? [refusePass, session] : [session, refusePass]) {
      answer();
      await settle();
    }
    assert.equal(await pass, 'stream-2');
    await started;
    assert.equal(at.renewals + ofPlayer, 1);
    assert.equal(p.state.kind, 'open');
    assert.deepEqual(srv.openings().map((o) => o.authorization), ['Bearer bearer-1', 'Bearer bearer-2']);
    p.close();
  });
}

test('a beat refused after another renewal replaced the sign-in renews nothing', async (t) => {
  const pass = clock(t);
  const srv = server();
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  let refuse: (a: Answer) => void = () => {};
  srv.answer = (a) => (isBeat(a) ? new Promise<Answer>((r) => (refuse = r)) : undefined);
  await pass(30_000);
  at.bearer = 'bearer-2';
  refuse({ status: 401 });
  await settle();
  assert.equal(at.renewals, 0);
  p.close();
});

test('an opening whose renewal the sign-in service does not accept says so, and is not taken for no answer', async (t) => {
  const pass = clock(t);
  const srv = server();
  srv.answer = (a) => (a.method === 'POST' ? { status: 401 } : undefined);
  const { p } = player(srv, { renews: 'unaccepted', keepers: new Set([BASE]) });
  await p.start({ itemId: 'title-1' });
  assert.deepEqual(p.state, { kind: 'refused', message: "The server didn't accept the request. Check for an app update." });
  await pass(600_000);
  assert.equal(srv.openings().length, 1);
  // The viewer tries again, and the sign-in holds by now.
  srv.answer = null;
  await p.reopen();
  assert.equal(p.state.kind, 'open');
  p.close();
});

test('a stop whose renewal the sign-in service does not accept says the same, not that there is no server', async (t) => {
  clock(t);
  const srv = server();
  const full = { status: 409, body: { error: 'too_many_streams', maxStreams: 1, sessions: [{ id: 'other' }] } };
  srv.answer = (a) => (a.method === 'DELETE' ? { status: 401 } : full);
  const { p } = player(srv, { renews: 'unaccepted' });
  await p.start({ itemId: 'title-1' });
  const stop = await p.stopStream('other');
  assert.equal(stop.ok, false);
  assert.equal(listFailedSentence(stop.ok ? null : stop.status), new RequestNotAcceptedError().message);
  p.close();
});

test('a title that plays is not ended by an opening whose renewal is not accepted', async (t) => {
  const pass = clock(t);
  const srv = server();
  const { p } = player(srv, { renews: 'unaccepted' });
  await p.start({ itemId: 'title-1' });
  srv.answer = (a) => (isBeat(a) ? ended('timeout') : a.method === 'POST' ? { status: 401 } : undefined);
  await pass(30_000);
  await settle();
  assert.deepEqual(p.state, { kind: 'none' });
  p.close();
});

test('a stream an admin stopped while a session was on its way stays stopped', async (t) => {
  clock(t);
  const srv = server();
  let opening: ((a: Answer) => void) | null = null;
  const { p } = player(srv);
  await p.start({ itemId: 'title-1' });
  srv.answer = (a) => (a.method === 'POST' ? new Promise<Answer>((r) => (opening = r)) : undefined);
  const reopened = p.reopen();
  await settle();
  await p.gone({ by: 'admin' });
  opening!({ status: 201, body: { id: 's2', stream: 'pass2', beatSeconds: 30 } });
  await reopened;
  await settle();
  assert.equal(p.state.kind, 'stopped');
  assert.deepEqual(srv.paths(), ['POST /', 'POST /', 'DELETE /s2']);
  p.close();
});

test('a request of the pass answered 410: an admin stopped it, no beat is asked', async (t) => {
  clock(t);
  const srv = server();
  const { p } = player(srv);
  await p.start({ itemId: 'title-1' });
  await p.gone({ by: 'admin', name: 'Alex Urban' });
  assert.deepEqual(p.state, { kind: 'stopped', by: 'admin', name: 'Alex Urban' });
  assert.deepEqual(srv.paths(), ['POST /']);
  p.close();
});

test('a request of the pass answered 410 while the beat says alive: built anew at once, then 5 s apart', async (t) => {
  const pass = clock(t);
  const srv = server();
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  await p.gone({ by: 'timeout' });
  assert.deepEqual(at.renewed, ['pass1']);
  await pass(1_000);
  await p.gone();
  await p.gone();
  assert.deepEqual(at.renewed, ['pass1']);
  await pass(REBUILD_GAP_MS - 1_001);
  assert.deepEqual(at.renewed, ['pass1']);
  await pass(1);
  assert.deepEqual(at.renewed, ['pass1', 'pass1']);
  p.close();
});

test('the next episode takes up the session: not ended, not opened again, and named at once', async (t) => {
  const pass = clock(t);
  const srv = server();
  const tv = handover();
  const first = player(srv, { handover: tv });
  await first.p.start({ itemId: 'episode-1' });
  first.p.handOver();
  first.p.close();
  assert.deepEqual(srv.paths(), ['POST /']);
  const next = player(srv, { handover: tv });
  await next.p.start({ itemId: 'episode-2' });
  await settle();
  assert.deepEqual(next.p.state, { kind: 'open', pass: 'pass1' });
  assert.deepEqual(srv.paths(), ['POST /', 'POST /s1/beat']);
  assert.equal(srv.beats()[0].body?.itemId, 'episode-2');
  await pass(30_000);
  assert.equal(srv.beats().length, 2);
  next.p.close();
  await settle();
  assert.equal(srv.asked[srv.asked.length - 1].method, 'DELETE');
});

test('a handed-over session is not taken by another account, another kind of player, or late', async (t) => {
  const pass = clock(t);
  for (const [o, wait] of [
    [{ account: 'ben' }, 0],
    [{ kind: 'zap' as const }, 0],
    [{}, HANDOVER_MS],
  ] as const) {
    const srv = server();
    const tv = handover();
    const first = player(srv, { handover: tv });
    await first.p.start({ itemId: 'episode-1' });
    first.p.handOver();
    first.p.close();
    await pass(wait);
    const next = player(srv, { ...o, handover: tv });
    await next.p.start({ itemId: 'episode-2' });
    assert.deepEqual(srv.paths(), ['POST /', 'POST /'], JSON.stringify(o));
    next.p.close();
  }
});

test('a stop with no answer is given up after 5 s', async (t) => {
  const pass = clock(t);
  const srv = server();
  srv.answer = (a) =>
    a.method === 'DELETE'
      ? 'silence'
      : { status: 409, body: { error: 'too_many_streams', maxStreams: 1, sessions: [{ id: 'other' }] } };
  const { p } = player(srv);
  await p.start({ itemId: 'title-1' });
  let stopped: unknown;
  void p.stopStream('other').then((r) => (stopped = r));
  await pass(CLOSE_LIMIT_MS - 1);
  assert.equal(stopped, undefined);
  await pass(1);
  assert.deepEqual(stopped, { ok: false, status: null });
  p.close();
});

test('a request is asked again only after the Retry-After of a 503, and a few times at most', async (t) => {
  const pass = clock(t);
  assert.equal(retryAfterMs('1'), 1000);
  assert.equal(retryAfterMs('11'), null);
  assert.equal(retryAfterMs('soon'), null);
  assert.equal(retryAfterMs(null), null);
  let asked = 0;
  const busy = askAgain(async () => {
    asked += 1;
    return new Response('', { status: 503, headers: { 'Retry-After': '1' } });
  });
  await pass(1_000);
  await pass(1_000);
  assert.equal((await busy).status, 503);
  assert.equal(asked, 3);
});

test('what the player changed goes in a beat of its own soon, several changes in one, half a second apart', async (t) => {
  const pass = clock(t);
  const srv = server();
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  await pass(2_000);
  at.report = { state: 'paused', positionSec: 41, audio: 'a1', subtitle: null, part: null, rate: 1, durationSec: 600 };
  p.changed();
  p.changed();
  await pass(1);
  assert.equal(srv.beats().length, 1);
  assert.deepEqual(srv.beats()[0].body, at.report);
  // The next change waits out the half second since that beat.
  at.report = { state: 'loading', positionSec: 50 };
  p.changed();
  await pass(CHANGE_GAP_MS - 10);
  assert.equal(srv.beats().length, 1);
  await pass(20);
  assert.deepEqual(srv.beats()[1].body, { state: 'loading', positionSec: 50 });
  // The one every 30 s goes on from there.
  await pass(29_900);
  assert.equal(srv.beats().length, 2);
  await pass(200);
  assert.equal(srv.beats().length, 3);
  p.close();
  p.changed();
  await pass(1_000);
  assert.equal(srv.beats().length, 3);
});

test('a change while a beat is on its way goes after it; while beats go unanswered it waits for the next one due', async (t) => {
  const pass = clock(t);
  const srv = server();
  let answer: (a: Answer) => void = () => {};
  let held = true;
  srv.answer = (a) => (isBeat(a) && held ? new Promise<Answer>((r) => (answer = r)) : undefined);
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  await pass(30_000);
  at.report = { state: 'paused', positionSec: 12 };
  p.changed();
  await pass(1_000);
  assert.equal(srv.beats().length, 1);
  held = false;
  answer({ status: 204 });
  await pass(1);
  assert.deepEqual(srv.beats()[1].body, { state: 'paused', positionSec: 12 });
  srv.answer = (a) => (isBeat(a) ? { status: 503 } : undefined);
  await pass(30_000);
  const gone = srv.beats().length;
  p.changed();
  await pass(CHANGE_GAP_MS * 2);
  assert.equal(srv.beats().length, gone);
  p.close();
});

test('a player that is loading takes its place again as one that plays does; only a paused one is left', async (t) => {
  const pass = clock(t);
  const srv = server();
  let gone = true;
  srv.answer = (a) => (isBeat(a) && gone ? ended('timeout') : undefined);
  const { p, at } = player(srv);
  await p.start({ itemId: 'title-1' });
  at.report = { state: 'loading' };
  await pass(30_000);
  gone = false;
  assert.equal(srv.openings().length, 2);
  p.close();
});

test('the refusal an engine read, and no pass in what is reported', () => {
  assert.equal(refusalCode({ response: '{"error":"session_unchecked"}' }), 'session_unchecked');
  assert.equal(refusalCode({ response: new TextEncoder().encode('{"error":"session_ended"}').buffer }), 'session_ended');
  assert.equal(refusalCode({ response: 'gateway' }), '');
  assert.equal(refusalCode(undefined), '');
  assert.equal(
    withoutPasses("GET 'https://media.example/api/v1/items/a/play/master.m3u8?stream=abc.def%3Bsid%3D0123&caps=hevc' (x?token=zz)"),
    "GET 'https://media.example/api/v1/items/a/play/master.m3u8?stream=…&caps=hevc' (x?token=…)",
  );
});
