// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
// A viewer's word that a title is another one than its page says (6.C31;
// docs/chino, title actions, 6.5.5), against a clock and a server of the
// test's own.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { PRESS_LIMIT_MS, WrongTitles, follow, itemText, kindOf, menuPlace, moreFor, sendWrong, type Said } from './wrongTitle.ts';
import type { Fetch } from './requests.ts';

const BASE = 'https://media.example.org/api';

interface Request {
  url: string;
  method: string;
  auth: string | null;
  body: unknown;
  signal: AbortSignal | null | undefined;
  answer(status: number, body?: unknown): void;
  fail(): void;
}

/** A server of the test's own: each request waits until the test answers it. */
function server() {
  const asked: Request[] = [];
  const doFetch: Fetch = (url, init) =>
    new Promise<Response>((resolve, reject) => {
      asked.push({
        url,
        method: init.method ?? 'GET',
        auth: new Headers(init.headers).get('Authorization'),
        body: init.body,
        signal: init.signal,
        answer: (status, body) =>
          resolve(new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status })),
        fail: () => reject(new TypeError('Failed to fetch')),
      });
    });
  return { asked, doFetch };
}

/** What an answer sets off has run. */
const settle = () => new Promise<void>((done) => setImmediate(() => setImmediate(done)));

/** A TV with two accounts, `ada` active. */
function tv(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const api = server();
  const tokens: Record<string, string> = { ada: 'token-ada', ben: 'token-ben' };
  let active: string | null = 'ada';
  const renewals: string[] = [];
  let renewal: (sub: string) => Promise<string | null> = async (sub) => (tokens[sub] = `${tokens[sub]}-new`);
  const session = {
    getActiveAccount: () => (active ? { sub: active } : null),
    tokenOf: (sub: string) => tokens[sub] ?? null,
    renew: (sub: string) => {
      renewals.push(sub);
      return renewal(sub);
    },
  };
  const titles = new WrongTitles({
    account: () => active,
    send: (sub, id, say, stop) => sendWrong({ apiBase: `${BASE}/`, session, doFetch: api.doFetch }, sub, id, say, stop),
  });
  return {
    api,
    titles,
    renewals,
    switchTo: (sub: string | null) => {
      active = sub;
    },
    renewing: (how: typeof renewal) => {
      renewal = how;
    },
    /** A read asked and answered now. */
    read: (id: string, wrong: unknown) => titles.take(titles.reading(), id, wrong),
  };
}

const said = (state: Said) => ({ said: state, failed: false });
const notSent = (state: Said) => ({ said: state, failed: true });

test('6.5.5: the words of the item and of the button', () => {
  assert.equal(itemText('movie', said(null)), 'wrong movie');
  assert.equal(itemText('show', said('reported')), 'wrong show · reported');
  assert.equal(itemText('episode', said('corrected')), 'wrong episode · corrected');
  assert.equal(itemText('movie', said('checked')), 'wrong movie · checked');
  assert.equal(itemText('movie', notSent(null)), 'wrong movie · not sent');
  assert.equal(itemText('episode', notSent('reported')), 'wrong episode · reported · not sent');
  assert.equal(moreFor('S03E18–19'), 'more for S03E18–19');
  assert.deepEqual(['movie', 'series', 'episode', 'extra', ''].map(kindOf), ['movie', 'show', 'episode', null, null]);
});

test('a read says the four words; a field left out or a word unknown says nothing', (t) => {
  const { titles, read } = tv(t);
  assert.deepEqual(titles.shown('m1'), said(null));
  for (const word of ['reported', 'corrected', 'checked', null] as const) {
    read('m1', word);
    assert.deepEqual(titles.shown('m1'), said(word));
  }
  read('m1', 'checked');
  for (const nothing of [undefined, 'withdrawn', '', false, 1]) {
    read('m1', nothing);
    assert.deepEqual(titles.shown('m1'), said('checked'), String(nothing));
  }
});

test('a press on a reported title sends DELETE, on anything else PUT, with no body and the person’s bearer', async (t) => {
  const { api, titles, read } = tv(t);
  for (const [i, [before, method, after]] of (
    [
      [null, 'PUT', 'reported'],
      ['corrected', 'PUT', 'reported'],
      ['checked', 'PUT', 'reported'],
      ['reported', 'DELETE', null],
    ] as const
  ).entries()) {
    const id = `title ${i}`;
    read(id, before);
    titles.press(id);
    // Changed at the press.
    assert.deepEqual(titles.shown(id), said(after));
    const request = api.asked[i];
    assert.equal(request.url, `${BASE}/v1/items/title%20${i}/wrong`);
    assert.equal(request.method, method);
    assert.equal(request.auth, 'Bearer token-ada');
    assert.equal(request.body, undefined);
    request.answer(200, { state: after });
    await settle();
    assert.deepEqual(titles.shown(id), said(after));
  }
});

