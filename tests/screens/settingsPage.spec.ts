// Settings as one page, the same in every chino app (docs/chino, chapter 16,
// figures 16.7 to 16.11; changes 16.C1 to C4, C6 to C8, C11, C13, C35, C36),
// used by the remote's keys.
import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import { addonServer, held } from '../fixtures/addons';
import { ACCOUNT, serve, type Answers, type TestAccount } from '../fixtures/fakeServer';
import { back, expectFocused, focused, hold, inView, press, still, stopClock, type RemoteKey } from '../fixtures/remote';

const BEN: TestAccount = { sub: 'ben', name: 'Ben', accessToken: 'token-ben' };
const SETTINGS = '/api/v1/me/settings';
const VERSION = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

const PLAYBACK = { audio_language: null, subtitle_language: null, auto_skip_intro: null, auto_play_next: null, countdown_seconds: null };
const ROWS = ['continue watching', 'next up', 'recently added movies', 'recently added shows', 'top rated'];

/** A server that offers everything settings can show, and keeps what is set.
 *  `refuse`: the field whose PATCH it refuses. */
function everything(state: { kept?: Record<string, unknown>; refuse?: string; features?: Record<string, boolean> } = {}) {
  const patches: unknown[] = [];
  let hidden: string[] = [];
  const answers: Answers = addonServer({
    '/api/config': {
      body: {
        features: state.features ?? { extensions: true, playback_settings: true, watchlist_kinds: true, home_rows: true, feedback: true },
      },
    },
    '/api/v1/subtitles/languages': { body: { languages: ['en', 'de', 'fr'] } },
    [SETTINGS]: (route: Route) => {
      const request = route.request();
      if (request.method() === 'PATCH') {
        const patch = request.postDataJSON() as Record<string, unknown>;
        patches.push(patch);
        const field = Object.keys(patch)[0];
        if (field === state.refuse) return { status: 400, body: { error: `${field}_invalid` } };
        if (field === 'home_rows_hidden') {
          const change = patch.home_rows_hidden as { add: string[]; remove: string[] };
          hidden = hidden.filter((id) => change.remove.indexOf(id) < 0).concat(change.add);
        } else state.kept = { ...state.kept, ...patch };
      }
      return { body: { ...PLAYBACK, watchlist_by_kind: false, ...state.kept, home_rows_hidden: hidden } };
    },
  });
  return { answers, patches, state };
}

/** A server that offers none of it. */
const NOTHING: Answers = { '/api/config': { body: { features: {} } } };

const COLUMN = '[data-settings-column]';
const headings = (page: Page) => page.locator(`${COLUMN} h2`).allTextContents();
/** Every control of the page by its name, in the page's order. */
const controls = (page: Page) =>
  page.locator(`${COLUMN} [data-focusable]`).evaluateAll((all) => all.map((el) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim()));
const switchOf = (page: Page, name: string) => page.getByRole('switch', { name, exact: true });

/** DOWN until the focus is on `name`. */
async function reach(page: Page, name: string | RegExp, key: RemoteKey = 'down'): Promise<void> {
  const there = async () => (typeof name === 'string' ? (await focused(page)) === name : name.test(await focused(page)));
  for (let i = 0; i < 40 && !(await there()); i++) {
    const now = await focused(page);
    await press(page, key);
    await expect.poll(() => focused(page), { message: `${key} from "${now}" towards ${String(name)}` }).not.toBe(now);
  }
  await expectFocused(page, name);
}

/** Settings, drawn with everything the server offers, the focus on the first row. */
async function openAll(page: Page): Promise<void> {
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  await expect(switchOf(page, 'top rated')).toBeVisible();
  await expect(switchOf(page, 'Separate movies and shows')).toBeVisible();
  await expect(page.getByRole('button', { name: 'report a bug' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'addons', exact: true })).toBeVisible();
}

