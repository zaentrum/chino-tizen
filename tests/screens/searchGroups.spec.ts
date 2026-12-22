// The groups of the server's addons in search (docs/chino, addons in the
// apps, 19.5.1 and 19.13; change 19.C17), on the app's own search screen,
// against what portal-api answered with the sample addon installed.
import { expect, test, type Page } from '@playwright/test';
import { addonServer, answerOf, cardsOf, held, listOf, LIST_PATH } from '../fixtures/addons';
import { ACCOUNT, serve, type Answer, type Answers, type Seen, type TestAccount } from '../fixtures/fakeServer';
import { films, found, people, title } from '../fixtures/library';
import { meAnswer, opensAs } from '../fixtures/accounts';
import { back, expectFocused, focused, inView, openInApp, press, still, stopClock, type } from '../fixtures/remote';

const SEARCH = '/api/v1/search';
const FIND = '/api/portal/contributions/chino/sample/find';
const BUTTONS = '/api/v1/extensions?slot=search.empty';
const ASK_FOR_IT = { body: [{ key: 'ask', label: 'ask for it', kind: 'link', url: '/ask?q={q}', enabled: true }] };
const OTHER: TestAccount = { sub: 'other', name: 'Other', accessToken: 'token-other' };

/** A golden of search is of what search draws: without the rail and the bar
 *  above, which every screen has. */
const CONTENT = { x: 110, y: 88, width: 1810, height: 992 };

const group = (page: Page) => page.locator('[data-place="group"]');
const groupHeading = (page: Page) => page.getByRole('heading', { name: 'Sample addon · open titles' });
const said = (page: Page) => page.locator('[data-said="groups"]');
const asked = (seen: Seen[], path: string) => seen.filter((s) => s.path.split('?')[0] === path);
const wordsOf = (seen: Seen[]) => asked(seen, FIND).map((s) => new URL(s.path, 'http://server').search);

test("a group stands after the library's results: DOWN moves from them into it and stays in it, UP comes back", async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, addonServer({ [SEARCH]: found(films(9), people(2)), [FIND]: answerOf('find-el') }));
  await page.goto('/search?q=el');
  await expect(groupHeading(page)).toBeVisible();
  const headings = await page.getByRole('heading', { level: 2 }).allTextContents();
  expect(headings).toEqual(['9 results for “el”', 'Cast & crew', 'Sample addon · open titles']);
  await expectFocused(page, /^Film 1/, 'the group takes no focus by itself');
  expect(wordsOf(seen), 'asked once, with the words alone').toEqual(['?words=el']);

  await press(page, 'down');
  await expectFocused(page, /^Film 7/, "the titles' second line");
  await press(page, 'down');
  await expectFocused(page, /^P1Person 1/, 'cast & crew');
  await press(page, 'down');
  await expectFocused(page, 'Elephants Dream, 2006');
  expect(await inView(group(page)), 'the group is in view with its heading').toBe(true);
  // Its cards are as wide as the library's posters, and stand under them.
  const [poster, card] = await Promise.all(
    [page.locator('[data-focus-lines] .w-44').first(), group(page).locator('[data-card]').nth(0)].map((l) =>
      l.evaluate((el) => [(el as HTMLElement).offsetWidth, (el as HTMLElement).getBoundingClientRect().x + (el as HTMLElement).getBoundingClientRect().width / 2]),
    ),
  );
  expect(card[0]).toBe(poster[0]);
  expect(Math.abs(card[1] - poster[1]), 'the centres are the same, to the sub-pixel').toBeLessThan(0.5);
  // Without a badge among them, the group's cards are as high as the
  // library's (19.C20).
  const heights = await Promise.all(
    [page.locator('[data-focus-lines] .w-44:not([data-card])').first(), group(page).locator('[data-card]').nth(1)].map((l) =>
      l.evaluate((el) => (el as HTMLElement).offsetHeight),
    ),
  );
  expect(heights[1]).toBe(heights[0]);
  await press(page, 'right');
  await expectFocused(page, 'Sintel, 2010');
  await press(page, 'down');
  await expectFocused(page, 'Sintel, 2010', 'the last line keeps DOWN');
  await expect(page.locator('[data-picture="shown"]')).toHaveCount(3);
  await expect(page).toHaveScreenshot('search-group-focused.png', { clip: CONTENT });
  await press(page, 'up');
  // 9.C16: cast & crew stands directly above the group, so UP from it reaches the person above.
  await expectFocused(page, /Person 2/);
});

