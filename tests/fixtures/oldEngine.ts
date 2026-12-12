// The engine of an older TV, as far as a stylesheet goes: what it doesn't
// know, it leaves out. The app's stylesheets are handed to the page without
// the rules that name :focus-visible - a rule goes whole where one of its
// selectors isn't known - and without `gap` and `aspect-ratio`, which nothing
// in the addons' templates may need. Chromium still runs the page: this says
// nothing of an old engine's JavaScript.
import type { Page } from '@playwright/test';

/** The stylesheet `css` as an engine reads it that knows neither
 *  :focus-visible nor a gap in a flex box nor aspect-ratio. */
export function asOldEngine(css: string): string {
  return css
    .replace(/[^{}]*:focus-visible[^{}]*\{[^{}]*\}/g, '')
    .replace(/([{;])\s*(?:(?:row-|column-)?gap|aspect-ratio)\s*:[^;}]*;?/g, '$1')
    .replace(/([{;])\s*(?:(?:row-|column-)?gap|aspect-ratio)\s*:[^;}]*;?/g, '$1');
}

/** Hands `page` the app's stylesheets as an older engine reads them. Gives
 *  how many it handed out. */
export async function oldEngine(page: Page): Promise<() => number> {
  let sheets = 0;
  await page.route('**/*.css', async (route) => {
    const answer = await route.fetch();
    sheets++;
    await route.fulfill({ response: answer, body: asOldEngine(await answer.text()) });
  });
  return () => sheets;
}