test('16.C1, C36: the groups in order, each setting a name and its value, and no line that explains one', async ({ context, page, baseURL }) => {
  const s = everything();
  await serve(context, page, baseURL!, s.answers);
  await openAll(page);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('settings');
  expect(await headings(page)).toEqual([
    'account',
    'language',
    'binge watching',
    'watchlist',
    'home rows',
    'server',
    'feedback',
    'addons',
    'about',
  ]);
  expect(await controls(page)).toEqual([
    'Viewer',
    'watch history',
    'Audio, Original',
    'Subtitles, English',
    'Auto-skip intros',
    'Auto-play next episode',
    'Countdown before skip or next episode, 3 s',
    'Separate movies and shows',
    ...ROWS,
    'change server',
    'report a bug',
    "Sample addon, search, a title's page, pages",
    'Privacy policy',
  ]);
  // One paragraph on the whole page: the server's, until the server can be
  // changed without signing out (16.C14).
  await expect(page.locator(`${COLUMN} p`)).toHaveText(['Connecting to a different server signs out the accounts on this one.']);
  const all = (await page.locator(COLUMN).textContent())!;
  for (const gone of ['credits', 'Reset', 'App language', 'What the people who run', 'Choose which rows', 'Seconds the player'])
    expect(all, gone).not.toContain(gone);
});

test('16.C35: every on or off setting is a switch at the end of its line, after its name', async ({ context, page, baseURL }) => {
  const s = everything();
  await serve(context, page, baseURL!, s.answers);
  await openAll(page);
  const switches = page.getByRole('switch');
  await expect(switches).toHaveCount(8);
  for (const sw of await switches.all()) {
    const line = (await sw.boundingBox())!;
    const name = (await sw.locator('.tv-row-name').boundingBox())!;
    const knob = (await sw.locator('.tv-switch').boundingBox())!;
    expect(knob.x).toBeGreaterThan(name.x + name.width);
    expect(line.x + line.width - (knob.x + knob.width)).toBeLessThan(48);
  }
});

test('a server without reports, without addons and without playback_settings: no group without a row', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, NOTHING);
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  await still(page);
  expect(await headings(page)).toEqual(['account', 'language', 'binge watching', 'server', 'about']);
  const empty = await page.locator(`${COLUMN} section`).evaluateAll((all) => all.filter((s) => !s.querySelector('.tv-row, .tv-select, .tv-button')).length);
  expect(empty).toBe(0);
  await expect(page.getByRole('button', { name: 'report a bug' })).toHaveCount(0);
});

test('16.C7: feedback only where the server takes reports', async ({ context, page, baseURL }) => {
  const s = everything({ features: { extensions: true } });
  await serve(context, page, baseURL!, s.answers);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'addons', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'feedback', exact: true })).toHaveCount(0);
});

test('16.C8: about shows the version, then the privacy policy', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, NOTHING);
  await page.goto('/settings');
  const about = page.locator(`${COLUMN} section`).last();
  await expect(about.locator('h2')).toHaveText('about');
  await expect(about.locator('.tv-row')).toHaveText([`Version${VERSION}`, 'Privacy policy']);
});

test('16.C4: with nothing kept the countdown is 3 s, and both switches flip by the remote, both ways', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, NOTHING);
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  expect(await page.evaluate(() => localStorage.getItem('chino.settings'))).toBeNull();
  await expect(page.getByRole('button', { name: 'Countdown before skip or next episode, 3 s' })).toBeVisible();
  const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('chino.settings') ?? '{}') as Record<string, unknown>);
  for (const [name, field] of [
    ['Auto-skip intros', 'autoSkipIntro'],
    ['Auto-play next episode', 'autoPlayNext'],
  ]) {
    await reach(page, name);
    await expect(switchOf(page, name)).toHaveAttribute('aria-checked', 'true');
    await press(page, 'ok');
    await expect(switchOf(page, name)).toHaveAttribute('aria-checked', 'false');
    expect((await kept())[field]).toBe(false);
    await press(page, 'ok');
    await expect(switchOf(page, name)).toHaveAttribute('aria-checked', 'true');
    expect((await kept())[field]).toBe(true);
  }
  // Only what was set is kept: the countdown's first value stays the app's.
  expect(Object.keys(await kept()).sort()).toEqual(['autoPlayNext', 'autoSkipIntro', 'version']);
});