test('a short last line of titles is not passed over on the way to the group, nor on the way back', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer({ [SEARCH]: found(films(10)), [FIND]: cardsOf('find-el', 9) }));
  await page.goto('/search?q=el');
  await expect(groupHeading(page)).toBeVisible();
  await expectFocused(page, /^Film 1/);
  await press(page, 'right', 'right', 'right', 'right', 'right');
  await expectFocused(page, /^Film 6/);
  await press(page, 'down');
  await expectFocused(page, /^Film 10/, "the nearest of the titles' last line");
  await press(page, 'down', 'right', 'right', 'right');
  await expectFocused(page, 'Open title 7, 2006');
  await press(page, 'up');
  await expectFocused(page, /^Film 10/);
});

test('where the library finds nothing, the group stands under its message and before an addon\'s buttons, and DOWN goes into it', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer({ [SEARCH]: found(), [FIND]: answerOf('find-el'), [BUTTONS]: ASK_FOR_IT }));
  await page.goto('/search?q=el');
  await expect(groupHeading(page)).toBeVisible();
  const button = page.getByText('ask for it');
  await expect(button).toBeVisible();
  const tops = await Promise.all([page.getByText('No results for “el”'), groupHeading(page), button].map(async (l) => (await l.boundingBox())!.y));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  await expectFocused(page, 'el', 'the field');
  await press(page, 'down');
  await expectFocused(page, 'Elephants Dream, 2006', 'the first card');
  await expect(page.locator('[data-picture="shown"]')).toHaveCount(3);
  await expect(page).toHaveScreenshot('search-group-no-results.png', { clip: CONTENT });
  await press(page, 'down');
  await expectFocused(page, 'ask for it');
  await press(page, 'up', 'up');
  await expectFocused(page, 'el');
});

for (const [what, answer] of [
  ['holds nothing', answerOf('find-none')],
  ['failed', { status: 502, body: { error: 'addon_failed' } }],
] as const) {
  test(`a group that ${what} is left out with its heading`, async ({ context, page, baseURL }) => {
    const seen = await serve(context, page, baseURL!, addonServer({ [SEARCH]: found(), [FIND]: answer, [BUTTONS]: ASK_FOR_IT }));
    await page.goto('/search?q=el');
    await expect.poll(() => asked(seen, FIND).length).toBe(1);
    await expect(page.getByText('ask for it')).toBeVisible();
    await page.waitForTimeout(300);
    await expect(group(page)).toHaveCount(0);
    await expect(said(page)).toHaveText('');
    await press(page, 'down');
    await expectFocused(page, 'ask for it');
  });
}

test('a group not answered within 3 seconds is left out, and one that comes after that shows nowhere', async ({ context, page, baseURL }) => {
  const late = held<Answer>();
  await stopClock(page);
  const seen = await serve(context, page, baseURL!, addonServer({ [SEARCH]: found(films(3)), [FIND]: () => late.promise }));
  await page.goto('/search?q=el');
  await page.clock.runFor(300);
  await expectFocused(page, /^Film 1/, "the library's results don't wait for it");
  await expect.poll(() => asked(seen, FIND).length).toBe(1);
  await page.clock.runFor(3100);
  late.resolve(answerOf('find-el'));
  await page.waitForTimeout(300);
  await page.clock.runFor(100);
  await expect(group(page)).toHaveCount(0);
});

