// Which card takes the focus on the way back to a screen of rows of cards
// (zaentrum/chino-tizen#112): the one that was opened and, where it is no
// longer in its row, the one nearest the place it stood at.

/** A card's focusKey: its row and its title. */
export const cardKey = (row: string, id: string): string => `${row}/${id}`;

/** Where the opened card stood. */
export interface CardPlace {
  row: string;
  /** Its place in the row, the first at 0. */
  at: number;
}

/** A row as the screen has it now. */
export interface CardsNow {
  /** The titles of its cards, in order; none while the row isn't drawn. */
  ids: readonly string[];
  /** The card may still come: the row, or more of it, is still asked for. */
  coming: boolean;
}

/** The focusKey that is to have the focus back: `key` where its card is in
 *  the row, else that of the card nearest where it stood; null where there is
 *  none yet, or none at all. */
export function returnCard(key: string, { row, at }: CardPlace, { ids, coming }: CardsNow): string | null {
  if (ids.some((id) => cardKey(row, id) === key)) return key;
  if (coming || ids.length === 0) return null;
  return cardKey(row, ids[Math.max(0, Math.min(at, ids.length - 1))]);
}