/** A server that keeps no settings until `updated()`, then keeps them with the
 *  account; `patches` gets each change sent. */
function laterKeeping() {
  const patches: unknown[] = [];
  let keeps = false;
  const answers: Answers = {
    '/api/config': () => ({ body: { features: keeps ? { playback_settings: true } : {} } }),
    '/api/v1/subtitles/languages': { body: { languages: ['en'] } },
    [SETTINGS]: (route: Route) => {
      const request = route.request();
      if (request.method() === 'PATCH') patches.push(request.postDataJSON());
      return { body: { ...PLAYBACK, ...(request.method() === 'PATCH' ? (request.postDataJSON() as object) : {}) } };
    },
  };
  return { answers, patches, updated: () => (keeps = true) };
}

/** What an older build kept, in `chino.settings`, before the app starts. */
async function keptByOlderBuild(page: Page, seconds: number): Promise<void> {
  await page.addInitScript((value) => {
    if (sessionStorage.getItem('test:older')) return;
    sessionStorage.setItem('test:older', '1');
    localStorage.setItem('chino.settings', value);
  }, JSON.stringify({ autoSkipIntro: true, autoSkipCredits: true, autoPlayNext: true, skipCountdownSec: seconds, preferredAudioLang: 'de' }));
}

const countdown = (page: Page, value: string) => page.getByRole('button', { name: `Countdown before skip or next episode, ${value}` });

test('the 10 s an older build wrote by itself shows as 3 s, and only what was chosen goes to the account', async ({ context, page, baseURL }) => {
  const s = laterKeeping();
  await serve(context, page, baseURL!, s.answers);
  await keptByOlderBuild(page, 10);
  await page.goto('/settings');
  await expect(countdown(page, '3 s')).toBeVisible();
  s.updated();
  await page.reload();
  await expect.poll(() => s.patches).toEqual([{ audio_language: 'de' }]);
  await expect(countdown(page, '3 s')).toBeVisible();
  await page.waitForTimeout(300);
  expect(s.patches).toEqual([{ audio_language: 'de' }]);
});

test('another value an older build kept was chosen: it shows, and goes to the account', async ({ context, page, baseURL }) => {
  const s = laterKeeping();
  await serve(context, page, baseURL!, s.answers);
  await keptByOlderBuild(page, 5);
  await page.goto('/settings');
  await expect(countdown(page, '5 s')).toBeVisible();
  s.updated();
  await page.reload();
  await expect.poll(() => s.patches).toEqual([{ audio_language: 'de' }, { countdown_seconds: 5 }]);
});

test('10 s picked here is a choice like any other: kept, and sent once the server keeps the settings', async ({ context, page, baseURL }) => {
  const s = laterKeeping();
  await serve(context, page, baseURL!, s.answers);
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  await reach(page, /^Countdown/);
  await press(page, 'ok');
  await expectFocused(page, '3 s');
  await reach(page, '10 s');
  await press(page, 'ok');
  await expectFocused(page, 'Countdown before skip or next episode, 10 s');
  s.updated();
  await page.reload();
  await expect.poll(() => s.patches).toEqual([{ countdown_seconds: 10 }]);
  await expect(countdown(page, '10 s')).toBeVisible();
});

test('a server without playback_settings offers its own subtitle languages, not every language', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...NOTHING, '/api/v1/subtitles/languages': { body: { languages: ['ja', 'ko'] } } });
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  await reach(page, /^Subtitles/);
  await press(page, 'ok');
  await expect(page.getByRole('option')).toHaveText(['off', 'Japanese', 'Korean']);
});

