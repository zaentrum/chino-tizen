// The focus is never on nothing, and it stays where it belongs
// (zaentrum/zaentrum#724): on a title's screen while the title is read, as
// settings open, on the rail's last item, and in the overlays of settings and
// of a person's page.
import { expect, test, type Page } from '@playwright/test';
import { held } from '../fixtures/addons';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { films, title } from '../fixtures/library';
import { back, expectFocused, focused, hold, inView, openInApp, press, still, type RemoteKey } from '../fixtures/remote';

/** Settings' first row: the account's (16.C13). */
const FIRST_SETTING = 'Viewer';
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

/* ──────────────────────  a person's page, and home  ───────────────────────── */

const ACTOR = { id: 'actor-1', name: 'Actor 1', items: films(2) };

test("a person's page has the focus while it loads; the first arrow goes where it did, and the first title takes it", async ({ context, page, baseURL }) => {
  const read = held<void>();
  await serve(context, page, baseURL!, {
    '/api/v1/people/actor-1': async () => {
      await read.promise;
      return { body: ACTOR };
    },
  });
  await page.goto('/person/actor-1');
  await expect(page.getByText('Loading…')).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
  await expect(onSomething(page)).toHaveCSS('outline-style', 'none');
  read.resolve();
  await expectFocused(page, /Film 1/);
});

test("a person's page leaves the focus where the person put it while it loaded", async ({ context, page, baseURL }) => {
  const read = held<void>();
  await serve(context, page, baseURL!, {
    '/api/v1/people/actor-1': async () => {
      await read.promise;
      return { body: ACTOR };
    },
  });
  await page.goto('/person/actor-1');
  await expect(onSomething(page)).toHaveCount(1);
  await press(page, 'down');
  await expectFocused(page, /^Search/);
  read.resolve();
  await expect(page.getByText('Film 2')).toBeVisible();
  await still(page);
  await expectFocused(page, /^Search/);
});

test("a person's page that couldn't load has the focus", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { '/api/v1/people/actor-1': { status: 500, body: { error: 'broken' } } });
  await page.goto('/person/actor-1');
  await expect(page.getByText('Couldn’t load person')).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
  await expect(onSomething(page)).toHaveCSS('outline-style', 'none');
  await press(page, 'down');
  await expectFocused(page, /^Search/);
});

test("a person with no titles: the page has the focus", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { '/api/v1/people/actor-1': { body: { ...ACTOR, items: [] } } });
  await page.goto('/person/actor-1');
  await expect(page.getByText('No titles for Actor 1.')).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
});

test('home with an empty library has the focus: as it loads, once drawn, and after BACK while it loads', async ({ context, page, baseURL }) => {
  const gate: { now: Promise<void> | null } = { now: null };
  await serve(context, page, baseURL!, {
    // Every ask answered: one refused is no empty library.
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    '/api/v1/me/continue-watching': async () => {
      await gate.now;
      return { body: { items: [] } };
    },
  });
  const empty = page.getByText(/Your library is empty/);
  await page.goto('/');
  await expect(empty).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
  await expect(onSomething(page)).toHaveCSS('outline-style', 'none');

  const read = held<void>();
  gate.now = read.promise;
  await openInApp(page, '/settings');
  await expectFocused(page, FIRST_SETTING);
  await back(page);
  await expect(page.getByText('Loading library…')).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
  await back(page);
  read.resolve();
  await expect(empty).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
  await press(page, 'down');
  await expectFocused(page, /^Search/);
});

test("home that couldn't load has the focus", async ({ context, page, baseURL }) => {
  const broken = { status: 500, body: { error: 'broken' } };
  await serve(context, page, baseURL!, { '/api/v1/items': broken, '/api/v1/me/continue-watching': broken });
  await page.goto('/');
  await expect(page.getByText('Couldn’t load the library')).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
});

/** Home with top rated titles and nothing else: rows, and no hero. */
const NO_HERO: Answers = {
  '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
  '/api/v1/items': (route) => {
    const q = new URL(route.request().url()).searchParams;
    return { body: { items: q.get('rating_min') === '8' ? films(3) : [] } };
  },
};

