// The page's network lost and back, for the screen tests: what a browser
// reports (navigator.onLine and the window's online / offline events), and a
// fake server that answers nothing while it is lost - a request then fails as
// it does with no network.
import type { BrowserContext, Page } from '@playwright/test';
import { serve } from './fakeServer';
import type { Screen } from './screens';
import { stopClock } from './remote';

declare global {
  interface Window {
    __netDown?: boolean;
  }
}

/**
 * Opens `screen` with the network lost or there, on a TV with a server and an
 * account. `set` loses it or brings it back; `seen` is every request the fake
 * server answered (those that failed for the lost network are not in it).
 * With `hang` a request made while it is lost never answers.
 */
export async function launch(
  context: BrowserContext,
  page: Page,
  baseURL: string,
  screen: Pick<Screen, 'answers' | 'path' | 'start'>,
  lost: boolean,
  { stopped = true, hang = false }: { stopped?: boolean; hang?: boolean } = {},
) {
  if (stopped) await stopClock(page);
  // Home's hero starts on a title drawn by lot: always the same one here.
  await page.addInitScript(() => {
    Math.random = () => 0.5;
  });
  const seen = await serve(context, page, baseURL, screen.answers);
  if (screen.start) {
    await page.addInitScript((start) => {
      if (sessionStorage.getItem('test:start')) return;
      sessionStorage.setItem('test:start', '1');
      localStorage.removeItem(start === 'no server' ? 'chino.serverConfig' : 'chino.auth.accounts.v1');
    }, screen.start);
  }
  await page.addInitScript((down) => {
    window.__netDown = down;
    Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => !window.__netDown });
  }, lost);
  let down = lost;
  // Registered after the fake server's, so it answers first. A request made
  // while the network is lost fails at once, or with `hang` never answers (a
  // connection that does not come and does not break): it is held, and the
  // page's own limit on a request is what ends it.
  let held = false;
  await page.route(`${new URL(baseURL).origin}/api/**`, (route) => {
    // The network is there, but the server does not answer (`hold`).
    if (!down && held) return new Promise<void>(() => undefined);
    if (!down) return route.fallback();
    return hang ? new Promise<void>(() => undefined) : route.abort('internetdisconnected');
  });
  await page.goto(screen.path);
  return {
    seen,
    /** From now on, with the network there, the server answers nothing (or answers again). */
    hold(on: boolean) {
      held = on;
    },
    async set(lostNow: boolean) {
      down = lostNow;
      await page.evaluate((now) => {
        window.__netDown = now;
        window.dispatchEvent(new Event(now ? 'offline' : 'online'));
      }, lostNow);
    },
  };
}

/** How often the app asked for `path` (its query left out). */
export const asked = (seen: { method: string; path: string }[], path: string): number =>
  seen.filter((s) => s.method === 'GET' && s.path.split('?')[0] === path).length;
