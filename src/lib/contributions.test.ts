// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTRIBUTIONS_LIST_PATH,
  CONTRIBUTIONS_POLL_MS,
  CUT,
  KEPT_LIST_KEY,
  LIST_TITLE_LIMIT,
  NOT_SHOWN,
  NO_CONTRIBUTIONS,
  SLOT_LIMITS,
  ContributionsStore,
  contributionListOf,
  findContribution,
  inSlot,
  keptListsIn,
  plainText,
  type ContributionsParts,
  type KeptList,
  type KeptLists,
  type ListAnswer,
  type ListSubject,
} from './contributions.ts';

// What the server's addons add to the app (docs/chino, addons in the apps,
// 19.8, change 19.C17), against what portal-api answered with the sample
// addon installed (tests/fixtures/recorded/, recorded for chino-web).

function recorded(name: string): { status: number; headers: Record<string, string>; body: any } {
  return JSON.parse(readFileSync(new URL(`../../tests/fixtures/recorded/${name}.json`, import.meta.url), 'utf8'));
}

const LIST = recorded('list');
const NONE = recorded('list-none');
const TAG: string = LIST.headers.etag;
const SERVER = 'https://media.example.org/api';
const OTHER_SERVER = 'https://other.example.org/api';

class Local {
  map = new Map<string, string>();
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, v);
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
}

/** A promise the test settles by hand. */
function later<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A TV: a server, an account active, what the server offers, and a fetch
 *  that answers as the test says. */
function tv(opts: { offered?: boolean | null; account?: string | null; server?: string; local?: Local } = {}) {
  const state = {
    offered: opts.offered === undefined ? true : opts.offered,
    account: opts.account === undefined ? 'viewer' : opts.account,
    server: opts.server ?? SERVER,
    learnt: 0,
    learn: null as null | (() => void),
  };
  const local = opts.local ?? new Local();
  const asked: { account: string; tag: string | null }[] = [];
  let answer: (account: string, tag: string | null) => Promise<ListAnswer> = async () => ({
    status: 200,
    tag: TAG,
    body: LIST.body,
  });
  const parts: ContributionsParts = {
    offered: () => state.offered,
    learnOffered: async () => {
      state.learnt++;
      state.learn?.();
    },
    subject: () => (state.account ? { server: state.server, account: state.account } : null),
    fetch: (account, tag) => {
      asked.push({ account, tag });
      return answer(account, tag);
    },
    kept: keptListsIn(local),
  };
  const store = new ContributionsStore(parts);
  return {
    state,
    local,
    asked,
    parts,
    store,
    answers(fn: typeof answer) {
      answer = fn;
    },
    keys: () => store.view().contributions.map((c) => c.key),
  };
}

function keptOf(local: Local): KeptList | null {
  const raw = local.getItem(KEPT_LIST_KEY);
  return raw ? JSON.parse(raw) : null;
}

// ─── the list ────────────────────────────────────────────────────────────────

test("19.C17: the sample addon's list reads whole, in the order portal-api gives it", () => {
  const list = contributionListOf(LIST.body)!;
  assert.equal(list.schema, 1);
  assert.equal(list.readAt, LIST.body.readAt);
  assert.deepEqual(
    list.contributions.map((c) => [c.key, c.slot, c.template, c.title, c.icon]),
    [
      ['find', 'search.group', 'cards', 'open titles', 'puzzle'],
      ['about', 'title.section', 'facts', 'about this open title', 'puzzle'],
      ['more', 'title.section', 'cards', 'more open titles', 'puzzle'],
      ['discover', 'page', 'rows', 'discover', 'globe'],
      ['kept', 'page', 'list', 'kept', 'list-video'],
      ['title', 'detail', 'detail', '', 'puzzle'],
    ],
  );
  for (const c of list.contributions) assert.equal(c.addonTitle, 'Sample addon');
  assert.deepEqual(inSlot(list.contributions, 'page').map((c) => c.key), ['discover', 'kept']);
  assert.equal(findContribution(list.contributions, 'sample', 'kept')?.template, 'list');
  assert.equal(findContribution(list.contributions, 'sample', 'nope'), null);
  assert.equal(findContribution(list.contributions, 'other', 'kept'), null);
  assert.equal(CONTRIBUTIONS_LIST_PATH, '/api/portal/contributions/chino?schema=1');
  assert.equal(CONTRIBUTIONS_POLL_MS, 300_000);
});

