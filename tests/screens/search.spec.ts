// Search (src/screens/SearchScreen.tsx) as the remote drives it: typed on the
// on-screen keyboard, the results behind it, and where the focus goes.
import { expect, test, type Page } from '@playwright/test';
import { held } from '../fixtures/addons';
import { serve, type Answer, type Answers, type Seen } from '../fixtures/fakeServer';
import { films, found, people } from '../fixtures/library';
import { back, expectFocused, focused, press, type } from '../fixtures/remote';

const keyboard = (page: Page) => page.locator('[data-focus-layer]');
const heading = (page: Page, name: string) => page.getByRole('heading', { name });

/** Search open, with its field's keyboard open on it. */
async function openKeyboard(page: Page): Promise<void> {
  await page.goto('/search');
  await expectFocused(page, 'Search movies, shows…');
  await press(page, 'ok');
  await expect(keyboard(page)).toBeVisible();
  await expectFocused(page, '1');
}

/** From a key of the letters to done, under them, and OK on it. */
async function done(page: Page): Promise<void> {
  const under = /^(space|delete|done)$/;
  for (let i = 0; i < 6 && !under.test(await focused(page)); i++) await press(page, 'down');
  for (let i = 0; i < 3 && (await focused(page)) !== 'done'; i++) await press(page, 'right');
  await expectFocused(page, 'done');
  await press(page, 'ok');
  await expect(keyboard(page)).toHaveCount(0);
}

const SEARCH = '/api/v1/search';
const onSearch = (answer: Answers[string]): Answers => ({ [SEARCH]: answer });
/** The words the library was searched for, in the order it was asked. */
const searched = (seen: Seen[]) =>
  seen.filter((s) => s.path.startsWith(SEARCH)).map((s) => new URL(s.path, 'http://server').searchParams.get('q'));

test('#9: the open keyboard keeps the focus while results arrive behind it, and OK types on', async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, onSearch(found(films(9), people(2))));
  await openKeyboard(page);
  await type(page, 'f');
  await expect(heading(page, '9 results for “f”')).toBeVisible();
  await page.waitForTimeout(200);
  expect(await focused(page), 'on the key typed last').toBe('f');
  await type(page, 'i');
  await expect.poll(() => searched(seen)).toEqual(['f', 'fi']);
  await expect(heading(page, '9 results for “fi”')).toBeVisible();
  await page.waitForTimeout(200);
  expect(await focused(page)).toBe('i');
  await expect(page).toHaveURL(/\/search$/);
});

test('#9: no arrow leaves the open keyboard for what lies behind it', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, onSearch(found(films(24))));
  await openKeyboard(page);
  await type(page, 'f');
  await expect(heading(page, '24 results for “f”')).toBeVisible();
  for (const [arrow, presses] of [['left', 12], ['up', 6], ['right', 12], ['down', 8], ['right', 4]] as const) {
    for (let i = 0; i < presses; i++) {
      await press(page, arrow);
      await expect(keyboard(page).locator('[data-focused="true"]'), `${arrow} ${i + 1}`).toHaveCount(1);
    }
  }
});

for (const [how, close] of [['done', done], ['BACK', back]] as const) {
  test(`#9: the keyboard closed with ${how}: the first result takes the focus, else the field`, async ({ context, page, baseURL }) => {
    const answers: Record<string, Answer> = { f: found(films(9)), fi: found(films(3), people(2)), fix: found() };
    await serve(context, page, baseURL!, onSearch((route) => answers[new URL(route.request().url()).searchParams.get('q') ?? '']));
    await openKeyboard(page);
    await type(page, 'f');
    await expect(heading(page, '9 results for “f”')).toBeVisible();
    await close(page);
    await expectFocused(page, /^Film 1/, 'the first title');
    await expect(page).toHaveURL(/\/search$/);

    await press(page, 'up');
    await expectFocused(page, 'f');
    await press(page, 'ok');
    await expectFocused(page, '1');
    await type(page, 'i');
    await expect(heading(page, 'Cast & crew')).toBeVisible();
    await close(page);
    await expectFocused(page, /^Film 1/, 'the first title, with the people under them');

    await press(page, 'up', 'ok');
    await expectFocused(page, '1');
    await type(page, 'x');
    await expect(page.getByText('No results for “fix”')).toBeVisible();
    await close(page);
    await expectFocused(page, 'fix', 'nothing found: the field');
  });
}

test('#9: results that come after the keyboard closed take the focus from the field', async ({ context, page, baseURL }) => {
  const answer = held<Answer>();
  await serve(context, page, baseURL!, onSearch(() => answer.promise));
  await openKeyboard(page);
  await type(page, 'f');
  await back(page);
  await expect(page.getByText('Searching for “f”…')).toBeVisible();
  await expectFocused(page, 'f');
  answer.resolve(found(films(9)));
  await expectFocused(page, /^Film 1/);
});

for (const [where, moves, name] of [
  ['elsewhere', ['left'], /^(Home|Movies|Series|Watchlist|Zap)$/],
  ['away and back to the field', ['left', 'right'], /^f$/],
] as const) {
  test(`#9: results that come once the person moved the focus ${where} leave it there`, async ({ context, page, baseURL }) => {
    const answer = held<Answer>();
    await serve(context, page, baseURL!, onSearch(() => answer.promise));
    await openKeyboard(page);
    await type(page, 'f');
    await back(page);
    await expectFocused(page, 'f');
    await press(page, ...moves);
    const at = await focused(page);
    expect(at).toMatch(name);
    answer.resolve(found(films(9)));
    await expect(heading(page, '9 results for “f”')).toBeVisible();
    await page.waitForTimeout(200);
    expect(await focused(page)).toBe(at);
  });
}

test('9.C16: the titles stand first and cast & crew under them; where only people match, they stand at the top', async ({ context, page, baseURL }) => {
  const answers: Record<string, Answer> = { f: found(films(9), people(2)), fi: found([], people(2)) };
  await serve(context, page, baseURL!, onSearch((route) => answers[new URL(route.request().url()).searchParams.get('q') ?? '']));
  await openKeyboard(page);
  await type(page, 'f');
  await expect(heading(page, '9 results for “f”')).toBeVisible();
  await expect(heading(page, 'Cast & crew')).toBeVisible();
  const tops = async (...names: string[]) => Promise.all(names.map(async (n) => (await heading(page, n).boundingBox())!.y));
  const [titlesTop, peopleTop] = await tops('9 results for “f”', 'Cast & crew');
  expect(peopleTop, 'cast & crew under the count of the titles').toBeGreaterThan(titlesTop);
  await done(page);
  await expectFocused(page, /^Film 1/);
  await press(page, 'down', 'down');
  await expectFocused(page, /^P1Person 1/, 'DOWN from the last line of titles goes into cast & crew');
  await press(page, 'up');
  await expectFocused(page, /^Film 7/);

  await press(page, 'up', 'up', 'ok');
  await expectFocused(page, '1');
  await type(page, 'i');
  await expect(heading(page, '0 results for “fi”')).toBeVisible();
  const [crew, count] = await tops('Cast & crew', '0 results for “fi”');
  expect(crew, 'only people match: they stand at the top').toBeLessThan(count);
  await done(page);
  await expectFocused(page, /^P1Person 1/, 'the first result is the first person');
});
