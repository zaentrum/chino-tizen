// Where the notice lies while the network is lost: on a screen with the top
// bar it is a field of the bar, between its search field and its bell; on one
// without, or with a layer over the bar, it floats at the top right, 5 % of
// the screen from the top and from the right edge. Never both, never over a
// control - on every kind of screen there is, at 1920 × 1080 and at
// 1280 × 720 (the app draws in the same pixels at both).
import { expect, test, type Page } from '@playwright/test';
import { launch } from '../fixtures/network';
import { back, expectFocused, focused, press } from '../fixtures/remote';
import { SCREENS, settled, type Screen } from '../fixtures/screens';

const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
] as const;

const screenNamed = (name: string): Screen => {
  const found = SCREENS.find((s) => s.name === name);
  if (!found) throw new Error(`no screen called ${name}`);
  return found;
};

const MASTER = '/api/v1/items/demo-sintel/play/master.m3u8';
const film = screenNamed('a film');
/** The player with its controls open: the stream's master playlist never answers, so the play is loading. */
const PLAYER: Screen = {
  name: 'the player, its controls open',
  answers: {
    ...film.answers,
    '/api/v1/me/stream-token': { body: { stream_token: 'stream-1' } },
    [MASTER]: () => new Promise<never>(() => undefined),
  },
  path: '/player/demo-sintel',
  drawn: async (page) => {
    await expect(page.getByText('Sintel').first()).toBeVisible();
  },
};

const PLACES: Screen[] = [
  screenNamed('home'),
  screenNamed('a film'),
  screenNamed('movies'),
  screenNamed('search, its keyboard'),
  screenNamed('settings'),
  screenNamed('the account'),
  screenNamed('watch history'),
  PLAYER,
  screenNamed('adding a server'),
  screenNamed('the sign-in code'),
];

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The boxes of everything that can take the focus and is on the screen: what a scrolling parent hides is not. */
async function focusableBoxes(page: Page): Promise<(Box & { what: string })[]> {
  return page.evaluate(() => {
    const out: (Box & { what: string })[] = [];
    for (const el of Array.from(document.querySelectorAll('[data-focusable]'))) {
      const r = el.getBoundingClientRect();
      let { left, top, right, bottom } = r;
      if (r.width === 0 || r.height === 0) continue;
      for (let at = el.parentElement; at; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (style.display === 'none' || style.visibility === 'hidden') {
          right = left;
          break;
        }
        if (style.overflowX !== 'visible' || style.overflowY !== 'visible') {
          const box = at.getBoundingClientRect();
          left = Math.max(left, box.left);
          top = Math.max(top, box.top);
          right = Math.min(right, box.right);
          bottom = Math.min(bottom, box.bottom);
        }
      }
      left = Math.max(left, 0);
      top = Math.max(top, 0);
      right = Math.min(right, window.innerWidth);
      bottom = Math.min(bottom, window.innerHeight);
      if (right <= left || bottom <= top) continue;
      const name = el.getAttribute('aria-label') ?? (el.textContent ?? '').trim().slice(0, 30);
      out.push({ left, top, right, bottom, what: name });
    }
    return out;
  });
}

/** The screens with the top bar in view: the notice is a field of the bar. The rest float. */
const IN_THE_BAR = new Set(['home', 'movies', 'settings', 'the account', 'watch history']);

interface Row {
  bar: Box;
  search: Box;
  cluster: Box;
  /** The row's content: inside the bar's lower border. */
  content: Box;
}

/** The boxes of the bar's row: the bar itself, its search field, its right cluster, and the room inside its border. */
async function barRow(page: Page): Promise<Row> {
  return page.evaluate(() => {
    const bar = document.querySelector('[data-network-notice]')!.parentElement!;
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const border = parseFloat(getComputedStyle(bar).borderBottomWidth) || 0;
    const b = box(bar);
    return {
      bar: b,
      search: box(bar.firstElementChild!),
      cluster: box(bar.lastElementChild!),
      content: { ...b, bottom: b.bottom - border },
    };
  });
}

/** DOWN until the focus is on `name`; each press waits for the focus to move. */
async function downTo(page: Page, name: string): Promise<void> {
  for (let i = 0; i < 40 && (await focused(page)) !== name; i++) {
    const now = await focused(page);
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, name);
}

/** Exactly one notice is in the page, in the form `place`. */
async function noticeIs(page: Page, place: 'bar' | 'float'): Promise<void> {
  const all = page.locator('[data-network-notice]');
  await expect(all).toHaveCount(1);
  await expect(all).toHaveAttribute('data-network-notice', place);
}

