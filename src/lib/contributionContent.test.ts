// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contributionListOf, findContribution, type Contribution } from './contributions.ts';
import {
  BLOCKS_AFTER_MS,
  CONTENT_LIMITS,
  COULDNT_LOAD_PAGE,
  ContentPlace,
  GROUP_WITHIN_MS,
  NOTHING_HERE_YET,
  NOT_ANSWERED_IN_TIME,
  TRY_AGAIN,
  agoText,
  answerWithin,
  cardsShown,
  contentOf,
  contentPath,
  dayText,
  didntAnswer,
  failedReason,
  isEmpty,
  pageOpenOf,
  pictureOf,
  readContent,
  shownFor,
  valueText,
  type Content,
  type ContentAnswer,
  type ContentRead,
  type Place,
  type Timers,
} from './contributionContent.ts';
import { CANT_REACH_SERVER } from './requests.ts';

// A contribution's content and its states (docs/chino, addons in the apps,
// 19.6 and 19.12, change 19.C17), against what portal-api answered with the
// sample addon installed (tests/fixtures/recorded/).

function recorded(name: string): { status: number; request: { path: string }; body: any } {
  return JSON.parse(readFileSync(new URL(`../../tests/fixtures/recorded/${name}.json`, import.meta.url), 'utf8'));
}

function bodyOf(name: string): Record<string, any> {
  return JSON.parse(JSON.stringify(recorded(name).body));
}

const LIST = contributionListOf(recorded('list').body)!;
function contribution(key: string): Contribution {
  const c = findContribution(LIST.contributions, 'sample', key);
  assert.ok(c, key);
  return c;
}
const FIND = contribution('find');
const ABOUT = contribution('about');
const MORE = contribution('more');
const DISCOVER = contribution('discover');
const KEPT = contribution('kept');
const TITLE = contribution('title');
const ADDON = FIND.addonTitle;

function content(c: Contribution, name: string): Content {
  const got = contentOf(recorded(name).body, c);
  assert.ok(got, name);
  return got;
}

const answered = (c: Content): ContentRead => ({ phase: 'answered', content: c });
const LOADING: ContentRead = { phase: 'loading' };
const A_SEAL = '/api/portal/contributions/chino/sample/pictures/s1.abc_DEF-123';
const LONG = 'A text far longer than any field of a template holds: '.repeat(20);

// ─── the answers as they came ────────────────────────────────────────────────