test('home with rows and no hero: the first item has the focus', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, NO_HERO);
  await page.goto('/');
  await expectFocused(page, /^Film 1/);
});

for (const [what, answers, shown] of [
  ['rows and no hero', NO_HERO, /top rated/],
  ['a hero', { ...NO_HERO, '/api/v1/items': { body: { items: films(3) } } }, /More Info/],
] as const) {
  test(`home with ${what} leaves the focus where the person put it while it loaded`, async ({ context, page, baseURL }) => {
    const read = held<void>();
    await serve(context, page, baseURL!, {
      ...answers,
      '/api/v1/me/continue-watching': async () => {
        await read.promise;
        return { body: { items: [] } };
      },
    });
    await page.goto('/');
    await expect(page.getByText('Loading library…')).toBeVisible();
    await expect(onSomething(page)).toHaveCount(1);
    await press(page, 'down');
    await expectFocused(page, /^Search/);
    read.resolve();
    await expect(page.getByText(shown).first()).toBeVisible();
    await still(page);
    await expectFocused(page, /^Search/);
  });
}

test('browse has the focus while it loads, and the first title takes it', async ({ context, page, baseURL }) => {
  const read = held<void>();
  await serve(context, page, baseURL!, {
    '/api/v1/items': async () => {
      await read.promise;
      return { body: { items: films(3) } };
    },
  });
  await page.goto('/browse/movie');
  await expect(page.getByText('Loading movies…')).toBeVisible();
  await expect(onSomething(page)).toHaveCount(1);
  await expect(onSomething(page)).toHaveCSS('outline-style', 'none');
  read.resolve();
  await expectFocused(page, /^Film 1/);
});

/* ───────────────────────────────  settings  ───────────────────────────────── */

test('settings open with the focus on their first row, the account’s, which OK opens', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/');
  await openInApp(page, '/settings');
  await expectFocused(page, FIRST_SETTING);
  expect(await page.evaluate(() => window.scrollY), 'the page stays at its top').toBe(0);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expectFocused(page, 'sign out');
});

for (const moved of [false, true]) {
  test(`"manage home": the focus waits on the first row, then goes to home's first switch${moved ? ' - not once the person has moved it' : ''}`, async ({ context, page, baseURL }) => {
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
      await expectFocused(page, 'watch history');
    }
    read.resolve();
    await expect(page.getByRole('switch', { name: 'top rated', exact: true })).toBeVisible();
    await still(page);
    await expectFocused(page, moved ? 'watch history' : 'continue watching');
  });
}

/* ────────────────────────────────  the rail  ──────────────────────────────── */

// A screen with much under the fold: a grid of films, and settings.
const LONG = [
  { path: '/settings', answers: {} as Answers },
  { path: '/browse/movie', answers: { '/api/v1/items': { body: { items: films(60), total: 60, limit: 60, offset: 0 } } } as Answers },
];

