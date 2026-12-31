// A viewer's word that a title is another one than its page says (change
// 6.C31; docs/chino, title actions, 6.5.5 and figure 6.18): the menu at the
// end of a movie's and a show's title row and of each episode's row, driven by
// the remote's keys against the fake server.
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { ACCOUNT, serve, type Answer, type Answers } from '../fixtures/fakeServer';
import { asChromium56InPlace, drawn } from '../fixtures/oldEngine';
import { back, expectFocused, focused, hold, openInApp, press, stopClock, type RemoteKey } from '../fixtures/remote';
import { settled as still } from '../fixtures/screens';

const MOVIE = { id: 'm1', type: 'movie', title: 'Quiet Orchard', year: 2021, duration_ms: 7200000, description: 'An orchard keeper counts the trees.', genres: ['Drama'] };
const SHOW = { id: 's1', type: 'series', title: 'Paper Station', description: 'A signal box at the end of a line.', genres: ['Drama'] };

/** Six episodes, the third and fourth in one file. */
const EPISODES = [1, 2, 3, 4, 5, 6].map((n) => ({
  id: `e${n}`,
  type: 'episode',
  title: `Part ${n}`,
  season_number: 1,
  episode_number: n,
  duration_ms: 1500000,
  description: 'The clerk sorts the letters nobody sent.',
  ...(n === 3 ? { episodeEnd: 4, covers: ['e4'] } : {}),
  ...(n === 4 ? { coveredBy: 'e3' } : {}),
}));

const OTHER = { sub: 'other', name: 'Other', accessToken: 'token-other', refreshToken: 'refresh-other' };

interface Server {
  /** What /api/config says under features. */
  features: Record<string, unknown>;
  /** What the server holds, by the account's token and the title. */
  said: Record<string, string>;
  /** Each press: method, title and bearer, and whether it had a body. */
  presses: string[];
  /** Answers a press instead of the server's own, where set. */
  answer?: () => Answer | Promise<Answer>;
  /** The config's answer waits for this. */
  configWaits?: Promise<void>;
  /** A title the server doesn't serve this viewer: not listed, and 404. */
  hidden?: string;
}

const server = (more: Partial<Server> = {}): Server => ({ features: { wrongTitle: true }, said: {}, presses: [], ...more });

function answers(state: Server): Answers {
  const token = (authorization: string | undefined) => (authorization ?? '').replace('Bearer ', '');
  const item = (title: { id: string }, of: string) => ({ ...title, wrong: state.said[`${of}/${title.id}`] ?? null });
  const all: Answers = {
    '/api/config': async () => {
      await state.configWaits;
      return { body: { features: state.features } };
    },
    '/api/v1/series/s1/episodes': (route) => ({
      body: {
        seasons: [{ season: 1, episodes: EPISODES.filter((e) => e.id !== state.hidden).map((e) => item(e, token(route.request().headers().authorization))) }],
      },
    }),
    '/api/v1/me/items/s1/watched': { status: 204 },
  };
  for (const title of [MOVIE, SHOW, ...EPISODES]) {
    all[`/api/v1/items/${title.id}`] = (route) =>
      title.id === state.hidden ? { status: 404 } : { body: item(title, token(route.request().headers().authorization)) };
    all[`/api/v1/items/${title.id}/wrong`] = async (route) => {
      const request = route.request();
      const of = token(request.headers().authorization);
      state.presses.push(`${request.method()} ${title.id} ${of}${request.postData() ? ' with a body' : ''}`);
      if (state.answer) return state.answer();
      const word = request.method() === 'PUT' ? 'reported' : null;
      if (word) state.said[`${of}/${title.id}`] = word;
      else delete state.said[`${of}/${title.id}`];
      return { body: { state: word } };
    };
  }
  return all;
}

async function open(context: BrowserContext, page: Page, baseURL: string, state: Server, path = '/detail/m1') {
  await stopClock(page);
  const seen = await serve(context, page, baseURL, answers(state), [OTHER]);
  await page.goto(path);
  await expectFocused(page, /^Play/);
  if (path === '/detail/s1') await expect(page.getByText('Part 6')).toBeVisible();
  return seen;
}