test('19.C17: every recorded answer of the sample is one the TV reads whole', () => {
  const cards = content(FIND, 'find-el');
  assert.ok(cards.template === 'cards');
  assert.deepEqual(
    cards.items.map((c) => [c.title, c.line, c.badge]),
    [
      ['Elephants Dream', '2006', null],
      ['Sintel', '2010', null],
      ['Tears of Steel', '2012', null],
    ],
  );
  for (const c of cards.items) assert.match(c.picture, /^\/api\/portal\/contributions\/chino\/sample\/pictures\/s1\./);
  assert.deepEqual(cards.items[0].open, { key: 'title', with: { id: '2', kind: 'movie' } });

  const kept = content(FIND, 'find-sintel-kept');
  assert.ok(kept.template === 'cards');
  assert.deepEqual(kept.items[0].badge, { text: 'kept', tone: 'green' });
  assert.deepEqual(kept.items[0].open, { item: 'demo-sintel' });

  const facts = content(ABOUT, 'about-sintel-kept');
  assert.deepEqual(facts, {
    template: 'facts',
    facts: [
      { label: 'year', text: '2010', time: '' },
      { label: 'kind', text: 'film', time: '' },
      { label: 'kept', text: '', time: bodyOf('about-sintel-kept').facts[2].time },
    ],
  });

  const rows = content(DISCOVER, 'discover');
  assert.ok(rows.template === 'rows');
  assert.deepEqual(rows.rows.map((r) => [r.title, r.items.length]), [['short films', 7], ['a series', 1]]);
  assert.deepEqual(rows.rows[1].items[0].badge, { text: '6 episodes', tone: 'neutral' });
  assert.equal(rows.empty, 'Nothing to discover yet.');

  const list = content(KEPT, 'kept');
  assert.ok(list.template === 'list');
  assert.deepEqual(list.items.map((i) => i.title), ['Pioneer One', 'Tears of Steel', 'Sintel']);
  const row = list.items[1];
  assert.equal(row.line, '2012');
  assert.equal(row.note, 'In a future Amsterdam, a group of scientists tries to save the world from an ar…');
  assert.deepEqual(row.status, { text: 'kept', state: 'success' });
  assert.match(row.time, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(row.actions, [
    { key: 'let-go', label: 'let go', with: { id: 4 }, danger: true, confirm: 'Let go of Tears of Steel? It leaves the titles you kept.' },
  ]);

  const detail = content(TITLE, 'title-sintel');
  assert.ok(detail.template === 'detail');
  const d = detail.detail;
  assert.equal(d.title, 'Sintel');
  assert.deepEqual(d.facts.map((f) => f.text), ['2010', 'film']);
  assert.equal(d.text, 'A young woman searches the land for the baby dragon she once cared for.');
  assert.equal(d.status, null);
  assert.deepEqual(d.actions, [{ key: 'keep', label: 'keep', with: { id: 3 }, danger: false, confirm: '' }]);
  assert.deepEqual(d.sections.map((s) => [s.title, s.items.length]), [['more open titles', 7]]);
  const keptDetail = content(TITLE, 'title-sintel-kept');
  assert.ok(keptDetail.template === 'detail');
  assert.deepEqual(keptDetail.detail.status, { text: 'kept', state: 'success' });
  assert.deepEqual(keptDetail.detail.sections.map((s) => s.title), ['more open titles', 'also kept']);
});

test('19.C17: a content of another template, addon or contribution than the list names is none - never half drawn', () => {
  const body = bodyOf('find-el');
  assert.equal(contentOf(body, MORE), null, 'another key');
  assert.equal(contentOf(body, { ...FIND, addon: 'other' }), null, 'another addon');
  assert.equal(contentOf({ ...body, template: 'list' }, FIND), null, 'another template');
  assert.equal(contentOf(null, FIND), null);
  assert.equal(contentOf([body], FIND), null);
  assert.equal(contentOf('cards', FIND), null);
  const extra = contentOf({ ...body, colour: '#f00', items: body.items.map((i: object) => ({ ...i, size: 'huge' })) }, FIND);
  assert.deepEqual(extra, contentOf(body, FIND));
});

// ─── asking ──────────────────────────────────────────────────────────────────

test("19.C17: a content is asked at portal-api's route, with the values its place hands over in the query", () => {
  assert.equal(contentPath(FIND, { words: 'sin' }), '/api/portal/contributions/chino/sample/find?words=sin');
  assert.equal(contentPath(FIND, { words: 'the long way home' }), '/api/portal/contributions/chino/sample/find?words=the+long+way+home');
  assert.equal(contentPath(ABOUT, { title: 'demo-sintel' }), '/api/portal/contributions/chino/sample/about?title=demo-sintel');
  assert.equal(contentPath(TITLE, { kind: 'movie', id: '3' }), '/api/portal/contributions/chino/sample/title?id=3&kind=movie');
  assert.equal(contentPath(DISCOVER), '/api/portal/contributions/chino/sample/discover');
  assert.equal(contentPath({ addon: 'a/../b', key: 'k?x' }, {}), '/api/portal/contributions/chino/a%2F..%2Fb/k%3Fx');
  assert.equal(contentPath(FIND, { words: 'el' }), recorded('find-el').request.path);
  assert.equal(contentPath(TITLE, { kind: 'movie', id: '3' }).split('?')[0], recorded('title-sintel').request.path.split('?')[0]);
});

function answering(name: string, asked: string[] = []): (path: string) => Promise<ContentAnswer> {
  const r = recorded(name);
  return async (path) => {
    asked.push(path);
    return { status: r.status, body: r.body };
  };
}

test('19.C17: what a read comes to: the content, the refusal, no answer, or an answer the TV cannot draw', async () => {
  const asked: string[] = [];
  const ok = await readContent(() => true, answering('title-sintel', asked), TITLE, { kind: 'movie', id: '3' });
  assert.equal(ok?.phase, 'answered');
  assert.deepEqual(asked, ['/api/portal/contributions/chino/sample/title?id=3&kind=movie']);
  assert.deepEqual(await readContent(() => true, answering('title-failed'), TITLE, {}), { phase: 'failed', status: 502 });
  assert.deepEqual(await readContent(() => true, answering('title-bad-value'), TITLE, {}), { phase: 'failed', status: 400 });
  assert.deepEqual(await readContent(() => true, answering('no-such'), TITLE, {}), { phase: 'failed', status: 404 });
  assert.deepEqual(await readContent(() => true, answering('about-no-title'), ABOUT, {}), { phase: 'failed', status: 404 });
  const unreachable = async (): Promise<ContentAnswer> => {
    throw new TypeError('Failed to fetch');
  };
  assert.deepEqual(await readContent(() => true, unreachable, TITLE, {}), { phase: 'failed', status: null });
  assert.deepEqual(await readContent(() => true, async () => ({ status: 200, body: null }), TITLE, {}), { phase: 'failed', status: 0 });
  assert.deepEqual(await readContent(() => true, answering('kept'), TITLE, {}), { phase: 'failed', status: 0 });
  // An account no longer active asks nothing; a look at it that throws is a
  // read that failed, and so is a fetch that throws before its promise.
  const none: string[] = [];
  assert.equal(await readContent(() => false, answering('title-sintel', none), TITLE, {}), null);
  assert.deepEqual(none, []);
  const lookThrows = () => {
    throw new Error('accounts unreadable');
  };
  assert.deepEqual(await readContent(lookThrows, answering('title-sintel'), TITLE, {}), { phase: 'failed', status: null });
  const fetchThrows = (): Promise<ContentAnswer> => {
    throw new Error('no bearer');
  };
  assert.deepEqual(await readContent(() => true, fetchThrows, TITLE, {}), { phase: 'failed', status: null });
});

// ─── each template's states (19.12) ──────────────────────────────────────────

function loading(place: Place) {
  return [shownFor(place, LOADING, ADDON, false), shownFor(place, LOADING, ADDON, true)];
}

test('19.C17: cards and facts - loading, empty and failed show nothing in a group or a section', () => {
  for (const place of ['group', 'section'] as const) {
    assert.deepEqual(loading(place), [{ shows: 'nothing' }, { shows: 'nothing' }], place);
    assert.deepEqual(shownFor(place, answered(content(FIND, 'find-none')), ADDON, true), { shows: 'nothing' }, place);
    assert.deepEqual(shownFor(place, answered(content(ABOUT, 'about-unknown')), ADDON, true), { shows: 'nothing' }, place);
    assert.deepEqual(shownFor(place, { phase: 'failed', status: 502 }, ADDON, true), { shows: 'nothing' }, place);
    assert.deepEqual(shownFor(place, { phase: 'failed', status: 404 }, ADDON, true), { shows: 'nothing' }, place);
    assert.deepEqual(shownFor(place, { phase: 'failed', status: null }, ADDON, true), { shows: 'nothing' }, place);
  }
  const shown = shownFor('group', answered(content(FIND, 'find-sintel')), ADDON, false);
  assert.equal(shown.shows, 'content');
  assert.equal(cardsShown(shown), 1);
  assert.equal(cardsShown({ shows: 'nothing' }), 0);
  assert.equal(cardsShown(shownFor('section', answered(content(ABOUT, 'about-sintel')), ADDON, true)), 0);
});

test('19.C17: a page - blank, then grey blocks after 0.4 s, then its content, "nothing here yet" with the addon\'s sentence, or why it couldn\'t load', () => {
  assert.equal(BLOCKS_AFTER_MS, 400);
  assert.deepEqual(loading('page'), [{ shows: 'nothing' }, { shows: 'blocks' }]);
  assert.equal(shownFor('page', answered(content(DISCOVER, 'discover')), ADDON, true).shows, 'content');
  assert.deepEqual(shownFor('page', answered(content(KEPT, 'kept-empty')), ADDON, true), {
    shows: 'empty',
    sentence: 'Keep a title on its page, and it is listed here.',
  });
  const noRows = bodyOf('discover');
  noRows.rows = [{ title: 'nothing in it', items: [] }];
  const rows = contentOf(noRows, DISCOVER)!;
  assert.ok(isEmpty(rows));
  assert.deepEqual(shownFor('page', answered(rows), ADDON, true), { shows: 'empty', sentence: 'Nothing to discover yet.' });
  assert.deepEqual(shownFor('page', { phase: 'failed', status: 502 }, ADDON, true), { shows: 'failed', reason: 'Sample addon didn\'t answer.' });
  assert.deepEqual(shownFor('page', { phase: 'failed', status: 0 }, ADDON, true), { shows: 'failed', reason: 'Sample addon didn\'t answer.' });
  assert.deepEqual(shownFor('page', { phase: 'failed', status: null }, ADDON, true), { shows: 'failed', reason: CANT_REACH_SERVER });
  assert.deepEqual(shownFor('page', { phase: 'failed', status: 404 }, ADDON, true), { shows: 'gone' });
  // A page for one thing is never empty.
  const bare = contentOf({ template: 'detail', addon: 'sample', key: 'title' }, TITLE)!;
  assert.equal(isEmpty(bare), false);
  assert.equal(shownFor('page', answered(bare), ADDON, true).shows, 'content');
});

test('19.C17: the words of the states, as section 19.13 writes them', () => {
  assert.equal(NOTHING_HERE_YET, 'nothing here yet');
  assert.equal(COULDNT_LOAD_PAGE, "couldn't load this page");
  assert.equal(TRY_AGAIN, 'try again');
  assert.equal(didntAnswer('requests'), "requests didn't answer.");
  assert.equal(failedReason(null, 'requests'), "Can't reach the server.");
  assert.equal(failedReason(503, 'requests'), "requests didn't answer.");
});

// ─── the texts, the pictures, the opens, the actions ─────────────────────────

test('19.C17: a too-long text is cut with "…", what would steer it is a space, and a missing picture is the stand-in', () => {
  const body = bodyOf('more-sintel');
  body.items[0].title = LONG;
  body.items[0].line = LONG;
  body.items[0].badge = { text: 'a very long badge', tone: 'violet' };
  delete body.items[1].picture;
  body.items[2].picture = 'https://elsewhere.example/poster.png';
  body.items[3].title = 'Two\nlines \u202eturned';
  const got = contentOf(body, MORE)!;
  assert.ok(got.template === 'cards');
  assert.equal(Array.from(got.items[0].title).length, CONTENT_LIMITS.cardTitle);
  assert.ok(got.items[0].title.endsWith('…'));
  assert.equal(Array.from(got.items[0].line).length, CONTENT_LIMITS.cardLine);
  assert.deepEqual(got.items[0].badge, { text: 'a very long…', tone: 'neutral' });
  assert.equal(got.items[1].picture, '');
  assert.equal(got.items[2].picture, '');
  assert.equal(got.items[3].title, 'Two lines  turned');
  // A card without a title is left out, and no room is kept for it.
  body.items[4].title = '';
  assert.equal((contentOf(body, MORE) as { items: unknown[] }).items.length, body.items.length - 1);
});

test('19.C17: a picture comes from the address portal-api sealed for the addon and from nowhere else', () => {
  assert.equal(pictureOf(A_SEAL, 'sample'), A_SEAL);
  for (const bad of [
    'https://elsewhere.example/a.png',
    '//elsewhere.example/a.png',
    'data:image/png;base64,AAAA',
    'javascript:alert(1)',
    '/api/portal/contributions/chino/other/pictures/s1.abc',
    // Another addon's, its key as long as this one's.
    '/api/portal/contributions/chino/simple/pictures/s1.abc',
    '/api/portal/contributions/chino/sample/pictures/../find',
    '/api/portal/contributions/chino/sample/pictures/s1.',
    '/api/portal/contributions/chino/sample/pictures/s0.abc',
    '/api/portal/contributions/chino/sample/pictures/s1.abc?x=1',
    '/api/portal/contributions/chino/sample/pictures/s1.a/b',
    `/api/portal/contributions/chino/sample/pictures/s1.${'a'.repeat(4097)}`,
    42,
    null,
  ]) {
    assert.equal(pictureOf(bad, 'sample'), '', String(bad));
  }
});

test('19.C17: what a card or a row opens: a library title, or a page for one thing with its values as text', () => {
  const card = (open: unknown) => contentOf({ template: 'cards', addon: 'sample', key: 'find', items: [{ title: 't', open }] }, FIND);
  const opens = (open: unknown) => {
    const c = card(open);
    return c && c.template === 'cards' ? (c.items[0] ? c.items[0].open : 'left out') : 'none';
  };
  assert.equal(opens(undefined), null);
  assert.equal(opens(null), null);
  assert.deepEqual(opens({ item: 'demo-sintel' }), { item: 'demo-sintel' });
  assert.deepEqual(opens({ key: 'title', with: { id: '3', kind: 'movie' } }), { key: 'title', with: { id: '3', kind: 'movie' } });
  for (const bad of [
    'https://elsewhere.example',
    { item: '../etc' },
    { item: 3 },
    { key: 'Title', with: {} },
    { key: 'title' },
    { key: 'title', with: { id: 3 } },
    { key: 'title', with: { 'bad-name': 'x' } },
    { key: 'title', with: { id: 'a\nb' } },
    { key: 'title', with: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`v${i}`, 'x'])) },
    { key: 'title', with: { id: 'x'.repeat(201) } },
  ]) {
    assert.equal(opens(bad), 'left out', JSON.stringify(bad));
  }
  assert.deepEqual(pageOpenOf({ key: 'title', with: { id: '3' } }), { key: 'title', with: { id: '3' } });
  assert.equal(pageOpenOf({ item: 'demo-sintel' }), null);
  assert.equal(pageOpenOf({ key: 'title', with: { id: 3 } }), null);
  assert.equal(valueText('x'.repeat(200)), true);
  assert.equal(valueText('x'.repeat(201)), false);
  assert.equal(valueText('a\u2028b'), false);
});