for (const { path, answers } of LONG) {
  test(`the rail is a column of its own on ${path}: UP on its first item and DOWN on its last move nothing`, async ({ context, page, baseURL }) => {
    await serve(context, page, baseURL!, answers);
    await page.goto(path);
    if (path === '/settings') await expect(page.getByRole('heading', { name: 'server' })).toBeVisible();
    else await expect(page.getByText('Film 1', { exact: true })).toBeVisible();
    await expect(onSomething(page)).toHaveCount(1);
    const onRail = page.locator('nav [data-focused="true"]');
    for (let i = 0; i < 12 && (await onRail.count()) === 0; i++) await press(page, 'left');
    await expect(onRail).toHaveCount(1);
    for (let i = 0; i < 10 && (await focused(page)) !== 'Home'; i++) await press(page, 'up');
    await expectFocused(page, 'Home');
    await press(page, 'up', 'up');
    await still(page);
    expect(await focused(page), 'UP on the first item').toBe('Home');
    await expect(onRail).toHaveCount(1);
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

/* ─────────────────────────  a step back to settings  ──────────────────────── */

const switches = (page: Page) => page.getByRole('switch').evaluateAll((all) => all.map((s) => s.getAttribute('aria-checked')));

const deleteScreen = (page: Page) => page.getByRole('heading', { name: 'Delete Account' });

/** From settings, the focus on the account's row, to delete account on the
 *  account page. */
async function toDeleteAccount(page: Page): Promise<void> {
  await expectFocused(page, FIRST_SETTING);
  await press(page, 'ok');
  await expectFocused(page, 'sign out');
  await press(page, 'right');
  await expectFocused(page, 'delete account');
}

for (const way of ['BACK', 'Cancel'] as const) {
  test(`${way} on Delete Account gives the focus back to delete account, on the screen, and OK changes no setting`, async ({ context, page, baseURL }) => {
    await serve(context, page, baseURL!, {});
    await openSettings(page);
    const was = await switches(page);
    await toDeleteAccount(page);
    await press(page, 'ok');
    await expect(deleteScreen(page)).toBeVisible();
    await expectFocused(page, 'Cancel');
    if (way === 'BACK') await back(page);
    else await press(page, 'ok');
    await expect(deleteScreen(page)).toHaveCount(0);
    await still(page);
    await expectFocused(page, 'delete account');
    expect(await inView(onSomething(page))).toBe(true);
    await press(page, 'ok');
    await expect(deleteScreen(page)).toBeVisible();
    await back(page);
    await expectFocused(page, 'delete account');
    await back(page);
    await expectFocused(page, FIRST_SETTING);
    expect(await switches(page)).toEqual(was);
  });
}

test('on settings opened by "manage home", a step back from the account page gives the focus to its row, not to home’s switch', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {
    '/api/config': { body: { features: { home_rows: true } } },
    '/api/v1/me/settings': { body: { home_rows_hidden: [] } },
  });
  await page.goto('/settings?group=home');
  await expectFocused(page, 'continue watching');
  for (let i = 0; i < 20 && (await focused(page)) !== FIRST_SETTING; i++) await press(page, 'up');
  await toDeleteAccount(page);
  await back(page);
  await expect(page).toHaveURL(/\/settings\?group=home$/);
  await still(page);
  await expectFocused(page, FIRST_SETTING);
});

test('a step back to settings from a screen the rail opened: what has the focus is on the screen', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await openSettings(page);
  await downTo(page, 'Privacy policy');
  const onRail = page.locator('nav [data-focused="true"]');
  // LEFT walks back up the controls, and from the first to the rail.
  for (let i = 0; i < 30 && (await onRail.count()) === 0; i++) await press(page, 'left');
  await expect(onRail).toHaveCount(1);
  for (let i = 0; i < 8 && (await focused(page)) !== 'Movies'; i++) await press(page, 'up');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/browse\/movie$/);
  await back(page);
  await expect(page).toHaveURL(/\/settings$/);
  await expectFocused(page, FIRST_SETTING);
  await still(page);
  expect(await inView(onSomething(page)), 'after the step back').toBe(true);
  // The frame stays and the page scrolls under it: the window never does.
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

/* ──────────────────────────────  the overlays  ────────────────────────────── */

/** Whether what has the focus is in the overlay. */
const inOverlay = (page: Page) =>
  page.evaluate(() => !!document.querySelector('[data-focused="true"]')?.closest('.fixed.inset-0, [data-focus-layer]'));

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
  await expect(page.getByRole('heading', { name: 'server' })).toBeVisible();
  await expectFocused(page, FIRST_SETTING);
}

test('"switch account" holds the focus; BACK, and choosing an account, give it back to switch account', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {}, [SECOND]);
  await openSettings(page);
  await press(page, 'ok');
  await expectFocused(page, 'sign out');
  await press(page, 'right', 'right');
  await expectFocused(page, 'switch account');
  await press(page, 'ok');
  await expectFocused(page, 'Viewer');
  await staysInOverlay(page);
  await back(page);
  await expect(page.getByText('add account')).toHaveCount(0);
  await expectFocused(page, 'switch account');
  // A held OK opens it once, and picks nothing in it.
  await hold(page, 'ok', 900);
  await expectFocused(page, 'Viewer');
  await press(page, 'down');
  await expectFocused(page, 'Second');
  // Picked with OK held: it closes, and the held key does not open it again.
  await hold(page, 'ok', 900);
  await still(page);
  await expect(page.getByText('add account')).toHaveCount(0);
  await expectFocused(page, 'switch account');
});

