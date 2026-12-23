// Scrolls until a thing is in view, as scrollIntoView({ block, inline:
// 'nearest' }) does. Chromium reads those options from version 61 on; before
// (Chromium 56, the TVs of 2018) the object counts as `true` and the thing is
// pulled to the top edge on every move of the focus, so there the scrolling is
// done here. Pure: scrollIntoView.test.ts runs it against stand-ins.

/** 'nearest': the least scroll that shows it. 'end': its end at the view's. */
export type Block = 'nearest' | 'end';

/** How far to scroll along one side so that `start`–`end` is in `from`–`to`:
 *  nothing where it is in already or covers it; else the nearer edges meet. */
export function nearest(start: number, end: number, from: number, to: number): number {
  const before = start < from;
  if (before === end > to) return 0;
  const fits = end - start <= to - from;
  return before === fits ? start - from : end - to;
}

/** Whether the engine reads scrollIntoView's options: one that does reads
 *  `block`, one that takes the object for `true` reads nothing of it. */
export function readsOptions(probe: Element): boolean {
  let read = false;
  probe.scrollIntoView({
    get block(): ScrollLogicalPosition {
      read = true;
      return 'nearest';
    },
  });
  return read;
}

/** Scrolls every box around `el` that can, the inner first, then the page. */
export function scrollAround(el: Element, block: Block): void {
  const doc = el.ownerDocument;
  const page = doc.scrollingElement ?? doc.documentElement;
  for (let box = el.parentElement; box; box = box.parentElement) {
    let left = 0;
    let top = 0;
    if (box !== page) {
      const style = doc.defaultView!.getComputedStyle(box);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const frame = box.getBoundingClientRect();
      left = frame.left + box.clientLeft;
      top = frame.top + box.clientTop;
    }
    // Read anew for each box: the one inside has moved it.
    const at = el.getBoundingClientRect();
    const down = block === 'end' ? at.bottom - (top + box.clientHeight) : nearest(at.top, at.bottom, top, top + box.clientHeight);
    const across = nearest(at.left, at.right, left, left + box.clientWidth);
    if (down) box.scrollTop += down;
    if (across) box.scrollLeft += across;
  }
}

/** Runs `change`, then scrolls by as much as `el` moved, so that it is where
 *  it was on the screen: first each box around it that scrolls up and down by
 *  itself (a screen's own column; not a row that clips sideways), then the
 *  page. Where the change took `el` away, nothing. */
export function keepPlace(el: Element, change: () => void): void {
  const was = el.getBoundingClientRect().top;
  change();
  if (!el.isConnected) return;
  const moved = (): number => el.getBoundingClientRect().top - was;
  const doc = el.ownerDocument;
  const page = doc.scrollingElement ?? doc.documentElement;
  for (let box = el.parentElement; box && box !== page && moved(); box = box.parentElement) {
    if (box.scrollHeight <= box.clientHeight) continue;
    const { overflowX, overflowY } = doc.defaultView!.getComputedStyle(box);
    if (overflowX !== 'hidden' && (overflowY === 'auto' || overflowY === 'scroll')) box.scrollTop += moved();
  }
  const by = moved();
  if (by) page.scrollTop += by;
}

let options: boolean | null = null;

/** Brings `el` into view. */
export function scrollShowing(el: Element, block: Block = 'nearest'): void {
  if (options === null) options = readsOptions(el.ownerDocument.createElement('div'));
  if (options) el.scrollIntoView({ block, inline: 'nearest' });
  else scrollAround(el, block);
}