test('typing asks for the last words alone, a quarter of a second after the last key, and drops the group of the words before at once', async ({ context, page, baseURL }) => {
  const ele = held<Answer>();
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({ [SEARCH]: found(films(2)), [`${FIND}?words=el`]: answerOf('find-el'), [`${FIND}?words=ele`]: () => ele.promise }),
  );
  await page.goto('/search');
  await expectFocused(page, 'Search movies, shows…');
  await press(page, 'ok');
  await expectFocused(page, '1');
  await type(page, 'e');
  await expect.poll(() => asked(seen, SEARCH).length).toBe(1);
  await page.waitForTimeout(300);
  expect(wordsOf(seen), 'one character asks nothing of an addon').toEqual([]);
  await type(page, 'l');
  await expect(group(page).locator('[data-card]')).toHaveCount(3);
  await expectFocused(page, 'l', 'the keyboard keeps the focus');
  // One key more: the group of "el" goes, whatever the next one is answered.
  await type(page, 'e');
  await expect(group(page)).toHaveCount(0);
  await expect.poll(() => wordsOf(seen)).toEqual(['?words=el', '?words=ele']);
  await expect(group(page)).toHaveCount(0);
  ele.resolve(answerOf('find-hero'));
  await expect(group(page).locator('[data-card]')).toHaveCount(1);
  expect(wordsOf(seen)).toHaveLength(2);
});

test("a screen reader hears the next words' group only once the library is done with those words", async ({ context, page, baseURL }) => {
  const slow = held<Answer>();
  await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [SEARCH]: (route) => (/[?&]q=el(&|$)/.test(route.request().url()) ? found(films(2)) : slow.promise),
      [FIND]: answerOf('find-el'),
    }),
  );
  await page.goto('/search?q=el');
  await expect(said(page)).toHaveText('Sample addon · open titles, 3 results');
  await press(page, 'up');
  await expectFocused(page, 'el');
  await press(page, 'ok');
  await expectFocused(page, '1');
  await press(page, 'ok');
  await expect(page.getByText('Searching for “el1”…')).toBeVisible();
  await expect(group(page)).toBeVisible();
  await expect(said(page)).toHaveText('');
  slow.resolve(found(films(1)));
  await expect(page.getByText('1 result for “el1”')).toBeVisible();
  await expect(said(page)).toHaveText('Sample addon · open titles, 3 results');
});

/** How far under the field a message stands at most where it is not in the
 *  middle of the room: mt-8 and a little. */
const MESSAGE_AT_TOP = 60;

test('a message shares the room with a group, and stands in the middle again once the next words have none', async ({ context, page, baseURL }) => {
  await serve(
    context,
    page,
    baseURL!,
    addonServer({ [SEARCH]: found(), [FIND]: (route) => answerOf(/words=el$/.test(route.request().url()) ? 'find-el' : 'find-none') }),
  );
  await page.goto('/search');
  await press(page, 'ok');
  await expectFocused(page, '1');
  await type(page, 'el');
  const under = async (words: string) => {
    const [message, field] = await Promise.all([
      page.getByText(`No results for “${words}”`).boundingBox(),
      page.locator('[data-focus-lines] button').first().boundingBox(),
    ]);
    // Not drawn at this moment (the library searching again): no answer yet.
    return message && field ? message.y - field.y - field.height : NaN;
  };
  await expect(page.getByText('No results for “el”')).toBeVisible();
  await expect(group(page)).toBeVisible();
  // Beside a group the message stands at the top, under the field: the
  // screen moves it there as it hears the group shows, a moment later.
  await expect.poll(() => under('el')).toBeLessThan(MESSAGE_AT_TOP);
  await type(page, 'x');
  await expect(page.getByText('No results for “elx”')).toBeVisible();
  await expect(group(page)).toHaveCount(0);
  await expect.poll(() => under('elx')).toBeGreaterThan(MESSAGE_AT_TOP + 100);
});

