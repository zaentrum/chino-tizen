// Audio, subtitles, auto-skip intros, auto-play next and the countdown, kept
// with the account (16.C34): settings by the remote's keys, two accounts on
// the TV, and what a title plays by. The fake server keeps each account's
// values by the bearer a request carries. The rules themselves - what is sent
// and kept when - are tested in src/lib/accountSettings.test.ts.
import { expect, test, type Page, type Route } from '@playwright/test';
import { ACCOUNT, serve, type Answer, type Answers, type TestAccount } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import { back, expectFocused, focused, press } from '../fixtures/remote';

const BEN: TestAccount = { sub: 'ben', name: 'Ben', accessToken: 'token-ben', refreshToken: 'refresh-ben' };
const NONE = {
  audio_language: null as string | null,
  subtitle_language: null as string | null,
  auto_skip_intro: null as boolean | null,
  auto_play_next: null as boolean | null,
  countdown_seconds: null as number | null,
};
type Values = typeof NONE;

/** A chino-api that keeps the settings by bearer. */
function keeping(kept: Record<string, Partial<Values>> = {}) {
  const asked: string[] = [];
  const refuse = new Set<string>();
  // `patch`: the status every PATCH gets instead of an answer; `held`: what a
  // PATCH waits for before it is answered.
  const state: { flag: boolean; patch?: number; held?: Promise<void> } = { flag: true };
  const of = (route: Route) => (route.request().headers().authorization ?? '').replace('Bearer ', '');
  const answers: Answers = {
    '/api/config': () => ({ body: { features: state.flag ? { playback_settings: true } : {} } }),
    '/api/v1/subtitles/languages': { body: { languages: ['en', 'de'] } },
    '/api/v1/me/settings': async (route): Promise<Answer> => {
      const who = of(route);
      const request = route.request();
      asked.push(`${who} ${request.method()}${request.postData() ? ` ${request.postData()}` : ''}`);
      if (request.method() === 'PATCH') {
        await state.held;
        if (state.patch) return { status: state.patch, body: { error: 'no' } };
        const patch = request.postDataJSON() as Partial<Values>;
        const field = Object.keys(patch)[0];
        if (refuse.has(field)) return { status: 400, body: { error: `${field}_invalid` } };
        kept[who] = { ...kept[who], ...patch };
      }
      return { body: { ...NONE, ...kept[who] } };
    },
  };
  return { answers, asked, refuse, kept, state, patches: () => asked.filter((a) => a.includes(' PATCH ')) };
}

const select = (page: Page, name: string, value: string) => page.getByRole('button', { name: `${name}, ${value}`, exact: true });
const audio = (page: Page, value: string) => select(page, 'Audio', value);
const subtitles = (page: Page, value: string) => select(page, 'Subtitles', value);
const toggle = (page: Page, name: string) => page.getByRole('switch', { name, exact: true });
const countdown = (page: Page, value: string) => select(page, 'Countdown before skip or next episode', value);

/** Presses `key` until the focus is on what is called `name`. */
async function reach(page: Page, name: string, key: 'right' | 'up' | 'down'): Promise<void> {
  for (let i = 0; i < 20 && (await focused(page)) !== name; i++) await press(page, key);
  await expectFocused(page, name);
}

/** Settings, the focus on the switch Auto-skip intros. */

async function openSettings(page: Page): Promise<void> {
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  await reach(page, 'Auto-skip intros', 'down');
}

/** Another account chosen on the account page, and back to settings. */
async function switchTo(page: Page, name: string): Promise<void> {
  await reach(page, 'Viewer', 'up');
  await press(page, 'ok');
  await expectFocused(page, 'sign out');
  await reach(page, 'switch account', 'right');
  await press(page, 'ok');
  await reach(page, name, 'down');
  await press(page, 'ok');
  await expectFocused(page, 'switch account');
  await back(page);
}

