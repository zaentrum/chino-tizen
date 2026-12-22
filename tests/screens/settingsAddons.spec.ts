// Settings say what the server's addons add (docs/chino, addons in the apps,
// 19.10, figure 19.25, 19.13; change 19.C17, stage 5): the group addons,
// last, in settings' own group and rows, there while the person's list names
// a contribution; nothing to press, and it comes into view with the last
// controls. Its rows take the focus without acting, so that every one can be
// brought into view (the chapter is silent on a long group; the lead's
// ruling).
import { expect, test, type Page } from '@playwright/test';
import { addonServer, answerOf, listOf, LIST_PATH } from '../fixtures/addons';
import { serve, type Answer } from '../fixtures/fakeServer';
import { back, expectFocused, focused, inView, openInApp, press, still } from '../fixtures/remote';

const UNDER_THE_BAR = { x: 0, y: 88, width: 1920, height: 992 };

/** The sample addon's list, and a second addon's page after it. */
function twoAddons(): Answer {
  const list = JSON.parse(JSON.stringify(answerOf('list').body)) as { contributions: Record<string, string>[] };
  list.contributions.push({ addon: 'requests', addonTitle: 'requests', key: 'asked', slot: 'page', template: 'list', title: 'asked', icon: '' });
  return { body: list };
}

const group = (page: Page) => page.locator('[data-addons-group]');

/** DOWN until the focus is on Report a problem, the page's last control. */
async function toTheLast(page: Page): Promise<void> {
  // Settings put the focus nowhere at first: the first arrow takes it.
  await expect(page.getByRole('heading', { name: 'Feedback' })).toBeVisible();
  // Each DOWN waits for the focus to move, so that none goes past the last
  // control into the group under it.
  for (let i = 0; i < 30; i++) {
    const now = await focused(page);
    if (/Report a problem/.test(now)) break;
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, /Report a problem/);
}

test("settings end with the group addons: each addon by its name and what it adds, in the list's order and the app's words", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer({ [LIST_PATH]: twoAddons() }));
  await page.goto('/settings');
  await expect(group(page).getByRole('heading', { name: 'addons', exact: true })).toBeVisible();
  await expect(group(page)).toContainText('What the people who run this server added to the app.');
  expect(await group(page).getByRole('group').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))).toEqual([
    "Sample addon, search · a title's page · pages",
    'requests, pages',
  ]);
  // Last of settings' groups, after the last controls.
  const headings = await page.getByRole('heading', { level: 2 }).allTextContents();
  expect(headings[headings.length - 1]).toBe('addons');
});

test('the group comes into view with the last controls; DOWN walks its rows, and on the last stays there and shows the page\'s end', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer({ [LIST_PATH]: twoAddons() }));
  await page.goto('/settings');
  await toTheLast(page);
  await still(page);
  expect(await inView(group(page))).toBe(true);
  await expect(page).toHaveScreenshot('settings-addons.png', { clip: UNDER_THE_BAR });
  await press(page, 'down');
  await expectFocused(page, "Sample addon, search · a title's page · pages");
  await press(page, 'down');
  await expectFocused(page, 'requests, pages');
  await press(page, 'down');
  await still(page);
  await expectFocused(page, 'requests, pages', 'the last row keeps DOWN');
  expect(await inView(group(page).getByRole('group').last())).toBe(true);
  await press(page, 'up', 'up');
  await expectFocused(page, /Report a problem/);
});

test('nine addons: DOWN reaches the last row and shows it, each row in view as it has the focus; OK on a row does nothing, and BACK goes back as before', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer({ [LIST_PATH]: nineAddons() }));
  await page.goto('/watchlist');
  await expect(page.locator('nav').getByLabel('Watchlist', { exact: true })).toHaveAttribute('aria-current', 'page');
  await openInApp(page, '/settings');
  await toTheLast(page);
  const rows = group(page).getByRole('group');
  await expect(rows).toHaveCount(9);
  const last = rows.last();
  await still(page);
  expect(await inView(last), "the last row lies under the screen's foot").toBe(false);
  for (let i = 0; i < 9; i++) {
    await press(page, 'down');
    await still(page);
    const name = (await rows.nth(i).getAttribute('aria-label'))!;
    await expectFocused(page, name);
    expect(await inView(rows.nth(i)), `${name} in view`).toBe(true);
  }
  await expectFocused(page, 'addon 8, pages');
  await press(page, 'down');
  await still(page);
  await expectFocused(page, 'addon 8, pages', 'the last row keeps DOWN');
  expect(await inView(last)).toBe(true);
  await expect(page).toHaveScreenshot('settings-addons-row-focused.png', { clip: UNDER_THE_BAR });
  // OK on a row does nothing: no other screen, and no overlay, which would
  // take the focus.
  await press(page, 'ok');
  await still(page);
  await expect(page).toHaveURL(/\/settings$/);
  expect(await focused(page)).toBe('addon 8, pages');
  // BACK from a row goes back, as from anywhere in settings.
  await back(page);
  await expect(page).toHaveURL(/\/watchlist$/);
});

