// The focus is never on nothing, and it stays where it belongs
// (zaentrum/zaentrum#724): on a title's screen while the title is read, as
// settings open, on the rail's last item, and in the overlays of settings and
// of a person's page.
import { expect, test, type Page } from '@playwright/test';
import { held } from '../fixtures/addons';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { films, title } from '../fixtures/library';
import { back, expectFocused, focused, hold, openInApp, press, still, type RemoteKey } from '../fixtures/remote';

const FIRST_SETTING = 'Auto-skip intros & recaps';
const ARROWS: RemoteKey[] = ['up', 'up', 'left', 'left', 'right', 'right', 'down', 'down', 'down', 'down', 'down', 'down', 'down', 'right', 'left', 'up'];

/** How many items the focus is on: one, or none. */
const onSomething = (page: Page) => page.locator('[data-focused="true"]');

/** From now on every frame the page draws is looked at: one with the focus on
 *  nothing is counted. */
async function watchFocus(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __onNothing: number };
    w.__onNothing = 0;
    const look = () => {
      if (!document.querySelector('[data-focused="true"]')) w.__onNothing++;
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}

const framesOnNothing = (page: Page) => page.evaluate(() => (window as unknown as { __onNothing: number }).__onNothing);

/** DOWN until the focus is on `name`. */
async function downTo(page: Page, name: string | RegExp): Promise<void> {
  const there = async () => (typeof name === 'string' ? (await focused(page)) === name : name.test(await focused(page)));
  for (let i = 0; i < 30 && !(await there()); i++) {
    const now = await focused(page);
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, name);
}

/* ────────────────────────────  a title's screen  ──────────────────────────── */

const FILM = { id: 'film-1', type: 'movie', title: 'Film 1', year: 2001, cast: [{ person_id: 'actor-1', name: 'Actor 1', role: 'actor' }] };

/** The film's answers, its read held while `gate` says so. */
function filmHeldBy(gate: { now: Promise<void> | null }): Answers {
  const answers = title(FILM);
  const read = answers['/api/v1/items/film-1'] as Answer;
  return {
    ...answers,
    '/api/v1/items/film-1': async () => {
      await gate.now;
      return read;
    },
    '/api/v1/people/actor-1': { body: { id: 'actor-1', name: 'Actor 1', items: films(2) } },
  };
}

test("a title's screen has the focus while the title is read, with nothing drawn differently; then Play has it", async ({ context, page, baseURL }) => {
  const read = held<void>();
  await serve(context, page, baseURL!, filmHeldBy({ now: read.promise }));
  await page.goto('/');
  await openInApp(page, '/detail/film-1');
  await expect(page.getByText('Loading…')).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
  await expect(onSomething(page)).toHaveCSS('outline-style', 'none');
  await watchFocus(page);
  await press(page, 'down', 'right', 'up', 'left', 'ok');
  await still(page);
  await expect(onSomething(page)).toHaveCount(1);
  read.resolve();
  await expectFocused(page, 'Play');
  await still(page);
  expect(await framesOnNothing(page)).toBe(0);
});

test('BACK to a title\'s screen: the focus is on something while the title is read again, then on the card that was opened', async ({ context, page, baseURL }) => {
  const gate: { now: Promise<void> | null } = { now: null };
  await serve(context, page, baseURL!, filmHeldBy(gate));
  await page.goto('/');
  await openInApp(page, '/detail/film-1');
  await expectFocused(page, 'Play');
  await downTo(page, /Actor 1/);
  await press(page, 'ok');
  await expect(page.getByRole('heading', { name: 'Actor 1' })).toBeVisible();
  await expectFocused(page, /Film 1/);

  const read = held<void>();
  gate.now = read.promise;
  await watchFocus(page);
  await back(page);
  await expect(page.getByText('Loading…')).toBeVisible();
  await page.waitForTimeout(600);
  await expect(onSomething(page)).toHaveCount(1);
  read.resolve();
  await expectFocused(page, /Actor 1/);
  expect(await framesOnNothing(page)).toBe(0);
});