test('the account’s values show, a language the buttons lack among them, and a press sends its field alone', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { audio_language: 'ko', countdown_seconds: 9, auto_play_next: false } });
  await serve(context, page, baseURL!, s.answers);
  await openSettings(page);
  await expect(audio(page, 'Korean')).toBeVisible();
  await expect(countdown(page, '9 s')).toBeVisible();
  await expect(toggle(page, 'Auto-play next episode')).toHaveAttribute('aria-checked', 'false');
  await expect(toggle(page, 'Auto-skip intros')).toHaveAttribute('aria-checked', 'true');
  expect(s.patches()).toEqual([]);

  await press(page, 'ok');
  await expect(toggle(page, 'Auto-skip intros')).toHaveAttribute('aria-checked', 'false');
  await expect.poll(s.patches).toEqual([`${ACCOUNT.accessToken} PATCH {"auto_skip_intro":false}`]);
});

test('a first value is shown and not sent; Original and Off are sent as their words', async ({ context, page, baseURL }) => {
  const s = keeping();
  await serve(context, page, baseURL!, s.answers);
  await openSettings(page);
  await expect(countdown(page, '3 s')).toBeVisible();
  await expect(audio(page, 'Original')).toBeVisible();
  // The TV's language, which the server offers.
  await expect(subtitles(page, 'English')).toBeVisible();
  expect(s.patches()).toEqual([]);
  // UP to the audio select, and OK on what its list opens on.
  await reach(page, 'Audio, Original', 'up');
  await press(page, 'ok');
  await expectFocused(page, 'Original');
  await press(page, 'ok');
  // The same for the subtitles: off stands first in their list.
  await reach(page, 'Subtitles, English', 'down');
  await press(page, 'ok');
  await reach(page, 'off', 'up');
  await press(page, 'ok');
  await expect.poll(s.patches).toEqual([
    `${ACCOUNT.accessToken} PATCH {"audio_language":"original"}`,
    `${ACCOUNT.accessToken} PATCH {"subtitle_language":"off"}`,
  ]);
});

test('a refused value goes back and says so', async ({ context, page, baseURL }) => {
  const s = keeping();
  s.refuse.add('auto_skip_intro');
  await serve(context, page, baseURL!, s.answers);
  await openSettings(page);
  await expect.poll(() => s.asked.length).toBeGreaterThan(0);
  await press(page, 'ok');
  await expect(page.getByRole('alert')).toContainText("Couldn't save the setting.");
  await expect(toggle(page, 'Auto-skip intros')).toHaveAttribute('aria-checked', 'true');
});

test('another account chosen brings its own values, with its own bearer', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { countdown_seconds: 9 }, [BEN.accessToken]: { countdown_seconds: 5 } });
  await serve(context, page, baseURL!, s.answers, [BEN]);
  await openSettings(page);
  await expect(countdown(page, '9 s')).toBeVisible();
  await switchTo(page, 'Ben');
  await expect(countdown(page, '5 s')).toBeVisible();
  // Read as the account is chosen, and again as settings open: Ben's, always.
  const bens = () => s.asked.filter((a) => a.startsWith(BEN.accessToken));
  await expect.poll(() => bens().length).toBeGreaterThan(0);
  expect(bens().filter((a) => a !== `${BEN.accessToken} GET`)).toEqual([]);
  expect(s.patches()).toEqual([]);
});

test('a change made elsewhere shows as the app comes back to the front', async ({ context, page, baseURL }) => {
  const s = keeping();
  await serve(context, page, baseURL!, s.answers);
  await openSettings(page);
  await expect(countdown(page, '3 s')).toBeVisible();
  s.kept[ACCOUNT.accessToken] = { countdown_seconds: 12 };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(countdown(page, '12 s')).toBeVisible();
});