test("19.C17: an action's values are texts or whole numbers, eight at the most; an action of another shape, or a key twice, is left out", () => {
  const actions = (list: unknown) => {
    const c = contentOf({ template: 'detail', addon: 'sample', key: 'title', actions: list }, TITLE);
    return c && c.template === 'detail' ? c.detail.actions.map((a) => a.key) : [];
  };
  assert.deepEqual(actions([{ key: 'keep', label: 'keep', with: { id: 3, kind: 'movie' } }]), ['keep']);
  assert.deepEqual(actions([{ key: 'keep', label: 'keep', with: { id: 3.5 } }]), []);
  assert.deepEqual(actions([{ key: 'keep', label: 'keep', with: { id: 2 ** 53 } }]), []);
  assert.deepEqual(actions([{ key: 'keep', label: '' }]), []);
  assert.deepEqual(actions([{ key: 'Keep', label: 'keep' }]), []);
  assert.deepEqual(actions([{ key: 'keep', label: 'keep' }, { key: 'keep', label: 'again' }, { key: 'b', label: 'b' }, { key: 'c', label: 'c' }, { key: 'd', label: 'd' }]), ['keep', 'b', 'c']);
  const c = contentOf({ template: 'detail', addon: 'sample', key: 'title', actions: [{ key: 'go', label: 'go', danger: 'yes' }] }, TITLE)!;
  assert.ok(c.template === 'detail');
  assert.equal(c.detail.actions[0].danger, false, 'danger only where it is true');
});