test('every control sends what it sends, and no more', async ({ context, page, baseURL }) => {
  const s = everything();
  await serve(context, page, baseURL!, s.answers);
  await openAll(page);
  /** Opens the list of the focused select and picks `name` in it. */
  const pick = async (name: string, way: RemoteKey) => {
    await press(page, 'ok');
    await expect(page.getByRole('dialog')).toBeVisible();
    await reach(page, name, way);
    await press(page, 'ok');
    await expect(page.getByRole('dialog')).toHaveCount(0);
  };
  /** What the press sent, and nothing else since the one before. */
  const expected: unknown[] = [];
  const sent = async (patch: unknown) => {
    expected.push(patch);
    await expect.poll(() => s.patches).toEqual(expected);
  };
  await reach(page, 'Audio, Original');
  await pick('English', 'down');
  await sent({ audio_language: 'en' });
  await reach(page, /^Subtitles/);
  await pick('German', 'down');
  await sent({ subtitle_language: 'de' });
  await pick('off', 'up');
  await sent({ subtitle_language: 'off' });
  await reach(page, 'Auto-skip intros');
  await press(page, 'ok');
  await sent({ auto_skip_intro: false });
  await reach(page, 'Auto-play next episode');
  await press(page, 'ok');
  await sent({ auto_play_next: false });
  await reach(page, /^Countdown/);
  await pick('7 s', 'down');
  await sent({ countdown_seconds: 7 });
  await reach(page, 'Separate movies and shows');
  await press(page, 'ok');
  await sent({ watchlist_by_kind: true });
  await reach(page, 'next up');
  await press(page, 'ok');
  await sent({ home_rows_hidden: { add: ['next-up'], remove: [] } });
  await still(page);
  expect(s.patches).toEqual(expected);
});

test('a switch that is still being read says so and takes no press', async ({ context, page, baseURL }) => {
  const s = everything({ features: { watchlist_kinds: true, home_rows: true } });
  const read = held<void>();
  const answer = s.answers[SETTINGS] as (route: Route) => unknown;
  s.answers[SETTINGS] = async (route) => {
    if (route.request().method() === 'GET') await read.promise;
    return answer(route) as { body: unknown };
  };
  await serve(context, page, baseURL!, s.answers);
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  for (const name of ['Separate movies and shows', 'next up']) {
    await reach(page, name);
    await expect(switchOf(page, name)).toHaveAttribute('aria-busy', 'true');
    const was = await switchOf(page, name).getAttribute('aria-checked');
    await press(page, 'ok');
    await still(page);
    await expect(switchOf(page, name)).toHaveAttribute('aria-checked', was!);
  }
  expect(s.patches).toEqual([]);
  read.resolve();
  await expect(switchOf(page, 'next up')).not.toHaveAttribute('aria-busy', 'true');
  await press(page, 'ok');
  await expect.poll(() => s.patches).toEqual([{ home_rows_hidden: { add: ['next-up'], remove: [] } }]);
});

test('a held OK flips a switch once, however often the key repeats', async ({ context, page, baseURL }) => {
  const s = everything();
  await serve(context, page, baseURL!, s.answers);
  await openAll(page);
  await reach(page, 'Auto-skip intros');
  expect(await hold(page, 'ok', 1500)).toBeGreaterThan(5);
  await still(page);
  await expect(switchOf(page, 'Auto-skip intros')).toHaveAttribute('aria-checked', 'false');
  expect(s.patches).toEqual([{ auto_skip_intro: false }]);
});

