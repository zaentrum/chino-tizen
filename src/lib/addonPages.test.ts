// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openPath, reachableOpens, titlePath } from './addonPages.ts';
import type { Card, Content, ContentOpen, ListItem } from './contributionContent.ts';

// What a card or a row of an addon opens (docs/chino, addons in the apps,
// 19.5.4, change 19.C17).

const ITEM: ContentOpen = { item: 'demo-sintel' };
const PAGE: ContentOpen = { key: 'title', with: { id: '3', kind: 'movie' } };

test("19.C17: a library title opens the app's own screen of it; a page of the addon has no screen yet", () => {
  assert.equal(openPath(ITEM), '/detail/demo-sintel');
  assert.equal(titlePath('a:b/c d'), '/detail/a%3Ab%2Fc%20d');
  assert.equal(openPath(PAGE), null);
});

test('19.C17: an open that leads nowhere is taken off its card or its row, in every template, and one that leads somewhere stays', () => {
  const card = (title: string, open: ContentOpen | null): Card => ({ title, line: '', picture: '', badge: null, open });
  const row = (title: string, open: ContentOpen | null): ListItem => ({ title, line: '', note: '', picture: '', status: null, time: '', open, actions: [] });
  const cards = [card('a', ITEM), card('b', PAGE), card('c', null)];
  const opens = (items: readonly { open: ContentOpen | null }[]) => items.map((i) => i.open);
  const left = [ITEM, null, null];

  const line = reachableOpens({ template: 'cards', items: cards }, openPath);
  assert.deepEqual(line.template === 'cards' && opens(line.items), left);
  assert.equal(line.template === 'cards' && line.items[0], cards[0], 'one that leads somewhere is the same card');
  const rows = reachableOpens({ template: 'rows', rows: [{ title: 'r', items: cards }], empty: 'none' }, openPath);
  assert.deepEqual(rows.template === 'rows' && opens(rows.rows[0].items), left);
  assert.equal(rows.template === 'rows' && rows.empty, 'none');
  const list = reachableOpens({ template: 'list', items: [row('a', ITEM), row('b', PAGE), row('c', null)], empty: '' }, openPath);
  assert.deepEqual(list.template === 'list' && opens(list.items), left);
  const detail: Content = {
    template: 'detail',
    detail: { title: 't', picture: '', facts: [], text: '', status: null, actions: [], sections: [{ title: 's', items: cards }] },
  };
  const one = reachableOpens(detail, openPath);
  assert.deepEqual(one.template === 'detail' && opens(one.detail.sections[0].items), left);
  const facts: Content = { template: 'facts', facts: [{ label: 'year', text: '2010', time: '' }] };
  assert.equal(reachableOpens(facts, openPath), facts);
  // Where a later stage opens pages, the card keeps its open.
  const all = reachableOpens({ template: 'cards', items: cards }, () => '/somewhere');
  assert.deepEqual(all.template === 'cards' && opens(all.items), [ITEM, PAGE, null]);
});
