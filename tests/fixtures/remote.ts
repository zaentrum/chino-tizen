// The remote, as a TV hands its keys to the app: real key events, not calls
// into a handler. The arrows and OK are the keyboard's arrows and Enter;
// BACK (10009) has no key on a keyboard, so it goes in as a raw key event
// with its code, the way the TV's input sends it. A held key repeats its
// keydown, as a TV's does, until it is let go.
import { expect, type Page } from '@playwright/test';

export type RemoteKey = 'left' | 'up' | 'right' | 'down' | 'ok';

const KEYS: Record<RemoteKey, string> = {
  left: 'ArrowLeft',
  up: 'ArrowUp',
  right: 'ArrowRight',
  down: 'ArrowDown',
  ok: 'Enter',
};

/** A press: down and up at once. */
export async function press(page: Page, ...keys: RemoteKey[]): Promise<void> {
  for (const key of keys) await page.keyboard.press(KEYS[key]);
}

/** A key held for [ms], repeating every [every] ms as a TV's does (its
 *  first repeat after [delay] ms), then let go. */
export async function hold(page: Page, key: RemoteKey, ms: number, delay = 500, every = 50): Promise<void> {
  const k = KEYS[key];
  await page.keyboard.down(k);
  const start = Date.now();
  await page.waitForTimeout(Math.min(delay, ms));
  while (Date.now() - start < ms) {
    // A second down for a key already down is a repeat (KeyboardEvent.repeat).
    await page.keyboard.down(k);
    await page.waitForTimeout(every);
  }
  await page.keyboard.up(k);
}

/** The remote's BACK. */
export async function back(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const base = { windowsVirtualKeyCode: 10009, nativeVirtualKeyCode: 10009, key: 'XF86Back', code: '' };
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await cdp.detach();
}

/** What has the focus: the focused item's accessible name, else its text. */
export async function focused(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-focused="true"]');
    if (!el) return '';
    return (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
  });
}

/** Waits until the focus is on what is called `name`. A screen gives its first
 *  item the focus in an effect, after it has drawn, so one look right after
 *  the draw can come too early. */
export async function expectFocused(page: Page, name: string | RegExp, message?: string): Promise<void> {
  const at = expect.poll(() => focused(page), { message });
  if (typeof name === 'string') await at.toBe(name);
  else await at.toMatch(name);
}
