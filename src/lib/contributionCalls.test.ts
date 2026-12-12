// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PICTURE_REQUEST,
  contributionAddress,
  contributionCalls,
  isContributionRoute,
  jsonObjectOf,
  loadPicture,
  type AccountBearers,
} from './contributionCalls.ts';
import type { Fetch } from './requests.ts';

// The TV's calls to portal-api's contribution routes (docs/chino, addons in
// the apps, 19.4.1, change 19.C17), against a fake fetch.

function recorded(name: string): { status: number; headers: Record<string, string>; body: any } {
  return JSON.parse(readFileSync(new URL(`../../tests/fixtures/recorded/${name}.json`, import.meta.url), 'utf8'));
}

const API = 'https://media.example.org/api';
const ORIGIN = 'https://media.example.org';
const LIST = recorded('list');
const A_SEAL = '/api/portal/contributions/chino/sample/pictures/s1.abc_DEF-123';

interface Asked {
  url: string;
  init: RequestInit;
  headers: Record<string, string>;
}

/** A fetch that answers each request with the next of `answers`, and notes
 *  what it was asked. */
function fake(answers: (Response | Error)[]) {
  const asked: Asked[] = [];
  const doFetch: Fetch = async (url, init) => {
    asked.push({ url, init, headers: { ...(init.headers as Record<string, string>) } });
    const next = answers.shift();
    if (!next) throw new Error('nothing more to answer');
    if (next instanceof Error) throw next;
    return next;
  };
  return { asked, doFetch };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
}

/** The answer the browser gives for a redirect it didn't follow. */
function opaqueRedirect(): Response {
  return { type: 'opaqueredirect', status: 0, ok: false, headers: new Headers(), body: null } as unknown as Response;
}

function bearers(opts: { renewTo?: string | null; renewThrows?: boolean; lookThrows?: boolean } = {}) {
  const renewed: string[] = [];
  const looked: string[] = [];
  const b: AccountBearers = {
    bearer(account) {
      looked.push(account);
      if (opts.lookThrows) throw new Error('accounts unreadable');
      return account === 'gone' ? null : `token-${account}`;
    },
    async renew(account) {
      renewed.push(account);
      if (opts.renewThrows) throw new TypeError('Failed to fetch');
      return opts.renewTo === undefined ? `renewed-${account}` : opts.renewTo;
    },
  };
  return { b, renewed, looked };
}

function calls(answers: (Response | Error)[], b = bearers(), languages = 'de-CH, de;q=0.9') {
  const f = fake(answers);
  const c = contributionCalls({ apiBase: () => API, bearers: b.b, languages: () => languages, fetch: f.doFetch });
  return { c, ...f, ...b };
}

test("19.C17: the list is asked on the server's own origin with schema 1, the account's bearer in a header, the languages and the copy's tag", async () => {
  const { c, asked, looked } = calls([json(200, LIST.body, { ETag: LIST.headers.etag })]);
  const answer = await c.list('viewer', '"old"');
  assert.deepEqual(answer, { status: 200, tag: LIST.headers.etag, body: LIST.body });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, `${ORIGIN}/api/portal/contributions/chino?schema=1`);
  assert.deepEqual(asked[0].headers, {
    Accept: 'application/json',
    Authorization: 'Bearer token-viewer',
    'Accept-Language': 'de-CH, de;q=0.9',
    'If-None-Match': '"old"',
  });
  assert.equal(asked[0].init.method, 'GET');
  assert.equal(asked[0].init.credentials, 'omit', 'no cookie goes');
  assert.equal(asked[0].init.redirect, 'manual', 'no redirect is followed');
  assert.equal(asked[0].init.cache, 'no-store');
  assert.deepEqual(looked, ['viewer'], 'the bearer of the account asked for, not of whoever is active');
  // No tag, no languages: neither header.
  const bare = calls([json(200, LIST.body)], bearers(), '');
  await bare.c.list('viewer', null);
  assert.deepEqual(bare.asked[0].headers, { Accept: 'application/json', Authorization: 'Bearer token-viewer' });
});

test('19.C17: what a read of the list comes to: the list and its tag, unchanged, a refusal, or a body that is no list', async () => {
  const { c } = calls([
    new Response(null, { status: 304 }),
    json(404, { code: 'no_such_contribution' }),
    json(502, { code: 'addon_failed' }),
    new Response('<html>', { status: 200 }),
    json(200, ['not', 'an', 'object']),
    json(200, LIST.body),
    opaqueRedirect(),
  ]);
  assert.deepEqual(await c.list('viewer', '"t"'), { status: 304 });
  assert.deepEqual(await c.list('viewer', null), { status: 404 });
  assert.deepEqual(await c.list('viewer', null), { status: 502 });
  assert.deepEqual(await c.list('viewer', null), { status: 0 });
  assert.deepEqual(await c.list('viewer', null), { status: 0 });
  assert.deepEqual(await c.list('viewer', null), { status: 200, tag: '', body: LIST.body });
  assert.deepEqual(await c.list('viewer', null), { status: 0 }, 'a redirect is an answer, never followed');
});

