// The TV's rail, drawn (docs/chino, the frame, 2.5, figures 2.11 and 2.12;
// changes 2.C7, 2.C9 and 15.C7), in the harness's frame
// (tests/harness/railFrame.tsx) beside a made-up page. No screen of the app
// draws it yet. Lengths are CSS px on the 1920-wide page, 2 × the figures'
// dp. A golden may differ in 20 pixels, and in a shade under its colour
// threshold (playwright.config.ts), which is not what says a colour is right:
// the current item's bar, the badge, each colour and each name are checked by
// themselves, on the pixels drawn (tests/fixtures/pixels.ts).
import { expect, test, type Page } from '@playwright/test';
import { serve } from '../fixtures/fakeServer';
import { brightest, darkest, hex, near, picture } from '../fixtures/pixels';
import { oneFocus, railPress } from '../fixtures/rail';

const FG = '#E6E6E6';
const MUTED = '#AEB8C2';
const BLUE = '#58A6FF';
const CYAN = '#00A4DC';
const SURFACE = '#2A3142';
const BG2 = '#0D1117';
const BORDER = '#1F2633';
const CANVAS = '#0B0F19';

/** The rail's part of the screen, for its goldens: as wide as it can open. */
const RAIL = { x: 0, y: 0, width: 640, height: 1080 };

async function frame(page: Page, query = ''): Promise<void> {
  await page.goto(`/harness/?frame=rail${query}`);
  await expect(page.locator('[data-rail-frame]')).toBeVisible();
  await expect.poll(() => oneFocus(page).catch(() => '')).not.toBe('');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
}

const rail = (page: Page) => page.locator('nav[data-focus-rail]');
const item = (page: Page, name: string) => page.locator(`[data-rail-item="${name}"]`);
const box = async (page: Page, selector: string) => (await page.locator(selector).first().boundingBox())!;
const names = (page: Page) => rail(page).getByRole('button').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')));

/** Left, dispatched in the page as the remote sends it, and the movies row as
 *  it is in the same step, before a frame is drawn. */
async function moviesRowAtLeft(page: Page) {
  return page.evaluate(() => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'keyCode', { get: () => 37 });
    window.dispatchEvent(e);
    const row = document.querySelector('[data-rail-item="movies"]')!;
    return {
      transform: getComputedStyle(row).transform,
      moving: row.getAnimations().map((a) => {
        const t = a.effect!.getComputedTiming();
        return { what: (a as CSSTransition).transitionProperty, duration: t.duration, easing: t.easing };
      }),
    };
  });
}

test.beforeEach(async ({ context, page, baseURL }) => {
  await serve(context, page, baseURL!);
});

test("2.C7: the closed rail is 104 dp of icons with the current item's bar", async ({ page }) => {
  await frame(page, '&more=0');
  expect(await rail(page).boundingBox()).toEqual({ x: 0, y: 0, width: 208, height: 1080 });
  // The column 48 dp in, its cells 40 dp, from 28 dp down; 6 dp between rows,
  // 12 after the avatar; settings' foot 28 dp from the bottom.
  expect(await item(page, 'avatar').boundingBox()).toEqual({ x: 96, y: 56, width: 80, height: 80 });
  expect(await item(page, 'search').boundingBox()).toEqual({ x: 96, y: 160, width: 80, height: 80 });
  expect(await item(page, 'home').boundingBox()).toEqual({ x: 96, y: 252, width: 80, height: 80 });
  expect(await item(page, 'settings').boundingBox()).toEqual({ x: 96, y: 944, width: 80, height: 80 });
  // The icons are 20 dp, 10 dp into their cell; the avatar 32 dp, centred
  // in its.
  expect(await box(page, '[data-rail-item="search"] svg')).toEqual({ x: 116, y: 180, width: 40, height: 40 });
  expect(await box(page, '[data-rail-item="avatar"] [data-avatar]')).toEqual({ x: 104, y: 64, width: 64, height: 64 });

  const p = await picture(page);
  // The current item's bar: 4 dp of cloud-blue on its cell's left edge, and
  // no more; on no other row.
  for (const x of [96, 99, 103]) expect(hex(p.at(x, 384)), `the bar at ${x}`).toBe(BLUE);
  expect(near(p.at(105, 384), BLUE, 40), 'no bar past 4 dp').toBe(false);
  for (const other of [200, 292, 476, 568]) expect(near(p.at(97, other), BLUE, 40), `no bar on the row at ${other}`).toBe(false);
  // The current item's icon in fg, another's in fg-muted.
  expect(hex(brightest(p, await box(page, '[data-rail-item="movies"] svg')))).toBe(FG);
  expect(hex(brightest(p, await box(page, '[data-rail-item="shows"] svg')))).toBe(MUTED);
  // Closed, nothing of the labels and no name is drawn.
  expect(hex(brightest(p, { x: 184, y: 56, width: 24, height: 968 }))).not.toBe(FG);
  await expect(page.locator('[data-rail-name]')).toBeHidden();
  await expect(page).toHaveScreenshot('rail-closed.png', { clip: RAIL });
});

