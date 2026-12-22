// The sections of the server's addons on a title's screen (docs/chino, addons
// in the apps, 19.5.2 and 19.13, figure 19.6; change 19.C17), on the app's
// own screen, against what portal-api answered with the sample addon
// installed.
import { expect, test, type Page } from '@playwright/test';
import { addonServer, answerOf, cardsOf, held, listOf, LIST_PATH, recorded } from '../fixtures/addons';
import { serve, type Answer, type Answers, type Seen } from '../fixtures/fakeServer';
import { films, title } from '../fixtures/library';
import { back, expectFocused, focused, inView, press, still, stopClock } from '../fixtures/remote';

const ABOUT = '/api/portal/contributions/chino/sample/about';
const MORE = '/api/portal/contributions/chino/sample/more';
const SINTEL = { id: 'demo-sintel', type: 'movie', title: 'Sintel', year: 2010, description: 'A lonely woman looks for a dragon.' };
const PIONEER = { id: 'demo-pioneer-one', type: 'series', title: 'Pioneer One', year: 2010 };
const CAST = Array.from({ length: 6 }, (_, i) => ({ person_id: `person-${i + 1}`, name: `Person ${i + 1}`, role: 'actor', order: i }));
const EPISODES = {
  body: {
    seasons: [{ season: 1, episodes: [{ id: 'pioneer-1', type: 'episode', title: 'Earthfall', season_number: 1, episode_number: 1 }] }],
  },
};

const section = (page: Page) => page.locator('[data-place="section"]');
const facts = (page: Page) => page.getByRole('heading', { name: 'Sample addon · about this open title' });
const row = (page: Page) => page.getByRole('heading', { name: 'Sample addon · more open titles' });
const headings = (page: Page) => page.getByRole('heading', { level: 2 }).allTextContents();
const asked = (seen: Seen[], path: string) => seen.filter((s) => s.path.split('?')[0] === path).map((s) => new URL(s.path, 'http://server').search);

/** Sintel's screen with its two sections; `more` over it. */
const sintel = (more: Answers = {}, similar: unknown[] = films(3)): Answers =>
  addonServer({ [ABOUT]: answerOf('about-sintel'), [MORE]: answerOf('more-sintel'), ...title(SINTEL, { similar }), ...more });

test('the sections stand after "more like this": the focus goes from it into the row of cards, with the facts above it in view, and stays there', async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, sintel());
  await page.goto('/detail/demo-sintel');
  await expect(row(page)).toBeVisible();
  await expect(facts(page)).toBeVisible();
  expect(await headings(page)).toEqual(['More like this', 'Sample addon · about this open title', 'Sample addon · more open titles']);
  expect(asked(seen, ABOUT), 'asked once, for the title alone').toEqual(['?title=demo-sintel']);
  expect(asked(seen, MORE)).toEqual(['?title=demo-sintel']);
  await expectFocused(page, 'Play', 'no section takes the focus by itself');

  await press(page, 'down');
  await expectFocused(page, /^Film 2/, 'what stands under it');
  expect(await inView(page.getByRole('heading', { name: 'More like this' }))).toBe(true);
  await press(page, 'left', 'down');
  await expectFocused(page, 'Big Buck Bunny, 2008');
  expect(await inView(section(page).nth(0)), 'the facts are in view').toBe(true);
  expect(await inView(section(page).nth(1)), 'the row is in view with its heading').toBe(true);
  await expect(section(page).nth(0).locator('[data-fact]')).toHaveCount(2);
  await press(page, 'right');
  await expectFocused(page, 'Elephants Dream, 2006');
  await press(page, 'down');
  await expectFocused(page, 'Elephants Dream, 2006', 'the last line keeps DOWN');
  await press(page, 'left');
  await expect(page.locator('[data-picture="shown"]')).toHaveCount(await section(page).locator('[data-card]').count());
  await expect(page).toHaveScreenshot('title-sections-focused.png');
  await press(page, 'up');
  await expectFocused(page, /^Film 1/);
  await press(page, 'up');
  await expectFocused(page, 'Play');
});

