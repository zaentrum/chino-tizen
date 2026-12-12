// The credits on a title's screen: the crew's names stand in a grid of three
// columns, each role's names wrapping within its column. UP and DOWN keep to
// the column (#14); where it ends, they go to the nearest name of the next
// line, and from the last line on to what follows.
import { expect, test } from '@playwright/test';
import { serve } from '../fixtures/fakeServer';
import { films, title } from '../fixtures/library';
import { expectFocused, focused, press, type RemoteKey } from '../fixtures/remote';

const named = (role: string, name: string, n: number) =>
  Array.from({ length: n }, (_, i) => ({ person_id: `${name.toLowerCase()}-${i + 1}`, name: `${name} ${i + 1}`, role }));

// Directors | Writers (wrapping) | Producers, then Music | Editors.
const CAST = [
  ...named('actor', 'Actor', 4),
  ...named('director', 'Director', 1),
  ...named('writer', 'Writer', 8),
  ...named('producer', 'Producer', 2),
  ...named('composer', 'Composer', 1),
  ...named('editor', 'Editor', 2),
];
const SINTEL = { id: 'demo-sintel', type: 'movie', title: 'Sintel', year: 2010, cast: CAST };

const walk = async (page: import('@playwright/test').Page, steps: [RemoteKey, RegExp][]) => {
  for (const [key, lands] of steps) {
    await press(page, key);
    await expectFocused(page, lands, `${key} to ${lands}`);
  }
};

test("#14: UP and DOWN keep to the crew's column; where it ends, the nearest name of the next line", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, title(SINTEL, { similar: films(3) }));
  await page.goto('/detail/demo-sintel');
  await expectFocused(page, 'Play');
  // The writers wrap: their second line stands beside the directors' and the
  // producers' empty room.
  const lines = await page.locator('text=/^Writer \\d$/').evaluateAll((els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size);
  expect(lines, "the writers' names wrap").toBeGreaterThan(1);

  await press(page, 'down');
  await expectFocused(page, /Actor \d$/);
  for (let i = 0; i < 3 && !/Actor 1$/.test(await focused(page)); i++) await press(page, 'left');
  await expectFocused(page, /Actor 1$/);
  await walk(page, [
    ['down', /^Director 1$/],
    ['down', /^Composer 1$/],
    ['up', /^Director 1$/],
    ['up', /Actor 1$/],
  ]);
  await press(page, 'down', 'right');
  await expectFocused(page, /^Writer 1$/);
  await walk(page, [
    ['down', /^Writer 4$/],
    ['down', /^Writer 7$/],
    ['down', /^Editor 1$/],
    ['up', /^Writer 7$/],
    ['up', /^Writer 4$/],
    ['up', /^Writer 1$/],
    ['up', /Actor 3$/],
    ['down', /^Writer 1$/],
    ['right', /^Writer 2$/],
    ['right', /^Writer 3$/],
    ['right', /^Producer 1$/],
    // The producers' column ends: the nearest name of the next line, not the
    // writers' second line beside it.
    ['down', /^Editor 2$/],
    ['up', /^Writer 8$/],
    ['down', /^Editor 2$/],
    // From the last line, what follows the names.
    ['down', /^Film 3/],
    ['up', /^Editor 1$/],
  ]);
});
