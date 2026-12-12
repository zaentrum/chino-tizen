// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  leadsTo,
  listFailedSentence,
  moreItemName,
  opensOf,
  pageLookup,
  pagePath,
  pagesInMore,
  reachableOpens,
  routeValues,
  titlePath,
  valuesOfRoute,
} from './addonPages.ts';
import type { Card, Content, ContentOpen, ListItem } from './contributionContent.ts';
import type { Contribution, ListKnown, Slot, Template } from './contributions.ts';

// What a card or a row of an addon opens (docs/chino, addons in the apps,
// 19.5.4, change 19.C17).

const ITEM: ContentOpen = { item: 'demo-sintel' };
const PAGE: ContentOpen = { key: 'title', with: { id: '3', kind: 'movie' } };

/** A contribution of the sample addon to `slot`. */
const contribution = (key: string, slot: Slot, template: Template, more: Partial<Contribution> = {}): Contribution => ({
  addon: 'sample',
  addonTitle: 'Sample addon',
  key,
  slot,
  template,
  title: key,
  icon: 'puzzle',
  ...more,
} as Contribution);
const LIST = [
  contribution('find', 'search.group', 'cards'),
  contribution('discover', 'page', 'rows', { icon: 'globe' }),
  contribution('title', 'detail', 'detail'),
  contribution('kept', 'page', 'list'),
];
const openOf = opensOf('sample', LIST);

test("19.C17: a library title opens the app's own screen of it; a page for one thing of the same addon its page, where the list names it", () => {
  assert.equal(openOf(ITEM), '/detail/demo-sintel');
  assert.equal(titlePath('a:b/c d'), '/detail/a%3Ab%2Fc%20d');
  assert.equal(openOf(PAGE), '/addon/sample/title?id=3&kind=movie');
  assert.equal(leadsTo(PAGE, 'other', LIST), null, "another addon's page isn't this one's");
  assert.equal(leadsTo({ key: 'discover', with: {} }, 'sample', LIST), null, 'a page of rows is no page for one thing');
  assert.equal(leadsTo({ key: 'gone', with: {} }, 'sample', LIST), null, 'one the list does not name');
});

test("19.C17: a page's values travel form-encoded and sorted by name, and come back as they were", () => {
  const values = { kind: 'movie', id: 'a b&c=d/é' };
  assert.equal(routeValues(values), 'id=a+b%26c%3Dd%2F%C3%A9&kind=movie');
  assert.deepEqual(valuesOfRoute(`?${routeValues(values)}`), { id: 'a b&c=d/é', kind: 'movie' });
  assert.deepEqual(valuesOfRoute(''), {});
  assert.deepEqual(valuesOfRoute('=x&a=1&a=2'), { a: '1' }, 'a pair without a name is left out; the first of a name counts');
  assert.equal(pagePath({ addon: 'sample', key: 'discover', values: {} }), '/addon/sample/discover');
  assert.equal(pagePath({ addon: 'a b', key: 'k', values: { x: '1' } }), '/addon/a%20b/k?x=1');
});

test("19.C17: a page is looked up in the person's list: the page, waiting, failed or gone", () => {
  const route = (key: string, values: Record<string, string> = {}) => ({ addon: 'sample', key, values });
  const known = (k: ListKnown) => k;
  const page = pageLookup(LIST, route('discover', { x: '1' }), known({ kind: 'answered' }));
  assert.deepEqual(page.kind === 'page' && [page.c.key, page.values], ['discover', {}], 'a page of its own is handed nothing');
  const one = pageLookup(LIST, route('title', { id: '3' }), known({ kind: 'waiting' }));
  assert.deepEqual(one.kind === 'page' && one.values, { id: '3' }, 'a page for one thing the values that opened it');
  assert.deepEqual(pageLookup(LIST, route('find'), known({ kind: 'answered' })), { kind: 'gone' }, 'a contribution in a slot of no page');
  assert.deepEqual(pageLookup(LIST, route('find'), known({ kind: 'failed', status: 502 })), { kind: 'gone' }, 'so whatever the last read came to');
  assert.deepEqual(pageLookup(LIST, route('nope'), known({ kind: 'waiting' })), { kind: 'waiting' });
  assert.deepEqual(pageLookup(LIST, route('nope'), known({ kind: 'answered' })), { kind: 'gone' });
  assert.deepEqual(pageLookup(LIST, route('nope'), known({ kind: 'off' })), { kind: 'gone' });
  assert.deepEqual(pageLookup(LIST, route('nope'), known({ kind: 'unreachable' })), { kind: 'failed', status: null });
  assert.deepEqual(pageLookup([], route('nope'), known({ kind: 'failed', status: 502 })), { kind: 'failed', status: 502 });
});