test("a title that can't be read keeps the focus, and BACK leads back", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { '/api/v1/items/film-1': { status: 500, body: { error: 'broken' } } });
  await page.goto('/');
  await openInApp(page, '/detail/film-1');
  await expect(page.getByText(/Could not load this title/)).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
  await expect(onSomething(page)).toHaveCSS('outline-style', 'none');
  await back(page);
  await expect(page).toHaveURL(/\/$/);
});

/* ───────────────────────────────  settings  ───────────────────────────────── */

test('settings open with the focus on their first setting, which OK switches', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/');
  await openInApp(page, '/settings');
  await expectFocused(page, FIRST_SETTING);
  const first = page.getByRole('switch', { name: FIRST_SETTING });
  const was = await first.getAttribute('aria-checked');
  await press(page, 'ok');
  await expect(first).not.toHaveAttribute('aria-checked', was!);
  expect(await page.evaluate(() => window.scrollY), 'the page stays at its top').toBe(0);
});

for (const moved of [false, true]) {
  test(`"manage home": the focus waits on the first setting, then goes to home's first switch${moved ? ' - not once the person has moved it' : ''}`, async ({ context, page, baseURL }) => {
    // Home's group shows once the server has said it offers the choice.
    const read = held<void>();
    await serve(context, page, baseURL!, {
      '/api/config': async () => {
        await read.promise;
        return { body: { features: { home_rows: true } } };
      },
      '/api/v1/me/settings': { body: { home_rows_hidden: [] } },
    });
    await page.goto('/settings?group=home');
    await expectFocused(page, FIRST_SETTING);
    if (moved) {
      await press(page, 'down');
      await expectFocused(page, 'Auto-skip credits');
    }
    read.resolve();
    await expect(page.getByRole('switch', { name: 'top rated', exact: true })).toBeVisible();
    await still(page);
    await expectFocused(page, moved ? 'Auto-skip credits' : 'continue watching');
  });
}

/* ────────────────────────────────  the rail  ──────────────────────────────── */

// A screen with much under the fold: a grid of films, and settings.
const LONG = [
  { path: '/settings', answers: {} as Answers },
  { path: '/browse/movie', answers: { '/api/v1/items': { body: { items: films(60), total: 60, limit: 60, offset: 0 } } } as Answers },
];

for (const { path, answers } of LONG) {
  test(`the rail is a column of its own on ${path}: DOWN walks it, and on settings, its last item, moves nothing`, async ({ context, page, baseURL }) => {
    await serve(context, page, baseURL!, answers);
    await page.goto(path);
    if (path === '/settings') await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
    else await expect(page.getByText('Film 1', { exact: true })).toBeVisible();
    await expect(onSomething(page)).toHaveCount(1);
    const onRail = page.locator('nav [data-focused="true"]');
    for (let i = 0; i < 12 && (await onRail.count()) === 0; i++) await press(page, 'left');
    await expect(onRail).toHaveCount(1);
    for (let i = 0; i < 10 && (await focused(page)) !== 'Home'; i++) await press(page, 'up');
    await expectFocused(page, 'Home');
    const met: string[] = [];
    for (let i = 0; i < 5; i++) {
      await press(page, 'down');
      met.push(await focused(page));
    }
    expect(met).toEqual(['Movies', 'Series', 'Watchlist', 'Zap', 'Settings']);
    const scrolled = () => page.evaluate(() => window.scrollY);
    const at = await scrolled();
    await press(page, 'down', 'down', 'down');
    await still(page);
    expect(await focused(page), 'DOWN on the last item').toBe('Settings');
    await expect(onRail).toHaveCount(1);
    expect(await scrolled(), 'the page does not move').toBe(at);
  });
}

/* ──────────────────────────────  the overlays  ────────────────────────────── */

/** Whether what has the focus is in the overlay. */
const inOverlay = (page: Page) =>
  page.evaluate(() => !!document.querySelector('[data-focused="true"]')?.closest('.fixed.inset-0'));

/** Every arrow, over and over: the focus stays in the overlay, and the page
 *  behind it stays where it is. */
async function staysInOverlay(page: Page): Promise<void> {
  const scrolled = () => page.evaluate(() => window.scrollY);
  const at = await scrolled();
  for (const key of ARROWS) {
    await press(page, key);
    expect(await inOverlay(page), `after ${key}, on "${await focused(page)}"`).toBe(true);
  }
  await still(page);
  expect(await scrolled(), 'the page behind').toBe(at);
}