test('the answer’s state is the state', async (t) => {
  const { api, titles } = tv(t);
  titles.press('m1');
  api.asked[0].answer(200, { state: null });
  await settle();
  assert.deepEqual(titles.shown('m1'), said(null));
});

test('one request for a title at a time: further presses are ignored, another title goes', async (t) => {
  const { api, titles } = tv(t);
  titles.press('m1');
  titles.press('m1');
  titles.press('m1');
  assert.equal(api.asked.length, 1);
  assert.deepEqual(titles.shown('m1'), said('reported'));
  titles.press('m2');
  assert.equal(api.asked.length, 2);
  api.asked[0].answer(200, { state: 'reported' });
  await settle();
  titles.press('m1');
  assert.equal(api.asked.length, 3);
  assert.equal(api.asked[2].method, 'DELETE');
});

const FAILURES: [string, (r: Request) => void][] = [
  ['403', (r) => r.answer(403, { error: 'person_only' })],
  ['404', (r) => r.answer(404, { error: 'not_found' })],
  ['429', (r) => r.answer(429, { error: 'too_many' })],
  ['503', (r) => r.answer(503, { error: 'wrong_title_off' })],
  ['500 with a state', (r) => r.answer(500, { state: 'reported' })],
  ['204', (r) => r.answer(204)],
  ['201', (r) => r.answer(201, { state: 'reported' })],
  ['no network', (r) => r.fail()],
  ['a page instead', (r) => r.answer(200, '<html></html>')],
  ['no state', (r) => r.answer(200, {})],
  ['null', (r) => r.answer(200, 'null')],
  ['another word', (r) => r.answer(200, { state: 'corrected' })],
];

for (const [name, failure] of FAILURES) {
  test(`not sent: ${name}: back to the state before, and the next press sends the same method`, async (t) => {
    const { api, titles, read } = tv(t);
    for (const [id, before, method] of [
      ['m1', 'checked', 'PUT'],
      ['m2', 'reported', 'DELETE'],
    ] as const) {
      read(id, before);
      titles.press(id);
      failure(api.asked[api.asked.length - 1]);
      await settle();
      assert.deepEqual(titles.shown(id), notSent(before));
      titles.press(id);
      assert.equal(api.asked[api.asked.length - 1].method, method);
      // While it runs, the word is gone.
      assert.equal(titles.shown(id).failed, false);
    }
  });
}

test('a 401 renews the sign-in of the account that pressed and goes once more', async (t) => {
  const { api, titles, renewals, switchTo } = tv(t);
  titles.press('m1');
  switchTo('ben');
  api.asked[0].answer(401);
  await settle();
  assert.deepEqual(renewals, ['ada']);
  assert.equal(api.asked[1].auth, 'Bearer token-ada-new');
  assert.equal(api.asked[1].method, 'PUT');
  api.asked[1].answer(200, { state: 'reported' });
  await settle();
  assert.deepEqual(titles.shown('m1'), said(null), 'ben');
  switchTo('ada');
  assert.deepEqual(titles.shown('m1'), said('reported'));
});

test('not sent: a 401 that stays, and a renewal that is refused or has no answer', async (t) => {
  const { api, titles, renewing } = tv(t);
  titles.press('m1');
  api.asked[0].answer(401);
  await settle();
  api.asked[1].answer(401);
  await settle();
  assert.deepEqual(titles.shown('m1'), notSent(null));
  renewing(async () => null);
  titles.press('m1');
  api.asked[2].answer(401);
  await settle();
  assert.deepEqual(titles.shown('m1'), notSent(null));
  renewing(async () => {
    throw new Error('no answer');
  });
  titles.press('m1');
  api.asked[3].answer(401);
  await settle();
  assert.deepEqual(titles.shown('m1'), notSent(null));
  assert.equal(api.asked.length, 4);
});

test('no answer in 15 seconds is not sent; the request is given up, and a late answer changes nothing', async (t) => {
  const { api, titles, read } = tv(t);
  assert.equal(PRESS_LIMIT_MS, 15_000);
  read('m1', 'checked');
  titles.press('m1');
  t.mock.timers.tick(14_999);
  await settle();
  assert.deepEqual(titles.shown('m1'), said('reported'));
  assert.equal(api.asked[0].signal?.aborted, false);
  t.mock.timers.tick(1);
  assert.deepEqual(titles.shown('m1'), notSent('checked'));
  assert.equal(api.asked[0].signal?.aborted, true);
  api.asked[0].answer(200, { state: 'reported' });
  await settle();
  assert.deepEqual(titles.shown('m1'), notSent('checked'));
});

