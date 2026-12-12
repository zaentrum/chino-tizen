// The app's typefaces are its own (T.C5, "What the apps call"): Inter and
// JetBrains Mono come with the bundle, and the app asks no host but its own
// and the server it is connected to for anything - not a font service, not a
// picture elsewhere.
import { expect, test, type Page } from '@playwright/test';
import { serve } from '../fixtures/fakeServer';
import { films, found, title } from '../fixtures/library';
import { expectFocused } from '../fixtures/remote';

const SINTEL = { id: 'demo-sintel', type: 'movie', title: 'Sintel', year: 2010, description: 'A lonely woman looks for a dragon.' };

test("the app asks no host but its own and its server, on any of its screens", async ({ context, page, baseURL }) => {
  const origin = new URL(baseURL!).origin;
  const left: string[] = [];
  context.on('request', (r) => {
    const url = r.url();
    if (!url.startsWith('data:') && !url.startsWith('blob:') && new URL(url).origin !== origin) left.push(url);
  });
  await serve(context, page, baseURL!, { ...title(SINTEL, { similar: films(3) }), '/api/v1/search': found(films(3)) });
  for (const path of ['/', '/search?q=el', '/detail/demo-sintel', '/browse/movie', '/watchlist', '/notices', '/settings']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
  }
  expect(left).toEqual([]);
});

/** The faces the browser draws `selector`'s text in, as it reports them. */
async function drawnIn(page: Page, selector: string): Promise<{ familyName: string; isCustomFont: boolean }[]> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument', { depth: -1 });
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
  const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
  await cdp.detach();
  return fonts.map((f: { familyName: string; isCustomFont: boolean }) => ({ familyName: f.familyName, isCustomFont: f.isCustomFont }));
}

test('headings are drawn in JetBrains Mono and text in Inter, loaded from the bundle at every weight the app uses', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, title(SINTEL, { similar: films(3) }));
  await page.goto('/detail/demo-sintel');
  await expectFocused(page, 'Play');
  await page.evaluate(() => document.fonts.ready);

  // Each face the stylesheet declares loads, from the app's own origin.
  const faces = await page.evaluate(async () => {
    const want: [string, number][] = [
      ['Inter', 400],
      ['Inter', 500],
      ['Inter', 600],
      ['Inter', 700],
      ['JetBrains Mono', 400],
      ['JetBrains Mono', 500],
      ['JetBrains Mono', 700],
      ['JetBrains Mono', 800],
    ];
    const out: string[] = [];
    for (const [family, weight] of want) {
      const loaded = await document.fonts.load(`${weight} 20px "${family}"`);
      const face = loaded.find((f) => f.family.replace(/"/g, '') === family && f.weight === String(weight));
      out.push(`${family} ${weight}: ${face ? face.status : 'none'} ${document.fonts.check(`${weight} 20px "${family}"`)}`);
    }
    return out;
  });
  expect(faces).toEqual([
    'Inter 400: loaded true',
    'Inter 500: loaded true',
    'Inter 600: loaded true',
    'Inter 700: loaded true',
    'JetBrains Mono 400: loaded true',
    'JetBrains Mono 500: loaded true',
    'JetBrains Mono 700: loaded true',
    'JetBrains Mono 800: loaded true',
  ]);

  // And the text on the screen is drawn in them, not in a face of the
  // system's that bears the name.
  expect(await drawnIn(page, 'h1')).toEqual([{ familyName: 'JetBrains Mono', isCustomFont: true }]);
  const text = page.getByText('A lonely woman looks for a dragon.');
  await expect(text).toBeVisible();
  await text.evaluate((el) => el.setAttribute('data-text-under-test', ''));
  expect(await drawnIn(page, '[data-text-under-test]')).toEqual([{ familyName: 'Inter', isCustomFont: true }]);
});