test('the sections are asked once the screen\'s own parts show', async ({ context, page, baseURL }) => {
  const similar = held<Answer>();
  const seen = await serve(context, page, baseURL!, { ...sintel(), '/api/v1/items/demo-sintel/similar': () => similar.promise });
  await page.goto('/detail/demo-sintel');
  await expect.poll(() => asked(seen, '/api/v1/items/demo-sintel').length).toBe(1);
  await expect.poll(() => asked(seen, '/api/portal/contributions/chino').length).toBe(1);
  await page.waitForTimeout(200);
  expect(asked(seen, ABOUT)).toEqual([]);
  similar.resolve({ body: { items: films(3), total: 3 } });
  await expect(row(page)).toBeVisible();
  expect(asked(seen, ABOUT)).toEqual(['?title=demo-sintel']);
});

test("a series' sections stand after its episodes and are asked for the series, once those are loaded", async ({ context, page, baseURL }) => {
  const episodes = held<Answer>();
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [ABOUT]: answerOf('about-series'),
      [MORE]: answerOf('more-series'),
      ...title(PIONEER, { episodes: () => episodes.promise }),
    }),
  );
  await page.goto('/detail/demo-pioneer-one');
  await expect.poll(() => asked(seen, '/api/v1/series/demo-pioneer-one/episodes').length).toBe(1);
  await page.waitForTimeout(200);
  expect(asked(seen, MORE)).toEqual([]);
  episodes.resolve(EPISODES);
  await expect(row(page)).toBeVisible();
  expect(asked(seen, ABOUT)).toEqual(['?title=demo-pioneer-one']);
  expect(asked(seen, MORE)).toEqual(['?title=demo-pioneer-one']);
  const under = await Promise.all([page.getByText('Earthfall'), facts(page), row(page)].map(async (l) => (await l.first().boundingBox())!.y));
  expect(under).toEqual([...under].sort((a, b) => a - b));
});

test("an episode's sections are its show's", async ({ context, page, baseURL }) => {
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [ABOUT]: answerOf('about-series'),
      [MORE]: answerOf('more-series'),
      ...title({ id: 'pioneer-1', type: 'episode', title: 'Earthfall', parent_id: 'demo-pioneer-one' }),
    }),
  );
  await page.goto('/detail/pioneer-1');
  await expect(row(page)).toBeVisible();
  expect([...asked(seen, ABOUT), ...asked(seen, MORE)]).toEqual(['?title=demo-pioneer-one', '?title=demo-pioneer-one']);
});

test('facts after the last row come into view with the focus on the row', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, sintel({ [LIST_PATH]: listOf('more', 'about') }));
  await page.goto('/detail/demo-sintel');
  await expect(facts(page)).toBeAttached();
  await press(page, 'down', 'left');
  await expectFocused(page, /^Film 1/);
  expect(await inView(section(page).nth(1))).toBe(false);
  await press(page, 'down');
  await expectFocused(page, 'Big Buck Bunny, 2008');
  expect(await inView(section(page).nth(1)), 'the facts under it are in view').toBe(true);
  expect(await inView(page.locator('[data-focused="true"]'))).toBe(true);
});

/** The list with `keys` and, last, a second row of cards like `more`. */
function withAgain(...keys: string[]): Answers {
  const list = listOf(...keys, 'more').body as { contributions: object[] };
  list.contributions.push({ ...list.contributions.pop(), key: 'again', title: 'again' });
  return {
    [LIST_PATH]: { status: 200, body: list },
    [MORE.replace(/more$/, 'again')]: { status: 200, body: { ...(recorded('more-sintel').body as object), key: 'again' } },
  };
}