test('15 seconds hold without an AbortController, and also for a body that does not end', async (t) => {
  const real = globalThis.AbortController;
  t.after(() => {
    globalThis.AbortController = real;
  });
  // @ts-expect-error an engine without one (Chromium 56)
  globalThis.AbortController = undefined;
  const { api, titles } = tv(t);
  titles.press('m1');
  assert.equal(api.asked[0].signal, undefined);
  t.mock.timers.tick(15_000);
  assert.deepEqual(titles.shown('m1'), notSent(null));
});

test('a press given up sends nothing more once its renewal answers', async (t) => {
  const { api, titles, renewing } = tv(t);
  let renewed: (token: string) => void = () => undefined;
  renewing(() => new Promise<string>((done) => (renewed = done)));
  titles.press('m1');
  api.asked[0].answer(401);
  await settle();
  t.mock.timers.tick(15_000);
  renewed('token-ada-late');
  await settle();
  assert.equal(api.asked.length, 1);
  assert.deepEqual(titles.shown('m1'), notSent(null));
});

test('a press answered keeps its answer: the time limit does nothing after it', async (t) => {
  const { api, titles } = tv(t);
  titles.press('m1');
  api.asked[0].answer(200, { state: 'reported' });
  await settle();
  t.mock.timers.tick(60_000);
  assert.deepEqual(titles.shown('m1'), said('reported'));
});

test('another account starts empty, its press has its own bearer, and a late answer is the presser’s', async (t) => {
  const { api, titles, read, switchTo } = tv(t);
  read('m1', 'checked');
  titles.press('m1');
  switchTo('ben');
  assert.deepEqual(titles.shown('m1'), said(null));
  // ada's press doesn't hold ben's back.
  titles.press('m1');
  assert.equal(api.asked[1].auth, 'Bearer token-ben');
  assert.equal(api.asked[1].method, 'PUT');
  api.asked[0].fail();
  await settle();
  assert.deepEqual(titles.shown('m1'), said('reported'), 'ben');
  switchTo('ada');
  assert.deepEqual(titles.shown('m1'), notSent('checked'));
  api.asked[1].answer(200, { state: 'reported' });
  await settle();
  assert.deepEqual(titles.shown('m1'), notSent('checked'));
});

test('nobody signed in: nothing shown, nothing sent, nothing kept', (t) => {
  const { api, titles, read, switchTo } = tv(t);
  switchTo(null);
  read('m1', 'reported');
  titles.press('m1');
  assert.equal(api.asked.length, 0);
  assert.deepEqual(titles.shown('m1'), said(null));
});

test('a read is the account’s that asked for it, however late it comes', (t) => {
  const { titles, switchTo } = tv(t);
  const read = titles.reading();
  switchTo('ben');
  titles.take(read, 'm1', 'reported');
  assert.deepEqual(titles.shown('m1'), said(null));
  switchTo('ada');
  assert.deepEqual(titles.shown('m1'), said('reported'));
});

test('a late answer and a late read are their title’s only', async (t) => {
  const { api, titles, read } = tv(t);
  titles.press('m1');
  read('m2', 'checked');
  api.asked[0].fail();
  await settle();
  assert.deepEqual(titles.shown('m2'), said('checked'));
  assert.deepEqual(titles.shown('m1'), notSent(null));
});

test('a read asked before the press’s answer does not undo it, whenever it was asked', async (t) => {
  const { api, titles } = tv(t);
  const before = titles.reading();
  titles.press('m1');
  const during = titles.reading();
  api.asked[0].answer(200, { state: 'reported' });
  await settle();
  titles.take(before, 'm1', null);
  titles.take(during, 'm1', null);
  assert.deepEqual(titles.shown('m1'), said('reported'));
  // One asked after the answer counts.
  titles.take(titles.reading(), 'm1', 'checked');
  assert.deepEqual(titles.shown('m1'), said('checked'));
});

test('a read while a press runs is not shown, and a press that goes drops it', async (t) => {
  const { api, titles, read } = tv(t);
  titles.press('m1');
  read('m1', 'checked');
  assert.deepEqual(titles.shown('m1'), said('reported'));
  api.asked[0].answer(200, { state: 'reported' });
  await settle();
  assert.deepEqual(titles.shown('m1'), said('reported'));
});

test('a press that fails shows what was read meanwhile, without "not sent" where it differs', async (t) => {
  const { api, titles, read } = tv(t);
  read('m1', null);
  titles.press('m1');
  read('m1', 'corrected');
  api.asked[0].answer(503);
  await settle();
  assert.deepEqual(titles.shown('m1'), said('corrected'));
  // The same state as before the press: "not sent" stays.
  titles.press('m1');
  read('m1', 'corrected');
  api.asked[1].answer(503);
  await settle();
  assert.deepEqual(titles.shown('m1'), notSent('corrected'));
});