for (const [field, control] of [
  ['audio_language', 'Audio'],
  ['subtitle_language', 'Subtitles'],
  ['auto_skip_intro', 'Auto-skip intros'],
  ['auto_play_next', 'Auto-play next episode'],
  ['countdown_seconds', 'Countdown before skip or next episode'],
  ['watchlist_by_kind', 'Separate movies and shows'],
  ['home_rows_hidden', 'next up'],
]) {
  test(`what couldn't be saved says so right under it: ${control}`, async ({ context, page, baseURL }) => {
    const s = everything({ refuse: field });
    await serve(context, page, baseURL!, s.answers);
    await openAll(page);
    await reach(page, new RegExp(`^${control}(,|$)`));
    await press(page, 'ok');
    if (await page.getByRole('dialog').count()) {
      await press(page, 'down', 'ok');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    }
    const banner = page.getByRole('alert');
    await expect(banner).toHaveCount(1);
    await expect(banner).toContainText("Couldn't save the setting.");
    // The control just above the line that says it.
    const above = await banner.evaluate((el) => {
      let at = el.previousElementSibling!;
      if (!at.matches('[data-focusable]')) at = at.querySelector('[data-focusable]')!;
      return at.getAttribute('aria-label')!;
    });
    expect(above.split(',')[0]).toBe(control);
  });
}

test('BACK from the privacy policy, the history and delete account gives the focus back to the row that opened it', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...NOTHING, '/api/v1/me/viewings/months': { body: { months: [] } } });
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');

  await reach(page, 'Privacy policy');
  await press(page, 'ok');
  await expect(page.getByRole('heading', { level: 1, name: 'privacy policy' })).toBeVisible();
  await back(page);
  await expectFocused(page, 'Privacy policy');
  expect(await inView(page.locator('[data-focused="true"]'))).toBe(true);

  await reach(page, 'watch history', 'up');
  await press(page, 'ok');
  await expect(page.getByRole('heading', { level: 1, name: 'watch history' })).toBeVisible();
  await back(page);
  await expect(page).toHaveURL(/\/settings$/);
  await expectFocused(page, 'watch history');

  await reach(page, 'Viewer', 'up');
  await press(page, 'ok');
  await expectFocused(page, 'sign out');
  await press(page, 'right');
  await expectFocused(page, 'delete account');
  await press(page, 'ok');
  await expectFocused(page, 'Cancel');
  await back(page);
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expectFocused(page, 'delete account');
  await back(page);
  await expect(page).toHaveURL(/\/settings$/);
  await expectFocused(page, 'Viewer');
});

test('LEFT and RIGHT walk the controls in reading order, LEFT from the first to the rail and the rail’s RIGHT onto it', async ({ context, page, baseURL }) => {
  const s = everything();
  await serve(context, page, baseURL!, s.answers);
  await openAll(page);
  await press(page, 'right');
  await expectFocused(page, 'watch history');
  await press(page, 'right', 'right');
  await expectFocused(page, /^Subtitles/);
  await press(page, 'left', 'left', 'left');
  await expectFocused(page, 'Viewer');
  await press(page, 'left');
  await expectFocused(page, 'Settings');
  await expect(page.locator('nav [data-focused="true"]')).toHaveCount(1);
  await press(page, 'right');
  await expectFocused(page, 'Viewer');
  // Nothing past the last.
  await reach(page, 'Privacy policy');
  await press(page, 'right');
  await still(page);
  await expectFocused(page, 'Privacy policy');
});

const ARROWS: RemoteKey[] = ['up', 'up', 'up', 'left', 'right', 'right', 'down', 'down', 'down', 'down', 'down', 'down', 'down', 'down', 'left', 'right', 'up'];

/** Every arrow, over and over: the focus stays in what lies over the page. */
async function staysInDialog(page: Page): Promise<void> {
  for (const key of ARROWS) {
    await press(page, key);
    const inside = await page.evaluate(() => !!document.querySelector('[data-focused="true"]')?.closest('[role="dialog"]'));
    expect(inside, `after ${key}, on "${await focused(page)}"`).toBe(true);
  }
}