test("19.C17: the limits are schema 1's, as 19.3.5 writes them", () => {
  assert.deepEqual(
    [CONTENT_LIMITS.cards, CONTENT_LIMITS.listRows, CONTENT_LIMITS.pageRows, CONTENT_LIMITS.facts, CONTENT_LIMITS.sections, CONTENT_LIMITS.actions],
    [20, 50, 6, 6, 4, 3],
  );
  const many = (n: number, make: (i: number) => object) => Array.from({ length: n }, (_, i) => make(i));
  const cards = contentOf({ template: 'cards', addon: 'sample', key: 'find', items: many(25, (i) => ({ title: `t${i}` })) }, FIND)!;
  assert.equal((cards as { items: unknown[] }).items.length, 20);
  const list = contentOf({ template: 'list', addon: 'sample', key: 'kept', items: many(60, (i) => ({ title: `t${i}` })) }, KEPT)!;
  assert.equal((list as { items: unknown[] }).items.length, 50);
  const rows = contentOf(
    { template: 'rows', addon: 'sample', key: 'discover', rows: many(8, (i) => ({ title: `r${i}`, items: [{ title: 'c' }] })) },
    DISCOVER,
  )!;
  assert.equal((rows as { rows: unknown[] }).rows.length, 6);
  const facts = contentOf({ template: 'facts', addon: 'sample', key: 'about', facts: many(9, (i) => ({ label: `l${i}`, text: 'x' })) }, ABOUT)!;
  assert.equal((facts as { facts: unknown[] }).facts.length, 6);
  const detail = contentOf(
    { template: 'detail', addon: 'sample', key: 'title', text: LONG, sections: many(6, (i) => ({ title: `s${i}`, items: [{ title: 'c' }] })) },
    TITLE,
  )!;
  assert.ok(detail.template === 'detail');
  assert.equal(detail.detail.sections.length, 4);
  assert.equal(Array.from(detail.detail.text).length, 600);
});