test('an older read does not take a newer one’s place', (t) => {
  const { titles } = tv(t);
  const older = titles.reading();
  const newer = titles.reading();
  titles.take(newer, 'm1', 'checked');
  titles.take(older, 'm1', null);
  assert.deepEqual(titles.shown('m1'), said('checked'));
});

test('a later read with the same state keeps "not sent", one with another drops it', async (t) => {
  const { api, titles, read } = tv(t);
  read('m1', 'reported');
  titles.press('m1');
  api.asked[0].answer(429);
  await settle();
  read('m1', 'reported');
  assert.deepEqual(titles.shown('m1'), notSent('reported'));
  read('m1', undefined);
  assert.deepEqual(titles.shown('m1'), notSent('reported'));
  read('m1', 'checked');
  assert.deepEqual(titles.shown('m1'), said('checked'));
});

test('an account that leaves the TV takes its words along: added again it starts empty', async (t) => {
  const { api, titles, read } = tv(t);
  read('m1', 'reported');
  read('m2', 'checked');
  const late = titles.reading();
  titles.press('m3');
  titles.forget('ada');
  assert.deepEqual(titles.shown('m1'), said(null));
  api.asked[0].answer(503);
  await settle();
  titles.take(late, 'm2', 'checked');
  assert.deepEqual(titles.shown('m2'), said(null));
  assert.deepEqual(titles.shown('m3'), said(null));
  read('m2', 'corrected');
  assert.deepEqual(titles.shown('m2'), said('corrected'));
});

test('the accounts are followed: one gone is forgotten, one added again starts empty, a switch is told', (t) => {
  const { titles, read, switchTo } = tv(t);
  let accounts = [{ sub: 'ada' }, { sub: 'ben' }];
  let changed: () => void = () => undefined;
  follow(titles, { getAccounts: () => accounts, subscribe: (fn) => (changed = fn) });
  read('m1', 'reported');
  let told = 0;
  titles.subscribe(() => told++);
  switchTo('ben');
  changed();
  assert.ok(told > 0);
  accounts = [{ sub: 'ben' }];
  changed();
  accounts = [{ sub: 'ben' }, { sub: 'ada' }];
  changed();
  switchTo('ada');
  assert.deepEqual(titles.shown('m1'), said(null));
});

test('who listens is told of each change, and of no read that changes nothing', (t) => {
  const { titles, read } = tv(t);
  let told = 0;
  const off = titles.subscribe(() => told++);
  read('m1', null);
  assert.equal(told, 0);
  read('m1', 'checked');
  assert.equal(told, 1);
  const shown = titles.shown('m1');
  read('m1', 'checked');
  assert.equal(told, 1);
  assert.equal(titles.shown('m1'), shown);
  off();
  read('m1', null);
  assert.equal(told, 1);
});

test('nothing is logged of a press', async (t) => {
  const logs = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((level) => t.mock.method(console, level));
  const { api, titles } = tv(t);
  titles.press('m1');
  api.asked[0].answer(503);
  await settle();
  titles.press('m1');
  api.asked[1].fail();
  await settle();
  titles.press('m1');
  api.asked[2].answer(200, { state: 'reported' });
  await settle();
  titles.press('m1');
  t.mock.timers.tick(15_000);
  for (const log of logs) assert.equal(log.mock.callCount(), 0);
});

test('the menu stands under its button, moved in from the screen’s sides and above where under it is no room', () => {
  const view = { width: 1920, height: 1080 };
  const card = { width: 400, height: 90 };
  const button = (left: number, top: number) => ({ left, right: left + 48, top, bottom: top + 48 });
  // Under it, their right edges in line.
  assert.deepEqual(menuPlace(button(900, 500), card, view), { left: 548, top: 556 });
  // In from the right and from the left.
  assert.deepEqual(menuPlace(button(1850, 500), card, view), { left: 1424, top: 556 });
  assert.deepEqual(menuPlace(button(150, 500), card, view), { left: 96, top: 556 });
  // Above it at the screen's foot; its foot stays in the safe area.
  assert.deepEqual(menuPlace(button(900, 880), card, view), { left: 548, top: 936 });
  assert.deepEqual(menuPlace(button(900, 930), card, view), { left: 548, top: 832 });
  // Never above the screen's top.
  assert.deepEqual(menuPlace(button(900, 10), { width: 400, height: 1100 }, view), { left: 548, top: 54 });
});
