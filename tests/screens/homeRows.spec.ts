// Settings' group home and what home does with it (docs/chino, 16.C28, 4.C26):
// one switch for each row of home, all on at first, kept by the account as
// `home_rows_hidden` (GET and PATCH /api/v1/me/settings); a row switched off is
// left out of home as a row with nothing in it is, the others keep their order,
// the hero stays, and home follows a change without a reload. The ids are the
// TV's proposal, not the spec's.
import { expect, test, type Page } from '@playwright/test';
import { serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { expectFocused, openInApp, press } from '../fixtures/remote';

const SETTINGS = '/api/v1/me/settings';
/** The server that keeps the choice: /api/config says features.home_rows. */
const OFFERS: Answers = { '/api/config': { body: { features: { home_rows: true } } } };
const ROWS = ['continue watching', 'next up', 'recently added movies', 'recently added shows', 'top rated'];

const film = (id: string, title: string) => ({ id, type: 'movie', title, year: 2001 });

/** A library with something in each of home's five rows. */
function library(): Answers {
  return {
    ...OFFERS,
    '/api/v1/streamtoken': { body: { token: 'stream' } },
    '/api/v1/items': (route) => {
      const q = new URL(route.request().url()).searchParams;
      if (q.get('type') === 'series') return { body: { items: [{ id: 'show-1', type: 'series', title: 'Show 1', year: 2002 }] } };
      if (q.get('sort') === 'rating') return { body: { items: [film('top-1', 'Top 1')] } };
      return { body: { items: [film('new-1', 'New 1')] } };
    },
    '/api/v1/items/top-1': { body: film('top-1', 'Top 1') },
    '/api/v1/me/continue-watching': {
      body: {
        items: [
          { ...film('cw-1', 'Resume 1'), position_sec: 600, duration_sec: 6000 },
          { id: 'ep-1', type: 'episode', title: 'Episode 1', series_title: 'Show 1', up_next: true, position_sec: 0, duration_sec: 2400 },
        ],
      },
    },
  };
}

type Patch = { home_rows_hidden: { add: string[]; remove: string[] } };

/** The settings route of a server that keeps the list and applies each PATCH to it. */
function keeping(start: string[], patches: Patch[] = []): Answers {
  let list = start;
  return {
    [SETTINGS]: (route) => {
      if (route.request().method() === 'PATCH') {
        const p = route.request().postDataJSON() as Patch;
        patches.push(p);
        list = [...list.filter((id) => !p.home_rows_hidden.remove.includes(id)), ...p.home_rows_hidden.add.filter((id) => !list.includes(id))];
      }
      return { body: { watchlist_by_kind: false, home_rows_hidden: list } };
    },
  };
}

const headings = (page: Page) => page.getByRole('heading', { level: 2 });

async function homeRows(page: Page): Promise<string[]> {
  return (await headings(page).allTextContents()).filter((h) => ROWS.includes(h));
}

test('4.C26: a row the account switched off in settings is left out of home, the others keep their order, and the hero stays', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...library(), [SETTINGS]: { body: { home_rows_hidden: ['next-up', 'recently-added-shows'] } } });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Play/ })).toBeVisible();
  await expect.poll(() => homeRows(page)).toEqual(['continue watching', 'recently added movies', 'top rated']);
  await expect(page.getByRole('button', { name: /More Info/ })).toBeVisible();
});

test('4.C26: with all five off home shows the hero alone, and with none off all five', async ({ context, page, baseURL }) => {
  const all = ['continue-watching', 'next-up', 'recently-added-movies', 'recently-added-shows', 'top-rated'];
  await serve(context, page, baseURL!, { ...library(), [SETTINGS]: { body: { home_rows_hidden: all } } });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Play/ })).toBeVisible();
  await expect.poll(() => homeRows(page)).toEqual([]);

  const next = await context.newPage();
  await serve(context, next, baseURL!, { ...library(), [SETTINGS]: { body: { home_rows_hidden: [] } } });
  await next.goto('/');
  await expect(next.getByRole('button', { name: /Play/ })).toBeVisible();
  await expect.poll(() => homeRows(next)).toEqual(ROWS);
});

/** What has the focus: its name, else its text. */
const nameOf = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('[data-focused="true"]');
    return (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim();
  });

/** One press of `key` that moves the focus; false where it stays. */
async function step(page: Page, key: 'up' | 'down' | 'right'): Promise<boolean> {
  const now = await nameOf(page);
  await press(page, key);
  await page.waitForTimeout(300);
  return (await nameOf(page)) !== now;
}