test('a server updated while the app runs is heard as the app comes back', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { countdown_seconds: 9 } });
  s.state.flag = false;
  await serve(context, page, baseURL!, s.answers);
  await openSettings(page);
  await expect(countdown(page, '3 s')).toBeVisible();
  expect(s.asked).toEqual([]);
  s.state.flag = true;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(countdown(page, '9 s')).toBeVisible();
});

test('a server without the flag: the TV’s settings as before, nothing sent, nothing said', async ({ context, page, baseURL }) => {
  const s = keeping();
  s.state.flag = false;
  await serve(context, page, baseURL!, s.answers);
  await openSettings(page);
  await expect(countdown(page, '3 s')).toBeVisible();
  await press(page, 'ok');
  await expect(toggle(page, 'Auto-skip intros')).toHaveAttribute('aria-checked', 'false');
  expect(s.asked).toEqual([]);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('chino.settings')!).autoSkipIntro)).toBe(false);
});

test('a language in another spelling shows by its name, and its list marks it, listed once', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { audio_language: 'ger', subtitle_language: 'eng' } });
  await serve(context, page, baseURL!, s.answers);
  await openSettings(page);
  await expect(audio(page, 'German')).toBeVisible();
  await expect(subtitles(page, 'English')).toBeVisible();
  await reach(page, 'Audio, German', 'up');
  await press(page, 'ok');
  await expectFocused(page, 'German');
  await expect(page.getByRole('option', { name: 'German', exact: true })).toHaveCount(1);
  await expect(page.getByRole('option', { selected: true })).toHaveText('German');
});

test('a change still waiting for its turn goes with its own account’s bearer after another is chosen', async ({ context, page, baseURL }) => {
  const s = keeping({ [BEN.accessToken]: { countdown_seconds: 5 } });
  let answer!: () => void;
  s.state.held = new Promise<void>((go) => (answer = go));
  await serve(context, page, baseURL!, s.answers, [BEN]);
  await openSettings(page);
  await expect.poll(() => s.asked.length).toBeGreaterThan(0);
  await press(page, 'ok');
  await expect.poll(() => s.patches().length).toBe(1);
  await press(page, 'down');
  await expectFocused(page, 'Auto-play next episode');
  await press(page, 'ok');
  await switchTo(page, 'Ben');
  await expect(countdown(page, '5 s')).toBeVisible();
  answer();
  await expect.poll(s.patches).toEqual([
    `${ACCOUNT.accessToken} PATCH {"auto_skip_intro":false}`,
    `${ACCOUNT.accessToken} PATCH {"auto_play_next":false}`,
  ]);
});

const copyOf = (page: Page, sub: string) => page.evaluate((key) => localStorage.getItem(key), `chino.playbackSettings.account.${sub}`);

test('a sign-out takes the account’s values along', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { countdown_seconds: 9 } });
  await serve(context, page, baseURL!, s.answers, [BEN]);
  await openSettings(page);
  await expect(countdown(page, '9 s')).toBeVisible();
  expect(await copyOf(page, ACCOUNT.sub)).not.toBeNull();
  await reach(page, 'Viewer', 'up');
  await press(page, 'ok');
  await expectFocused(page, 'sign out');
  await press(page, 'ok');
  await expect.poll(() => copyOf(page, ACCOUNT.sub)).toBeNull();
});

/** Another screen, and settings opened from it, in the app as it runs. */
const goTo = (page: Page, path: string) =>
  page.evaluate((to) => {
    history.pushState({ depth: 1 }, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);

test('settings read the account’s values as they open', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { countdown_seconds: 9 } });
  await serve(context, page, baseURL!, s.answers);
  await page.goto('/');
  await expect.poll(() => copyOf(page, ACCOUNT.sub)).toContain('"countdown_seconds":9');
  s.kept[ACCOUNT.accessToken] = { countdown_seconds: 12 };
  await goTo(page, '/settings');
  await expect(countdown(page, '12 s')).toBeVisible();
});