test('2.C7: the open rail is 248 dp with the names, the current item focused', async ({ page }) => {
  await frame(page, '&more=0');
  expect(await railPress(page, 'left')).toEqual(['movies']);
  expect((await rail(page).boundingBox())!.width).toBe(496);
  // A row of 184 dp, grown 2 % from its left edge.
  const movies = (await item(page, 'movies').boundingBox())!;
  expect(movies.x).toBe(96);
  expect(movies.width).toBeCloseTo(368 * 1.02, 1);
  expect((await item(page, 'shows').boundingBox())!.width).toBe(368);
  // The names 14 dp after the icon; the account's 12 dp after the avatar.
  expect((await box(page, '[data-rail-item="shows"] [data-rail-label]')).x).toBe(184);
  expect((await box(page, '[data-rail-name]')).x).toBe(192);
  const p = await picture(page);
  // On the focused current item the ring takes the bar's place.
  expect(hex(p.at(98, 384)), 'the ring where the bar was').toBe(CYAN);
  expect(hex(p.at(104, 384)), 'the focused surface inside the ring').toBe(SURFACE);
  await expect(page).toHaveScreenshot('rail-open-current-focused.png', { clip: RAIL });
});

test("2.C7: the open rail with another item focused keeps the current item's bar", async ({ page }) => {
  await frame(page, '&more=0');
  expect(await railPress(page, 'left', 'down')).toEqual(['movies', 'shows']);
  const p = await picture(page);
  for (const x of [96, 103]) expect(hex(p.at(x, 384)), `the bar at ${x}`).toBe(BLUE);
  expect(hex(p.at(110, 384)), 'the open panel beside it').toBe(BG2);
  expect(near(p.at(97, 476), BLUE, 40), 'no bar on the focused row').toBe(false);
  await expect(page).toHaveScreenshot('rail-open-other-focused.png', { clip: RAIL });
});

test("2.C7: the focused row's icon and name are in fg, the others' in fg-muted, the current one's in fg", async ({ page }) => {
  await frame(page, '&more=0');
  await railPress(page, 'left', 'down', 'down');
  expect(await oneFocus(page)).toBe('watchlist');
  const p = await picture(page);
  const label = (name: string) => box(page, `[data-rail-item="${name}"] [data-rail-label]`);
  const icon = (name: string) => box(page, `[data-rail-item="${name}"] svg`);
  expect(hex(brightest(p, await label('watchlist')))).toBe(FG);
  expect(hex(brightest(p, await icon('watchlist')))).toBe(FG);
  expect(hex(brightest(p, await label('movies')))).toBe(FG);
  for (const rest of ['search', 'home', 'shows', 'zap', 'settings']) {
    expect(hex(brightest(p, await label(rest))), rest).toBe(MUTED);
    expect(hex(brightest(p, await icon(rest))), rest).toBe(MUTED);
  }
  // The focused row: the ring inside its edge, the focused surface within.
  const row = (await item(page, 'watchlist').boundingBox())!;
  expect(hex(p.at(row.x + 2, row.y + row.height / 2))).toBe(CYAN);
  expect(hex(p.at(row.x + row.width - 3, row.y + row.height / 2))).toBe(CYAN);
  expect(hex(p.at(row.x + row.width / 2, row.y + 3))).toBe(CYAN);
  expect(hex(p.at(row.x + row.width - 20, row.y + row.height / 2))).toBe(SURFACE);
});