/** To the page's last control by DOWN, then UP, one control at a time, until
 *  the focus is on `name`: the engine moves by geometry, and the switches at
 *  the right of the page are reached from the controls at its right. */
async function toFocus(page: Page, name: string): Promise<void> {
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  while (await step(page, 'down'));
  for (let i = 0; i < 40 && (await nameOf(page)) !== name; i++) {
    // UP from the privacy row enters Account's row at a control of its middle:
    // along the row to its last control, the one at the right.
    for (let j = 0; j < 2 && ['Switch account', 'Sign out'].includes(await nameOf(page)); j++) await step(page, 'right');
    await step(page, 'up');
  }
  await expectFocused(page, name);
}

test('16.C28: settings have the group home with a switch for each row, on at first, each with its line; OK switches one off, it is kept by the account, and home follows without a reload', async ({ context, page, baseURL }) => {
  const patches: Patch[] = [];
  const seen = await serve(context, page, baseURL!, { ...library(), ...keeping([], patches) });
  await page.goto('/settings');
  const names = ['continue watching', 'next up', 'recently added movies', 'recently added shows', 'top rated'];
  for (const name of names) {
    const sw = page.getByRole('switch', { name, exact: true });
    await expect(sw).toHaveAttribute('aria-checked', 'true');
  }
  // One line for the group, none for a switch.
  await expect(page.getByText('Choose which rows home shows. Your choice goes with your account, to every device you sign in on.')).toHaveCount(1);
  await expect(page.getByText('Shows this row on home.')).toHaveCount(0);
  // The group stands before account and after the audio and subtitles.
  const groups = await headings(page).allTextContents();
  expect(groups.indexOf('Home')).toBeGreaterThan(groups.indexOf('Subtitles'));
  expect(groups.indexOf('Home')).toBeLessThan(groups.indexOf('Account'));

  await toFocus(page, 'next up');
  await press(page, 'ok');
  await expect(page.getByRole('switch', { name: 'next up', exact: true })).toHaveAttribute('aria-checked', 'false');
  expect(patches).toEqual([{ home_rows_hidden: { add: ['next-up'], remove: [] } }]);
  expect(seen.some((s) => s.method === 'PATCH' && s.path === SETTINGS && s.headers.authorization === 'Bearer token-viewer')).toBe(true);

  // Home, inside the app: no reload.
  await openInApp(page, '/');
  await expect(page.getByRole('button', { name: /Play/ })).toBeVisible();
  await expect.poll(() => homeRows(page)).toEqual(['continue watching', 'recently added movies', 'recently added shows', 'top rated']);
});

test('16.C28: where /api/config does not say features.home_rows, settings leave the group out and home shows all five rows', async ({ context, page, baseURL }) => {
  const seen = await serve(context, page, baseURL!, {
    ...library(),
    '/api/config': { body: { features: {} } },
    [SETTINGS]: { body: { home_rows_hidden: ['next-up', 'top-rated'] } },
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: /Play/ })).toBeVisible();
  await expect.poll(() => homeRows(page)).toEqual(ROWS);
  await openInApp(page, '/settings');
  await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toHaveCount(0);
  expect(seen.some((s) => s.path === SETTINGS)).toBe(false);
});

test('16.C28: a change the server refuses takes the switch and home back to the last saved choice and says "Couldn\'t save the setting."', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {
    ...library(),
    [SETTINGS]: (route) => (route.request().method() === 'PATCH' ? { status: 500, body: { error: 'failed' } } : { body: { home_rows_hidden: [] } }),
  });
  await page.goto('/settings');
  await toFocus(page, 'top rated');
  await press(page, 'ok');
  await expect(page.getByText("Couldn't save the setting.")).toBeVisible();
  await expect(page.getByRole('switch', { name: 'top rated', exact: true })).toHaveAttribute('aria-checked', 'true');
  await openInApp(page, '/');
  await expect(page.getByRole('button', { name: /Play/ })).toBeVisible();
  await expect.poll(() => homeRows(page)).toEqual(ROWS);
});

