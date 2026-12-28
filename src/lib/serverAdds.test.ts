// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADDONS, ADDS, addonsGroup, addsOf, addsText } from './serverAdds.ts';
import type { Contribution, Slot } from './contributions.ts';

// Settings' group addons (docs/chino, addons in the apps, 19.10, figure
// 19.25, 19.13; change 19.C17, stage 5), as chino-web's and Android TV's.

const c = (addon: string, name: string, key: string, slot: Slot): Contribution =>
  ({ addon, addonTitle: name, key, slot, template: 'cards', title: key, icon: 'puzzle' }) as Contribution;

test("19.C17: the group's words are the chapter's", () => {
  assert.equal(ADDONS, 'addons');
  assert.deepEqual([...ADDS], ['search', "a title's page", 'pages']);
});

test("19.C17: a place is named in the app's words: a page and a page for one thing are both pages", () => {
  assert.equal(addsOf('search.group'), 'search');
  assert.equal(addsOf('title.section'), "a title's page");
  assert.equal(addsOf('page'), 'pages');
  assert.equal(addsOf('detail'), 'pages');
});

test('19.C17: each addon is one row, in the order the list first names it, with what it adds once each, in the words\' order', () => {
  const list = [
    c('requests', 'requests', 'asked', 'page'),
    c('sample', 'Sample addon', 'title', 'detail'),
    c('sample', 'Sample addon', 'find', 'search.group'),
    c('sample', 'Sample addon', 'about', 'title.section'),
    c('sample', 'Renamed later', 'more', 'title.section'),
    c('requests', 'requests', 'title', 'detail'),
    c('other', 'requests', 'x', 'search.group'),
  ];
  assert.deepEqual(addonsGroup(list), [
    { addon: 'requests', name: 'requests', adds: ['pages'] },
    { addon: 'sample', name: 'Sample addon', adds: ['search', "a title's page", 'pages'] },
    { addon: 'other', name: 'requests', adds: ['search'] },
  ]);
  assert.equal(addsText(['search', "a title's page", 'pages']), "search, a title's page, pages");
  assert.equal(addsText(['pages']), 'pages');
});

test('19.C17: a list that names nothing has no group', () => {
  assert.equal(addonsGroup([]), null);
});