test("a group answered before the library shows under its search, and keeps the focus as the library's results come above it", async ({ context, page, baseURL }) => {
  const library = held<Answer>();
  await serve(context, page, baseURL!, addonServer({ [SEARCH]: () => library.promise, [FIND]: answerOf('find-el') }));
  await page.goto('/search?q=el');
  await expect(page.getByText('Searching for “el”…')).toBeVisible();
  await expect(groupHeading(page)).toBeVisible();
  await expect(said(page)).toHaveText('', { timeout: 1000 });
  await expectFocused(page, 'el');
  await press(page, 'down', 'right');
  await expectFocused(page, 'Sintel, 2010');
  library.resolve(found(films(20)));
  await expect(page.getByRole('heading', { name: '20 results for “el”' })).toBeVisible();
  await page.waitForTimeout(200);
  expect(await focused(page)).toBe('Sintel, 2010');
  expect(await inView(group(page))).toBe(true);
  await expect(said(page)).toHaveText('Sample addon · open titles, 3 results');
});

test("OK on a card opens a library title's screen, or the addon's page for one thing, and BACK comes back to the words, the results and the card", async ({ context, page, baseURL }) => {
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [SEARCH]: found(films(9)),
      [FIND]: cardsOf('find-el', 4, (i) => (i === 2 ? { item: 'film-5' } : { key: 'title', with: { id: '3', kind: 'movie' } })),
      ...title({ id: 'film-5', type: 'movie', title: 'Film 5' }),
      '/api/portal/contributions/chino/sample/title': answerOf('title-sintel'),
    }),
  );
  await page.goto('/search');
  await expectFocused(page, 'Search movies, shows…');
  await press(page, 'ok');
  await expectFocused(page, '1');
  await type(page, 'el');
  await expect(group(page)).toBeVisible();
  await back(page);
  await expectFocused(page, /^Film 1/);
  await press(page, 'down', 'down');
  await expectFocused(page, 'Open title 1, 2006');
  await expect(group(page).getByRole('link')).toHaveCount(4);
  await press(page, 'ok');
  await expect(page, "the addon's page for one thing, with the values that opened it").toHaveURL(/\/addon\/sample\/title\?id=3&kind=movie$/);
  await expectFocused(page, 'keep');
  await back(page);
  await expect(page).toHaveURL(/\/search$/);
  await expectFocused(page, 'Open title 1, 2006');
  await press(page, 'right', 'right', 'ok');
  await expect(page).toHaveURL(/\/detail\/film-5$/);
  await expectFocused(page, 'Play');

  await back(page);
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByRole('heading', { name: '9 results for “el”' })).toBeVisible();
  await expectFocused(page, 'Open title 3, 2012');
  expect(await inView(group(page))).toBe(true);
  expect(wordsOf(seen), 'asked again as the screen opens again').toEqual(['?words=el', '?words=el', '?words=el']);
});

test("BACK from a title of the library's gives the focus back to its card, and from a person's page to the person", async ({ context, page, baseURL }) => {
  await serve(
    context,
    page,
    baseURL!,
    addonServer({ [SEARCH]: found(films(9), people(3)), [FIND]: answerOf('find-el'), ...title({ id: 'film-3', type: 'movie', title: 'Film 3' }) }),
  );
  await page.goto('/search?q=el');
  await expectFocused(page, /^Film 1/);
  await press(page, 'down', 'down', 'right', 'ok');
  await expect(page).toHaveURL(/\/person\/person-2$/);
  await back(page);
  await expectFocused(page, /^P2Person 2/);
  await press(page, 'up', 'up', 'right', 'ok');
  await expect(page).toHaveURL(/\/detail\/film-3$/);
  await back(page);
  await expectFocused(page, /^Film 3/);
});

