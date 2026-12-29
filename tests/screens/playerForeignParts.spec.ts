// The foreign-language parts - a forced subtitle, only the lines in another
// language than the audio's - stand in no list and are on whenever no listed
// subtitle is, "Off" included, in the language of the audio that plays
// (12.C4). The page is a TV with a stand-in for AVPlay that has two audio
// tracks, English and German (tests/fixtures/avplay.ts).
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { type Answers } from '../fixtures/fakeServer';
import { installAvplay } from '../fixtures/avplay';
import { launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';
import { expectFocused, focused, press } from '../fixtures/remote';

const film = SCREENS.find((s) => s.name === 'a film');
const ITEM = '/api/v1/items/demo-sintel';

const sidecar = (id: string, lang: string, forced = false) => ({ id, lang, forced, label: '', format: 'webvtt' });
const PARTS = [sidecar('en-parts', 'eng', true), sidecar('de-parts', 'ger', true)];
const DUBBED = [sidecar('en', 'eng'), ...PARTS];
const LINES: Record<string, string> = { en: 'The ferry leaves at seven.', 'en-parts': 'Closed until Friday', 'de-parts': 'Bis Freitag geschlossen' };

function answers(subtitles: ReturnType<typeof sidecar>[]): Answers {
  const lines: Answers = {};
  for (const id of Object.keys(LINES)) {
    lines[`/api/v1/play/subs/${id}.vtt`] = { raw: Buffer.from(`WEBVTT\n\n00:00:00.000 --> 00:14:00.000\n${LINES[id]}\n`), contentType: 'text/vtt' };
  }
  return {
    ...film?.answers,
    ...lines,
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    [`${ITEM}/subtitles`]: { body: { subtitles } },
    [`${ITEM}/play/info`]: { body: { duration_ms: 888000, mode: 'packaged', audio_tracks: [], subtitle_tracks: [] } },
    [`${ITEM}/play/master.m3u8`]: { raw: Buffer.from('#EXTM3U\n'), contentType: 'application/vnd.apple.mpegurl' },
  };
}

/** The player on the title, playing, with `audio` audio tracks. */
async function playing(context: BrowserContext, page: Page, baseURL: string, subtitles: ReturnType<typeof sidecar>[], audio = 2) {
  await installAvplay(page);
  if (audio === 1) {
    await page.addInitScript(() => {
      const avplay = (window as unknown as { webapis: { avplay: { getTotalTrackInfo(): unknown[] } } }).webapis.avplay;
      const all = avplay.getTotalTrackInfo();
      avplay.getTotalTrackInfo = () => all.slice(0, 2);
    });
  }
  await launch(context, page, baseURL, { answers: answers(subtitles), path: '/player/demo-sintel' }, false);
  await expect.poll(() => page.evaluate(() => window.__avplay!.log.opened.length)).toBe(1);
  await page.evaluate(() => {
    window.__avplay!.ready();
    window.__avplay!.time(5000);
  });
  await expectFocused(page, 'Pause');
}

async function open(page: Page, button: string): Promise<void> {
  // To the row's one end, then along it.
  for (let i = 0; i < 12 && (await focused(page)) !== button; i++) await press(page, i < 6 ? 'left' : 'right');
  await expectFocused(page, button);
  await press(page, 'ok');
}

async function pick(page: Page, button: string, row: RegExp): Promise<void> {
  await open(page, button);
  for (let i = 0; i < 6 && !row.test(await focused(page)); i++) await press(page, 'down');
  await expectFocused(page, row);
  await press(page, 'ok');
}

/** The open menu's rows, the marked one with a star. */
const rows = (page: Page) =>
  page.locator('.max-h-96 > div').evaluateAll((all) => all.map((el) => `${el.textContent?.trim()}${el.querySelector('svg') ? ' *' : ''}`));

const line = (page: Page, id: string) => page.getByText(LINES[id], { exact: true });

test('the parts are on as the title starts, "Off" marked and no row of theirs; a listed subtitle replaces them and "Off" brings them back', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!, DUBBED);
  await expect(line(page, 'en-parts')).toBeVisible();
  // The accent says a listed subtitle is on, never the parts. (With the
  // focus the button is white, so it is looked at without.)
  const button = page.locator('[aria-label="Subtitles"]');
  await expect(button).not.toHaveClass(/text-accent/);
  await open(page, 'Subtitles');
  await expect.poll(() => rows(page)).toEqual(['Off *', 'English']);
  await press(page, 'down', 'ok');
  await expect(line(page, 'en')).toBeVisible();
  await expect(line(page, 'en-parts')).toHaveCount(0);
  await expectFocused(page, 'Subtitles');
  await press(page, 'left');
  await expect(button).toHaveClass(/text-accent/);
  await open(page, 'Subtitles');
  await expect.poll(() => rows(page)).toEqual(['Off', 'English *']);
  await press(page, 'ok');
  await expect(line(page, 'en-parts')).toBeVisible();
  await expect(line(page, 'en')).toHaveCount(0);
});

test('the parts follow the audio, after the viewer\'s "Off" too', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!, DUBBED);
  await open(page, 'Subtitles');
  await press(page, 'ok');
  await pick(page, 'Audio track', /^German/);
  await expect(line(page, 'de-parts')).toBeVisible();
  await expect(line(page, 'en-parts')).toHaveCount(0);
});

test('only parts and two audio tracks: the menu holds "Off" alone', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!, PARTS);
  await expect(line(page, 'en-parts')).toBeVisible();
  await open(page, 'Subtitles');
  await expect.poll(() => rows(page)).toEqual(['Off *']);
});

test('only parts and one audio track: no subtitles button, the parts on', async ({ context, page, baseURL }) => {
  await playing(context, page, baseURL!, PARTS, 1);
  await expect(line(page, 'en-parts')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Subtitles' })).toHaveCount(0);
  await expect(page.locator('[aria-label="Subtitles"]')).toHaveCount(0);
});

test("a title's screen names no subtitle language it has the parts alone in", async ({ context, page, baseURL }) => {
  const item = { id: 'demo-sintel', type: 'movie', title: 'Sintel', duration_ms: 888000, subtitles: DUBBED };
  await launch(context, page, baseURL!, { answers: { ...film?.answers, [ITEM]: { body: item } }, path: '/detail/demo-sintel' }, false);
  await expect(page.getByText('English', { exact: true })).toBeVisible();
  await expect(page.getByText('German')).toHaveCount(0);
});