test("19.C17: a contribution whose slot or template the TV doesn't know is left out whole, and an unknown field is ignored", () => {
  const base = { addon: 'sample', addonTitle: 'Sample addon', key: 'k', slot: 'page', template: 'rows', title: 'a page' };
  const read = (c: object) => contributionListOf({ schema: 1, contributions: [c] })!.contributions;
  assert.equal(read(base).length, 1);
  assert.equal(read({ ...base, slot: 'home.hero' }).length, 0, 'a slot it does not know');
  assert.equal(read({ ...base, template: 'cards' }).length, 0, 'a template the slot does not take');
  assert.equal(read({ ...base, addon: 'Not A Key' }).length, 0);
  assert.equal(read({ ...base, key: '9lives' }).length, 0);
  assert.equal(read({ ...base, title: '   ' }).length, 0, 'a page without a title');
  assert.equal(read({ ...base, slot: 'detail', template: 'detail', title: '' }).length, 1, 'a page for one thing has none');
  assert.deepEqual(read({ ...base, colour: 'red' }), read(base));
  // Named twice: the first.
  const twice = contributionListOf({ schema: 1, contributions: [base, { ...base, title: 'again' }] })!;
  assert.deepEqual(twice.contributions.map((c) => c.title), ['a page']);
  // Its addon's name where the list gives none is its key.
  assert.equal(read({ ...base, addonTitle: '' })[0].addonTitle, 'sample');
  // Not a list at all, or a newer schema than the TV asked with.
  for (const raw of [null, [], 'list', { schema: 2, contributions: [base] }, { schema: 0 }, { schema: 1.5 }, {}]) {
    assert.equal(contributionListOf(raw), null, JSON.stringify(raw));
  }
  assert.deepEqual(contributionListOf({ schema: 1, newer: [{ addon: 'a', key: 'b' }, { addon: 1 }] })!.newer, [{ addon: 'a', key: 'b' }]);
});

test('19.C17: of a slot, as many as the TV shows of all addons: two groups, three sections, four pages', () => {
  assert.deepEqual(SLOT_LIMITS, { 'search.group': 2, 'title.section': 3, page: 4 });
  const many = (slot: string, template: string) =>
    Array.from({ length: 6 }, (_, i) => ({ addon: `a${i}`, key: template, slot, template, title: `t${i}` }));
  const list = contributionListOf({
    schema: 1,
    contributions: [...many('search.group', 'cards'), ...many('title.section', 'facts'), ...many('page', 'list'), ...many('detail', 'detail')],
  })!;
  const count = (slot: string) => list.contributions.filter((c) => c.slot === slot).length;
  assert.deepEqual([count('search.group'), count('title.section'), count('page'), count('detail')], [2, 3, 4, 6]);
  assert.deepEqual(inSlot(list.contributions, 'page').map((c) => c.addon), ['a0', 'a1', 'a2', 'a3']);
});

test('19.C17: a title and an addon\'s name are plain text, cut at 40 characters with "…" in code points', () => {
  assert.equal(LIST_TITLE_LIMIT, 40);
  assert.equal(plainText('a\u0000b\u0007c\u001bd\u007fe\u0085f', 80), 'a b c d e f');
  assert.equal(plainText('ready \u202eevil\u202c \u2066x\u2069 \u200fy\u061c', 80), 'ready  evil   x   y ');
  assert.equal(plainText('one\u2028two\u2029three\nfour\tfive', 80), 'one two three four five');
  assert.equal(plainText('<b>bold</b> &amp;', 80), '<b>bold</b> &amp;');
  assert.equal(plainText('\u0000 \n', 80), '');
  assert.equal(plainText(42, 80), '');
  const long = 'x'.repeat(41);
  assert.equal(plainText(long, 40), 'x'.repeat(39) + CUT);
  assert.equal(Array.from(plainText(long, 40)).length, 40);
  assert.equal(plainText('x'.repeat(40), 40), 'x'.repeat(40));
  // An emoji is one character, not two halves.
  const faces = '😀'.repeat(41);
  assert.equal(plainText(faces, 40), '😀'.repeat(39) + CUT);
  const list = contributionListOf({
    schema: 1,
    contributions: [{ addon: 'a', addonTitle: 'N'.repeat(50), key: 'k', slot: 'page', template: 'rows', title: `${'T'.repeat(45)}\u202e` }],
  })!;
  assert.equal(list.contributions[0].title, 'T'.repeat(39) + CUT);
  assert.equal(list.contributions[0].addonTitle, 'N'.repeat(39) + CUT);
});