for (const [what, moves, lands] of [
  ['the first result takes the focus', [], /^Film 1/],
  ['a focus the person moved meanwhile stays', ['right'], /^Film 2/],
] as const) {
  test(`BACK to a card whose group doesn't show again within its time: ${what}`, async ({ context, page, baseURL }) => {
    await stopClock(page);
    let asks = 0;
    await serve(
      context,
      page,
      baseURL!,
      addonServer({
        [SEARCH]: found(films(9)),
        [FIND]: () => (asks++ === 0 ? cardsOf('find-el', 1, () => ({ item: 'film-5' })) : answerOf('find-none')),
        ...title({ id: 'film-5', type: 'movie', title: 'Film 5' }),
      }),
    );
    await page.goto('/search?q=el');
    await page.clock.runFor(300);
    await expectFocused(page, /^Film 1/);
    await expect(group(page)).toBeVisible();
    await press(page, 'down', 'down', 'ok');
    await expect(page).toHaveURL(/\/detail\/film-5$/);
    await back(page);
    await expect(page).toHaveURL(/\/search\?q=el$/);
    await page.clock.runFor(300);
    await expect(page.getByRole('heading', { name: '9 results for “el”' })).toBeVisible();
    await expect.poll(() => asks).toBe(2);
    // zaentrum/zaentrum#724: the first result has the focus while the group
    // may still come, at once and on.
    await expectFocused(page, /^Film 1/);
    await page.clock.runFor(1000);
    expect(await focused(page)).toMatch(/^Film 1/);
    await press(page, ...moves);
    await page.clock.runFor(4000);
    await expectFocused(page, lands);
  });
}

test('BACK to a card whose group shows once the person moved the focus: it stays where they moved it', async ({ context, page, baseURL }) => {
  const groups: Answer[] = [cardsOf('find-el', 1, () => ({ item: 'film-5' }))];
  const slow = held<Answer>();
  await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [SEARCH]: found(films(3)),
      [FIND]: () => groups.shift() ?? slow.promise,
      ...title({ id: 'film-5', type: 'movie', title: 'Film 5' }),
    }),
  );
  await page.goto('/search?q=el');
  await expectFocused(page, /^Film 1/);
  await expect(group(page)).toBeVisible();
  await press(page, 'down', 'ok');
  await expect(page).toHaveURL(/\/detail\/film-5$/);
  await back(page);
  await expect(page.getByRole('heading', { name: '3 results for “el”' })).toBeVisible();
  await expectFocused(page, /^Film 1/);
  await press(page, 'right');
  const moved = await focused(page);
  expect(moved).not.toBe('');
  slow.resolve(cardsOf('find-el', 1, () => ({ item: 'film-5' })));
  await expect(group(page)).toBeVisible();
  await still(page);
  expect(await focused(page)).toBe(moved);
});

test("BACK to a card while the library's results and its group are both asked for again: the field has the focus at once, then the first result, then the card", async ({ context, page, baseURL }) => {
  const searches: Answer[] = [found(films(3))];
  const library = held<Answer>();
  const groups: Answer[] = [cardsOf('find-el', 1, () => ({ item: 'film-5' }))];
  const slow = held<Answer>();
  await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [SEARCH]: () => searches.shift() ?? library.promise,
      [FIND]: () => groups.shift() ?? slow.promise,
      ...title({ id: 'film-5', type: 'movie', title: 'Film 5' }),
    }),
  );
  await page.goto('/search?q=el');
  await expectFocused(page, /^Film 1/);
  await expect(group(page)).toBeVisible();
  await press(page, 'down');
  const card = await focused(page);
  expect(card).not.toMatch(/^Film 1/);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/film-5$/);
  await back(page);
  await expect(page).toHaveURL(/\/search\?q=el$/);
  // zaentrum/zaentrum#724: nothing of the results is drawn yet; the field
  // holds the focus meanwhile.
  await expectFocused(page, 'el', 'the field');
  library.resolve(found(films(3)));
  await expectFocused(page, /^Film 1/);
  slow.resolve(cardsOf('find-el', 1, () => ({ item: 'film-5' })));
  await expectFocused(page, card);
});

test('the focus is given back once: left by the rail after that, search comes back to its first result', async ({ context, page, baseURL }) => {
  await serve(
    context,
    page,
    baseURL!,
    addonServer({ [SEARCH]: found(films(3)), [FIND]: answerOf('find-el'), ...title({ id: 'film-3', type: 'movie', title: 'Film 3' }) }),
  );
  await page.goto('/search?q=el');
  await expectFocused(page, /^Film 1/);
  await press(page, 'right', 'right', 'ok');
  await expect(page).toHaveURL(/\/detail\/film-3$/);
  await back(page);
  await expectFocused(page, /^Film 3/);
  await press(page, 'left', 'left', 'left');
  await expect.poll(() => page.evaluate(() => document.querySelector('nav [data-focused="true"]') !== null), 'on the rail').toBe(true);
  await press(page, 'ok');
  await expect(page).not.toHaveURL(/\/search/);
  await back(page);
  await expect(page).toHaveURL(/\/search\?q=el$/);
  await expectFocused(page, /^Film 1/);
});

