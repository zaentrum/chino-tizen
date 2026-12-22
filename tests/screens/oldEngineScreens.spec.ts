// Every screen of the app as the engine of a 2018 TV lays it out (#10):
// without flex `gap`, `aspect-ratio`, a grid, and the rules that name a
// selector it doesn't know, each element stands where it stood, as big, in
// the same colours - so no spacing, no height and no outline on any screen
// depends on them (tests/fixtures/oldEngine.ts). The engine itself runs the
// app in tests/old-engine.
import { expect, test } from '@playwright/test';
import { asChromium56InPlace, drawn } from '../fixtures/oldEngine';
import { open, SCREENS, settled } from '../fixtures/screens';

for (const screen of SCREENS) {
  test(`#10: ${screen.name} looks the same without what Chromium 56 doesn't know`, async ({ context, page, baseURL }) => {
    await open(context, page, baseURL!, screen);
    // No channel of Zap's plays here (no master), so it goes on from one to the
    // next until it gives up: the one it stays on is the one to compare.
    if (screen.name === 'zap') {
      await expect(page.getByRole('heading', { name: 'Film 4' })).toBeVisible();
      await settled(page);
    }
    const before = await drawn(page);
    expect(await asChromium56InPlace(page), 'the stylesheets were read').toBeGreaterThan(0);
    await settled(page);
    expect(await drawn(page)).toEqual(before);
  });
}