/** Presses `key` until the focus is on `name`. */
async function reach(page: Page, name: string, key: RemoteKey): Promise<void> {
  for (let i = 0; i < 12 && (await focused(page)) !== name; i++) await press(page, key);
  await expectFocused(page, name);
}

const button = (page: Page, name: string) => page.getByRole('button', { name: `more for ${name}`, exact: true });
const buttons = (page: Page) => page.getByRole('button', { name: /^more for / });
const menu = (page: Page) => page.getByRole('menu');
const item = (page: Page) => page.getByRole('menuitem');
const live = (page: Page) => page.locator('[data-said="wrong"]');

/** The movie's menu, opened from its button. */
async function openMovieMenu(page: Page): Promise<void> {
  await reach(page, 'more for Quiet Orchard', 'right');
  await press(page, 'ok');
  await expect(item(page)).toBeVisible();
}

/** On a show, DOWN into the episodes and RIGHT to the row's last control. */
async function reachEpisode(page: Page, code: string): Promise<void> {
  await press(page, 'down', 'down');
  // A row shows its own code; a file of several is named for all of them.
  const row = code.split('–')[0];
  for (let i = 0; i < 8; i++) {
    const at = await page.evaluate(() => document.querySelector('[data-focused="true"]')?.textContent ?? '');
    if (at.indexOf(row) >= 0) break;
    await press(page, 'down');
  }
  await reach(page, `more for ${code}`, 'right');
}