for (const [what, keys] of [
  ['its heading', ['more']],
  ['its heading and the facts before it', ['about', 'more']],
] as const) {
  test(`UP into a row from the one under it brings ${what} into view`, async ({ context, page, baseURL }) => {
    await serve(context, page, baseURL!, sintel(withAgain(...keys)));
    await page.goto('/detail/demo-sintel');
    await expect(section(page)).toHaveCount(keys.length + 1);
    await press(page, 'down', 'left', 'down', 'down');
    await expect(section(page).last().locator('[data-focused="true"]')).toBeVisible();
    expect(await inView(section(page).first()), 'it starts out of view').toBe(false);
    await press(page, 'up');
    await expectFocused(page, 'Big Buck Bunny, 2008');
    await expect(section(page).nth(keys.length - 1).locator('[data-focused="true"]')).toBeVisible();
    for (let i = 0; i < keys.length; i++) expect(await inView(section(page).nth(i)), keys[i]).toBe(true);
    await press(page, 'up');
    await expectFocused(page, /^Film 1/);
    expect(await inView(page.getByRole('heading', { name: 'More like this' })), "and so the library's own line").toBe(true);
  });
}

test('facts alone come into view with DOWN, though nothing under the actions takes the focus', async ({ context, page, baseURL }) => {
  const long = { ...SINTEL, description: Array.from({ length: 14 }, (_, i) => `Line ${i + 1}.`).join('\n') };
  await serve(context, page, baseURL!, sintel({ [LIST_PATH]: listOf('about'), ...title(long) }));
  await page.goto('/detail/demo-sintel');
  await expect(facts(page)).toBeAttached();
  await expectFocused(page, 'Play');
  expect(await inView(section(page))).toBe(false);
  await press(page, 'down');
  await expectFocused(page, 'Play');
  expect(await inView(section(page))).toBe(true);
});

test('a line with one title in it is not passed over on the way down to a section, nor on the way back', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, sintel({ ...title({ ...SINTEL, cast: CAST }, { similar: films(1) }), [MORE]: cardsOf('more-sintel', 6) }));
  await page.goto('/detail/demo-sintel');
  await expect(row(page)).toBeAttached();
  await press(page, 'down');
  await expectFocused(page, /Person 2/);
  await press(page, 'right', 'right', 'right', 'right');
  await expectFocused(page, /Person 6/);
  await press(page, 'down');
  await expectFocused(page, /^Film 1/);
  await press(page, 'down', 'right', 'right', 'right', 'right');
  await expectFocused(page, /^Open title 5/);
  await press(page, 'up');
  await expectFocused(page, /^Film 1/);
});

for (const [what, answer] of [
  ['with nothing in it', answerOf('about-unknown')],
  ['that failed', { status: 502, body: { error: 'addon_failed' } }],
  ['the addon has no answer for', { status: 404, body: { error: 'not_found' } }],
] as const) {
  test(`a section ${what} is left out with its heading`, async ({ context, page, baseURL }) => {
    const seen = await serve(context, page, baseURL!, sintel({ [ABOUT]: answer }));
    await page.goto('/detail/demo-sintel');
    await expect(row(page)).toBeVisible();
    await expect.poll(() => asked(seen, ABOUT).length).toBe(1);
    await page.waitForTimeout(200);
    expect(await headings(page)).toEqual(['More like this', 'Sample addon · more open titles']);
  });
}

test("OK on a card opens a library title's screen, or the addon's page for one thing, and BACK gives the focus back to the card", async ({ context, page, baseURL }) => {
  const seen = await serve(
    context,
    page,
    baseURL!,
    addonServer({
      [ABOUT]: answerOf('about-series'),
      [MORE]: answerOf('more-series'),
      ...title(PIONEER, { similar: films(3), episodes: EPISODES }),
      ...title(SINTEL),
      '/api/portal/contributions/chino/sample/title': answerOf('title-sintel'),
    }),
  );
  await page.goto('/detail/demo-pioneer-one');
  await expect(row(page)).toBeAttached();
  const cards = section(page).locator('[data-card]');
  const libraryCard = await cards.evaluateAll((all) => all.findIndex((el) => (el.getAttribute('aria-label') ?? '').startsWith('Sintel')));
  expect(libraryCard).toBeGreaterThan(0);
  await expect(section(page).getByRole('link')).toHaveCount(7);
  for (let i = 0; i < 8 && !(await focused(page)).startsWith('Big Buck Bunny'); i++) await press(page, 'down');
  await expectFocused(page, 'Big Buck Bunny, 2008');
  await press(page, 'ok');
  await expect(page, "the addon's page for one thing").toHaveURL(/\/addon\/sample\/title\?id=1&kind=movie$/);
  await expectFocused(page, 'keep');
  await back(page);
  await expect(page).toHaveURL(/\/detail\/demo-pioneer-one$/);
  await expectFocused(page, 'Big Buck Bunny, 2008');
  for (let i = 0; i < libraryCard; i++) await press(page, 'right');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  await expectFocused(page, 'Play');

  await back(page);
  await expect(page).toHaveURL(/\/detail\/demo-pioneer-one$/);
  await expectFocused(page, /^Sintel/);
  expect(await inView(section(page).nth(1))).toBe(true);
  expect(asked(seen, MORE)).toEqual(['?title=demo-pioneer-one', '?title=demo-pioneer-one', '?title=demo-sintel', '?title=demo-pioneer-one']);
});