test('19.C17: times: how long ago in a list, a day in facts, in the same words as the notices', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  assert.equal(agoText('2026-12-12T11:59:30Z', now), 'now');
  assert.equal(agoText('2026-12-12T11:55:00Z', now), '5m');
  assert.equal(agoText('2026-12-12T09:00:00Z', now), '3h');
  assert.equal(agoText('2026-12-10T12:00:00Z', now), '2d');
  assert.match(agoText('2026-10-28T12:00:00Z', now), /^28 Oct$/);
  assert.match(agoText('2025-10-28T12:00:00Z', now), /^28 Oct 2025$/);
  assert.equal(agoText('not a time', now), '');
  assert.equal(dayText('2026-12-11T12:00:00Z', now), '11 Dec');
  assert.equal(dayText('2025-06-01T12:00:00Z', now), '1 Jun 2025');
  assert.equal(dayText('2027-01-02T12:00:00Z', now), '2 Jan 2027');
  assert.equal(dayText('', now), '');
});

// ─── a place on a clock of its own ───────────────────────────────────────────

class Clock implements Timers {
  now = 0;
  private next = 1;
  private timers = new Map<number, { at: number; run: () => void }>();
  setTimeout(run: () => void, ms: number): unknown {
    const id = this.next++;
    this.timers.set(id, { at: this.now + ms, run });
    return id;
  }
  clearTimeout(timer: unknown): void {
    this.timers.delete(timer as number);
  }
  pending(): number {
    return this.timers.size;
  }
  advance(ms: number): void {
    const until = this.now + ms;
    for (;;) {
      let first: [number, { at: number; run: () => void }] | null = null;
      for (const entry of this.timers) if (entry[1].at <= until && (!first || entry[1].at < first[1].at)) first = entry;
      if (!first) break;
      this.timers.delete(first[0]);
      this.now = first[1].at;
      first[1].run();
    }
    this.now = until;
  }
}