test("19.C17: why the list couldn't be read, in chapter 17's sentences", () => {
  assert.equal(listFailedSentence(null), "Can't reach the server.");
  assert.equal(listFailedSentence(408), "Can't reach the server.");
  assert.equal(listFailedSentence(429), 'The server is busy.');
  assert.equal(listFailedSentence(403), "The server didn't accept the request. Check for an app update.");
  assert.equal(listFailedSentence(502), 'The server ran into a problem.');
  assert.equal(listFailedSentence(0), 'The server ran into a problem.', 'an answer that is no list');
});

test("19.C17: more offers the pages of the list's order, four at the most, each heard as its title and the addon's name", () => {
  const many = [...LIST, ...['a', 'b', 'c', 'd'].map((k) => contribution(k, 'page', 'rows'))];
  assert.deepEqual(pagesInMore(many).map((c) => c.key), ['discover', 'kept', 'a', 'b']);
  assert.deepEqual(pagesInMore([LIST[0], LIST[2]]), [], 'no page: no more');
  assert.equal(moreItemName(LIST[1]), 'discover · Sample addon');
});

test('19.C17: an open that leads nowhere is taken off its card or its row, in every template, and one that leads somewhere stays', () => {
  const card = (title: string, open: ContentOpen | null): Card => ({ title, line: '', picture: '', badge: null, open });
  const row = (title: string, open: ContentOpen | null): ListItem => ({ title, line: '', note: '', picture: '', status: null, time: '', open, actions: [] });
  const cards = [card('a', ITEM), card('b', PAGE), card('c', null)];
  const opens = (items: readonly { open: ContentOpen | null }[]) => items.map((i) => i.open);
  const left = [ITEM, null, null];

  const leadsNowhere = (open: ContentOpen) => ('item' in open ? titlePath(open.item) : null);
  const line = reachableOpens({ template: 'cards', items: cards }, leadsNowhere);
  assert.deepEqual(line.template === 'cards' && opens(line.items), left);
  assert.equal(line.template === 'cards' && line.items[0], cards[0], 'one that leads somewhere is the same card');
  const rows = reachableOpens({ template: 'rows', rows: [{ title: 'r', items: cards }], empty: 'none' }, leadsNowhere);
  assert.deepEqual(rows.template === 'rows' && opens(rows.rows[0].items), left);
  assert.equal(rows.template === 'rows' && rows.empty, 'none');
  const list = reachableOpens({ template: 'list', items: [row('a', ITEM), row('b', PAGE), row('c', null)], empty: '' }, leadsNowhere);
  assert.deepEqual(list.template === 'list' && opens(list.items), left);
  const detail: Content = {
    template: 'detail',
    detail: { title: 't', picture: '', facts: [], text: '', status: null, actions: [], sections: [{ title: 's', items: cards }] },
  };
  const one = reachableOpens(detail, leadsNowhere);
  assert.deepEqual(one.template === 'detail' && opens(one.detail.sections[0].items), left);
  const facts: Content = { template: 'facts', facts: [{ label: 'year', text: '2010', time: '' }] };
  assert.equal(reachableOpens(facts, leadsNowhere), facts);
  // Where a later stage opens pages, the card keeps its open.
  const all = reachableOpens({ template: 'cards', items: cards }, () => '/somewhere');
  assert.deepEqual(all.template === 'cards' && opens(all.items), [ITEM, PAGE, null]);
});