test('the values are read again as the network returns', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { countdown_seconds: 9 } });
  const net = await launch(context, page, baseURL!, { answers: s.answers, path: '/settings' }, false, { stopped: false });
  await expect(countdown(page, '9 s')).toBeVisible();
  await net.set(true);
  s.kept[ACCOUNT.accessToken] = { countdown_seconds: 12 };
  await net.set(false);
  await expect(countdown(page, '12 s')).toBeVisible();
});

test('a change the server did not take is tried again while the app stays open', async ({ context, page, baseURL }) => {
  const s = keeping();
  s.state.patch = 500;
  await page.clock.install();
  await serve(context, page, baseURL!, s.answers);
  await openSettings(page);
  await expect.poll(() => s.asked.length).toBeGreaterThan(0);
  await press(page, 'ok');
  await expect.poll(() => s.patches().length).toBe(1);
  s.state.patch = undefined;
  await page.clock.runFor(31_000);
  await expect.poll(() => s.patches().length).toBe(2);
  await expect.poll(() => s.kept[ACCOUNT.accessToken]?.auto_skip_intro).toBe(false);
});

test('a server set back: the press stays, on the TV’s own settings', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { countdown_seconds: 9 } });
  await serve(context, page, baseURL!, s.answers);
  await openSettings(page);
  await expect(countdown(page, '9 s')).toBeVisible();
  s.state.flag = false;
  s.state.patch = 404;
  await press(page, 'ok');
  // The TV's countdown shows: the app has heard that the server keeps none.
  await expect(countdown(page, '3 s')).toBeVisible();
  await expect(toggle(page, 'Auto-skip intros')).toHaveAttribute('aria-checked', 'false');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('chino.settings')!).autoSkipIntro)).toBe(false);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('a deleted account is told apart from one signed out: its claim on the TV’s earlier choice ends', async ({ context, page, baseURL }) => {
  const s = keeping();
  s.state.flag = false;
  await serve(context, page, baseURL!, { ...s.answers, '/api/v1/me': { status: 200, body: {} } }, [BEN]);
  await page.addInitScript(() => {
    if (sessionStorage.getItem('test:claim')) return;
    sessionStorage.setItem('test:claim', '1');
    localStorage.setItem('chino.playbackSettings.before', JSON.stringify({ open: ['viewer', 'ben'], done: [], settled: {} }));
  });
  await page.goto('/settings/delete-account');
  await expectFocused(page, 'Cancel');
  await press(page, 'right');
  await expectFocused(page, 'Delete Account');
  await press(page, 'ok');
  await expect
    .poll(() => page.evaluate(() => (JSON.parse(localStorage.getItem('chino.playbackSettings.before')!) as { done: string[] }).done))
    .toEqual([ACCOUNT.sub]);
});

/* ── what a title plays by ── */

const film = SCREENS.find((s) => s.name === 'a film')!;
const ITEM = '/api/v1/items/demo-sintel';

/** A film in English and German, German the language it was made in; the
 *  server refuses the stream tokens in `refused`. */
function playable(s: ReturnType<typeof keeping>, refused = new Set<string>()): Answers {
  let minted = 0;
  return {
    ...film.answers,
    ...s.answers,
    '/api/v1/me/stream-token': () => ({ body: { stream_token: `stream-${++minted}` } }),
    [`${ITEM}/progress`]: { body: { position_sec: 0 } },
    [`${ITEM}/subtitles`]: {
      body: {
        subtitles: [
          { id: 'sub-en', lang: 'en', label: 'English', format: 'webvtt' },
          { id: 'sub-de', lang: 'de', label: 'Deutsch', format: 'webvtt' },
        ],
      },
    },
    [`${ITEM}/play/info`]: {
      body: {
        duration_ms: 888000,
        mode: 'packaged',
        audio_tracks: [
          { language: 'eng', default: true, group: 'a', channels: 2 },
          { language: 'deu', original: true, group: 'a', channels: 2 },
        ],
        subtitle_tracks: [],
      },
    },
    [`${ITEM}/play/master.m3u8`]: (route) =>
      refused.has(new URL(route.request().url()).searchParams.get('stream') ?? '')
        ? { status: 401 }
        : { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' },
    '/api/v1/play/subs/sub-en.vtt': { raw: Buffer.from('WEBVTT\n'), contentType: 'text/vtt' },
    '/api/v1/play/subs/sub-de.vtt': { raw: Buffer.from('WEBVTT\n'), contentType: 'text/vtt' },
  };
}

/** The audio tracks AVPlay was told to play, and the subtitle files asked. */
const audioPicked = async (page: Page) => (await avplayLog(page)).selected.filter(([type]) => type === 'AUDIO').map(([, i]) => i);
const opened = (page: Page, n: number) => expect.poll(async () => (await avplayLog(page)).opened.length).toBe(n);
const ready = (page: Page) =>
  page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(1000);
  });