test('16.C28: a quick second change waits for the first: one request at a time, each with its own row only', async ({ context, page, baseURL }) => {
  const patches: Patch[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const inner = keeping([], patches)[SETTINGS] as (route: import('@playwright/test').Route) => Answer;
  await serve(context, page, baseURL!, {
    ...OFFERS,
    [SETTINGS]: async (route) => {
      const answer = inner(route);
      if (route.request().method() === 'PATCH' && patches.length === 1) await gate;
      return answer;
    },
  });
  await page.goto('/settings');
  await toFocus(page, 'next up');
  await press(page, 'ok');
  await expect(page.getByRole('switch', { name: 'next up', exact: true })).toHaveAttribute('aria-checked', 'false');
  await press(page, 'up');
  await expectFocused(page, 'continue watching');
  await press(page, 'ok');
  await expect(page.getByRole('switch', { name: 'continue watching', exact: true })).toHaveAttribute('aria-checked', 'false');
  await page.waitForTimeout(300);
  expect(patches).toEqual([{ home_rows_hidden: { add: ['next-up'], remove: [] } }]);
  release();
  await expect.poll(() => patches.length).toBe(2);
  expect(patches[1]).toEqual({ home_rows_hidden: { add: ['continue-watching'], remove: [] } });
});

test("16.C28: another device's change reaches the switches and home when the app comes back to the front", async ({ context, page, baseURL }) => {
  let list: string[] = [];
  await serve(context, page, baseURL!, { ...library(), [SETTINGS]: () => ({ body: { home_rows_hidden: list } }) });
  await page.goto('/settings');
  await expect(page.getByRole('switch', { name: 'top rated', exact: true })).toHaveAttribute('aria-checked', 'true');
  list = ['top-rated'];
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByRole('switch', { name: 'top rated', exact: true })).toHaveAttribute('aria-checked', 'false');
});

test('4.C26: with titles but no hero and every row that has titles switched off, home says "nothing on home" with "manage home" in focus; OK opens settings at the group home with the focus there', async ({ context, page, baseURL }) => {
  const only: Answers = {
    ...OFFERS,
    '/api/v1/me/continue-watching': { body: { items: [{ ...film('cw-1', 'Resume 1'), position_sec: 600, duration_sec: 6000 }] } },
    [SETTINGS]: { body: { home_rows_hidden: ['continue-watching'] } },
  };
  await serve(context, page, baseURL!, only);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'nothing on home' })).toBeVisible();
  await expect(page.getByText('Every row is switched off in settings.')).toBeVisible();
  await expectFocused(page, 'manage home');
  await expect(page.getByText('Your library is empty.')).toHaveCount(0);
  await press(page, 'ok');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await expectFocused(page, 'continue watching');
});

test('4.C26: a library with nothing in it keeps its own state, whatever is switched off', async ({ context, page, baseURL }) => {
  // A server whose library is empty answers everything, the stream token too: an ask that failed is not an empty library.
  await serve(context, page, baseURL!, {
    ...OFFERS,
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    [SETTINGS]: { body: { home_rows_hidden: ['continue-watching'] } },
  });
  await page.goto('/');
  await expect(page.getByText(/Your library is empty/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'nothing on home' })).toHaveCount(0);
});

test('16.C28: the choice last known on the TV is shown while the server is asked, kept where the ask fails, and forgotten at sign-out', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...OFFERS, [SETTINGS]: { status: 503, body: { error: 'down' } } });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('test:known')) {
      sessionStorage.setItem('test:known', '1');
      localStorage.setItem('chino.homeRowsHidden.viewer', JSON.stringify(['top-rated']));
    }
  });
  await page.goto('/settings');
  await expect(page.getByRole('switch', { name: 'top rated', exact: true })).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByRole('switch', { name: 'next up', exact: true })).toHaveAttribute('aria-checked', 'true');
  // DOWN from the top bar passes the language pills to the account's buttons.
  for (let i = 0; i < 12 && (await nameOf(page)) !== 'Switch account'; i++) await step(page, 'down');
  await expectFocused(page, 'Switch account');
  await press(page, 'right');
  await expectFocused(page, 'Sign out');
  await press(page, 'ok');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('chino.homeRowsHidden.viewer'))).toBeNull();
});

test('4.C10: home names its five rows in lowercase, in the monospace face', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, library());
  await page.goto('/');
  await expect.poll(() => homeRows(page)).toEqual(['continue watching', 'next up', 'recently added movies', 'recently added shows', 'top rated']);
  for (const name of ['continue watching', 'top rated']) {
    const heading = page.getByRole('heading', { level: 2, name, exact: true });
    await expect(heading).toHaveCSS('font-family', /JetBrains Mono/);
    await expect(heading).toHaveCSS('text-transform', 'none');
  }
});
