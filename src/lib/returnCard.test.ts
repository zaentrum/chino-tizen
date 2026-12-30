import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardKey, returnCard } from './returnCard.ts';

const row = 'row';
const there = (...ids: string[]) => ({ ids, coming: false });

test('the card opened has the focus back, wherever it stands in its row now', () => {
  assert.equal(returnCard(cardKey(row, 'c'), { row, at: 0 }, there('a', 'b', 'c')), 'row/c');
});

test('a card that is gone hands on to the one at its place', () => {
  assert.equal(returnCard(cardKey(row, 'x'), { row, at: 1 }, there('a', 'b', 'c')), 'row/b');
});

test('a card that was last and is gone hands on to the last one', () => {
  assert.equal(returnCard(cardKey(row, 'x'), { row, at: 5 }, there('a', 'b')), 'row/b');
});

test('a row with no card gives none', () => {
  assert.equal(returnCard(cardKey(row, 'a'), { row, at: 0 }, there()), null);
});

test('a card that may still come is waited for, not stood in for', () => {
  assert.equal(returnCard(cardKey(row, 'x'), { row, at: 0 }, { ids: ['a'], coming: true }), null);
  assert.equal(returnCard(cardKey(row, 'a'), { row, at: 0 }, { ids: ['a'], coming: true }), 'row/a');
});
