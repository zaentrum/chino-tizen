// The cards an addon adds are one size (docs/chino, addons in the apps, 19.6;
// change 19.C20): a card keeps its line's place when it has no line, and
// where one card of a group, a section or a page has a badge, every card of
// it keeps a badge's place. So a line of cards ends on one edge, as the
// library's cards do, and without badges the cards are as high as those.
// As chino-web's src/lib/addonCards.ts.
//
// Pure: addonCards.test.ts runs it under node --test.

import type { Card } from './contributionContent.ts';

/** What every card of one content keeps a place for, beside its title and
 *  its line, which each always has. */
export interface CardPlaces {
  badge: boolean;
}

/** A card by itself keeps no badge's place. */
export const OWN_PLACES: CardPlaces = { badge: false };

/** The places the cards of one content keep: `lines` are all its lines of
 *  cards - a group's or a section's one, every row of a page, every section
 *  of a page for one thing. */
export function cardPlaces(lines: ReadonlyArray<ReadonlyArray<Pick<Card, 'badge'>>>): CardPlaces {
  return { badge: lines.some((cards) => cards.some((card) => card.badge !== null)) };
}

/** What stands under a card's title: its line, '' where it has none and
 *  keeps the place empty; and its badge - shown, its place kept empty, or no
 *  place at all. */
export function cardFace(card: Pick<Card, 'line' | 'badge'>, places: CardPlaces): { line: string; badge: 'shown' | 'kept' | 'none' } {
  return { line: card.line, badge: card.badge !== null ? 'shown' : places.badge ? 'kept' : 'none' };
}
