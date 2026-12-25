// The privacy policy inside the app: from settings (a section after
// Account, before Server) and from each screen shown before sign-in, with its
// whole text, scrolled by the remote. The policy lies over the screen it was
// opened from, which stays as it was: BACK comes back to it, and the focus to
// the control that opened it.
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { serve } from '../fixtures/fakeServer';
import { back, expectFocused, focused, inView, press, still, type RemoteKey } from '../fixtures/remote';

/** The app on a TV that is not signed in: with no server added, or with one
 *  whose sign-in gives a new code at every request. Gives how many codes
 *  were asked for. */
async function signedOut(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  withServer: boolean,
): Promise<{ codes: () => number }> {
  const origin = new URL(baseURL).origin;
  let codes = 0;
  await context.route((url) => url.origin !== origin, (route) => route.abort('blockedbyclient'));
  await page.route(`${origin}/api/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/issuer/device')) {
      codes++;
      await route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          device_code: `device-${codes}`,
          user_code: `CODE${codes}XYZ`,
          verification_uri: 'https://sign-in.example.org/device',
          expires_in: 600,
          interval: 60,
        }),
      });
      return;
    }
    if (path.endsWith('/issuer/token')) {
      await route.fulfill({ status: 400, contentType: 'application/json', body: '{"error":"authorization_pending"}' });
      return;
    }
    await route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not_found"}' });
  });
  await page.addInitScript(
    ({ apiBase, withServer: has }) => {
      if (sessionStorage.getItem('test:seeded')) return;
      sessionStorage.setItem('test:seeded', '1');
      localStorage.clear();
      if (!has) return;
      localStorage.setItem(
        'chino.serverConfig',
        JSON.stringify({
          apiBase,
          issuer: `${apiBase}/issuer`,
          clientId: 'chino',
          deviceAuthEndpoint: `${apiBase}/issuer/device`,
          tokenEndpoint: `${apiBase}/issuer/token`,
        }),
      );
    },
    { apiBase: `${origin}/api`, withServer },
  );
  return { codes: () => codes };
}

/** DOWN until the focus is on `name`; each press waits for the focus to move. */
async function downTo(page: Page, name: string | RegExp): Promise<void> {
  for (let i = 0; i < 30; i++) {
    const now = await focused(page);
    if (typeof name === 'string' ? now === name : name.test(now)) return;
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, name);
}

/** DOWN until the focus is on `name`, where two controls on the way may bear
 *  the same name (the focus moves with no change of name between them). */
async function walkTo(page: Page, name: RegExp): Promise<void> {
  for (let i = 0; i < 40 && !name.test(await focused(page)); i++) {
    await press(page, 'down');
    await still(page);
  }
  await expectFocused(page, name);
}

const policy = (page: Page) => page.getByRole('main', { name: 'Privacy' });

/** Where a line's bottom edge lies, and where the bottom edge of what
 *  scrolls it lies; null while the line's bottom is under that edge. */
function lastLineShows(line: Locator): Promise<{ lineBottom: number; scrollerBottom: number } | null> {
  return line.evaluate((el) => {
    let scroller: HTMLElement | null = el.parentElement;
    while (scroller && getComputedStyle(scroller).overflowY !== 'auto') scroller = scroller.parentElement;
    if (!scroller) return null;
    const lineBottom = el.getBoundingClientRect().bottom;
    const scrollerBottom = scroller.getBoundingClientRect().bottom;
    return lineBottom <= scrollerBottom ? { lineBottom, scrollerBottom } : null;
  });
}

/** How far the policy's text is scrolled. */
function scrolled(page: Page): Promise<number> {
  return page.evaluate(() => {
    const layer = document.querySelector('main[aria-labelledby="privacy-title"]')!;
    const all = Array.from(layer.querySelectorAll<HTMLElement>('*'));
    return all.find((el) => getComputedStyle(el).overflowY === 'auto')!.scrollTop;
  });
}

/** What the screen behind the policy shows: its text, and what has the
 *  focus outside the policy. */
function behind(page: Page): Promise<{ text: string; focusedOutside: number }> {
  return page.evaluate(() => {
    const layer = document.querySelector('main[aria-labelledby="privacy-title"]');
    const words: string[] = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (layer && layer.contains(n)) continue;
      const t = (n.textContent ?? '').trim();
      if (t) words.push(t);
    }
    const focusedOutside = Array.from(document.querySelectorAll('[data-focused="true"]')).filter((el) => !(layer && layer.contains(el))).length;
    return { text: words.join('|'), focusedOutside };
  });
}

/** Whether the focus is on something inside the policy. */
function focusInLayer(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const layer = document.querySelector('main[aria-labelledby="privacy-title"]');
    const f = document.querySelector('[data-focused="true"]');
    return !!layer && !!f && layer.contains(f);
  });
}

test('settings have a Privacy section with one row, Privacy policy, after Account and before Server', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  const headings = await page.getByRole('heading', { level: 2 }).allTextContents();
  const at = headings.indexOf('Privacy');
  expect(at).toBeGreaterThan(0);
  expect(headings[at - 1]).toBe('Account');
  expect(headings[at + 1]).toBe('Server');
  const section = page.locator('section', { has: page.getByRole('heading', { name: 'Privacy', exact: true }) });
  await expect(section.getByText('Privacy policy')).toHaveCount(1);
});

test('OK on Privacy policy opens the policy; BACK returns to settings with the focus on the row', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await downTo(page, 'Privacy policy');
  await press(page, 'ok');
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(policy(page)).toBeVisible();
  await back(page);
  await expect(page).toHaveURL(/\/settings$/);
  await expect(policy(page)).toHaveCount(0);
  await expectFocused(page, 'Privacy policy');
});

test('the policy shows its title, its address and the whole text; DOWN scrolls it to its end, where Contact shows', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
  await downTo(page, 'Privacy policy');
  await press(page, 'ok');
  await expect(policy(page)).toBeVisible();
  await expect(policy(page).getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible();
  await expect(policy(page)).toContainText('addresshttps://zaentrum.github.io/docs/privacy/');
  await expect(policy(page).getByRole('heading', { name: 'Privacy policy for the chino apps' })).toBeVisible();
  await expect(policy(page).getByRole('cell', { name: 'Your server', exact: true })).toHaveCount(1);
  await still(page);
  await expect(page).toHaveScreenshot('privacy-top.png');

  const contact = policy(page).getByRole('heading', { name: 'Contact' });
  expect(await inView(contact), 'Contact lies under the first screen').toBe(false);
  for (let i = 0; i < 40 && !(await inView(contact)); i++) {
    await press(page, 'down');
    await still(page);
  }
  expect(await inView(contact)).toBe(true);
  // The text's last line is inside the visible area: its bottom edge above
  // the bottom edge of what scrolls, and that above the screen's bottom edge.
  const last = policy(page).getByRole('listitem').last();
  await expect(last).toContainText('The publisher of the apps holds none of it.');
  for (let i = 0; i < 40 && !(await lastLineShows(last)); i++) {
    await press(page, 'down');
    await still(page);
  }
  const ends = await lastLineShows(last);
  expect(ends, 'the last line lies inside the visible area').not.toBeNull();
  expect(ends!.lineBottom).toBeLessThanOrEqual(ends!.scrollerBottom);
  // The scroller ends as far from the bottom edge as the content starts from the top.
  const top = await policy(page).getByRole('heading', { level: 1, name: 'Privacy' }).evaluate((el) => el.getBoundingClientRect().top);
  const height = page.viewportSize()!.height;
  expect(height - ends!.scrollerBottom).toBeGreaterThanOrEqual(top);
  // The last line can show a step before the end: DOWN on to the end.
  for (let i = 0, was = -1; i < 40 && (await scrolled(page)) !== was; i++) {
    was = await scrolled(page);
    await press(page, 'down');
    await still(page);
  }
  // DOWN at the end does nothing more.
  const at = await scrolled(page);
  await press(page, 'down');
  await still(page);
  expect(await scrolled(page)).toBe(at);
  await expect(page).toHaveScreenshot('privacy-end.png');
  // UP goes back to the top.
  for (let i = 0; i < 40; i++) await press(page, 'up');
  await still(page);
  expect(await inView(policy(page).getByRole('heading', { name: 'Privacy policy for the chino apps' }))).toBe(true);
});

test('on the screen that asks for a server, Privacy is reached with the remote, opens the policy, and BACK returns to it', async ({ context, page, baseURL }) => {
  await signedOut(context, page, baseURL!, false);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'connect to a server' })).toBeVisible();
  await expectFocused(page, /media\.example\.com/);
  await downTo(page, 'privacy');
  await press(page, 'ok');
  await expect(policy(page)).toBeVisible();
  await expect(page).toHaveURL(/\/privacy$/);
  await back(page);
  await expect(policy(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'connect to a server' })).toBeVisible();
  await expectFocused(page, 'privacy');
  await expect(page).toHaveScreenshot('add-server-privacy.png');
});

test('on the sign-in screen, Privacy opens the policy, and BACK returns to the same code, asked for once', async ({ context, page, baseURL }) => {
  const sent = await signedOut(context, page, baseURL!, true);
  await page.goto('/');
  const code = page.locator('[data-code-box]');
  await expect(code).toHaveText([...'CODE1XYZ']);
  await expectFocused(page, 'change server');
  await press(page, 'down');
  await expectFocused(page, 'privacy');
  await still(page);
  await expect(page).toHaveScreenshot('sign-in-privacy.png');
  await press(page, 'ok');
  await expect(policy(page)).toBeVisible();
  await back(page);
  await expect(policy(page)).toHaveCount(0);
  await expect(code).toHaveText([...'CODE1XYZ']);
  await expectFocused(page, 'privacy');
  expect(sent.codes(), 'one code asked for').toBe(1);
});

test('the policy opened with no screen behind it goes back to home', async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!, {});
  await page.goto('/privacy');
  await expect(policy(page)).toBeVisible();
  await back(page);
  await expect(page).toHaveURL(/\/$/);
  await expect(policy(page)).toHaveCount(0);
});

const ACCOUNT_ROW = ['Switch account', 'Sign out', 'Delete Account'];

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test(`Privacy policy is reached by DOWN from each control of Account and by UP from Change server, and leads to both, at ${size.width}x${size.height}`, async ({ context, page, baseURL }) => {
    await page.setViewportSize(size);
    await serve(context, page, baseURL!, {});
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
    await walkTo(page, new RegExp(`^(${ACCOUNT_ROW.join('|')})$`));
    for (const name of ACCOUNT_ROW) {
      // Along the row to the control, then DOWN.
      for (let i = 0; i < 4 && (await focused(page)) !== name; i++) {
        const from = ACCOUNT_ROW.indexOf(await focused(page));
        await press(page, from < ACCOUNT_ROW.indexOf(name) ? 'right' : 'left');
        await still(page);
      }
      await expectFocused(page, name);
      await press(page, 'down');
      await expectFocused(page, 'Privacy policy');
      await press(page, 'up');
      await expectFocused(page, new RegExp(`^(${ACCOUNT_ROW.join('|')})$`));
    }
    // From the row: DOWN to Change server, and UP from there back to the row.
    await press(page, 'down');
    await expectFocused(page, 'Privacy policy');
    await press(page, 'down');
    await expectFocused(page, 'Change server');
    await press(page, 'up');
    await expectFocused(page, 'Privacy policy');
    await press(page, 'up');
    await expectFocused(page, new RegExp(`^(${ACCOUNT_ROW.join('|')})$`));
    // OK on the row opens the policy; BACK gives the focus back to it.
    await press(page, 'down');
    await expectFocused(page, 'Privacy policy');
    await still(page);
    if (size.width === 1920) await expect(page).toHaveScreenshot('settings-privacy-row.png');
    await press(page, 'ok');
    await expect(policy(page)).toBeVisible();
    await back(page);
    await expect(policy(page)).toHaveCount(0);
    await expectFocused(page, 'Privacy policy');
  });
}

test('the end of the policy at 1280x720 shows the address of the issues page whole on one line', async ({ context, page, baseURL }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await serve(context, page, baseURL!, {});
  await page.goto('/privacy');
  await expect(policy(page)).toBeVisible();
  for (let i = 0; i < 40; i++) {
    await press(page, 'down');
    await still(page);
  }
  const lines = await page.evaluate(() => {
    const full = 'https://github.com/zaentrum/zaentrum/issues';
    const span = Array.from(document.querySelectorAll('main[aria-labelledby="privacy-title"] span')).find((s) => s.textContent === full);
    if (!span) return -1;
    return span.getClientRects().length;
  });
  expect(lines, 'the address is one box, so on one line').toBe(1);
});

for (const from of ['settings', 'sign-in'] as const) {
  test(`over ${from}, LEFT, RIGHT, UP, DOWN and OK leave the focus inside the policy, the address stays, and the screen behind is as it was`, async ({ context, page, baseURL }) => {
    let sent: { codes: () => number } | null = null;
    if (from === 'settings') {
      await serve(context, page, baseURL!, {});
      await page.goto('/settings');
      await expect(page.getByRole('heading', { name: 'Server' })).toBeVisible();
      await downTo(page, 'Privacy policy');
    } else {
      sent = await signedOut(context, page, baseURL!, true);
      await page.goto('/');
      await expect(page.locator('[data-code-box]').first()).toBeVisible();
      await expectFocused(page, 'change server');
      await press(page, 'down');
      await expectFocused(page, 'privacy');
    }
    const before = await behind(page);
    await press(page, 'ok');
    await expect(policy(page)).toBeVisible();
    await expect(page).toHaveURL(/\/privacy$/);
    const keys: RemoteKey[] = ['left', 'right', 'up', 'down', 'left', 'right', 'ok', 'down', 'up', 'ok'];
    for (const key of keys) {
      await press(page, key);
      await still(page);
      expect(await focusInLayer(page), `the focus is in the policy after ${key}`).toBe(true);
      await expect(page).toHaveURL(/\/privacy$/);
      await expect(policy(page)).toBeVisible();
    }
    const after = await behind(page);
    expect(after.focusedOutside).toBe(0);
    expect(after.text).toBe(before.text);
    if (sent) expect(sent.codes(), 'one code asked for').toBe(1);
  });
}