test('6.C31: a server without features.wrongTitle: true shows no button and is sent nothing', async ({ context, page, baseURL }) => {
  for (const features of [{}, { wrongTitle: 'true' }, { wrongTitle: 1 }, { wrong_title: true }]) {
    const state = server({ features });
    const seen = await open(context, page, baseURL!, state, '/detail/s1');
    await expect.poll(() => seen.some((r) => r.path === '/api/config')).toBe(true);
    await still(page);
    await expect(buttons(page), JSON.stringify(features)).toHaveCount(0);
    await page.goto('/detail/m1');
    await expectFocused(page, 'Play');
    await expect(buttons(page)).toHaveCount(0);
    expect(seen.filter((r) => r.path.endsWith('/wrong'))).toEqual([]);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

test('6.C31: a movie’s button is last in its row; OK presses the item and the menu stays; RETURN closes it alone', async ({ context, page, baseURL }) => {
  const state = server();
  await open(context, page, baseURL!, state);
  const more = button(page, 'Quiet Orchard');
  await expect(more).toBeVisible();
  // The page's focus opens where it did, and the button ends the row.
  await expectFocused(page, 'Play');
  expect(await more.evaluate((el) => el.parentElement!.lastElementChild === el)).toBe(true);
  await expect(more).toHaveAttribute('aria-haspopup', 'menu');
  await expect(menu(page)).toHaveCount(0);

  await openMovieMenu(page);
  await expect(menu(page)).toHaveAccessibleName('more for Quiet Orchard');
  await expect(item(page)).toHaveCount(1);
  await expectFocused(page, 'wrong movie');
  await expect(item(page).locator('svg.lucide-flag')).toHaveCount(1);
  await expect(live(page)).toHaveText('');
  // The focus stays in the menu.
  await press(page, 'left', 'up', 'right', 'down');
  await expectFocused(page, 'wrong movie');

  await press(page, 'ok');
  await expectFocused(page, 'wrong movie · reported');
  await expect(item(page)).toHaveText('wrong movie · reported');
  await expect(item(page).locator('svg.lucide-check')).toHaveCount(1);
  await expect(item(page).locator('svg.lucide-flag')).toHaveCount(0);
  await expect(live(page)).toHaveText('wrong movie · reported');
  await expect(live(page)).toHaveAttribute('aria-live', 'polite');
  // Placed anew with its longer words: its right edge stays its button's.
  await still(page);
  const wider = await places(page, 'Quiet Orchard');
  expect(Math.abs(wider.card.x + wider.card.width - (wider.of.x + wider.of.width))).toBeLessThan(2);

  await press(page, 'ok');
  await expectFocused(page, 'wrong movie');
  await expect(live(page)).toHaveText('wrong movie');
  expect(state.presses).toEqual(['PUT m1 token-viewer', 'DELETE m1 token-viewer']);
  // Nothing else tells of it.
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await back(page);
  await expect(menu(page)).toHaveCount(0);
  await expectFocused(page, 'more for Quiet Orchard');
  await expect(page).toHaveURL(/\/detail\/m1$/);
  // Its own BACK is the page's again.
  await press(page, 'left');
  await expectFocused(page, 'Mark as watched');
});

test('6.C31: the three words show in the item, and a press on corrected and checked reports', async ({ context, page, baseURL }) => {
  for (const [word, then] of [
    ['reported', 'DELETE'],
    ['corrected', 'PUT'],
    ['checked', 'PUT'],
  ]) {
    const state = server({ said: { 'token-viewer/m1': word } });
    await open(context, page, baseURL!, state);
    await openMovieMenu(page);
    await expectFocused(page, `wrong movie · ${word}`);
    await expect(item(page).locator(word === 'reported' ? 'svg.lucide-check' : 'svg.lucide-flag')).toHaveCount(1);
    await press(page, 'ok');
    await expectFocused(page, then === 'PUT' ? 'wrong movie · reported' : 'wrong movie');
    expect(state.presses).toEqual([`${then} m1 token-viewer`]);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

test('6.C31: a held OK opens the menu and presses nothing; held on the item it presses once', async ({ context, page, baseURL }) => {
  const state = server();
  await open(context, page, baseURL!, state);
  await reach(page, 'more for Quiet Orchard', 'right');
  expect(await hold(page, 'ok', 800)).toBeGreaterThan(2);
  await expectFocused(page, 'wrong movie');
  expect(state.presses).toEqual([]);
  await hold(page, 'ok', 800);
  await expectFocused(page, 'wrong movie · reported');
  expect(state.presses).toEqual(['PUT m1 token-viewer']);
});

test('6.C31: a press that fails says "not sent" and sends the same again; one without an answer ends after 15 s', async ({ context, page, baseURL }) => {
  const logged: string[] = [];
  page.on('console', (m) => logged.push(m.text()));
  const state = server({ answer: () => ({ status: 503, body: { error: 'wrong_title_off' } }) });
  await open(context, page, baseURL!, state);
  await openMovieMenu(page);
  await press(page, 'ok');
  await expectFocused(page, 'wrong movie · not sent');
  await expect(live(page)).toHaveText('wrong movie · not sent');
  await expect(item(page).locator('svg.lucide-flag')).toHaveCount(1);

  // No answer at all.
  state.answer = () => new Promise<Answer>(() => undefined);
  await press(page, 'ok');
  await expectFocused(page, 'wrong movie · reported');
  await press(page, 'ok', 'ok'); // one request at a time
  await page.clock.runFor(14_000);
  await expectFocused(page, 'wrong movie · reported');
  await page.clock.runFor(1_000);
  await expectFocused(page, 'wrong movie · not sent');
  expect(state.presses).toEqual(['PUT m1 token-viewer', 'PUT m1 token-viewer']);
  // Nothing of a press in the console: no title's id, no account.
  expect(logged.filter((line) => /\bm1\b|viewer|wrong/i.test(line))).toEqual([]);
});

test('6.C31: a show and its episodes each have the item at their row’s end; a file of several has one button', async ({ context, page, baseURL }) => {
  const state = server();
  await open(context, page, baseURL!, state, '/detail/s1');
  await expect(button(page, 'Paper Station')).toBeVisible();
  for (const code of ['S01E01', 'S01E02', 'S01E03–04', 'S01E05', 'S01E06']) {
    await expect(button(page, code)).toHaveCount(1);
    expect(await button(page, code).evaluate((el) => el.parentElement!.lastElementChild === el), code).toBe(true);
  }
  await expect(buttons(page)).toHaveCount(6); // the show and five files
  await expect(button(page, 'S01E04')).toHaveCount(0);

  await reach(page, 'more for Paper Station', 'right');
  await press(page, 'ok');
  await expectFocused(page, 'wrong show');
  await press(page, 'ok');
  await expectFocused(page, 'wrong show · reported');
  await back(page);
  await expectFocused(page, 'more for Paper Station');

  await reachEpisode(page, 'S01E03–04');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode · reported');
  await back(page);
  await expectFocused(page, 'more for S01E03–04');
  await press(page, 'left');
  await expectFocused(page, 'Mark episode as watched');
  expect(state.presses).toEqual(['PUT s1 token-viewer', 'PUT e3 token-viewer']);

  // Each title its own word.
  // Down from a button, the covered row has its toggle only.
  await press(page, 'right', 'down', 'down');
  await reach(page, 'more for S01E05', 'right');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode');
});

test('6.C31: a season shut and opened, and the page opened again, show what was said and "not sent"', async ({ context, page, baseURL }) => {
  const state = server({ answer: () => ({ status: 429 }) });
  await open(context, page, baseURL!, state, '/detail/s1');
  await reachEpisode(page, 'S01E01');
  await press(page, 'ok', 'ok');
  await expectFocused(page, 'wrong episode · not sent');
  await back(page);
  await reach(page, 'more for S01E01', 'up');
  await press(page, 'up');
  await expect.poll(() => focused(page)).toContain('Season 1');
  await press(page, 'ok');
  await expect(buttons(page)).toHaveCount(1);
  await press(page, 'ok');
  await expect(buttons(page)).toHaveCount(6);
  await press(page, 'down'); // from the season's head to its first row
  await reach(page, 'more for S01E01', 'right');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode · not sent');
  await back(page);

  await openInApp(page, '/detail/m1');
  await expectFocused(page, 'Play');
  await openInApp(page, '/detail/s1');
  await expect(page.getByText('Part 6')).toBeVisible();
  await expectFocused(page, /^Play/);
  await reachEpisode(page, 'S01E01');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode · not sent');
});

/** The account page's switch account, to the other account. */
async function switchTo(page: Page, name: string): Promise<void> {
  await openInApp(page, '/settings/account');
  await expectFocused(page, 'sign out');
  await reach(page, 'switch account', 'right');
  await press(page, 'ok');
  await expect(page.getByRole('option', { name: new RegExp(name) })).toBeVisible();
  for (const key of ['down', 'up'] as const) {
    for (let i = 0; i < 3 && !(await focused(page)).startsWith(name); i++) await press(page, key);
  }
  await press(page, 'ok');
  await expectFocused(page, 'switch account');
}

test('6.C31: another account starts empty, and a late answer goes to the one that pressed', async ({ context, page, baseURL }) => {
  let answer: (a: Answer) => void = () => undefined;
  const state = server({ answer: () => new Promise<Answer>((done) => (answer = done)) });
  await open(context, page, baseURL!, state);
  await openMovieMenu(page);
  await press(page, 'ok');
  await expect.poll(() => state.presses.length).toBe(1);
  const first = answer;
  await back(page);

  await switchTo(page, OTHER.name);
  await openInApp(page, '/detail/m1');
  await expectFocused(page, 'Play');
  await openMovieMenu(page);
  await expectFocused(page, 'wrong movie');
  state.answer = undefined;
  first({ status: 503 });
  await press(page, 'ok');
  await expectFocused(page, 'wrong movie · reported');
  expect(state.presses).toEqual(['PUT m1 token-viewer', 'PUT m1 token-other']);
  await back(page);

  await switchTo(page, ACCOUNT.name);
  await openInApp(page, '/detail/m1');
  await expectFocused(page, 'Play');
  await openMovieMenu(page);
  await expectFocused(page, 'wrong movie · not sent');
});

test('6.C31: a button that comes late moves no focus', async ({ context, page, baseURL }) => {
  let come: () => void = () => undefined;
  const state = server({ configWaits: new Promise<void>((done) => (come = done)) });
  await open(context, page, baseURL!, state);
  await press(page, 'right');
  await expectFocused(page, 'Add to watchlist');
  await expect(buttons(page)).toHaveCount(0);
  come();
  await expect(button(page, 'Quiet Orchard')).toBeVisible();
  await expectFocused(page, 'Add to watchlist');
});

/** The boxes of the menu's card and of its button. */
async function places(page: Page, name: string) {
  const card = await page.locator('[data-wrong-menu]').boundingBox();
  const of = await button(page, name).boundingBox();
  return { card: card!, of: of! };
}

test('6.C31: the menu hangs under its button, inside the TV’s safe area, above it at the screen’s foot', async ({ context, page, baseURL }) => {
  const state = server({ said: { 'token-viewer/e6': 'corrected' } });
  await open(context, page, baseURL!, state, '/detail/s1');
  await reach(page, 'more for Paper Station', 'right');
  await press(page, 'ok');
  await still(page);
  let { card, of } = await places(page, 'Paper Station');
  expect(card.y).toBeGreaterThanOrEqual(of.y + of.height);
  expect(card.y - (of.y + of.height)).toBeLessThan(16);
  expect(Math.abs(card.x + card.width - (of.x + of.width))).toBeLessThan(2);
  // It goes where its button goes.
  await page.evaluate(() => {
    document.scrollingElement!.scrollTop += 60;
  });
  await expect.poll(async () => (await places(page, 'Paper Station')).card.y).toBeCloseTo(card.y - 60, 0);
  await page.evaluate(() => {
    document.scrollingElement!.scrollTop -= 60;
  });
  await back(page);

  await reachEpisode(page, 'S01E06');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode · corrected');
  await still(page);
  ({ card, of } = await places(page, 'S01E06'));
  expect(card.x + card.width).toBeLessThanOrEqual(1920 - 96);
  expect(card.y + card.height).toBeLessThanOrEqual(of.y);
});

test('6.C31: the page of an episode another’s file holds reports the holder, as the show’s page does', async ({ context, page, baseURL }) => {
  const state = server({ said: { 'token-viewer/e3': 'corrected' } });
  const seen = await open(context, page, baseURL!, state, '/detail/e4');
  await expect(button(page, 'S01E03–04')).toBeVisible();
  await expect(buttons(page)).toHaveCount(1);
  await reach(page, 'more for S01E03–04', 'right');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode · corrected');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode · reported');
  await back(page);
  await expectFocused(page, 'more for S01E03–04');
  expect(state.presses).toEqual(['PUT e3 token-viewer']);
  expect(seen.filter((r) => r.path.endsWith('/wrong')).map((r) => r.path)).toEqual(['/api/v1/items/e3/wrong']);

  // The show's page says the same of the file.
  await openInApp(page, '/detail/s1');
  await expect(page.getByText('Part 6')).toBeVisible();
  await expectFocused(page, /^Play/);
  await reachEpisode(page, 'S01E03–04');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode · reported');
});

test('6.C31: a holder the server doesn’t serve leaves its covered episode without a button', async ({ context, page, baseURL }) => {
  const state = server({ hidden: 'e3' });
  const seen = await open(context, page, baseURL!, state, '/detail/e4');
  await expect.poll(() => seen.some((r) => r.path.startsWith('/api/v1/items/e3'))).toBe(true);
  await still(page);
  await expect(buttons(page)).toHaveCount(0);

  await openInApp(page, '/detail/s1');
  await expect(page.getByText('Part 6')).toBeVisible();
  await expect(button(page, 'S01E05')).toBeVisible();
  await expect(button(page, 'S01E04')).toHaveCount(0);
  await expect(buttons(page)).toHaveCount(5); // the show, and the files of 1, 2, 5 and 6
});

/** DOWN from the first episode's watched toggle, to the last row: what has the
 *  focus on the way, and where it stands. */
async function downTheToggles(page: Page): Promise<{ name: string; x: number; inRow: number }[]> {
  await press(page, 'down', 'down');
  for (let i = 0; i < 8; i++) {
    const at = await page.evaluate(() => document.querySelector('[data-focused="true"]')?.textContent ?? '');
    if (at.indexOf('S01E01') >= 0) break;
    await press(page, 'down');
  }
  await reach(page, 'Mark episode as watched', 'right');
  const met: { name: string; x: number; inRow: number }[] = [];
  for (let row = 0; row < EPISODES.length; row++) {
    if (row > 0) await press(page, 'down');
    const name = await focused(page);
    const at = await page.evaluate(() => {
      const el = document.querySelector('[data-focused="true"]')!;
      return { x: Math.round(el.getBoundingClientRect().x), inRow: el.parentElement!.childElementCount };
    });
    met.push({ name, ...at });
  }
  return met;
}

test('6.C31: a covered row keeps the menu’s column empty, so DOWN stays on the watched toggles', async ({ context, page, baseURL }) => {
  await open(context, page, baseURL!, server(), '/detail/s1');
  await expect(button(page, 'S01E01')).toBeVisible();
  const on = await downTheToggles(page);
  expect(on.map((m) => m.name)).toEqual(Array(6).fill('Mark episode as watched'));
  expect(new Set(on.map((m) => m.x)).size, 'one column').toBe(1);
  expect(on.map((m) => m.inRow)).toEqual(Array(6).fill(3));

  // Without the feature a row is its card and its toggle, the covered one too.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await open(context, page, baseURL!, server({ features: {} }), '/detail/s1');
  await expect(buttons(page)).toHaveCount(0);
  const off = await downTheToggles(page);
  expect(off.map((m) => m.inRow)).toEqual(Array(6).fill(2));
});

test('6.C31: an account that leaves the TV and is signed in again starts empty', async ({ context, page, baseURL }) => {
  const state = server({ answer: () => ({ status: 503 }) });
  await stopClock(page);
  await serve(
    context,
    page,
    baseURL!,
    {
      ...answers(state),
      '/api/issuer/device': {
        body: { device_code: 'device-1', user_code: 'WDJB-MJHT', verification_uri: 'https://auth.example.com/device', expires_in: 600, interval: 1 },
      },
      '/api/issuer/token': { body: { access_token: ACCOUNT.accessToken, refresh_token: 'refresh-again', expires_in: 3600, id_token: `x.${Buffer.from(JSON.stringify({ sub: ACCOUNT.sub, name: ACCOUNT.name })).toString('base64url')}.y` } },
    },
    [OTHER],
  );
  await page.goto('/detail/m1');
  await expectFocused(page, 'Play');
  await openMovieMenu(page);
  await press(page, 'ok');
  await expectFocused(page, 'wrong movie · not sent');
  await back(page);

  await openInApp(page, '/settings/account');
  await expectFocused(page, 'sign out');
  await press(page, 'ok');
  // The other account is the TV's now; the one that left is added again.
  await openInApp(page, '/settings/account');
  await expectFocused(page, 'sign out');
  await reach(page, 'switch account', 'right');
  await press(page, 'ok');
  await reach(page, 'add account', 'down');
  await press(page, 'ok');
  await expect(page.locator('[data-code-box]').first()).toBeVisible();
  await page.clock.runFor(1500);
  await expect(page.locator('[data-code-box]')).toHaveCount(0);

  await openInApp(page, '/detail/m1');
  await expectFocused(page, 'Play');
  await openMovieMenu(page);
  await expectFocused(page, 'wrong movie');
});

test('6.C31: the episodes read again after a show’s mark bring the word on each', async ({ context, page, baseURL }) => {
  const state = server();
  const seen = await open(context, page, baseURL!, state, '/detail/s1');
  const reads = () => seen.filter((r) => r.path.endsWith('/episodes')).length;
  await expect(button(page, 'S01E01')).toBeVisible();
  const before = reads();
  state.said['token-viewer/e1'] = 'corrected';
  await reach(page, 'Mark as watched', 'right');
  await press(page, 'ok', 'ok'); // mark as watched, Today
  await expect.poll(reads).toBeGreaterThan(before);
  await still(page);
  await reachEpisode(page, 'S01E01');
  await press(page, 'ok');
  await expectFocused(page, 'wrong episode · corrected');
});

test('#10: the open menu looks the same without what Chromium 56 doesn’t know', async ({ context, page, baseURL }) => {
  const state = server();
  await open(context, page, baseURL!, state);
  await openMovieMenu(page);
  await press(page, 'ok');
  await expectFocused(page, 'wrong movie · reported');
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await still(page);
  const before = await drawn(page);
  expect(await asChromium56InPlace(page), 'the stylesheets were read').toBeGreaterThan(0);
  await still(page);
  expect(await drawn(page)).toEqual(before);
});
