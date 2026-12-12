// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextLine, type Box } from './focusLines.ts';

// UP and DOWN on a screen read line by line (@/tv/focus), as search and a
// title's screen are (docs/chino, addons in the apps, 19.5.1 and 19.5.2).

const box = (left: number, top: number, width = 100, height = 200): Box => ({ left, right: left + width, top, bottom: top + height });
/** A line of `n` posters from the left, at `top`. */
const line = (n: number, top: number): Box[] => Array.from({ length: n }, (_, i) => box(i * 120, top));

test('DOWN goes to the next line and not past it, however short it is; UP comes back the same way', () => {
  // A grid of seven to a line whose second line has two, and a line under it.
  const [first, second, third] = [line(7, 0), line(2, 220), line(7, 440)];
  const all = [...first, ...second, ...third];
  /** Where an arrow goes from `b`, with everything else on the screen. */
  const from = (b: Box, dir: 'up' | 'down'): Box | undefined => {
    const others = all.filter((o) => o !== b);
    return others[nextLine(b, others, dir)];
  };
  assert.equal(from(first[0], 'down'), second[0], 'the one under it');
  assert.equal(from(first[1], 'down'), second[1]);
  assert.equal(from(first[5], 'down'), second[1], 'nothing under it: the nearest of the next line');
  assert.equal(from(second[1], 'down'), third[1]);
  assert.equal(from(third[6], 'up'), second[1], 'and up, the nearest of the line above');
  assert.equal(from(third[6], 'down'), undefined, 'the last line');
  assert.equal(from(first[3], 'up'), undefined, 'the first line');
});

test('under a wide item, the first of those under it; from a narrow one, the nearest', () => {
  const field = box(0, 0, 600, 50);
  assert.equal(nextLine(field, line(7, 100), 'down'), 0);
  // Not the one whose middle lies left of it, scrolled off the line.
  assert.equal(nextLine(field, [box(-60, 100), ...line(7, 100)].reverse(), 'down'), 6);
  assert.equal(nextLine(box(130, 0, 20, 20), line(7, 100), 'down'), 1);
});

test('a line is what stands beside its nearest item, at any height: what is beside the one left is no line', () => {
  // An episode's row, and the round button at its end.
  const row = box(0, 100, 900, 120);
  const toggle = box(940, 140, 40, 40);
  assert.equal(nextLine(box(930, 0, 60, 60), [row, toggle], 'down'), 1, 'the button, though the row begins higher');
  assert.equal(nextLine(box(0, 0, 60, 60), [row, toggle], 'down'), 0);
  // From the row: the button beside it is not under it, nor over it.
  assert.equal(nextLine(row, [toggle], 'down'), -1);
  assert.equal(nextLine(row, [toggle], 'up'), -1);
  assert.equal(nextLine(row, [toggle, box(0, 260)], 'down'), 1);
});

test('a focused item drawn a little larger still finds the next line, and nothing where nothing is', () => {
  assert.equal(nextLine(box(-3, -5, 106, 230), line(3, 220), 'down'), 0, 'the next line begins within its enlarged edge');
  assert.equal(nextLine(box(0, 0), [], 'down'), -1);
});