test('BACK gives the focus back to the title of "more like this" and to the person that was opened', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, sintel({ ...title({ ...SINTEL, cast: CAST }, { similar: films(3) }), ...title({ id: 'film-2', type: 'movie', title: 'Film 2' }) }));
  await page.goto('/detail/demo-sintel');
  await expectFocused(page, 'Play');
  await press(page, 'down', 'right', 'ok');
  await expect(page).toHaveURL(/\/person\/person-3$/);
  await back(page);
  await expectFocused(page, /Person 3/);
  await press(page, 'down', 'left');
  await expectFocused(page, /^Film 2/);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/film-2$/);
  await expectFocused(page, 'Play');
  await back(page);
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  await expectFocused(page, /^Film 2/);
});

declare global {
  interface Window {
    __answer?: () => void;
  }
}

test('BACK gives the title of "more like this" the focus where a section of the title left is answered just then', async ({ context, page, baseURL }) => {
  // That section's answer waits in the page itself, with nothing but the app
  // between its release and what it draws: the order is the same each time.
  await page.addInitScript((body) => {
    const real = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (String(input).indexOf('/sample/more?title=film-2') < 0) return real(input, init);
      const answer = { status: 200, ok: true, headers: new Headers(), body: null, text: () => Promise.resolve(JSON.stringify(body)) };
      return new Promise<Response>((resolve) => {
        window.__answer = () => resolve(answer as unknown as Response);
      });
    };
  }, answerOf('more-sintel').body);
  await serve(context, page, baseURL!, sintel(title({ id: 'film-2', type: 'movie', title: 'Film 2' })));
  await page.goto('/detail/demo-sintel');
  await expectFocused(page, 'Play');
  await press(page, 'down');
  await expectFocused(page, /^Film 2/);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/film-2$/);
  await expectFocused(page, 'Play');
  await page.waitForFunction(() => !!window.__answer);
  // Heard after the router: the answer follows BACK at once.
  await page.evaluate(() => addEventListener('popstate', () => window.__answer!(), { once: true }));
  await back(page);
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  await expect(row(page)).toBeVisible();
  await expectFocused(page, /^Film 2/);
});

/** Opens film-5 from the first card of Sintel's row and comes back, on a
 *  clock the test moves; `second` is what the row is answered then. */
async function backFromCard(page: Page, serveWith: (answers: Answers) => Promise<Seen[]>, second: () => Answer | Promise<Answer>): Promise<void> {
  await stopClock(page);
  let asks = 0;
  await serveWith(
    sintel({
      [MORE]: () => (asks++ === 0 ? cardsOf('more-sintel', 2, () => ({ item: 'film-5' })) : second()),
      ...title({ id: 'film-5', type: 'movie', title: 'Film 5' }),
      [`${MORE}?title=film-5`]: answerOf('find-none'),
    }),
  );
  await page.goto('/detail/demo-sintel');
  await expect(row(page)).toBeAttached();
  await expectFocused(page, 'Play');
  await press(page, 'down', 'down');
  await expectFocused(page, /^Open title 2/);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/detail\/film-5$/);
  await back(page);
  await expect(page).toHaveURL(/\/detail\/demo-sintel$/);
  await expect(page.getByRole('heading', { name: 'More like this' })).toBeAttached();
  await expect.poll(() => asks).toBe(2);
}

