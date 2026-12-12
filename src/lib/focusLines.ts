// Where UP and DOWN go on a screen that is read line by line (@/tv/focus,
// `data-focus-lines`): to the next line, whichever it is, and in it to the
// item nearest the one left. The nearest item in the same column alone would
// skip a short line - a grid's last row with two posters in it, a section
// with one card - for a longer one below it.
//
// Pure: focusLines.test.ts runs it under node --test.

/** An item's box on the screen. */
export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const middle = (a: number, b: number): number => a + (b - a) / 2;

/** How far `to`'s middle lies beside `from`: 0 for an item right above or
 *  under it. */
function beside(from: Box, to: Box): number {
  const x = middle(to.left, to.right);
  if (x < from.left) return from.left - x;
  if (x > from.right) return x - from.right;
  return 0;
}

/**
 * The item of `items` the focus goes to from `from`, UP or DOWN: of the
 * nearest line there, the one nearest beside it - and of several right above
 * or under a wide one, the first. Its index; -1 where no line is there. A
 * line is what stands beside the item nearest to `from`.
 */
export function nextLine(from: Box, items: readonly Box[], dir: 'up' | 'down'): number {
  const y = middle(from.top, from.bottom);
  const there = (b: Box): boolean => (dir === 'down' ? b.top >= y : b.bottom <= y);
  let nearest: Box | null = null;
  for (const b of items) {
    if (!there(b)) continue;
    if (nearest === null || (dir === 'down' ? b.top < nearest.top : b.bottom > nearest.bottom)) nearest = b;
  }
  if (nearest === null) return -1;
  let best = -1;
  items.forEach((b, i) => {
    if (!there(b) || b.top >= nearest!.bottom || b.bottom <= nearest!.top) return;
    if (best < 0) {
      best = i;
      return;
    }
    const closer = beside(from, b) - beside(from, items[best]);
    if (closer < 0 || (closer === 0 && b.left < items[best].left)) best = i;
  });
  return best;
}
