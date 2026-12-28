// The starring cards on a title's screen show each actor's photo, and the
// initials where the catalog has none (specification, chapter 6, section
// 6.3.5). The cast names the person, not whether they have a portrait:
// chino-api answers 404 for one who has none.
import { expect, test } from '@playwright/test';
import { serve, type Seen } from '../fixtures/fakeServer';
import { title } from '../fixtures/library';
import { expectFocused } from '../fixtures/remote';

// A made-up portrait, 2:3.
const PORTRAIT =
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="#2b4a5e"/>' +
  '<circle cx="100" cy="85" r="48" fill="#d9b99b"/><path d="M20 300c0-190 160-190 160 0z" fill="#8a5a44"/></svg>';

const FILM = {
  id: 'demo-film',
  type: 'movie',
  title: 'A Made-up Film',
  year: 2010,
  cast: [
    { person_id: 'with-photo', name: 'Ada Example', role: 'actor', character: 'The Pilot' },
    { person_id: 'without-photo', name: 'Ben Sample', role: 'actor', character: 'The Cook' },
    { name: 'Cora Placeholder', role: 'actor', character: 'The Guide' },
  ],
};

test("6.C13: a starring card shows the actor's photo, or the initials where the catalog has none", async ({ context, page, baseURL }) => {
  const seen: Seen[] = await serve(context, page, baseURL!, {
    ...title(FILM),
    '/api/v1/me/stream-token': { body: { stream_token: 'token-for-pictures' } },
    '/api/v1/people/with-photo/profile': { raw: Buffer.from(PORTRAIT), contentType: 'image/svg+xml' },
  });
  const missing = page.waitForResponse((r) => r.url().includes('/api/v1/people/without-photo/profile'));
  await page.goto(`/detail/${FILM.id}`);
  await expectFocused(page, 'Play');
  const card = (name: string) => page.locator('[data-focused]').filter({ hasText: name });

  const photo = card('Ada Example').getByRole('img', { name: 'Ada Example' });
  await expect.poll(() => photo.evaluate((img: HTMLImageElement) => img.naturalWidth).catch(() => 0)).toBeGreaterThan(0);

  // No portrait in the catalog: the initials, and no broken picture.
  expect((await missing).status()).toBe(404);
  await expect(card('Ben Sample').locator('img')).toHaveCount(0);
  await expect(card('Ben Sample').getByText('BS', { exact: true })).toBeVisible();

  // A credit that names no person has none to ask for.
  await expect(card('Cora Placeholder').locator('img')).toHaveCount(0);
  await expect(card('Cora Placeholder').getByText('CP', { exact: true })).toBeVisible();
  expect(seen.filter((r) => r.path.startsWith('/api/v1/people/')).map((r) => r.path).sort()).toEqual([
    '/api/v1/people/with-photo/profile?stream=token-for-pictures',
    '/api/v1/people/without-photo/profile?stream=token-for-pictures',
  ]);

  // The row as it is drawn: the photo cropped to the avatar, the initials.
  await expect(card('Ada Example').locator('..')).toHaveScreenshot('starring-cards.png');
});