const SECOND = { sub: 'second', name: 'Second', accessToken: 'token-second' };

async function openSettings(page: Page): Promise<void> {
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await expectFocused(page, FIRST_SETTING);
}

test('"switch account" holds the focus; BACK, and choosing an account, give it back to Switch account', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {}, [SECOND]);
  await openSettings(page);
  await downTo(page, 'Switch account');
  await press(page, 'ok');
  await expectFocused(page, /current/);
  await staysInOverlay(page);
  await back(page);
  await expect(page.getByText('Add account')).toHaveCount(0);
  await expectFocused(page, 'Switch account');
  // A held OK opens it once, and picks nothing in it.
  await hold(page, 'ok', 900);
  await expectFocused(page, /current/);
  await press(page, 'down');
  await expectFocused(page, /^Second/);
  // Picked with OK held: it closes, and the held key does not open it again.
  await hold(page, 'ok', 900);
  await still(page);
  await expect(page.getByText('Add account')).toHaveCount(0);
  await expectFocused(page, 'Switch account');
});

test('"report a problem" holds the focus, while the report is sent and after it failed too; closing it gives the focus back', async ({ context, page, baseURL }) => {
  const answers: { send: () => void; fail: () => void }[] = [];
  const seen = await serve(context, page, baseURL!, {
    '/api/v1/feedback': async () => {
      const answer = held<Answer>();
      answers.push({
        send: () => answer.resolve({ body: { id: 7, duplicate: false } }),
        fail: () => answer.resolve({ status: 500, body: { error: 'broken' } }),
      });
      return answer.promise;
    },
  });
  const sent = () => seen.filter((s) => s.method === 'POST' && s.path === '/api/v1/feedback').length;
  await openSettings(page);
  await downTo(page, 'Report a problem');
  // A held OK opens it and files nothing.
  await hold(page, 'ok', 900);
  await expect(page.getByText("What's going wrong?")).toBeVisible();
  await still(page);
  expect(sent()).toBe(0);
  await staysInOverlay(page);
  await back(page);
  await expect(page.getByText("What's going wrong?")).toHaveCount(0);
  await expectFocused(page, 'Report a problem');

  await press(page, 'ok');
  await expect.poll(() => inOverlay(page)).toBe(true);
  const category = await focused(page);
  await press(page, 'ok');
  await expect(page.getByText('Sending the report…')).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
  await staysInOverlay(page);
  await press(page, 'ok');
  await expect.poll(() => answers.length).toBe(1);
  for (let i = 0; i < 10 && (await focused(page)) !== category; i++) await press(page, 'up');
  answers[0].fail();
  await expect(page.getByText('Sending the report…')).toHaveCount(0);
  await expect(onSomething(page)).toHaveCount(1);
  expect(await focused(page)).toBe(category);

  // A held OK on a category files one report, and presses nothing on what the
  // answer puts in its place.
  const holding = hold(page, 'ok', 1500);
  await expect.poll(() => answers.length).toBe(2);
  answers[1].send();
  await holding;
  await expect(page.getByText('Filed bug #7')).toBeVisible();
  await expectFocused(page, 'Close');
  await staysInOverlay(page);
  // Closed with OK held: the focus is back, and the held key opens nothing.
  await hold(page, 'ok', 900);
  await still(page);
  await expect(page.getByText('Filed bug #7')).toHaveCount(0);
  await expect(page.getByText("What's going wrong?")).toHaveCount(0);
  await expectFocused(page, 'Report a problem');
  expect(sent()).toBe(2);
});

test("a person's biography holds the focus, and BACK gives it back to Read more", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {
    '/api/v1/people/actor-1': { body: { id: 'actor-1', name: 'Actor 1', biography: 'A made-up life. '.repeat(300), items: films(12) } },
  });
  await page.goto('/person/actor-1');
  await expectFocused(page, /Film 1/);
  await press(page, 'up');
  await expectFocused(page, 'Read more');
  await press(page, 'ok');
  await expectFocused(page, 'Close');
  await staysInOverlay(page);
  await back(page);
  await expectFocused(page, 'Read more');
});