test('an open list and the report dialog keep the focus in all four directions, and closing gives it back', async ({ context, page, baseURL }) => {
  const s = everything();
  await serve(context, page, baseURL!, s.answers);
  await openAll(page);
  for (const opener of [/^Audio/, /^Subtitles/, /^Countdown/, /^report a bug$/]) {
    await reach(page, opener);
    const name = await focused(page);
    await press(page, 'ok');
    await expect(page.getByRole('dialog')).toBeVisible();
    await staysInDialog(page);
    await back(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expectFocused(page, name);
    await expect(page).toHaveURL(/\/settings$/);
  }
  expect(s.patches).toEqual([]);
});

test('a list opens on what is set, and keeps its order while the person is in it', async ({ context, page, baseURL }) => {
  const s = everything();
  await serve(context, page, baseURL!, s.answers);
  await openAll(page);
  await reach(page, /^Audio/);
  await press(page, 'ok');
  const options = () => page.getByRole('option').allTextContents();
  await expectFocused(page, 'Original');
  const before = await options();
  expect(before.slice(0, 2)).toEqual(['Original', 'English']);
  await press(page, 'down');
  await expectFocused(page, 'English');
  // Another device sets French meanwhile.
  s.state.kept = { audio_language: 'fr' };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.tv-select').first()).toHaveAttribute('aria-label', 'Audio, French');
  expect(await options()).toEqual(before);
  await expectFocused(page, 'English');
  // Left and opened again: what is set stands second.
  await back(page);
  await expectFocused(page, 'Audio, French');
  await press(page, 'ok');
  await expectFocused(page, 'French');
  expect((await options()).slice(0, 3)).toEqual(['Original', 'French', 'English']);
});

test('16.C11: report a bug says where it goes, sends the choice as its title, and says so in a toast', async ({ context, page, baseURL }) => {
  const s = everything();
  const reports: string[] = [];
  await serve(context, page, baseURL!, {
    ...s.answers,
    '/api/v1/feedback': (route) => {
      reports.push(route.request().method());
      return { body: { id: 482, duplicate: false } };
    },
  });
  await openAll(page);
  await reach(page, 'report a bug');
  await press(page, 'ok');
  const dialog = page.getByRole('dialog', { name: 'report a bug' });
  await expect(dialog).toContainText('Goes to: the people who run this server');
  await expect(dialog).toContainText("What's going wrong? Pick the closest match.");
  await expect(dialog.getByRole('button')).toHaveText([
    "playback won't start",
    'video stutters or freezes',
    'audio out of sync',
    'subtitles wrong or missing',
    'the app is slow',
    'something else',
  ]);
  await page.waitForTimeout(500);
  await press(page, 'ok');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('status')).toHaveText('Report sent as #482');
  await expectFocused(page, 'report a bug');
  expect(reports).toEqual(['POST']);
});

test('16.C11: a server that stopped taking reports says so in the dialog, which keeps its choices', async ({ context, page, baseURL }) => {
  const s = everything();
  await serve(context, page, baseURL!, { ...s.answers, '/api/v1/feedback': { status: 503, body: { error: 'off' } } });
  await openAll(page);
  await reach(page, 'report a bug');
  await press(page, 'ok');
  await page.waitForTimeout(500);
  await press(page, 'ok');
  await expect(page.getByRole('alert')).toHaveText("Bug reporting is switched off on this server, so this report can't be sent.");
  await expect(page.getByRole('dialog').getByRole('button')).toHaveCount(6);
  await expectFocused(page, "playback won't start");
});

/** The title of a report as it was posted: the `report` part of its form. */
const titleOf = (body: string | null): string => /"title":"([^"]*)"/.exec(body ?? '')?.[1] ?? '';

/** Settings with its report dialog open, the clock held: a row takes an OK
 *  once the test runs the clock past CATEGORY_AFTER_MS. `posted` gets each
 *  report sent; the server answers it with `answer`. */