function later<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const settled = () => new Promise((r) => setImmediate(r));

function placeOf(place: Place, opts: { account?: () => string | null } = {}) {
  const clock = new Clock();
  const reads: { account: string; answer: ReturnType<typeof later<ContentRead | null>> }[] = [];
  let account = 'viewer';
  const p = new ContentPlace({
    place,
    addonTitle: ADDON,
    timers: clock,
    account: opts.account ?? (() => account),
    read: (a) => {
      const answer = later<ContentRead | null>();
      reads.push({ account: a, answer });
      return answer.promise;
    },
  });
  return {
    p,
    clock,
    reads,
    become(a: string) {
      account = a;
    },
  };
}

test('19.C17: a page in its place: nothing for 0.4 s, then its blocks, then what the read came to; try again asks once more', async () => {
  const { p, clock, reads } = placeOf('page');
  p.open();
  assert.deepEqual(p.shown(), { shows: 'nothing' });
  clock.advance(BLOCKS_AFTER_MS - 1);
  assert.deepEqual(p.shown(), { shows: 'nothing' });
  clock.advance(1);
  assert.deepEqual(p.shown(), { shows: 'blocks' });
  reads[0].answer.resolve({ phase: 'failed', status: 502 });
  await settled();
  assert.deepEqual(p.shown(), { shows: 'failed', reason: "Sample addon didn't answer." });
  p.retry();
  assert.deepEqual(p.shown(), { shows: 'nothing' });
  assert.equal(reads.length, 2);
  reads[1].answer.resolve(answered(content(DISCOVER, 'discover')));
  await settled();
  assert.equal(p.shown().shows, 'content');
  // Answered before 0.4 s: the blocks' timer is stopped, and no blocks after.
  assert.equal(clock.pending(), 0);
  clock.advance(BLOCKS_AFTER_MS);
  assert.equal(p.shown().shows, 'content');
  assert.equal(clock.pending(), 0);
});

