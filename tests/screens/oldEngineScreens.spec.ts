// Every screen of the app as the engine of a 2018 TV lays it out (#10):
// without flex `gap`, `aspect-ratio`, a grid, and the rules that name a
// selector it doesn't know, each element stands where it stood, as big, in
// the same colours - so no spacing, no height and no outline on any screen
// depends on them (tests/fixtures/oldEngine.ts). The engine itself runs the
// app in tests/old-engine.
import { expect, test } from '@playwright/test';
import { asChromium56InPlace, drawn } from '../fixtures/oldEngine';
import { open, SCREENS, settled, type Screen } from '../fixtures/screens';

// What a player shows where it may not play (17.C16), before it has one: the
// dialog at the limit, and a title that is not there, drawn as the stopped
// stream's screen is.
const film = SCREENS.find((s) => s.name === 'a film')!;
const refused = (name: string, status: number, body: unknown, words: string): Screen => ({
  name,
  answers: { ...film.answers, '/api/v1/play/sessions': { status, body } },
  path: '/player/demo-sintel',
  drawn: async (page) => {
    await expect(page.getByText(words, { exact: true })).toBeVisible();
  },
});
const PLAY_STATES: Screen[] = [
  refused(
    'playing elsewhere',
    409,
    {
      error: 'too_many_streams',
      maxStreams: 2,
      sessions: [
        { id: 'a', device: { name: 'The big television in the living room', kind: 'tv' }, title: 'Sintel', state: 'playing' },
        { id: 'b', device: { name: 'Phone', kind: 'phone' }, title: 'Sintel', state: 'paused' },
      ],
    },
    'playing elsewhere',
  ),
  refused('a title that is not there', 404, { error: 'title_not_found' }, "this title isn't in the library anymore"),
];

for (const screen of [...SCREENS, ...PLAY_STATES]) {
  test(`#10: ${screen.name} looks the same without what Chromium 56 doesn't know`, async ({ context, page, baseURL }) => {
    await open(context, page, baseURL!, screen);
    // No channel of Zap's plays here (no master), so it goes on from one to the
    // next until it gives up: the one it stays on is the one to compare.
    if (screen.name === 'zap') {
      await expect(page.getByRole('heading', { name: 'Film 4' })).toBeVisible();
      await settled(page);
    }
    // A font can arrive after the screen shows (the sign-in code is set in the
    // mono one): measure once it is there, both times.
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const before = await drawn(page);
    expect(await asChromium56InPlace(page), 'the stylesheets were read').toBeGreaterThan(0);
    await settled(page);
    expect(await drawn(page)).toEqual(before);
  });
}