async function openReport(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  answer: Promise<{ body: unknown }> | { body: unknown },
): Promise<unknown[]> {
  const posted: unknown[] = [];
  await stopClock(page);
  await serve(context, page, baseURL, {
    ...everything().answers,
    '/api/v1/feedback': (route) => {
      posted.push(titleOf(route.request().postData()));
      return answer;
    },
  });
  await openAll(page);
  await reach(page, 'report a bug');
  await press(page, 'ok');
  await expectFocused(page, "playback won't start");
  return posted;
}

test('a double OK on report a bug sends nothing: a row takes an OK a moment later', async ({ context, page, baseURL }) => {
  const posted = await openReport(context, page, baseURL!, { body: { id: 482, duplicate: false } });
  await page.clock.runFor(100);
  await press(page, 'ok');
  await page.waitForTimeout(300);
  expect(posted).toEqual([]);
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.clock.runFor(400);
  await press(page, 'ok');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(posted.length).toBe(1);
});

test('a second OK while a report is on its way does not send it again', async ({ context, page, baseURL }) => {
  const answer = held<{ body: unknown }>();
  const posted = await openReport(context, page, baseURL!, answer.promise);
  await page.clock.runFor(500);
  await press(page, 'ok');
  await expect(page.getByRole('dialog').getByRole('status')).toHaveText('Sending the report…');
  await press(page, 'ok');
  await press(page, 'down', 'ok');
  await page.waitForTimeout(300);
  expect(posted.length).toBe(1);
  answer.resolve({ body: { id: 482, duplicate: false } });
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a waiting crash report of another account is not sent with this one’s', async ({ context, page, baseURL }) => {
  const posted: string[] = [];
  await serve(
    context,
    page,
    baseURL!,
    {
      ...NOTHING,
      '/api/v1/feedback': (route) => {
        posted.push(titleOf(route.request().postData()));
        return { body: { id: 482, duplicate: false } };
      },
    },
    [BEN],
  );
  await page.addInitScript(() => {
    const report = { kind: 'crash', description: 'x', context: {} };
    localStorage.setItem(
      'chino.feedback.pending.v1',
      JSON.stringify([
        { ...report, title: 'Ben’s', account: 'ben' },
        { ...report, title: 'the viewer’s', account: 'viewer' },
      ]),
    );
  });
  await page.goto('/settings');
  await expect.poll(() => kept(page).then((k) => k.reports)).toEqual(['Ben’s']);
  expect(posted).toEqual(['the viewer’s']);
});

test('16.C13: the account page says who is signed in, sign out has the focus, delete account is the warning button', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, NOTHING);
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('account');
  await expect(page.locator('.tv-profile')).toContainText('Viewer');
  await expectFocused(page, 'sign out');
  expect(await controls(page)).toEqual(['sign out', 'delete account', 'switch account']);
  await expect(page.getByRole('button', { name: 'delete account' })).toHaveClass(/tv-button-warning/);
  await expect(page.locator(`${COLUMN} p`)).toHaveText(['Viewer']);
  await press(page, 'left');
  await expectFocused(page, 'Settings');
});

test('switch account on the account page: the accounts, the open one marked, then add account', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, NOTHING, [BEN]);
  await page.goto('/settings/account');
  await expectFocused(page, 'sign out');
  await reach(page, 'switch account', 'right');
  await press(page, 'ok');
  await expect(page.getByRole('option')).toHaveText(['Viewer', 'Ben', 'add account']);
  await expect(page.getByRole('option', { selected: true })).toHaveText('Viewer');
  await staysInDialog(page);
  await back(page);
  await expectFocused(page, 'switch account');
  await press(page, 'ok');
  await reach(page, 'Ben');
  await press(page, 'ok');
  await expect(page.locator('.tv-profile')).toContainText('Ben');
  await expectFocused(page, 'switch account');
});