// A layer over the whole screen covers the top bar that stays mounted under it:
// the notice floats while the layer is there, and is the bar's field again after.
const LAYERS = [
  {
    name: 'the privacy screen',
    open: async (page: Page) => {
      await downTo(page, 'Privacy policy');
      await press(page, 'ok');
    },
    shown: (page: Page) => expect(page.getByRole('main', { name: 'Privacy' })).toBeVisible(),
    gone: (page: Page) => expect(page.getByRole('main', { name: 'Privacy' })).toHaveCount(0),
  },
  {
    name: 'the box of the account switch',
    // On the account page, which settings' first row opens.
    open: async (page: Page) => {
      await press(page, 'ok');
      await expectFocused(page, 'sign out');
      await press(page, 'right', 'right');
      await expectFocused(page, 'switch account');
      await press(page, 'ok');
    },
    shown: (page: Page) => expect(page.getByText('add account')).toBeVisible(),
    gone: (page: Page) => expect(page.getByText('add account')).toHaveCount(0),
  },
] as const;

for (const layer of LAYERS) {
  test(`${layer.name} opened from settings: the notice floats, and is the top bar's field again after BACK`, async ({ context, page, baseURL }) => {
    const settings = screenNamed('settings');
    const net = await launch(context, page, baseURL!, settings, false);
    await settings.drawn(page);
    await settled(page);
    await net.set(true);
    await noticeIs(page, 'bar');
    await layer.open(page);
    await layer.shown(page);
    await noticeIs(page, 'float');
    await back(page);
    await layer.gone(page);
    await noticeIs(page, 'bar');
  });
}

for (const size of SIZES) {
  for (const screen of PLACES) {
    const inBar = IN_THE_BAR.has(screen.name);
    test(`${screen.name} at ${size.width}×${size.height}: the notice is ${inBar ? "a field of the top bar" : 'floating at the top right'}, once, and covers no control`, async ({ context, page, baseURL }) => {
      await page.setViewportSize(size);
      const net = await launch(context, page, baseURL!, screen, false, { stopped: screen !== PLAYER });
      await screen.drawn(page);
      if (screen !== PLAYER) await settled(page);
      else await page.waitForTimeout(300);
      // The network is there: no notice at all.
      await expect(page.locator('[data-network-notice]')).toHaveCount(0);
      await net.set(true);
      // Exactly one notice, in the form the screen has.
      const all = page.locator('[data-network-notice]');
      await expect(all).toHaveCount(1);
      await expect(all).toHaveAttribute('data-network-notice', inBar ? 'bar' : 'float');
      const notice = page.locator('[data-network-notice] > div');
      await expect(notice).toBeVisible();
      const box = await notice.boundingBox();
      expect(box).not.toBeNull();
      const n = { left: box!.x, top: box!.y, right: box!.x + box!.width, bottom: box!.y + box!.height };

      // It covers no box that can take the focus, and overlaps none.
      const boxes = await focusableBoxes(page);
      expect(boxes.length, 'the controls of the screen').toBeGreaterThan(0);
      const covered = boxes.filter(
        (f) => f.left < n.right && f.right > n.left && f.top < n.bottom && f.bottom > n.top,
      );
      expect(covered, `what the notice covers (its box ${JSON.stringify(n)})`).toEqual([]);

      if (inBar) {
        const row = await barRow(page);
        // Between the search field and the bell (the right cluster), at least 16 px from each.
        expect(n.left - row.search.right, 'from the search field').toBeGreaterThanOrEqual(16);
        expect(row.cluster.left - n.right, 'from the bell').toBeGreaterThanOrEqual(16);
        // On the row's centre line, and clear of the bar's lower border.
        const centre = (row.content.top + row.content.bottom) / 2;
        expect(Math.abs((n.top + n.bottom) / 2 - centre), 'from the row\'s centre line').toBeLessThanOrEqual(1.5);
        expect(row.content.bottom - n.bottom, 'from the lower border').toBeGreaterThanOrEqual(8);
        expect(n.top - row.content.top, 'from the upper edge of the row').toBeGreaterThanOrEqual(8);
        // The bar's layout made the room: the search field gave way, and still has a width.
        expect(row.search.right - row.search.left, 'the search field').toBeGreaterThan(200);
      } else {
        // At least 5 % of the screen from the top edge and from the right edge.
        expect(n.top, 'from the top edge').toBeGreaterThanOrEqual(size.height * 0.05);
        expect(size.width - n.right, 'from the right edge').toBeGreaterThanOrEqual(size.width * 0.05);
      }
    });
  }
}
