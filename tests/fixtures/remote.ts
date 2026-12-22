// The remote, as a TV hands its keys to the app: real key events, not calls
// into a handler. The arrows and OK are the keyboard's arrows and Enter;
// BACK (10009) has no key on a keyboard, so it goes in as a raw key event
// with its code, the way the TV's input sends it. A held key repeats its
// keydown, as a TV's does, until it is let go.
import { expect, type Locator, type Page } from '@playwright/test';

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

/** A key held for at least `ms`, then let go. It repeats as a TV's does: the
 *  first time after `delay` ms, then every `every` ms - as often on a slow
 *  machine, which only takes longer over it. Gives how often it repeated. */
export async function hold(page: Page, key: RemoteKey, ms: number, delay = 500, every = 50): Promise<number> {
  const k = KEYS[key];
  const repeats = ms < delay ? 0 : 1 + Math.floor((ms - delay) / every);
  await page.keyboard.down(k);
  await page.waitForTimeout(Math.min(delay, ms));
  for (let i = 0; i < repeats; i++) {
    // A second down for a key already down is a repeat (KeyboardEvent.repeat).
    await page.keyboard.down(k);
    if (i < repeats - 1) await page.waitForTimeout(every);
  }
  await page.keyboard.up(k);
  return repeats;
}

/** The remote's BACK. */
export async function back(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const base = { windowsVirtualKeyCode: 10009, nativeVirtualKeyCode: 10009, key: 'XF86Back', code: '' };
  await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
  await cdp.detach();
}

/** Stops the page's clock, before the page opens: from then on only
 *  `page.clock.runFor` moves it, however slow the machine. */
export async function stopClock(page: Page, now = Date.parse('2026-12-12T18:11:08Z')): Promise<void> {
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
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

/** DOWN until what is called `name` has the focus. */
export async function downTo(page: Page, name: string): Promise<void> {
  for (let i = 0; i < 30 && (await focused(page)) !== name; i++) {
    const now = await focused(page);
    await press(page, 'down');
    await expect.poll(() => focused(page)).not.toBe(now);
  }
  await expectFocused(page, name);
}

/** Waits until what grows or fades is done, however slow the machine: a card
 *  that takes the focus grows for a moment, and is measured after that. What
 *  never ends, like a grey block's pulse, isn't waited for. */
export async function still(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    await frame();
    await frame();
    const ending = document.getAnimations().filter((a) => a.effect && a.effect.getComputedTiming().endTime !== Infinity);
    await Promise.all(ending.map((a) => a.finished.catch(() => undefined)));
  });
}

/** Whether `of` is on the screen from top to bottom: in what scrolls it, so
 *  not behind the bar above that. Within a pixel: a screen scrolls by whole
 *  pixels, and its boxes are laid out in fractions of one. */
export function inView(of: Locator): Promise<boolean> {
  return of.evaluate((el) => {
    let top = 0;
    let bottom = window.innerHeight;
    for (let at = el.parentElement; at; at = at.parentElement) {
      if (at.scrollHeight <= at.clientHeight || getComputedStyle(at).overflowY === 'visible') continue;
      const box = at.getBoundingClientRect();
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.top > top - 1 && r.bottom < bottom + 1;
  });
}

/** The on-screen keyboard's keys, row by row (src/components/KeyboardOverlay.tsx). */
const KEY_ROWS = ['1234567890', 'qwertyuiop', 'asdfghjkl@', 'zxcvbnm.-/', ':_~?#&=%+*'];

/** Types `text` on the open on-screen keyboard: from the key that has the
 *  focus to each letter's, arrow by arrow, and OK on it. */
export async function type(page: Page, text: string): Promise<void> {
  const at = (key: string): [number, number] => {
    const row = KEY_ROWS.findIndex((r) => r.indexOf(key) >= 0);
    if (key.length !== 1 || row < 0) throw new Error(`no key of the keyboard has the focus: "${key}"`);
    return [row, KEY_ROWS[row].indexOf(key)];
  };
  for (const letter of text) {
    const [row, col] = at(await focused(page));
    const [toRow, toCol] = at(letter);
    await press(page, ...Array<RemoteKey>(Math.abs(toRow - row)).fill(toRow > row ? 'down' : 'up'));
    await press(page, ...Array<RemoteKey>(Math.abs(toCol - col)).fill(toCol > col ? 'right' : 'left'));
    await expectFocused(page, letter);
    await press(page, 'ok');
  }
}

/** Opens `path` inside the app, as its own navigation does: one entry on,
 *  no new document (page.goto loads the app anew, and BACK would load it
 *  again). */
export async function openInApp(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    const state = history.state as { depth?: number } | null;
    history.pushState({ depth: (state && typeof state.depth === 'number' ? state.depth : 0) + 1 }, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}