/** What the TV keeps for an account, and the reports it keeps. */
const kept = (page: Page) =>
  page.evaluate(() => {
    const read = (key: string) => localStorage.getItem(key);
    return {
      accounts: (JSON.parse(read('chino.auth.accounts.v1')!) as { accounts: { sub: string }[] }).accounts.map((a) => a.sub),
      playback: read('chino.playbackSettings.account.viewer'),
      homeRows: read('chino.homeRowsHidden.viewer'),
      byKind: read('chino.watchlistByKind.viewer'),
      reports: (JSON.parse(read('chino.feedback.pending.v1') ?? '[]') as { title: string }[]).map((r) => r.title),
    };
  });

test('16.C13: sign out on the account page takes the account and what the TV kept of it, deletes nothing on the server, and settings show the next one', async ({ context, page, baseURL }) => {
  const s = everything({ kept: { countdown_seconds: 9 } });
  // No report gets through: what is kept stays kept until the account goes.
  const seen = await serve(context, page, baseURL!, { ...s.answers, '/api/v1/feedback': { status: 500 } }, [BEN]);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test:kept')) return;
    sessionStorage.setItem('test:kept', '1');
    const report = { kind: 'crash', description: 'x', context: {} };
    localStorage.setItem(
      'chino.feedback.pending.v1',
      JSON.stringify([
        { ...report, title: 'the viewer’s', account: 'viewer' },
        { ...report, title: 'Ben’s', account: 'ben' },
      ]),
    );
  });
  await openAll(page);
  await press(page, 'ok');
  await expectFocused(page, 'sign out');
  const before = await kept(page);
  expect([before.playback, before.homeRows, before.byKind].indexOf(null), 'something is kept for the account').toBe(-1);
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/settings$/);
  await expectFocused(page, 'Ben');
  const after = await kept(page);
  expect(after.accounts).toEqual(['ben']);
  expect([after.playback, after.homeRows, after.byKind]).toEqual([null, null, null]);
  expect(after.reports).toEqual(['Ben’s']);
  expect(seen.filter((r) => r.method === 'DELETE')).toEqual([]);
});

test('sign out is a sign-out and not a deletion: on a server that keeps no settings the account’s claim on the TV’s earlier choice stays', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, NOTHING, [BEN]);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test:claim')) return;
    sessionStorage.setItem('test:claim', '1');
    localStorage.setItem('chino.playbackSettings.before', JSON.stringify({ open: ['viewer', 'ben'], done: [], settled: {} }));
  });
  await page.goto('/settings/account');
  await expectFocused(page, 'sign out');
  await press(page, 'ok');
  await expectFocused(page, 'Ben');
  const claim = await page.evaluate(() => JSON.parse(localStorage.getItem('chino.playbackSettings.before')!) as { done: string[] });
  expect(claim.done).toEqual([]);
});

test('sign out of the only account leads to sign in', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {
    ...NOTHING,
    '/api/issuer/device': {
      body: { device_code: 'device-1', user_code: 'ABCD-EFGH', verification_uri: 'https://example.org/device', expires_in: 600, interval: 5 },
    },
    '/api/issuer/token': { status: 400, body: { error: 'authorization_pending' } },
  });
  await page.goto('/settings/account');
  await expectFocused(page, 'sign out');
  await press(page, 'ok');
  await expect(page.getByText('ABCD-EFGH')).toBeVisible();
  expect(await page.evaluate(() => (JSON.parse(localStorage.getItem('chino.auth.accounts.v1')!) as { accounts: unknown[] }).accounts)).toEqual([]);
  expect(ACCOUNT.sub).toBe('viewer');
});

test('a crash report is kept with the account it was made under', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, { ...NOTHING, '/api/v1/feedback': { status: 500 } });
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { error: new TypeError('made up'), message: 'made up' })));
  await expect
    .poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('chino.feedback.pending.v1') ?? '[]') as { account?: string }[]).map((r) => r.account)))
    .toEqual(['viewer']);
});
