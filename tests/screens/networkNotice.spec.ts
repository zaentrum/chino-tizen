// The network lost and back: a notice over the open screen, and the screen
// loading again once. The page's network is what a browser reports and the
// fake server answers nothing while it is lost (tests/fixtures/network.ts).
import { expect, test } from '@playwright/test';
import { asked, launch } from '../fixtures/network';
import { SCREENS, settled, type Screen } from '../fixtures/screens';
import { focused, press } from '../fixtures/remote';

const screenNamed = (name: string): Screen => {
  const found = SCREENS.find((s) => s.name === name);
  if (!found) throw new Error(`no screen called ${name}`);
  return found;
};

for (const [name, reloads] of [
  ['home', '/api/v1/me/continue-watching'],
  ['a film', '/api/v1/items/demo-sintel'],
] as const) {
  test(`${name}: opened with the network lost, the notice shows; when it is back the notice goes and the screen loads again once`, async ({ context, page, baseURL }) => {
    const screen = screenNamed(name);
    const net = await launch(context, page, baseURL!, screen, true);
    const notice = page.locator('[data-network-notice]');
    await expect(notice).toBeVisible();
    await expect(notice.getByText('network', { exact: true })).toBeVisible();
    await expect(notice.getByText('not connected', { exact: true })).toBeVisible();
    // Nothing of the screen came: its requests failed.
    expect(asked(net.seen, reloads)).toBe(0);

    await net.set(false);
    await expect(notice).toHaveCount(0);
    await screen.drawn(page);
    await settled(page);
    // Once: one reload for the one return.
    await page.waitForTimeout(500);
    expect(asked(net.seen, reloads)).toBe(1);
  });
}

test('home: the notice takes the focus from nothing and stops no key', async ({ context, page, baseURL }) => {
  const net = await launch(context, page, baseURL!, screenNamed('home'), true);
  const notice = page.locator('[data-network-notice]');
  await expect(notice).toBeVisible();
  await press(page, 'right');
  await expect.poll(() => focused(page)).not.toBe('');
  const at = await focused(page);
  await expect(notice.locator('[data-focused]')).toHaveCount(0);
  await press(page, 'down');
  await expect.poll(() => focused(page)).not.toBe(at);
  await expect(notice).toBeVisible();
  await net.set(false);
  await expect(notice).toHaveCount(0);
});

test('a film: the network lost while it shows, the notice comes, the focus stays and the arrow keys move it; the film is not loaded again', async ({ context, page, baseURL }) => {
  const screen = screenNamed('a film');
  const net = await launch(context, page, baseURL!, screen, false);
  await screen.drawn(page);
  await settled(page);
  expect(asked(net.seen, '/api/v1/items/demo-sintel')).toBe(1);
  const notice = page.locator('[data-network-notice]');

  await net.set(true);
  await expect(notice).toBeVisible();
  await expect(notice.locator('[data-focused]')).toHaveCount(0);
  expect(await focused(page)).toBe('Play');
  await press(page, 'right');
  await expect.poll(() => focused(page)).not.toBe('Play');

  await net.set(false);
  await expect(notice).toHaveCount(0);
  await page.waitForTimeout(500);
  // It was there: nothing to load again.
  expect(asked(net.seen, '/api/v1/items/demo-sintel')).toBe(1);
});

test('the sign-in code: the notice shows over it, the focus stays, and it goes when the network is back', async ({ context, page, baseURL }) => {
  const screen = screenNamed('the sign-in code');
  const net = await launch(context, page, baseURL!, screen, false);
  await screen.drawn(page);
  const at = await focused(page);
  await net.set(true);
  const notice = page.locator('[data-network-notice]');
  await expect(notice).toBeVisible();
  await expect(notice.locator('[data-focused]')).toHaveCount(0);
  expect(await focused(page)).toBe(at);
  await net.set(false);
  await expect(notice).toHaveCount(0);
  expect(await focused(page)).toBe(at);
});

test('adding a server, the other screen before sign-in: the notice shows over it and goes when the network is back', async ({ context, page, baseURL }) => {
  const screen = screenNamed('adding a server');
  const net = await launch(context, page, baseURL!, screen, true);
  const notice = page.locator('[data-network-notice]');
  await expect(notice).toBeVisible();
  await expect(page.getByRole('heading', { name: 'connect to a server' })).toBeVisible();
  await net.set(false);
  await expect(notice).toHaveCount(0);
});
