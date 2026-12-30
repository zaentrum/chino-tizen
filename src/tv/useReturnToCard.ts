// A screen of rows of cards (home, movies and series, the watchlist) takes
// BACK from a title's page with the focus on the card that was opened, its row
// in view (zaentrum/chino-tizen#112). The screen is drawn anew and asks for
// its rows again: until the card is drawn the screen keeps the focus, and
// gives it on where the person hasn't moved it since.
import { useLayoutEffect, useRef, useState } from 'react';
import { returnCard, type CardsNow } from '@/lib/returnCard';
import { focusedElement, showFocused } from './focus';
import { heldFocus } from './heldFocus';
import { giveBack, leftHere } from './returning';

/**
 * True until the focus has been given: nothing on the screen is to take it by
 * itself meanwhile. `ready`: the screen draws what it has. `cardsOf` tells a
 * row as it is drawn now. `hold` puts the focus on what stands in for the
 * card, and says whether it did.
 */
export function useReturnToCard(ready: boolean, cardsOf: (row: string) => CardsNow, hold: () => boolean): boolean {
  const returning = useRef<boolean>();
  if (returning.current === undefined) returning.current = !!leftHere().focus;
  const [held] = useState(heldFocus);
  // Before the screen is painted, and before what takes the focus by itself.
  useLayoutEffect(() => {
    if (!returning.current || !ready) return;
    const { card } = leftHere();
    const now = card ? cardsOf(card.row) : null;
    const result = giveBack(!!now?.coming, held.mayGive, (focus) =>
      card && now ? returnCard(focus, card, now) : focus,
    );
    if (result === 'waiting') {
      if (focusedElement() === null) held.put(hold);
      return;
    }
    returning.current = false;
    if (result === 'none') {
      if (focusedElement() === null) hold();
      return;
    }
    // A row that came late is drawn with what had the focus kept in its place
    // (@/state/lostParts drawInPlace): the card is brought into view after it.
    void Promise.resolve().then(showFocused);
  });
  return returning.current;
}