test('BACK to a card whose group takes its time, and the person types on: the card has the focus no more', async ({ context, page, baseURL }) => {
  await stopClock(page);
  const groups: Answer[] = [cardsOf('find-el', 1, () => ({ item: 'film-5' }))];
  const slow = held<Answer>();
  await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [SEARCH]: found(films(9)),
      [FIND]: () => groups.shift() ?? slow.promise,
      ...title({ id: 'film-5', type: 'movie', title: 'Film 5' }),
    }),
  );
  await page.goto('/search?q=el');
  await page.clock.runFor(300);
  await expectFocused(page, /^Film 1/);
  await expect(group(page)).toBeVisible();
  await press(page, 'down', 'down', 'ok');
  await expect(page).toHaveURL(/\/detail\/film-5$/);
  await back(page);
  await page.clock.runFor(300);
  await expect(page.getByRole('heading', { name: '9 results for “el”' })).toBeVisible();
  await expectFocused(page, /^Film 1/);
  await press(page, 'up');
  await expectFocused(page, 'el', 'the field, with its words');
  await press(page, 'ok');
  await expectFocused(page, '1');
  await press(page, 'ok');
  await page.clock.runFor(300);
  await expect(page.getByRole('heading', { name: '9 results for “el1”' })).toBeVisible();
  await back(page);
  await expectFocused(page, /^Film 1/, 'at once, though the group may still come');
  slow.resolve(cardsOf('find-el', 1));
  await expect(group(page)).toBeVisible();
  await expectFocused(page, /^Film 1/);
});

test('another account chosen meanwhile comes back to a search of its own', async ({ context, page, baseURL }) => {
  await serve(
    context,
    page,
    baseURL!,
    addonServer({ [SEARCH]: found(films(9)), [FIND]: answerOf('find-el'), '/api/v1/me': meAnswer, ...title({ id: 'film-1', type: 'movie', title: 'Film 1' }) }),
    [OTHER],
  );
  // Two accounts: the app starts on who's watching, the open one first.
  await page.goto('/');
  await expectFocused(page, ACCOUNT.name);
  await press(page, 'ok');
  await opensAs(page, ACCOUNT.name);
  await openInApp(page, '/search');
  await press(page, 'ok');
  await expectFocused(page, '1');
  await type(page, 'el');
  await expect(group(page)).toBeVisible();
  await back(page);
  await expectFocused(page, /^Film 1/);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/film-1$/);
  // The other account is chosen on who's watching, then the way back is
  // walked: the title, and the search screen behind it.
  await openInApp(page, '/who');
  await expectFocused(page, ACCOUNT.name);
  await press(page, 'right');
  await expectFocused(page, OTHER.name);
  await press(page, 'ok');
  await opensAs(page, OTHER.name);
  await page.goBack();
  await expectFocused(page, 'Play');
  await back(page);
  await expect(page).toHaveURL(/\/search$/);
  await expectFocused(page, 'Search movies, shows…');
  await expect(page.getByText('Search the library')).toBeVisible();
});

test('a server whose addons add no group shows search as before', async ({ context, page, baseURL }) => {
  const more: Answers = { [SEARCH]: found(films(2)), [LIST_PATH]: listOf('about', 'more') };
  const seen = await serve(context, page, baseURL!, addonServer(more));
  await page.goto('/search?q=el');
  await expectFocused(page, /^Film 1/);
  await page.waitForTimeout(400);
  expect(asked(seen, FIND)).toEqual([]);
  await expect(group(page)).toHaveCount(0);
});
