// The player with the network lost: its failure screen says the fact, with
// Try again, and the play starts again once when the network is back. The
// page's network is what a browser reports and the fake server answers
// nothing while it is lost (tests/fixtures/network.ts).
import { expect, test } from '@playwright/test';
import { asked, launch } from '../fixtures/network';
import { SCREENS } from '../fixtures/screens';

const film = SCREENS.find((s) => s.name === 'a film');
const PLAY = {
  ...film?.answers,
  '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
};
const ITEM = '/api/v1/items/demo-sintel';
const MASTER = '/api/v1/items/demo-sintel/play/master.m3u8';

test('a play that fails with the network lost says network → not connected, with Try again; when it is back the play starts again once', async ({ context, page, baseURL }) => {
  const net = await launch(context, page, baseURL!, { answers: PLAY, path: '/player/demo-sintel' }, true, { stopped: false });
  await expect(page.getByText('not connected')).toHaveCount(1);
  await expect(page.getByText('network', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Try again')).toBeVisible();
  await expect(page.getByText('Playback failed')).toHaveCount(0);
  // The failure screen says it: the notice over it does not say it again.
  await expect(page.locator('[data-network-notice]')).toHaveCount(0);
  expect(asked(net.seen, ITEM)).toBe(0);

  await net.set(false);
  await expect(page.getByText('not connected')).toHaveCount(0);
  await expect.poll(() => asked(net.seen, ITEM)).toBe(1);
  await page.waitForTimeout(1000);
  expect(asked(net.seen, ITEM)).toBe(1);
});

test('a play that stalls when the network is lost says network → not connected, and starts again when it is back', async ({ context, page, baseURL }) => {
  // The stream's master playlist never answers.
  const answers = { ...PLAY, [MASTER]: () => new Promise<never>(() => undefined) };
  const net = await launch(context, page, baseURL!, { answers, path: '/player/demo-sintel' }, false, { stopped: false });
  await expect.poll(() => asked(net.seen, MASTER)).toBe(1);
  await expect(page.getByText('not connected')).toHaveCount(0);

  await net.set(true);
  // The notice at once; the failure screen once the play has stalled a while.
  await expect(page.locator('[data-network-notice]')).toBeVisible();
  await expect(page.getByText('Try again')).toBeVisible({ timeout: 12_000 });
  await expect(page.getByText('not connected')).toHaveCount(1);
  await expect(page.getByText('network', { exact: true })).toHaveCount(1);
  await expect(page.locator('[data-network-notice]')).toHaveCount(0);
  await expect(page.getByText('Playback failed')).toHaveCount(0);

  await net.set(false);
  await expect.poll(() => asked(net.seen, MASTER)).toBe(2);
  await page.waitForTimeout(1000);
  expect(asked(net.seen, MASTER)).toBe(2);
});