test("19.C17: the plain text's pattern is one the oldest TVs' engines read: no property escape, no u flag", () => {
  // A pattern an engine can't parse stops the whole bundle on that TV.
  assert.equal(NOT_SHOWN.source.indexOf('\\p{'), -1);
  assert.equal(NOT_SHOWN.unicode, false);
  for (const c of ['\u0000', '\u001f', '\u007f', '\u0080', '\u009f', '\u061c', '\u200e', '\u200f', '\u202a', '\u202e', '\u2066', '\u2069', '\u2028', '\u2029']) {
    assert.equal(plainText(`a${c}b`, 10), 'a b', c.charCodeAt(0).toString(16));
  }
  for (const c of ['\u00a0', '\u00e9', '\u200d', '\u2070', '\ufeff']) assert.equal(plainText(`a${c}b`, 10), `a${c}b`);
  const source = readFileSync(new URL('./contributions.ts', import.meta.url), 'utf8');
  assert.equal(source.indexOf('\\p{'), -1);
});

// ─── when it is asked ────────────────────────────────────────────────────────

test('19.C17: where the server does not say features.extensions, nothing is asked and nothing shows, and a copy kept goes', async () => {
  const t = tv({ offered: false });
  t.local.setItem(KEPT_LIST_KEY, JSON.stringify({ server: SERVER, account: 'viewer', tag: TAG, body: LIST.body }));
  t.store.accountChanged();
  assert.equal(t.store.view().known.kind, 'off');
  assert.deepEqual(t.keys(), []);
  await t.store.read();
  assert.deepEqual(t.asked, []);
  assert.equal(keptOf(t.local), null);
  assert.deepEqual(t.keys(), []);
});

test('19.C17: before the server said what it offers, it is asked first; where it still has not, nothing shows and the copy stays', async () => {
  const t = tv({ offered: null });
  t.local.setItem(KEPT_LIST_KEY, JSON.stringify({ server: SERVER, account: 'viewer', tag: TAG, body: LIST.body }));
  t.store.accountChanged();
  // The copy is drawn at once.
  assert.equal(t.keys().length, 6);
  await t.store.read();
  assert.equal(t.state.learnt, 1);
  assert.deepEqual(t.asked, []);
  assert.equal(t.store.view().known.kind, 'unreachable');
  assert.deepEqual(t.keys(), []);
  assert.ok(keptOf(t.local));
  // It says so: the list is asked.
  t.state.learn = () => {
    t.state.offered = true;
  };
  await t.store.read();
  assert.equal(t.state.learnt, 2);
  assert.deepEqual(t.asked, [{ account: 'viewer', tag: TAG }]);
  assert.equal(t.store.view().known.kind, 'answered');
  assert.equal(t.keys().length, 6);
});

test('19.C17: before anyone is active nothing is asked', async () => {
  const t = tv({ account: null });
  t.store.accountChanged();
  await t.store.read();
  assert.deepEqual(t.asked, []);
  assert.equal(t.store.view(), NO_CONTRIBUTIONS);
  assert.equal(t.store.view().known.kind, 'waiting');
});

// ─── keeping ─────────────────────────────────────────────────────────────────

