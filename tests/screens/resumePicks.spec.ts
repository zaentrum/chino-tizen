// Resume plays the audio and subtitles picked (11.C56): the player applies the
// pick the server keeps with the resume point over the settings, and saves the
// viewer's own with the position. The TV's player is the stand-in with two
// audio tracks, English and German (tests/fixtures/avplay.ts): track 2 is the
// German one.
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';
import type { Answers } from '../fixtures/fakeServer';
import { avplayLog, installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import { back, expectFocused, focused, openInApp, press } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film');
const ITEM = '/api/v1/items/demo-sintel';
const LINES: Record<string, string> = { en: 'The ferry leaves at seven.', 'en-sdh': '[horn] The ferry leaves.' };

interface Saved {
  position_sec: number;
  tracks?: unknown;
}

/** The player on the title, playing from `saved`; what it posts is in the
 *  list returned. */
async function playing(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  tracks: unknown,
  query = '',
  more: (posts: Saved[]) => Answers = () => ({}),
) {
  const posts: Saved[] = [];
  const answers: Answers = {
    ...film?.answers,
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    [`${ITEM}/progress`]: (route) => {
      if (route.request().method() !== 'POST') return { body: { position_sec: 120, ...(tracks ? { tracks } : {}) } };
      posts.push(route.request().postDataJSON() as Saved);
      return { status: 204 };
    },
    [`${ITEM}/subtitles`]: {
      body: {
        subtitles: [
          { id: 'en', lang: 'eng', label: '', format: 'webvtt' },
          { id: 'en-sdh', lang: 'eng', label: 'English (SDH)', format: 'webvtt' },
        ],
      },
    },
    [`${ITEM}/play/info`]: { body: { duration_ms: 888000, mode: 'packaged', audio_tracks: [], subtitle_tracks: [] } },
    [`${ITEM}/play/master.m3u8`]: { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' },
  };
  for (const id of Object.keys(LINES)) {
    answers[`/api/v1/play/subs/${id}.vtt`] = { raw: Buffer.from(`WEBVTT\n\n00:00:00.000 --> 00:14:00.000\n${LINES[id]}\n`), contentType: 'text/vtt' };
  }
  Object.assign(answers, more(posts));
  await installAvplay(page);
  // Home first, so that BACK has a screen to go back to and the app stays.
  await launch(context, page, baseURL, { answers, path: '/' }, false);
  await openInApp(page, `/player/demo-sintel${query}`);
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(1);
  await page.evaluate((ms) => {
    window.__avplay!.ready();
    window.__avplay!.time(ms);
  }, query.includes('startover') ? 5000 : query ? 301_000 : 121_000);
  await expectFocused(page, 'Pause');
  return posts;
}

async function pick(page: Page, button: string, row: RegExp): Promise<void> {
  for (let i = 0; i < 12 && (await focused(page)) !== button; i++) await press(page, i < 6 ? 'left' : 'right');
  await expectFocused(page, button);
  await press(page, 'ok');
  for (let i = 0; i < 6 && !row.test(await focused(page)); i++) await press(page, 'down');
  await expectFocused(page, row);
  await press(page, 'ok');
}

/** Leaves the player, and gives the last position saved. */
async function left(page: Page, posts: Saved[]): Promise<Saved> {
  const before = posts.length;
  await back(page);
  await expect.poll(() => posts.length).toBeGreaterThan(before);
  return posts[posts.length - 1];
}

const audioSelected = async (page: Page) => (await avplayLog(page)).selected.filter(([type]) => type === 'AUDIO');
const line = (page: Page, id: string) => page.getByText(LINES[id], { exact: true });

const STORED = {
  audio: { language: 'de', commentary: false, described: false },
  subtitle: { language: 'en', sdh: true, forced: false, commentary: false },
};

for (const [how, query] of [['resumed', ''], ['started over', '?startover=1']]) {
  test(`11.C56: a title ${how} plays the stored audio and subtitle, and saves them again`, async ({ context, page, baseURL }) => {
    const posts = await playing(context, page, baseURL!, STORED, query);
    await expect.poll(() => audioSelected(page)).toEqual([['AUDIO', 2]]);
    await expect(line(page, 'en-sdh')).toBeVisible();
    expect((await left(page, posts)).tracks).toEqual(STORED);
  });
}

test('11.C56: a pick is saved at once, while paused too, and only what was picked', async ({ context, page, baseURL }) => {
  const posts = await playing(context, page, baseURL!, undefined);
  await press(page, 'ok');
  await expectFocused(page, 'Play');
  const before = posts.length;
  await pick(page, 'Audio track', /^German/);
  await expect.poll(() => posts.length).toBe(before + 1);
  expect(posts[before].tracks).toEqual({ audio: STORED.audio });
  await pick(page, 'Subtitles', /SDH/);
  await expect.poll(() => posts.length).toBe(before + 2);
  expect(posts[before + 1].tracks).toEqual(STORED);
  await pick(page, 'Subtitles', /^Off/);
  await expect.poll(() => posts.length).toBe(before + 3);
  expect(posts[before + 2].tracks).toEqual({ audio: STORED.audio, subtitle: { language: 'off' } });
});

test('11.C56: a stored "off" is restored and sent back', async ({ context, page, baseURL }) => {
  const posts = await playing(context, page, baseURL!, { subtitle: { language: 'off' } });
  expect((await left(page, posts)).tracks).toEqual({ subtitle: { language: 'off' } });
});

test('11.C56: a stored pick the title has no track for leaves the settings, and is sent back as stored', async ({ context, page, baseURL }) => {
  const elsewhere = {
    audio: { language: 'fr', commentary: false, described: false },
    subtitle: { language: 'fr', sdh: false, forced: false, commentary: false },
  };
  const posts = await playing(context, page, baseURL!, elsewhere, '?startover=1');
  const saved = await left(page, posts);
  expect(await audioSelected(page)).toEqual([]);
  expect(saved.position_sec).toBeGreaterThan(0);
  expect(saved.tracks).toEqual(elsewhere);
});

test('11.C56: a Zap expand is no resume: the settings, and only what the viewer picks is sent', async ({ context, page, baseURL }) => {
  const posts = await playing(context, page, baseURL!, STORED, '?resume=300');
  await pick(page, 'Subtitles', /^Off/);
  await expect.poll(() => posts.length).toBeGreaterThan(0);
  expect(await audioSelected(page)).toEqual([]);
  expect((await left(page, posts)).tracks).toEqual({ subtitle: { language: 'off' } });
});

test('11.C56: a server without tracks: the settings, and none sent', async ({ context, page, baseURL }) => {
  const posts = await playing(context, page, baseURL!, undefined);
  expect(await left(page, posts)).not.toHaveProperty('tracks');
  expect(await audioSelected(page)).toEqual([]);
});

/** A route that answers 500 the first time, then as `then` says. */
function failsOnce(then: Answers[string]) {
  let failed = false;
  return (route: Route) => {
    if (route.request().method() === 'GET' && !failed) {
      failed = true;
      return { status: 500 };
    }
    return typeof then === 'function' ? then(route) : then;
  };
}

/** The stream fails and its master refuses the pass, once: the play starts
 *  again where it stood. */
function refusedOnce() {
  let refuse = false;
  const master = () => {
    if (refuse) {
      refuse = false;
      return { status: 401 };
    }
    return { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' };
  };
  return {
    master,
    async restart(page: Page) {
      const opened = (await avplayLog(page)).opened.length;
      refuse = true;
      await page.evaluate(() => window.__avplay!.fail());
      await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(opened + 1);
      await page.evaluate(() => {
        window.__avplay!.ready();
        window.__avplay!.time(125_000);
      });
    },
  };
}

test('11.C56: a progress that could not be read: the settings, and nothing written', async ({ context, page, baseURL }) => {
  const posts = await playing(context, page, baseURL!, STORED, '?resume=0', () => ({
    [`${ITEM}/progress`]: { status: 500 },
  }));
  await pick(page, 'Subtitles', /^Off/);
  expect(await audioSelected(page)).toEqual([]);
  await back(page);
  await expect(page).not.toHaveURL(/\/player\//);
  expect(posts).toEqual([]);
});

test('11.C56: a pick made before the stored one could be read wins over it, across a new start', async ({ context, page, baseURL }) => {
  const stream = refusedOnce();
  const posts = await playing(context, page, baseURL!, undefined, '?startover=1', (saves) => ({
    [`${ITEM}/progress`]: failsOnce((route) => {
      if (route.request().method() !== 'POST') return { body: { position_sec: 120, tracks: STORED } };
      saves.push(route.request().postDataJSON() as Saved);
      return { status: 204 };
    }),
    [`${ITEM}/play/master.m3u8`]: stream.master,
  }));
  await pick(page, 'Subtitles', /^Off/);
  await stream.restart(page);
  // The stored audio, not picked in this play, is applied; the subtitle is not.
  await expect.poll(() => audioSelected(page)).toEqual([['AUDIO', 2]]);
  await expect(line(page, 'en-sdh')).toHaveCount(0);
  expect((await left(page, posts)).tracks).toEqual({ audio: STORED.audio, subtitle: { language: 'off' } });
});

test('11.C56: a stored subtitle is still applied after a start that could not list the subtitles', async ({ context, page, baseURL }) => {
  const stream = refusedOnce();
  const posts = await playing(context, page, baseURL!, STORED, '', () => ({
    [`${ITEM}/subtitles`]: failsOnce({ body: { subtitles: [{ id: 'en-sdh', lang: 'eng', label: 'English (SDH)', format: 'webvtt' }] } }),
    [`${ITEM}/play/master.m3u8`]: stream.master,
  }));
  await expect(line(page, 'en-sdh')).toHaveCount(0);
  await stream.restart(page);
  await expect(line(page, 'en-sdh')).toBeVisible();
  expect((await left(page, posts)).tracks).toEqual(STORED);
});

test('11.C56: the next episode starts from the settings, not from the picks of the one before', async ({ context, page, baseURL }) => {
  const NEXT = '/api/v1/items/demo-next';
  const episode = (id: string) => ({ id, type: 'episode', title: id, parent_id: 'show-1', duration_ms: 888000 });
  const posts = await playing(context, page, baseURL!, STORED, '', (saves) => ({
    [ITEM]: { body: episode('demo-sintel') },
    '/api/v1/series/show-1/next-episode': { body: { next: episode('demo-next') } },
    [NEXT]: { body: episode('demo-next') },
    [`${NEXT}/progress`]: (route) => {
      if (route.request().method() !== 'POST') return { body: { position_sec: 120 } };
      saves.push(route.request().postDataJSON() as Saved);
      return { status: 204 };
    },
    [`${NEXT}/subtitles`]: { body: { subtitles: [] } },
    [`${NEXT}/play/info`]: { body: { duration_ms: 888000, mode: 'packaged', audio_tracks: [], subtitle_tracks: [] } },
    [`${NEXT}/play/master.m3u8`]: { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' },
  }));
  await expect.poll(() => audioSelected(page)).toEqual([['AUDIO', 2]]);
  await page.evaluate(() => window.__avplay!.end());
  await expect.poll(async () => (await avplayLog(page)).opened.length).toBe(2);
  await page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(121_000);
  });
  await expectFocused(page, 'Pause');
  const saved = await left(page, posts);
  expect(saved).not.toHaveProperty('tracks');
  expect(await audioSelected(page)).toEqual([['AUDIO', 2]]);
});