/** The stream fails on a pass the server refuses: the player starts anew, and
 *  picks its audio again. */
async function restart(page: Page, refused: Set<string>): Promise<void> {
  const before = (await audioPicked(page)).length;
  refused.add(new URL((await avplayLog(page)).opened[0]).searchParams.get('stream')!);
  await page.evaluate(() => window.__avplay!.fail());
  await opened(page, 2);
  await ready(page);
  await expect.poll(async () => (await audioPicked(page)).length).toBeGreaterThan(before);
}

async function play(page: Page): Promise<void> {
  await installAvplay(page);
  await page.goto('/');
  // The account's values are there before a title is started.
  await page.waitForFunction(() => localStorage.getItem('chino.playbackSettings.account.viewer')?.includes('"known":{"'));
  await page.evaluate(() => {
    history.pushState({ depth: 1 }, '', '/player/demo-sintel');
    dispatchEvent(new PopStateEvent('popstate'));
  });
  await opened(page, 1);
  await ready(page);
}

test('Original plays the track the play info marks, and the subtitles go by it', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { subtitle_language: 'en' } });
  const seen = await serve(context, page, baseURL!, playable(s));
  await play(page);
  await expect.poll(() => audioPicked(page)).toContain(2);
  // German audio, English subtitles: they come on.
  await expect.poll(() => seen.map((r) => r.path).filter((p) => p.includes('/play/subs/')).map((p) => p.split('?')[0])).toEqual(['/api/v1/play/subs/sub-en.vtt']);
});

test('a playing title keeps its audio and subtitles when another answer comes, through a restart too', async ({ context, page, baseURL }) => {
  const s = keeping({ [ACCOUNT.accessToken]: { audio_language: 'de', subtitle_language: 'off' } });
  const refused = new Set<string>();
  const seen = await serve(context, page, baseURL!, playable(s, refused));
  await play(page);
  await expect.poll(() => audioPicked(page)).toContain(2);
  s.kept[ACCOUNT.accessToken] = { audio_language: 'en', subtitle_language: 'en' };
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect.poll(() => copyOf(page, ACCOUNT.sub)).toContain('"subtitle_language":"en"');
  await restart(page, refused);
  expect(new Set(await audioPicked(page))).toEqual(new Set([2]));
  expect(seen.map((r) => r.path).filter((p) => p.includes('/play/subs/'))).toEqual([]);
});

test('a restart whose play info fails keeps the audio that played', async ({ context, page, baseURL }) => {
  const s = keeping();
  const refused = new Set<string>();
  const answers = playable(s, refused);
  const info = answers[`${ITEM}/play/info`] as Answer;
  let fails = false;
  answers[`${ITEM}/play/info`] = () => (fails ? { status: 500 } : info);
  await serve(context, page, baseURL!, answers);
  await play(page);
  await expect.poll(() => audioPicked(page)).toContain(2);
  fails = true;
  await restart(page, refused);
  expect(new Set(await audioPicked(page))).toEqual(new Set([2]));
});