test('19.C17: the list is kept for the server and the account with its tag, drawn at once on the next start, and a 304 keeps it', async () => {
  const t = tv();
  t.store.accountChanged();
  await t.store.read();
  assert.deepEqual(t.asked, [{ account: 'viewer', tag: null }]);
  assert.equal(t.keys().length, 6);
  const kept = keptOf(t.local)!;
  assert.deepEqual([kept.server, kept.account, kept.tag], [SERVER, 'viewer', TAG]);
  assert.deepEqual(kept.body, LIST.body);

  // The next start: drawn before anything is answered, asked with the tag.
  const again = tv({ local: t.local });
  again.store.accountChanged();
  assert.equal(again.keys().length, 6);
  assert.equal(again.store.view().readAt, LIST.body.readAt);
  again.answers(async () => ({ status: 304 }));
  await again.store.read();
  assert.deepEqual(again.asked, [{ account: 'viewer', tag: TAG }]);
  assert.equal(again.keys().length, 6);
  assert.equal(again.store.view().known.kind, 'answered');
  assert.equal(keptOf(again.local)!.tag, TAG);
});

test('19.C17: an answer that differs replaces what shows, the copy and its tag; a view is the same object while unchanged', async () => {
  const t = tv();
  t.store.accountChanged();
  await t.store.read();
  const first = t.store.view();
  let heard = 0;
  t.store.subscribe(() => heard++);
  await t.store.read();
  assert.equal(t.store.view(), first, 'the same list again is the same view');
  assert.equal(heard, 0);
  t.answers(async () => ({ status: 200, tag: '"other"', body: NONE.body }));
  await t.store.read();
  assert.deepEqual(t.keys(), []);
  assert.equal(heard, 1);
  assert.equal(keptOf(t.local)!.tag, '"other"');
  assert.deepEqual(keptOf(t.local)!.body, NONE.body);
  assert.equal(t.store.view().known.kind, 'answered');
});

test('19.C17: a read the server answered with an error keeps what shows; before any answer it says why; a 404 is no list at all', async () => {
  const t = tv();
  t.store.accountChanged();
  t.answers(async () => ({ status: 502 }));
  await t.store.read();
  assert.deepEqual(t.store.view().known, { kind: 'failed', status: 502 });
  t.answers(async () => ({ status: 200, tag: '', body: { not: 'a list' } }));
  await t.store.read();
  assert.deepEqual(t.store.view().known, { kind: 'failed', status: 0 }, 'a body that is no list is the server failing');

  t.answers(async () => ({ status: 200, tag: TAG, body: LIST.body }));
  await t.store.read();
  t.answers(async () => ({ status: 500 }));
  await t.store.read();
  assert.equal(t.keys().length, 6, 'an error keeps what shows');
  assert.equal(t.store.view().known.kind, 'answered');
  assert.ok(keptOf(t.local));

  t.answers(async () => ({ status: 404 }));
  await t.store.read();
  assert.deepEqual(t.keys(), []);
  assert.equal(keptOf(t.local), null);
  assert.equal(t.store.view().known.kind, 'answered');
});

test("19.C17: while the server can't be reached nothing shows, the copy stays, and the next answer shows again", async () => {
  const t = tv();
  t.store.accountChanged();
  await t.store.read();
  t.answers(async () => {
    throw new TypeError('Failed to fetch');
  });
  await t.store.read();
  assert.equal(t.store.view().known.kind, 'unreachable');
  assert.deepEqual(t.keys(), []);
  assert.ok(keptOf(t.local));
  t.answers(async () => ({ status: 304 }));
  await t.store.read();
  assert.equal(t.keys().length, 6);
  assert.equal(t.store.view().known.kind, 'answered');
});

test("19.C17: another account's list never shows: choosing it drops the copy of the one before", async () => {
  const t = tv();
  t.store.accountChanged();
  await t.store.read();
  t.state.account = 'other';
  t.store.accountChanged();
  assert.deepEqual(t.keys(), []);
  assert.equal(t.store.view().known.kind, 'waiting');
  assert.equal(keptOf(t.local), null);
  t.answers(async () => ({ status: 200, tag: '"b"', body: NONE.body }));
  await t.store.read();
  assert.deepEqual(t.asked.map((a) => a.account), ['viewer', 'other']);
  assert.equal(keptOf(t.local)!.account, 'other');
  // Back to the first: its list is asked again, without a tag.
  t.state.account = 'viewer';
  t.store.accountChanged();
  assert.deepEqual(t.keys(), []);
  assert.equal(t.store.view().known.kind, 'waiting', 'that it was answered went with its list');
  t.answers(async () => ({ status: 200, tag: TAG, body: LIST.body }));
  await t.store.read();
  assert.deepEqual(t.asked[2], { account: 'viewer', tag: null });
  assert.equal(t.keys().length, 6);
});