test('19.C17: a group waits 3 s for its answer and no longer; a section and a page wait as long as portal-api does', async () => {
  assert.equal(GROUP_WITHIN_MS, 3000);
  assert.equal(answerWithin('group'), 3000);
  assert.equal(answerWithin('section'), null);
  assert.equal(answerWithin('page'), null);
  assert.deepEqual(NOT_ANSWERED_IN_TIME, { phase: 'failed', status: 504 });
  const { p, clock, reads } = placeOf('group');
  let heard = 0;
  p.subscribe(() => heard++);
  p.open();
  clock.advance(GROUP_WITHIN_MS);
  assert.deepEqual(p.shown(), { shows: 'nothing' });
  // Its answer after it shows nowhere.
  reads[0].answer.resolve(answered(content(FIND, 'find-el')));
  await settled();
  assert.deepEqual(p.shown(), { shows: 'nothing' });
  assert.equal(heard, 0);
  // In time, it shows.
  p.open();
  clock.advance(GROUP_WITHIN_MS - 1);
  reads[1].answer.resolve(answered(content(FIND, 'find-el')));
  await settled();
  assert.equal(p.shown().shows, 'content');
  assert.equal(clock.pending(), 0, 'the answer disarmed the 3 s');
  const section = placeOf('section');
  section.p.open();
  section.clock.advance(60_000);
  section.reads[0].answer.resolve(answered(content(ABOUT, 'about-sintel')));
  await settled();
  assert.equal(section.p.shown().shows, 'content');
});

test('19.C17: an answer after the place went, after it asked again, or once another account is active settles nothing', async () => {
  const gone = placeOf('page');
  gone.p.open();
  gone.p.close();
  gone.clock.advance(BLOCKS_AFTER_MS);
  assert.deepEqual(gone.p.shown(), { shows: 'nothing' });
  gone.reads[0].answer.resolve(answered(content(DISCOVER, 'discover')));
  await settled();
  assert.deepEqual(gone.p.shown(), { shows: 'nothing' });
  assert.equal(gone.clock.pending(), 0);

  const again = placeOf('page');
  again.p.open();
  again.p.open();
  again.reads[0].answer.resolve({ phase: 'failed', status: 502 });
  await settled();
  assert.deepEqual(again.p.shown(), { shows: 'nothing' });
  again.reads[1].answer.resolve(answered(content(DISCOVER, 'discover')));
  await settled();
  assert.equal(again.p.shown().shows, 'content');

  const switched = placeOf('page');
  switched.p.open();
  assert.equal(switched.reads[0].account, 'viewer');
  switched.become('other');
  switched.reads[0].answer.resolve(answered(content(DISCOVER, 'discover')));
  await settled();
  assert.deepEqual(switched.p.shown(), { shows: 'nothing' });
  // The account left meanwhile: the read gives null, which is no answer.
  const left = placeOf('page');
  left.p.open();
  left.reads[0].answer.resolve(null);
  await settled();
  assert.deepEqual(left.p.shown(), { shows: 'nothing' }, 'not a failure');
  left.clock.advance(BLOCKS_AFTER_MS);
  assert.deepEqual(left.p.shown(), { shows: 'nothing' }, 'nor a page that loads');
});

test('19.C17: with nobody active nothing is asked, and an account look that throws is nobody', () => {
  const nobody = placeOf('page', { account: () => null });
  nobody.p.open();
  assert.equal(nobody.reads.length, 0);
  assert.equal(nobody.clock.pending(), 0);
  const throws = placeOf('page', {
    account: () => {
      throw new Error('accounts unreadable');
    },
  });
  throws.p.open();
  assert.equal(throws.reads.length, 0);
});

test('19.C17: a read that rejects, or throws before its promise, is one nothing answered', async () => {
  const clock = new Clock();
  const rejecting = new ContentPlace({
    place: 'page',
    addonTitle: ADDON,
    timers: clock,
    account: () => 'viewer',
    read: () => Promise.reject(new Error('boom')),
  });
  rejecting.open();
  await settled();
  assert.deepEqual(rejecting.shown(), { shows: 'failed', reason: CANT_REACH_SERVER });
  const throwing = new ContentPlace({
    place: 'page',
    addonTitle: ADDON,
    timers: clock,
    account: () => 'viewer',
    read: () => {
      throw new Error('boom');
    },
  });
  throwing.open();
  await settled();
  assert.deepEqual(throwing.shown(), { shows: 'failed', reason: CANT_REACH_SERVER });
});