for (const [what, moves, lands] of [
  ['the first action takes the focus', [], 'Play'],
  ['a focus the person moved meanwhile stays', ['down', 'down'], /^Film 2/],
] as const) {
  test(`BACK to a card whose section doesn't show again: ${what}`, async ({ context, page, baseURL }) => {
    await backFromCard(page, (answers) => serve(context, page, baseURL!, answers), () => answerOf('find-none'));
    // zaentrum/zaentrum#724: Play has the focus while the section may still
    // come, at once and on.
    await expectFocused(page, 'Play');
    await page.clock.runFor(1000);
    expect(await focused(page)).toBe('Play');
    await press(page, ...moves);
    await page.clock.runFor(4000);
    await expectFocused(page, lands);
  });
}

test('a section that takes its time to show again still gives the focus back, however long the title took', async ({ context, page, baseURL }) => {
  const again = held<Answer>();
  const loaded = held<void>();
  let loads = 0;
  await stopClock(page);
  let asks = 0;
  await serve(
    context,
    page,
    baseURL!,
    sintel({
      [MORE]: () => (asks++ === 0 ? cardsOf('more-sintel', 2, () => ({ item: 'film-5' })) : again.promise),
      [`${MORE}?title=film-5`]: answerOf('find-none'),
      ...title({ id: 'film-5', type: 'movie', title: 'Film 5' }),
      '/api/v1/items/demo-sintel': async () => {
        if (loads++ > 0) await loaded.promise;
        return { body: SINTEL };
      },
    }),
  );
  await page.goto('/detail/demo-sintel');
  await expect(row(page)).toBeAttached();
  await expectFocused(page, 'Play');
  await press(page, 'down', 'down', 'ok');
  await expect(page).toHaveURL(/\/detail\/film-5$/);
  await expectFocused(page, 'Play');
  // Longer on the other title than a section may take.
  await page.clock.runFor(5000);
  await back(page);
  await expect.poll(() => loads).toBe(2);
  await page.clock.runFor(5000);
  loaded.resolve();
  await expect.poll(() => asks).toBe(2);
  await page.clock.runFor(2500);
  expect(await focused(page), 'Play has it while the section may still come').toBe('Play');
  again.resolve(cardsOf('more-sintel', 2, () => ({ item: 'film-5' })));
  await expectFocused(page, /^Open title 2/);
});

test('BACK to a card whose section shows once the person moved the focus: it stays where they moved it', async ({ context, page, baseURL }) => {
  const again = held<Answer>();
  let asks = 0;
  await serve(
    context,
    page,
    baseURL!,
    sintel({
      [MORE]: () => (asks++ === 0 ? cardsOf('more-sintel', 2, () => ({ item: 'film-5' })) : again.promise),
      [`${MORE}?title=film-5`]: answerOf('find-none'),
      ...title({ id: 'film-5', type: 'movie', title: 'Film 5' }),
    }),
  );
  await page.goto('/detail/demo-sintel');
  await expect(row(page)).toBeAttached();
  await expectFocused(page, 'Play');
  await press(page, 'down', 'down', 'ok');
  await expect(page).toHaveURL(/\/detail\/film-5$/);
  await back(page);
  await expect.poll(() => asks).toBe(2);
  await expectFocused(page, 'Play');
  await press(page, 'right');
  const moved = await focused(page);
  expect(moved).not.toBe('Play');
  again.resolve(cardsOf('more-sintel', 2, () => ({ item: 'film-5' })));
  await expect(page.locator('[data-card][aria-label^="Open title 2"]')).toBeVisible();
  await still(page);
  expect(await focused(page)).toBe(moved);
});

test('a server whose addons add no section shows a title as before', async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, sintel({ [LIST_PATH]: listOf('find', 'kept') }));
  await page.goto('/detail/demo-sintel');
  await expectFocused(page, 'Play');
  await page.waitForTimeout(300);
  expect(await headings(page)).toEqual(['More like this']);
  expect([...asked(seen, ABOUT), ...asked(seen, MORE)]).toEqual([]);
});