/** A server that takes reports, answering them as `send` says. */
const takes = (send: Answers[string]): Answers => ({
  '/api/config': { body: { features: { feedback: true } } },
  '/api/v1/feedback': send,
});

test('"report a bug" holds the focus, while the report is sent and after it failed too; closing it gives the focus back', async ({ context, page, baseURL }) => {
  const answers: { send: () => void; fail: () => void }[] = [];
  const seen = await serve(
    context,
    page,
    baseURL!,
    takes(async () => {
      const answer = held<Answer>();
      answers.push({
        send: () => answer.resolve({ body: { id: 7, duplicate: false } }),
        fail: () => answer.resolve({ status: 500, body: { error: 'broken' } }),
      });
      return answer.promise;
    }),
  );
  const sent = () => seen.filter((s) => s.method === 'POST' && s.path === '/api/v1/feedback').length;
  await openSettings(page);
  await downTo(page, 'report a bug');
  // A held OK opens it and files nothing.
  await hold(page, 'ok', 900);
  await expect(page.getByText("What's going wrong?")).toBeVisible();
  await still(page);
  expect(sent()).toBe(0);
  await staysInOverlay(page);
  await back(page);
  await expect(page.getByText("What's going wrong?")).toHaveCount(0);
  await expectFocused(page, 'report a bug');

  await press(page, 'ok');
  await expect.poll(() => inOverlay(page)).toBe(true);
  const category = await focused(page);
  // A category takes an OK from 400 ms on.
  await page.waitForTimeout(500);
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
  await still(page);
  await expect(page.getByRole('status')).toHaveText('Report sent as #7');
  // The dialog is gone, the focus back where it was, and the held key opened
  // nothing again.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expectFocused(page, 'report a bug');
  expect(sent()).toBe(2);
});

test('a category takes an OK only when that press began 400 ms after the overlay opened: a double OK files nothing', async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, takes({ body: { id: 7, duplicate: false } }));
  const sent = () => seen.filter((s) => s.method === 'POST' && s.path === '/api/v1/feedback').length;
  // The page's clock is the test's, so that "150 ms later" is that.
  await page.clock.install();
  await openSettings(page);
  await downTo(page, 'report a bug');
  await page.clock.pauseAt(Date.now() + 60_000);
  const asked = page.getByText("What's going wrong?");
  await press(page, 'ok');
  await expect(asked).toBeVisible();
  await page.clock.runFor(150);
  await press(page, 'ok');
  // Begun too early and held past the 400 ms: nothing either.
  await page.keyboard.down('Enter');
  await page.clock.runFor(300);
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(asked).toBeVisible();
  expect(sent()).toBe(0);
  await press(page, 'ok');
  await expect.poll(sent).toBe(1);
});

const BIOGRAPHY = { id: 'actor-1', name: 'Actor 1', biography: 'A made-up life. '.repeat(300), items: films(12) };

/** Counts, from now on, how often the whole biography is opened. */
async function watchBiography(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const w = window as unknown as { __opened: number };
    w.__opened = 0;
    let open = false;
    new MutationObserver(() => {
      const now = (document.body.textContent ?? '').indexOf('Up / Down to scroll') >= 0;
      if (now && !open) w.__opened++;
      open = now;
    }).observe(document.body, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { __opened: number }).__opened);
}

test('a held OK on "Read more" opens the biography once, and on Close closes it once', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { '/api/v1/people/actor-1': { body: BIOGRAPHY } });
  await page.goto('/person/actor-1');
  await expectFocused(page, /Film 1/);
  await press(page, 'up');
  await expectFocused(page, 'Read more');
  const opened = await watchBiography(page);
  const whole = page.getByText('Up / Down to scroll');
  await hold(page, 'ok', 1200);
  await still(page);
  expect(await opened()).toBe(1);
  await expect(whole).toBeVisible();
  await expectFocused(page, 'Close');
  await hold(page, 'ok', 1200);
  await still(page);
  await expect(whole).toHaveCount(0);
  expect(await opened()).toBe(1);
  await expectFocused(page, 'Read more');
});

test("a person's biography holds the focus, and BACK gives it back to Read more", async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { '/api/v1/people/actor-1': { body: BIOGRAPHY } });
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