test('on an addon row, LEFT goes to the rail and RIGHT stays where it is, the group in view', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, addonServer({ [LIST_PATH]: twoAddons() }));
  await page.goto('/settings');
  await toTheLast(page);
  await press(page, 'down');
  const first = "Sample addon, search · a title's page · pages";
  await expectFocused(page, first);
  await press(page, 'right');
  await still(page);
  expect(await focused(page)).toBe(first);
  expect(await inView(group(page).getByRole('group').first())).toBe(true);
  await press(page, 'down');
  await expectFocused(page, 'requests, pages');
  await press(page, 'left');
  await expectFocused(page, 'Settings');
  await expect(page.locator('nav [data-focused="true"]')).toHaveAttribute('aria-current', 'page');
});

/** Nine addons: the sample addon and eight with a page for one thing each,
 *  of which a list may name any number; taller than the screen under the
 *  last controls. */
function nineAddons(): Answer {
  const list = JSON.parse(JSON.stringify(answerOf('list').body)) as { contributions: Record<string, string>[] };
  for (let i = 1; i <= 8; i++) {
    list.contributions.push({ addon: `addon-${i}`, addonTitle: `addon ${i}`, key: 'one', slot: 'detail', template: 'detail', title: '', icon: '' });
  }
  return { body: list };
}

/** The keys pressed from where the focus is, and where each left it. */
async function walk(page: Page, ...keys: ('up' | 'down' | 'left' | 'right')[]): Promise<string[]> {
  const seen: string[] = [];
  for (const key of keys) {
    await press(page, key);
    await still(page);
    seen.push(await focused(page));
  }
  return seen;
}

test("the group takes no move from settings' own controls: UP, DOWN, LEFT and RIGHT among them go where they go without it, the rail too", async ({ context, page, baseURL }) => {
  const moves: string[][] = [];
  for (const list of [listOf(), nineAddons()]) {
    await serve(context, page, baseURL!, addonServer({ [LIST_PATH]: list }));
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Feedback' })).toBeVisible();
    // From the first arrow down to the last controls.
    const seen: string[] = [];
    for (let i = 0; i < 30 && !/Report a problem/.test(seen[seen.length - 1] ?? ''); i++) seen.push(...(await walk(page, 'down')));
    // From there, beside it and back up the page to the rail.
    seen.push(...(await walk(page, 'left', 'right')));
    await toTheLast(page);
    // UP ends at the top bar's search field. From the first switch under it,
    // LEFT goes to the rail, and UP there to Home.
    for (let i = 0; i < 40 && !/^Search/.test(seen[seen.length - 1]); i++) seen.push(...(await walk(page, 'up')));
    seen.push(...(await walk(page, 'down', 'left')));
    for (let i = 0; i < 40 && seen[seen.length - 1] !== 'Home'; i++) seen.push(...(await walk(page, 'up')));
    moves.push(seen);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await context.unrouteAll({ behavior: 'ignoreErrors' });
  }
  expect(moves[0]).toContain('Home');
  expect(moves[1]).toEqual(moves[0]);
});

for (const [what, list] of [
  ['the list names nothing', listOf()],
  ['the server offers no list', null],
] as [string, Answer | null][]) {
  test(`no group where ${what}`, async ({ context, page, baseURL }) => {
    await serve(context, page, baseURL!, list ? addonServer({ [LIST_PATH]: list }) : {});
    await page.goto('/settings');
    await toTheLast(page);
    await expect(page.getByRole('heading', { name: 'Feedback' })).toBeVisible();
    await expect(group(page)).toHaveCount(0);
  });
}