test("19.C17: another server's copy is never drawn, and is dropped once the TV is with another server", async () => {
  const local = new Local();
  local.setItem(KEPT_LIST_KEY, JSON.stringify({ server: OTHER_SERVER, account: 'viewer', tag: TAG, body: LIST.body }));
  const t = tv({ local });
  assert.deepEqual(t.store.viewNow().contributions, []);
  t.store.accountChanged();
  assert.equal(keptOf(local), null);
  await t.store.read();
  assert.deepEqual(t.asked, [{ account: 'viewer', tag: null }]);
});

test('19.C17: an answer that comes once another account is chosen, or the server changed, keeps nothing and drops nothing', async () => {
  for (const change of ['account', 'server'] as const) {
    const t = tv();
    t.store.accountChanged();
    await t.store.read();
    const pending = later<ListAnswer>();
    t.answers(() => pending.promise);
    const reading = t.store.read();
    if (change === 'account') t.state.account = 'other';
    else t.state.server = OTHER_SERVER;
    t.store.accountChanged();
    pending.resolve({ status: 404 });
    await reading;
    assert.deepEqual(t.keys(), [], change);
    assert.equal(t.store.view().known.kind, 'waiting', change);
    // The 404 dropped nothing of the one now active either.
    const now = later<ListAnswer>();
    t.answers(() => now.promise);
    const next = t.store.read();
    now.resolve({ status: 200, tag: TAG, body: LIST.body });
    await next;
    const out = later<ListAnswer>();
    t.answers(() => out.promise);
    const stale = t.store.read();
    if (change === 'account') t.state.account = 'viewer';
    else t.state.server = SERVER;
    t.store.accountChanged();
    out.reject(new TypeError('Failed to fetch'));
    await stale;
    assert.notEqual(t.store.view().known.kind, 'unreachable', `${change}: a late failure marks nothing`);
  }
});

test('19.C17: the server before that says too late that it has no answer marks nothing on the one connected since', async () => {
  // Asked what it offers, the server doesn't answer before another is
  // connected, whose own read is still out.
  const t = tv({ offered: null });
  const answered = later<void>();
  t.parts.learnOffered = () => answered.promise;
  t.store.accountChanged();
  const reading = t.store.read();
  t.state.server = OTHER_SERVER;
  t.store.accountChanged();
  answered.resolve();
  await reading;
  assert.equal(t.store.view().known.kind, 'waiting');
  // Where it is still the one connected, it can't be reached - for another
  // account chosen meanwhile too.
  const u = tv({ offered: null });
  const failed = later<void>();
  u.parts.learnOffered = () => failed.promise;
  u.store.accountChanged();
  const asked = u.store.read();
  u.state.account = 'other';
  u.store.accountChanged();
  failed.resolve();
  await asked;
  assert.equal(u.store.view().known.kind, 'unreachable');
});

test('19.C17: the answer of the read asked last is the one kept, whichever comes first', async () => {
  const t = tv();
  t.store.accountChanged();
  const first = later<ListAnswer>();
  const second = later<ListAnswer>();
  const answers = [first, second];
  t.answers(() => answers.shift()!.promise);
  const a = t.store.read();
  const b = t.store.read();
  second.resolve({ status: 200, tag: '"new"', body: NONE.body });
  await b;
  first.resolve({ status: 200, tag: '"old"', body: LIST.body });
  await a;
  assert.deepEqual(t.keys(), []);
  assert.equal(keptOf(t.local)!.tag, '"new"');
});

