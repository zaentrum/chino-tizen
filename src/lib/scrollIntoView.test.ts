// Scrolling a thing into view where the engine reads no options
// (./scrollIntoView.ts), against stand-ins for the boxes of a page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepPlace, nearest, readsOptions, scrollAround } from './scrollIntoView.ts';

test('nearest: nothing to scroll for what is in view or covers it', () => {
  assert.equal(nearest(10, 20, 0, 100), 0);
  assert.equal(nearest(0, 100, 0, 100), 0);
  assert.equal(nearest(-50, 150, 0, 100), 0);
});

test('nearest: what stands before or after comes in by its nearer edge', () => {
  assert.equal(nearest(-30, 10, 0, 100), -30);
  assert.equal(nearest(90, 140, 0, 100), 40);
});

test('nearest: what is larger than the view shows the edge it comes from', () => {
  assert.equal(nearest(-300, 50, 0, 100), -50);
  assert.equal(nearest(60, 400, 0, 100), 60);
});

test('readsOptions: an engine that reads `block`, and one that takes the object for true', () => {
  const takes = { scrollIntoView: (o: ScrollIntoViewOptions) => void o.block };
  const older = { scrollIntoView: (o: unknown) => void !!o };
  assert.equal(readsOptions(takes as unknown as Element), true);
  assert.equal(readsOptions(older as unknown as Element), false);
});

/** A page of 1920 × 1080, a list in it from 100 to 600 that scrolls, a plain
 *  box in the list, and in that box the thing at `top` of the list's content. */
function screen(top: number) {
  const page = { scrollTop: 0, scrollLeft: 0, clientWidth: 1920, clientHeight: 1080, parentElement: null };
  const list = {
    scrollTop: 0,
    scrollLeft: 0,
    clientWidth: 800,
    clientHeight: 500,
    clientTop: 0,
    clientLeft: 0,
    overflow: 'auto',
    parentElement: page,
    getBoundingClientRect: () => ({ top: 100, left: 0 }),
  };
  const plain = { scrollTop: 0, scrollLeft: 0, overflow: 'visible', parentElement: list };
  const doc = {
    scrollingElement: page,
    defaultView: { getComputedStyle: (box: { overflow: string }) => ({ overflowX: box.overflow, overflowY: box.overflow }) },
  };
  const el = {
    ownerDocument: doc,
    parentElement: plain,
    getBoundingClientRect: () => {
      const y = 100 + top - list.scrollTop - page.scrollTop;
      return { top: y, bottom: y + 50, left: 0, right: 200 };
    },
  };
  return { el: el as unknown as Element, list, plain, page };
}

test('scrollAround: what is in view moves nothing', () => {
  const s = screen(200);
  scrollAround(s.el, 'nearest');
  assert.deepEqual([s.list.scrollTop, s.plain.scrollTop, s.page.scrollTop], [0, 0, 0]);
});

test("scrollAround: what is below comes to the list's end, not to its top", () => {
  const s = screen(700);
  scrollAround(s.el, 'nearest');
  assert.deepEqual([s.list.scrollTop, s.plain.scrollTop, s.page.scrollTop], [250, 0, 0]);
});

test("scrollAround: 'end' puts its end at the list's also where it is in view", () => {
  const s = screen(600);
  s.list.scrollTop = 400;
  scrollAround(s.el, 'end');
  assert.equal(s.list.scrollTop, 150);
});

/** A thing at `top` of a page, which `insert` moves down by what arrives above it. */
function onPage(top: number) {
  let above = 0;
  const page = { scrollTop: 300 };
  const el = {
    isConnected: true,
    ownerDocument: { scrollingElement: page },
    getBoundingClientRect: () => ({ top: el.isConnected ? top + above - (page.scrollTop - 300) : 0 }),
  };
  const insert = (height: number) => {
    above += height;
  };
  return { el: el as unknown as Element & { isConnected: boolean }, page, insert };
}

test('keepPlace: what arrives above a thing is scrolled past, so the thing stays where it was', () => {
  const s = onPage(400);
  keepPlace(s.el, () => s.insert(250));
  assert.equal(s.page.scrollTop, 550);
  assert.equal(s.el.getBoundingClientRect().top, 400);
});

/** A thing in a list that scrolls by itself (a screen's own column, as
 *  browse's), in a page that doesn't; `insert` moves it down. `across` is the
 *  list's overflow-x. */
function inList(across: string) {
  let above = 0;
  const page = { scrollTop: 0, parentElement: null };
  const list = {
    scrollTop: 100,
    scrollHeight: 2000,
    clientHeight: 800,
    overflowX: across,
    overflowY: 'auto',
    parentElement: page,
  };
  const doc = { scrollingElement: page, defaultView: { getComputedStyle: (box: typeof list) => box } };
  const el = {
    isConnected: true,
    ownerDocument: doc,
    parentElement: list,
    getBoundingClientRect: () => ({ top: 400 + above - (list.scrollTop - 100) - page.scrollTop }),
  };
  const insert = (height: number) => {
    above += height;
  };
  return { el: el as unknown as Element, list, page, insert };
}

test('keepPlace: in a list that scrolls by itself, the list is scrolled', () => {
  const s = inList('auto');
  keepPlace(s.el, () => s.insert(90));
  assert.deepEqual([s.list.scrollTop, s.page.scrollTop], [190, 0]);
});

test('keepPlace: a row that clips sideways is not scrolled up or down', () => {
  const s = inList('hidden');
  keepPlace(s.el, () => s.insert(90));
  assert.equal(s.list.scrollTop, 100);
});

test('keepPlace: what arrives below, or a thing that is gone, scrolls nothing', () => {
  const below = onPage(400);
  keepPlace(below.el, () => undefined);
  assert.equal(below.page.scrollTop, 300);
  const gone = onPage(400);
  keepPlace(gone.el, () => {
    (gone.el as unknown as { isConnected: boolean }).isConnected = false;
  });
  assert.equal(gone.page.scrollTop, 300);
});
