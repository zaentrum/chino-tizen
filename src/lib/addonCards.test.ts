// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OWN_PLACES, cardFace, cardPlaces } from './addonCards.ts';
import type { Badge } from './contributionContent.ts';

const asked: Badge = { text: 'asked for', tone: 'blue' };
const plain = { line: '2010', badge: null };
const badged = { line: '2013', badge: asked };
const bare = { line: '', badge: null };

test('19.C20: where one card of a content has a badge, every card of it keeps a place for one', () => {
  // A group's or a section's one line.
  assert.deepEqual(cardPlaces([[plain, badged, bare]]), { badge: true });
  // A page: the badge is in another row than the card asked about.
  assert.deepEqual(cardPlaces([[plain, bare], [], [plain, badged]]), { badge: true });
});

test('19.C20: where no card has a badge, none keeps a place: the cards are as high as the library\'s', () => {
  assert.deepEqual(cardPlaces([[plain, bare], [plain]]), { badge: false });
  assert.deepEqual(cardPlaces([]), { badge: false });
  assert.deepEqual(cardPlaces([[]]), { badge: false });
  assert.deepEqual(OWN_PLACES, { badge: false });
});

test('19.C20: a card shows its badge, keeps the place empty beside one that has one, and has no place otherwise', () => {
  const kept = cardPlaces([[plain, badged]]);
  assert.equal(cardFace(badged, kept).badge, 'shown');
  assert.equal(cardFace(plain, kept).badge, 'kept');
  assert.equal(cardFace(bare, kept).badge, 'kept');
  assert.equal(cardFace(plain, OWN_PLACES).badge, 'none');
  // Its own badge shows whatever the others have.
  assert.equal(cardFace(badged, OWN_PLACES).badge, 'shown');
});

test('19.C20: a card without a line keeps the line\'s place, empty', () => {
  assert.equal(cardFace(bare, OWN_PLACES).line, '');
  assert.equal(cardFace(plain, OWN_PLACES).line, '2010');
});
