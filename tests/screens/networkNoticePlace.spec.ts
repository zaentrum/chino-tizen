// Where the notice lies while the network is lost: its box keeps 5 % of the
// picture's height from the top and the bottom and 5 % of its width from the
// sides, and it covers nothing that can take the focus - on every screen
// there is, at 1920 × 1080 and at 1280 × 720 (the app draws in the same
// pixels at both).
import { expect, test, type Page } from '@playwright/test';
import { launch } from '../fixtures/network';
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

for (const size of SIZES) {
  for (const screen of PLACES) {
    test(`${screen.name} at ${size.width}×${size.height}: the notice keeps off the edges and covers no control`, async ({ context, page, baseURL }) => {
      await page.setViewportSize(size);
      const net = await launch(context, page, baseURL!, screen, false, { stopped: screen !== PLAYER });
      await screen.drawn(page);
      if (screen !== PLAYER) await settled(page);
      else await page.waitForTimeout(300);
      await net.set(true);
      const notice = page.locator('[data-network-notice] > div');
      await expect(notice).toBeVisible();
      const box = await notice.boundingBox();
      expect(box).not.toBeNull();
      const n = { left: box!.x, top: box!.y, right: box!.x + box!.width, bottom: box!.y + box!.height };

      // 5 % of the height from the top and the bottom edges, 5 % of the width from the sides.
      expect(n.top, 'from the top edge').toBeGreaterThanOrEqual(size.height * 0.05);
      expect(size.height - n.bottom, 'from the bottom edge').toBeGreaterThanOrEqual(size.height * 0.05);
      expect(n.left, 'from the left edge').toBeGreaterThanOrEqual(size.width * 0.05);
      expect(size.width - n.right, 'from the right edge').toBeGreaterThanOrEqual(size.width * 0.05);

      // It covers no box that can take the focus.
      const boxes = await focusableBoxes(page);
      // The sign-in code waits for the viewer's phone: until it expires nothing on it takes the focus.
      if (screen.name !== 'the sign-in code') expect(boxes.length, 'the controls of the screen').toBeGreaterThan(0);
      const covered = boxes.filter(
        (f) => f.left < n.right && f.right > n.left && f.top < n.bottom && f.bottom > n.top,
      );
      expect(covered, `what the notice covers (its box ${JSON.stringify(n)})`).toEqual([]);
    });
  }
}