test('19.C17: a content is asked at its route with the bearer; a refusal is its status, an unreadable body none', async () => {
  const path = '/api/portal/contributions/chino/sample/find?words=sin';
  const body = recorded('find-sintel').body;
  const { c, asked } = calls([json(200, body), json(502, { code: 'addon_failed' }), new Response('nope', { status: 200 })]);
  assert.deepEqual(await c.content(path, 'viewer'), { status: 200, body });
  assert.equal(asked[0].url, ORIGIN + path);
  assert.equal(asked[0].headers.Authorization, 'Bearer token-viewer');
  assert.equal(asked[0].headers['If-None-Match'], undefined);
  assert.deepEqual(await c.content(path, 'viewer'), { status: 502, body: null });
  assert.deepEqual(await c.content(path, 'viewer'), { status: 200, body: null });
});

test('19.C17: a 401 is renewed once for the account asked, and sent again; refused again, it is the answer', async () => {
  const once = calls([json(401, {}), json(200, LIST.body, { ETag: '"t"' })]);
  assert.equal((await once.c.list('viewer', null)).status, 200);
  assert.deepEqual(once.renewed, ['viewer']);
  assert.deepEqual(once.asked.map((a) => a.headers.Authorization), ['Bearer token-viewer', 'Bearer renewed-viewer']);

  const twice = calls([json(401, {}), json(401, {})]);
  assert.deepEqual(await twice.c.list('viewer', null), { status: 401 });
  assert.deepEqual(twice.renewed, ['viewer'], 'renewed once, not again');
  assert.equal(twice.asked.length, 2);
  // A 403 is not renewed.
  const refused = calls([json(403, {})]);
  assert.deepEqual(await refused.c.content('/api/portal/contributions/chino/sample/kept', 'viewer'), { status: 403, body: null });
  assert.deepEqual(refused.renewed, []);
});

test('19.C17: where the sign-in service renews nothing, the 401 is the answer: portal-api was reached', async () => {
  const list = calls([json(401, {})], bearers({ renewTo: null }));
  assert.deepEqual(await list.c.list('viewer', null), { status: 401 });
  assert.deepEqual(list.renewed, ['viewer']);
  assert.equal(list.asked.length, 1, 'not sent again without a bearer');
  const content = calls([json(401, {})], bearers({ renewTo: null }));
  assert.deepEqual(await content.c.content('/api/portal/contributions/chino/sample/kept', 'viewer'), { status: 401, body: null });
  // A renewal that throws is a read nothing answered, as any throw on the way.
  const down = calls([json(401, {})], bearers({ renewThrows: true }));
  await assert.rejects(down.c.content('/api/portal/contributions/chino/sample/kept', 'viewer'));
});

test('19.C17: whatever goes wrong on the way is a rejected promise, never a throw: the bearer, the network, a body that stops', async () => {
  const look = calls([json(200, LIST.body)], bearers({ lookThrows: true }));
  const p = look.c.list('viewer', null);
  assert.ok(p instanceof Promise);
  await assert.rejects(p);
  assert.equal(look.asked.length, 0);
  const gone = calls([json(200, LIST.body)]);
  await assert.rejects(gone.c.list('gone', null), /no account/);
  assert.equal(gone.asked.length, 0, 'an account without a bearer asks nothing');
  const network = calls([new TypeError('Failed to fetch')]);
  await assert.rejects(network.c.list('viewer', null));
  const languages = contributionCalls({
    apiBase: () => API,
    bearers: bearers().b,
    languages: () => {
      throw new Error('navigator gone');
    },
    fetch: fake([json(200, LIST.body)]).doFetch,
  });
  assert.equal((await languages.list('viewer', null)).status, 200, 'languages that fail are none');
  const noServer = contributionCalls({ apiBase: () => null, bearers: bearers().b, languages: () => '', fetch: fake([]).doFetch });
  await assert.rejects(noServer.list('viewer', null));
});