test('19.C17: an account that leaves the TV takes its list along, kept or shown, and a read still out keeps nothing', async () => {
  const t = tv();
  t.store.accountChanged();
  await t.store.read();
  const pending = later<ListAnswer>();
  t.answers(() => pending.promise);
  const reading = t.store.read();
  t.store.forget('viewer');
  assert.deepEqual(t.keys(), []);
  assert.equal(keptOf(t.local), null);
  pending.resolve({ status: 200, tag: TAG, body: LIST.body });
  await reading;
  assert.deepEqual(t.keys(), []);
  assert.equal(keptOf(t.local), null);
  // A copy kept from an earlier start, which no read of this one touched.
  const local = new Local();
  local.setItem(KEPT_LIST_KEY, JSON.stringify({ server: OTHER_SERVER, account: 'gone', tag: TAG, body: LIST.body }));
  const u = tv({ local, account: null });
  u.store.forget('gone');
  assert.equal(keptOf(local), null);
  // Another account's copy stays.
  local.setItem(KEPT_LIST_KEY, JSON.stringify({ server: SERVER, account: 'stays', tag: TAG, body: LIST.body }));
  u.store.forget('gone');
  assert.ok(keptOf(local));
});

test('19.C17: nothing a part throws escapes a read or a change: storage, the account, the fetch', async () => {
  const throwing: KeptLists = {
    read() {
      throw new Error('storage off');
    },
    keep() {
      throw new Error('storage full');
    },
    drop() {
      throw new Error('storage off');
    },
    dropAllBut() {
      throw new Error('storage off');
    },
  };
  let subjectThrows = false;
  const parts: ContributionsParts = {
    offered: () => true,
    learnOffered: async () => undefined,
    subject: (): ListSubject | null => {
      if (subjectThrows) throw new Error('accounts unreadable');
      return { server: SERVER, account: 'viewer' };
    },
    fetch: async () => ({ status: 200, tag: TAG, body: LIST.body }),
    kept: throwing,
  };
  const store = new ContributionsStore(parts);
  store.accountChanged();
  await store.read();
  assert.equal(store.view().contributions.length, 6, 'held for this start where it could not be kept');
  store.forget('viewer');
  // A fetch that throws before it returns a promise.
  const sync = new ContributionsStore({
    ...parts,
    fetch: () => {
      throw new Error('no bearer');
    },
  });
  sync.accountChanged();
  await sync.read();
  assert.equal(sync.view().known.kind, 'unreachable');
  // Asking what the server offers fails.
  const unsure = new ContributionsStore({
    ...parts,
    offered: () => null,
    learnOffered: async () => {
      throw new Error('config unreadable');
    },
  });
  await unsure.read();
  assert.equal(unsure.view().known.kind, 'unreachable');
  subjectThrows = true;
  store.accountChanged();
  await store.read();
  assert.deepEqual(store.view().contributions, []);
  // A listener that throws is its own.
  const t = tv();
  t.store.subscribe(() => {
    throw new Error('listener');
  });
  t.store.accountChanged();
  await t.store.read();
  assert.equal(t.keys().length, 6);
});

test('19.C17: the one copy in localStorage: kept in the place of any other, dropped only where it is theirs', () => {
  const local = new Local();
  const kept = keptListsIn(local);
  assert.equal(kept.read(), null);
  kept.keep({ server: SERVER, account: 'a', tag: 't', body: { schema: 1 } });
  kept.keep({ server: SERVER, account: 'b', tag: 'u', body: { schema: 1 } });
  assert.deepEqual(kept.read(), { server: SERVER, account: 'b', tag: 'u', body: { schema: 1 } });
  kept.drop({ server: SERVER, account: 'a' });
  assert.ok(kept.read());
  kept.drop({ server: OTHER_SERVER, account: 'b' });
  assert.ok(kept.read());
  kept.dropAllBut({ server: SERVER, account: 'b' });
  assert.ok(kept.read());
  kept.dropAllBut(null);
  assert.equal(kept.read(), null);
  // A copy the TV can't read is nobody's.
  local.setItem(KEPT_LIST_KEY, '{not json');
  assert.equal(kept.read(), null);
  kept.dropAllBut({ server: SERVER, account: 'b' });
  assert.equal(local.getItem(KEPT_LIST_KEY), null);
  local.setItem(KEPT_LIST_KEY, JSON.stringify({ server: SERVER }));
  assert.equal(kept.read(), null);
});
