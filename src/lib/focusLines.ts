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

/** An item, and the cell of a grid with columns it stands in, where it stands
 *  in one (`data-focus-columns`): the cell's box, and which column of which
 *  grid that is. */
export interface Placed {
  box: Box;
  cell: { box: Box; column: string } | null;
}

/**
 * Where UP or DOWN go from `from` among `items`, where some stand in a grid
 * with columns - a title's crew, each role's names wrapping in its column:
 * to the next line in the column, the name under or over the one left. Where
 * the column ends, to the nearest item of the next line beyond its cell; from
 * the grid's last line, to what follows it. Elsewhere as nextLine. Its index;
 * -1 where nothing is there.
 */
export function nextPlaced(from: Placed, items: readonly Placed[], dir: 'up' | 'down'): number {
  const boxes = items.map((p) => p.box);
  if (!from.cell) return nextLine(from.box, boxes, dir);
  const column = from.cell.column;
  const inColumn: number[] = [];
  items.forEach((p, i) => {
    if (p.cell && p.cell.column === column) inColumn.push(i);
  });
  const there = nextLine(
    from.box,
    inColumn.map((i) => boxes[i]),
    dir,
  );
  if (there >= 0) return inColumn[there];
  // Beyond the cell: what stands beside it in its row of the grid is no
  // line of the column's.
  const edge = dir === 'down' ? from.cell.box.bottom : from.cell.box.top;
  return nextLine({ left: from.box.left, right: from.box.right, top: edge, bottom: edge }, boxes, dir);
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