test("19.C17: nothing but portal-api's contribution routes on the server's own origin is asked: the bearer goes nowhere else", async () => {
  for (const path of [
    '/api/v1/items',
    '/api/portal/apps/sample/',
    '/api/portal/contributions/chinox',
    '/api/portal/contributions/chino/../apps/x',
    '/api/portal/contributions/chino/sample/./find',
    '/api/portal/contributions/chino//find',
    '/api/portal/contributions/chino/sample/find#x',
    '/api/portal/contributions/chino/sample/find?words=<script>',
    '/api/portal/contributions/chino/sample/find?words=a b',
    '//elsewhere.example/api/portal/contributions/chino',
    'https://elsewhere.example/api/portal/contributions/chino/sample/find',
    '/api/portal/contributions/chino/sample/find\\..\\x',
    '/api/portal/contributions/chino/s%2e%2e/x',
  ]) {
    assert.equal(isContributionRoute(path) && contributionAddress(API, path) !== null, false, path);
    const { c, asked } = calls([json(200, {})]);
    await assert.rejects(c.content(path, 'viewer'), undefined, path);
    assert.equal(asked.length, 0, path);
  }
  for (const path of [
    '/api/portal/contributions/chino',
    '/api/portal/contributions/chino?schema=1',
    '/api/portal/contributions/chino/sample/find?words=the+long+way+home',
    '/api/portal/contributions/chino/sample/title?id=3&kind=movie',
    '/api/portal/contributions/chino/sample/find?words=%C3%A9t%C3%A9',
    A_SEAL,
  ]) {
    assert.equal(isContributionRoute(path), true, path);
    assert.equal(contributionAddress(API, path), ORIGIN + path, path);
  }
  // The server's origin alone, whatever its API base's path.
  assert.equal(contributionAddress('http://192.0.2.1:8080/api/', '/api/portal/contributions/chino'), 'http://192.0.2.1:8080/api/portal/contributions/chino');
  assert.equal(contributionAddress('ftp://media.example.org/api', '/api/portal/contributions/chino'), null);
  assert.equal(contributionAddress('not an address', '/api/portal/contributions/chino'), null);
  assert.equal(contributionAddress(null, '/api/portal/contributions/chino'), null);
  assert.equal(jsonObjectOf('{"a":1}')?.a, 1);
  assert.equal(jsonObjectOf('[1]'), null);
  assert.equal(jsonObjectOf('null'), null);
  assert.equal(jsonObjectOf(''), null);
});

// ─── pictures ────────────────────────────────────────────────────────────────

function png(status = 200, type = 'image/png'): Response {
  return new Response(new Uint8Array([137, 80, 78, 71]), { status, headers: { 'Content-Type': type } });
}

test('19.C17: a picture is asked without a bearer, a cookie, a referrer or the cache, follows no redirect, and shows as an object URL', async () => {
  const { asked, doFetch } = fake([png()]);
  const made: Blob[] = [];
  const url = await loadPicture(API, A_SEAL, (b) => {
    made.push(b);
    return 'blob:picture';
  }, doFetch);
  assert.equal(url, 'blob:picture');
  assert.equal(made.length, 1);
  assert.equal(made[0].size, 4);
  assert.equal(asked[0].url, ORIGIN + A_SEAL);
  assert.deepEqual(asked[0].headers, {}, 'no Authorization, no stream token');
  assert.equal(asked[0].url.indexOf('stream='), -1);
  assert.equal(asked[0].init.credentials, 'omit');
  assert.equal(asked[0].init.cache, 'no-store');
  assert.equal(asked[0].init.redirect, 'error');
  assert.equal(asked[0].init.referrerPolicy, 'no-referrer');
  assert.equal(PICTURE_REQUEST.credentials, 'omit');
});

test("19.C17: a picture that isn't sealed, isn't there, isn't one, or doesn't come is the stand-in, and asks nothing where it isn't sealed", async () => {
  const toUrl = () => 'blob:x';
  for (const path of ['', 'https://elsewhere.example/a.png', '/api/v1/items/1/poster', '/api/portal/contributions/chino/../x', '/api/portal/contributions/chino?schema=1']) {
    const { asked, doFetch } = fake([png()]);
    assert.equal(await loadPicture(API, path, toUrl, doFetch), null, path);
    assert.equal(asked.length, 0, path);
  }
  assert.equal(await loadPicture(null, A_SEAL, toUrl, fake([png()]).doFetch), null);
  assert.equal(await loadPicture(API, A_SEAL, toUrl, fake([png(404)]).doFetch), null);
  assert.equal(await loadPicture(API, A_SEAL, toUrl, fake([png(200, 'text/html')]).doFetch), null);
  assert.equal(await loadPicture(API, A_SEAL, toUrl, fake([new TypeError('redirect')]).doFetch), null);
  const throwing = () => {
    throw new Error('no object URLs');
  };
  assert.equal(await loadPicture(API, A_SEAL, throwing, fake([png()]).doFetch), null);
});