test("2.C7: the focused row grows from its left edge, its ring never past the 48-dp line", async ({ page }) => {
  await frame(page, '&more=0');
  await railPress(page, 'left', 'down');
  const p = await picture(page);
  const y = 476;
  expect(hex(p.at(96, y)), 'the ring starts at the line').toBe(CYAN);
  expect(near(p.at(95, y), CYAN, 60), 'nothing of it left of the line').toBe(false);
  const row = (await item(page, 'shows').boundingBox())!;
  expect(row.x).toBe(96);
  expect(row.width).toBeCloseTo(368 * 1.02, 1);
});

test("2.C7: the labels are JetBrains Mono 500 at 14 dp, the account's name Inter 500 at 14 dp, the badge's count 600 at 10 dp", async ({ page }) => {
  await frame(page, '&more=0&unread=2');
  await railPress(page, 'left');
  const faceOf = (selector: string) =>
    page.locator(selector).first().evaluate((el) => {
      const s = getComputedStyle(el);
      return { family: s.fontFamily.split(',')[0].replace(/"/g, '').trim(), weight: s.fontWeight, size: s.fontSize };
    });
  for (const name of ['search', 'home', 'movies', 'shows', 'watchlist', 'zap', 'notifications', 'settings']) {
    expect(await faceOf(`[data-rail-item="${name}"] [data-rail-label]`), name).toEqual({ family: 'JetBrains Mono', weight: '500', size: '28px' });
  }
  expect(await faceOf('[data-rail-name]')).toEqual({ family: 'Inter', weight: '500', size: '28px' });
  expect(await faceOf('[data-rail-badge]')).toEqual({ family: 'JetBrains Mono', weight: '600', size: '20px' });
  // The faces are the app's own, loaded, not a stand-in.
  expect(await page.evaluate(() => [document.fonts.check('500 28px "JetBrains Mono"'), document.fonts.check('500 28px Inter')])).toEqual([true, true]);
});

test('2.C7: the open panel is bg-2 with a border line at its right edge; the closed one lets the page through', async ({ page }) => {
  await frame(page, '&more=0&page=white');
  // Closed: the canvas at 90 % over a white page.
  // Measured above the page's cards, beside the rail's rows.
  const y = 300;
  let p = await picture(page);
  expect(near(p.at(40, y), '#232730', 1), `closed: ${hex(p.at(40, y))}`).toBe(true);
  expect(hex(p.at(207, y))).toBe(hex(p.at(40, y)));
  expect(hex(p.at(208, y)), 'the page beside it').toBe('#FFFFFF');
  // Open: bg-2, and 1 dp of border at its right edge.
  await railPress(page, 'left');
  p = await picture(page);
  expect(hex(p.at(40, y))).toBe(BG2);
  expect(hex(p.at(480, y))).toBe(BG2);
  expect(hex(p.at(493, y))).toBe(BG2);
  expect(hex(p.at(494, y))).toBe(BORDER);
  expect(hex(p.at(495, y))).toBe(BORDER);
  expect(hex(p.at(496, y)), 'the page beside it').toBe('#FFFFFF');
});

test("2.C7 2.C9: the open rail with the avatar focused writes the account's name", async ({ page }) => {
  await frame(page, '&more=0');
  await railPress(page, 'left', 'up', 'up', 'up', 'up');
  expect(await oneFocus(page)).toBe('Alex Urban');
  const name = page.locator('[data-rail-name]');
  await expect(name).toBeVisible();
  await expect(name).toHaveText('Alex Urban');
  const p = await picture(page);
  expect(hex(brightest(p, (await name.boundingBox())!))).toBe(FG);
  await expect(page).toHaveScreenshot('rail-open-avatar-focused.png', { clip: RAIL });
});

test("2.C7 2.C9: without an account the avatar's row is a person's icon named Account, with nothing written beside it", async ({ page }) => {
  await frame(page, '&more=0&account=0');
  expect(await box(page, '[data-rail-item="avatar"] svg')).toEqual({ x: 116, y: 76, width: 40, height: 40 });
  let p = await picture(page);
  expect(hex(brightest(p, await box(page, '[data-rail-item="avatar"] svg'))), 'at rest').toBe(MUTED);
  await railPress(page, 'left', 'up', 'up', 'up', 'up');
  expect(await oneFocus(page)).toBe('Account');
  await expect(item(page, 'avatar').locator('svg.lucide-user')).toHaveCount(1);
  await expect(item(page, 'avatar').locator('[data-avatar], [data-rail-name]')).toHaveCount(0);
  p = await picture(page);
  expect(hex(brightest(p, await box(page, '[data-rail-item="avatar"] svg'))), 'focused').toBe(FG);
});

test("2.C7 2.C9: the account's name takes two lines at most, then an ellipsis, and doesn't widen the rail", async ({ page }) => {
  await frame(page, `&more=0&name=${encodeURIComponent('Alexandra Philippa Urban-Kensington of Somewhere Rather Far Away')}`);
  await railPress(page, 'left');
  const name = page.locator('[data-rail-name]');
  const lines = await name.evaluate((el) => {
    const s = getComputedStyle(el);
    return { height: el.getBoundingClientRect().height, line: parseFloat(s.lineHeight), cut: el.scrollHeight > el.clientHeight, clamp: s.webkitLineClamp };
  });
  expect(lines.height).toBeCloseTo(2 * lines.line, 0);
  expect(lines.cut, 'the rest is cut').toBe(true);
  expect(lines.clamp).toBe('2');
  expect((await rail(page).boundingBox())!.width).toBe(496);
  expect((await item(page, 'avatar').boundingBox())!.height).toBe(80);
});

test('2.C7: with a longer word the open rail is as wide as its longest label needs, and 320 dp at the most', async ({ page }) => {
  await frame(page, '&more=0');
  const widths: number[] = [];
  const labels: number[] = [];
  let more = false;
  // A label as long as another language may have it: the rail measures its
  // labels again when its items change.
  for (const word of ['watchlist und mehr', 'eine sehr lange beschriftung, die nie passt']) {
    more = !more;
    await page.evaluate(
      ([w, m]) => {
        document.querySelector('[data-rail-item="watchlist"] [data-rail-label]')!.textContent = w as string;
        (window as unknown as { railFrame: { set: (p: unknown) => void } }).railFrame.set({ more: m });
      },
      [word, more] as const,
    );
    await railPress(page, 'left');
    widths.push((await rail(page).boundingBox())!.width);
    labels.push((await box(page, '[data-rail-item="watchlist"] [data-rail-label]')).width);
    await railPress(page, 'right');
  }
  // The label + 122 dp: from the column's start to the label, and its end
  // and the column's. The second is wider than 320 dp allows.
  expect(widths[0]).toBeGreaterThan(496);
  expect(widths[0]).toBe(Math.ceil(labels[0]) + 244);
  expect(labels[1] + 244).toBeGreaterThan(640);
  expect(widths[1]).toBe(640);
});

test("2.C7: where the screen's item isn't on the rail, Left opens it onto home", async ({ page }) => {
  await frame(page, '&current=notifications&bell=0&more=0');
  expect(await railPress(page, 'left')).toEqual(['home']);
  await frame(page, '&current=more&more=0');
  expect(await railPress(page, 'left')).toEqual(['home']);
});

test('2.C7: the items keep their order, more and the bell at the foot over settings', async ({ page }) => {
  await frame(page, '&more=1&unread=2');
  expect(await names(page)).toEqual(['Alex Urban', 'search', 'home', 'movies', 'shows', 'watchlist', 'zap', 'more', 'notifications, 2 unread', 'settings']);
  expect(await item(page, 'more').boundingBox()).toEqual({ x: 96, y: 760, width: 80, height: 80 });
  expect(await item(page, 'notifications').boundingBox()).toEqual({ x: 96, y: 852, width: 80, height: 80 });
  await expect(page).toHaveScreenshot('rail-with-more.png', { clip: RAIL });
});

test("2.C7 15.C7: without the server's notifications the rail has no bell", async ({ page }) => {
  await frame(page, '&more=0&bell=0');
  expect(await names(page)).toEqual(['Alex Urban', 'search', 'home', 'movies', 'shows', 'watchlist', 'zap', 'settings']);
  await expect(page).toHaveScreenshot('rail-no-bell.png', { clip: RAIL });
});

/** The badge as drawn, and its text. */
async function badge(page: Page, unread: number): Promise<{ text: string | null; pixels: string }> {
  await page.evaluate((n) => (window as unknown as { railFrame: { set: (p: unknown) => void } }).railFrame.set({ unread: n }), unread);
  const b = page.locator('[data-rail-badge]');
  if ((await b.count()) === 0) return { text: null, pixels: '' };
  const at = (await b.boundingBox())!;
  const shot = await page.screenshot({ clip: { x: at.x - 4, y: at.y - 4, width: at.width + 8, height: at.height + 8 }, animations: 'disabled' });
  return { text: await b.textContent(), pixels: shot.toString('base64') };
}

test("2.C7 15.C7: the bell's count reads 99+ past 99, and the bell says the exact count", async ({ page }) => {
  await frame(page, '&more=0&unread=120');
  const at100 = await badge(page, 100);
  const at120 = await badge(page, 120);
  const at1000 = await badge(page, 1000);
  const at99 = await badge(page, 99);
  expect([at100.text, at120.text, at1000.text, at99.text]).toEqual(['99+', '99+', '99+', '99']);
  expect(at120.pixels, '120 is drawn as 100 is').toBe(at100.pixels);
  expect(at1000.pixels, '1000 is drawn as 100 is').toBe(at100.pixels);
  expect(at99.pixels, '99 is drawn otherwise').not.toBe(at100.pixels);
  for (const [n, said] of [
    [120, 'notifications, 120 unread'],
    [1, 'notifications, 1 unread'],
    [0, 'notifications'],
  ] as const) {
    await badge(page, n);
    await expect(item(page, 'notifications')).toHaveAttribute('aria-label', said);
  }
  await badge(page, 120);
  await expect(page).toHaveScreenshot('rail-count-99plus.png', { clip: RAIL });
});

test('2.C7 15.C7: the bell with nothing unread is notifications, with no count', async ({ page }) => {
  await frame(page, '&more=0&unread=0');
  await expect(page.locator('[data-rail-badge]')).toHaveCount(0);
  await expect(item(page, 'notifications')).toHaveAttribute('aria-label', 'notifications');
  expect((await badge(page, 2)).text).toBe('2');
});

test("2.C7 15.C7: the badge is cloud-blue with the canvas's dark text, at the bell's corner, closed and open", async ({ page }) => {
  await frame(page, '&more=0&unread=2');
  const closed = await box(page, '[data-rail-badge]');
  // At least 16 dp, 4 dp from the top and 2 dp from the right of the cell.
  expect(closed.width).toBeGreaterThanOrEqual(32);
  expect(closed.height).toBe(32);
  const cell = (await item(page, 'notifications').boundingBox())!;
  expect(closed.y - cell.y).toBe(8);
  expect(cell.x + 80 - (closed.x + closed.width)).toBe(4);
  let p = await picture(page);
  expect(hex(p.at(closed.x + 2, closed.y + 2))).toBe(BLUE);
  expect(near(darkest(p, closed), CANVAS, 4), `its text ${hex(darkest(p, closed))}`).toBe(true);
  await expect(page.locator('[data-rail-badge]')).toHaveAttribute('aria-hidden', 'true');
  await railPress(page, 'left');
  expect(await box(page, '[data-rail-badge]')).toEqual(closed);
  p = await picture(page);
  expect(hex(p.at(closed.x + 2, closed.y + 2))).toBe(BLUE);
});

test('2.C7: a screen reader hears each item as a button by its name, the current one as the current page and no other, in a rail named views', async ({ page }) => {
  await frame(page, '&more=1&unread=2');
  await expect(rail(page)).toHaveAttribute('aria-label', 'views');
  await expect(rail(page).getByRole('button')).toHaveCount(10);
  await expect(rail(page).locator('svg:not([aria-hidden="true"])')).toHaveCount(0);
  for (const current of ['search', 'home', 'movies', 'shows', 'watchlist', 'zap', 'more', 'notifications', 'settings']) {
    await page.evaluate((c) => (window as unknown as { railFrame: { set: (p: unknown) => void } }).railFrame.set({ current: c }), current);
    // The focus on another item.
    await railPress(page, 'left');
    await railPress(page, current === 'settings' ? 'up' : 'down');
    const said = await rail(page)
      .locator('[aria-current]')
      .evaluateAll((els) => els.map((el) => `${el.getAttribute('data-rail-item')} ${el.getAttribute('aria-current')}`));
    expect(said, `${current} current`).toEqual([`${current} page`]);
    await railPress(page, 'right');
  }
});

test('2.C7: the rail opens in 150 ms easing out, growing less with every frame', async ({ page }) => {
  await frame(page, '&more=0');
  await expect(rail(page)).toHaveCSS('transition-duration', '0.15s');
  await expect(rail(page)).toHaveCSS('transition-timing-function', /^(cubic-bezier\(0, 0, 0\.58, 1\)|ease-out)$/);
  // The panel's widening, held at each 25 ms of its way: the time the
  // browser runs it in, whatever the machine's frames.
  const way = await page.evaluate(() => {
    const nav = document.querySelector('nav[data-focus-rail]')!;
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'keyCode', { get: () => 37 });
    window.dispatchEvent(e);
    const widening = nav.getAnimations()[0];
    widening.pause();
    const widths: number[] = [];
    for (let t = 0; t <= 150; t += 25) {
      widening.currentTime = t;
      widths.push(Math.round(nav.getBoundingClientRect().width * 10) / 10);
    }
    const timing = widening.effect!.getComputedTiming();
    return { widths, duration: timing.duration, easing: timing.easing };
  });
  expect(way.duration).toBe(150);
  expect(way.easing).toBe('cubic-bezier(0, 0, 0.58, 1)');
  expect(way.widths[0]).toBe(208);
  expect(way.widths[way.widths.length - 1]).toBe(496);
  // Easing out: each step smaller than the one before.
  const steps = way.widths.slice(1).map((w, i) => w - way.widths[i]);
  for (let i = 1; i < steps.length; i++) expect(steps[i], way.widths.join(', ')).toBeLessThan(steps[i - 1]);
});

test('2.C7: the focused row grows in 150 ms easing out, as the rail opens', async ({ page }) => {
  await frame(page, '&more=0');
  const growing = (await moviesRowAtLeft(page)).moving;
  expect(growing).toEqual([{ what: 'transform', duration: 150, easing: 'cubic-bezier(0, 0, 0.58, 1)' }]);
});

test('2.C7: where the TV asks for less motion, the rail is open at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await frame(page, '&more=0');
  const width = await page.evaluate(() => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'keyCode', { get: () => 37 });
    window.dispatchEvent(e);
    return document.querySelector('nav[data-focus-rail]')!.getBoundingClientRect().width;
  });
  expect(width).toBe(496);
  // The focused row, grown at once, in the same step as the key.
  await frame(page, '&more=0');
  expect(await moviesRowAtLeft(page)).toEqual({ transform: 'matrix(1.02, 0, 0, 1.02, 0, 0)', moving: [] });
});
