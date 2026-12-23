// Geometry-based spatial navigation engine for the Tizen TV shell.
//
// Every screen, rail, row and grid drives its D-pad interactivity through this
// module — it is the linchpin of the 10-foot UX. There is ONE global keydown
// listener (installed by <FocusProvider>). Arrow keys move the current focus to
// the nearest registered focusable in that direction (computed from
// getBoundingClientRect: direction filtering + centre-distance + axis-overlap
// scoring, the classic spatial-navigation heuristic). ENTER fires the focused
// element's onEnter. The focused element gets `data-focused="true"` (the shell's
// CSS paints the blue ring off that attribute) and is scrolled into view.
//
// BACK / MEDIA-transport / CHANNEL keys are deliberately NOT consumed here: they
// are routed to per-element subscribers registered via useRemoteKey() so the
// player, Zap and individual screens own those keys while mounted (most-recent
// subscriber wins, mirroring chino-androidtv's onPreviewKeyEvent precedence).
//
// The focus model mirrors chino-androidtv (LibraryScreen / SearchScreen):
//   - an invisible "catcher" focusable (autoFocus) can hold focus on entry so a
//     screen reads as "nothing selected" yet still receives the first key, then
//     hands off — emulate by giving the catcher an onFocus that focusKey()s the
//     real target, or simply autoFocus the intended first element directly;
//   - explicit DOWN-to-first-result handoffs are expressed by focusing a known
//     focusKey from an onEnter / effect (e.g. SearchScreen's search field → first
//     result card);
//   - focus restoration on re-entry is just autoFocus on the element a screen
//     wants to land on (hero Play, search field, …).
//
// A screen that is read line by line says so on what holds its lines
// (`data-focus-lines`): in there UP and DOWN go to the next line, never past a
// short one, and DOWN stays on the last (@/lib/focusLines); from above it,
// DOWN enters it at its first line only. In a grid whose
// columns are lines of their own (`data-focus-columns`: the crew's roles, each
// wrapping in its column) they keep to the column. The last line
// brings the screen's end into view, with what takes no focus under it. A
// part that belongs together (`data-view-whole`: a row with its heading)
// comes into view whole with an item in it, and so does what takes no focus
// right before it (`data-view-with-next`: an addon's facts). A column that
// stands beside the screen (`data-focus-own-column`: the frame's rail) is its
// own for UP and DOWN: on its first and on its last item nothing moves.
//
// After a step back, what has the focus is on the screen, also where the
// browser puts the old scroll place back after the screen is drawn: until the
// next key, a scroll that leaves it outside brings it back into view.
//
// OK acts on its keydown, and a held OK on its repeats - except on an item
// with something for a held OK (`onHold`: a list's row with actions), whose
// OK waits for the key to repeat or be let go, and on one that acts once a
// press (`once`: an action's button, the question before it, a row's
// actions), after which a held key's repeats press nothing (@/lib/okPresses).
// A press of OK belongs to the screen it went down on: on a screen it
// opened, its repeats and its release do nothing (a navigation is a
// popstate: @/router).
//
// What covers the screen - the on-screen keyboard - is a layer: while an
// element with `data-focus-layer` is in the page, only what is in it takes the
// focus, whoever asks for it. An arrow at its edge stays in it, the page
// behind staying where it is, and what arrives behind it waits until it
// closes.
//
// The TV's rail (docs/chino, the frame, 2.5; change 2.C7) is a region of its
// own, `data-focus-rail`: it is open exactly while one of its items has the
// focus, and the region says so (`data-rail-open`, and useRailOpen()). The
// page is everything else. Its keys (@/lib/railKeys) come before the
// screen's own: only a fresh Left from a page item with nothing left of it
// on the page opens it, onto its item marked `data-focus-enter`; the page's
// arrows never reach it, nor its arrows the page; Right and BACK close it,
// back on the page item the Left came from, else on the screen's first focus
// - the item marked `data-focus-first`, or the first in it, else the page's
// first item. OK on its current item (`aria-current="page"`) first puts the
// focus there. A rail item that goes while it has the focus hands it on to
// the next item below it, else the one above. A screen whose BACK leaves the
// app says so (useRemoteKey's `leavesApp`): from an open rail it does
// nothing.

import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { nextPlaced, type Placed } from '@/lib/focusLines';
import { OkPresses } from '@/lib/okPresses';
import { RailKeys, type RailKey, type RailMove } from '@/lib/railKeys';
import { scrollShowing } from '@/lib/scrollIntoView';
import { TVKey } from './keys';

/* ──────────────────────────────  Types  ────────────────────────────────── */

type Direction = 'left' | 'up' | 'right' | 'down';

interface Focusable {
  el: HTMLElement;
  onEnter?: () => void;
  /** What a held OK does; OK then acts on the key's release. */
  onHold?: () => void;
  /** Acts on a fresh press only, never on a held key's repeats. */
  once?: boolean;
  onFocus?: () => void;
  focusKey?: string;
  disabled: boolean;
}

interface RemoteSub {
  /** Key codes this subscriber listens for. */
  codes: number[];
  handler: (e: KeyboardEvent) => void;
  /** Its BACK leaves the app. */
  leavesApp: () => boolean;
}

/* The public engine surface shared through context. It is intentionally plain
   (not React state) — focus is imperative DOM-adjacent state that must not
   re-render the whole tree on every D-pad press. A component observes only its
   own focus, via the `focused` boolean from useFocusable (a tiny per-element
   subscription). */
interface FocusEngine {
  register(f: Focusable): void;
  unregister(el: HTMLElement): void;
  /** Patch mutable fields (onEnter/onHold/once/onFocus/focusKey/disabled) in place. */
  update(el: HTMLElement, patch: Partial<Focusable>): void;
  focus(el: HTMLElement | null, opts?: { scroll?: boolean }): void;
  focusKey(key: string): boolean;
  focusFirst(within?: HTMLElement): boolean;
  /** Per-element focus-change subscription used by useFocusable. */
  subscribe(el: HTMLElement, cb: (focused: boolean) => void): () => void;
  subscribeRemote(sub: RemoteSub): () => void;
  current(): HTMLElement | null;
  /** Brings what has the focus into view again. */
  showCurrent(): void;
  /** The focusKey of what has the focus. */
  currentKey(): string | undefined;
  /** How often an arrow moved the focus. */
  moves(): number;
  /** Whether the rail is open: one of its items has the focus. */
  railOpen(): boolean;
  /** Told each time the rail opens or closes. */
  subscribeRail(cb: (open: boolean) => void): () => void;
}

/* ───────────────────────────  Geometry helpers  ─────────────────────────── */

interface Rect {
  cx: number;
  cy: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
}

// A grid whose columns UP and DOWN keep to (`data-focus-columns`), by a
// number of its own while it is in the page.
const grids = new WeakMap<Element, number>();
let gridsSeen = 0;

/** `el`, and the cell of a grid with columns it stands in, inside `lines`. */
function placed(el: HTMLElement, lines: Element): Placed {
  const box = rectOf(el);
  const grid = el.parentElement ? el.parentElement.closest('[data-focus-columns]') : null;
  if (!grid || !lines.contains(grid)) return { box, cell: null };
  let cell: Element = el;
  while (cell.parentElement && cell.parentElement !== grid) cell = cell.parentElement;
  let n = grids.get(grid);
  if (n === undefined) {
    n = ++gridsSeen;
    grids.set(grid, n);
  }
  const at = cell.getBoundingClientRect();
  return {
    box,
    cell: { box: { left: at.left, right: at.right, top: at.top, bottom: at.bottom }, column: `${n}:${Math.round(at.left)}` },
  };
}

function rectOf(el: HTMLElement): Rect {
  const r = el.getBoundingClientRect();
  return {
    cx: r.left + r.width / 2,
    cy: r.top + r.height / 2,
    left: r.left,
    right: r.right,
    top: r.top,
    bottom: r.bottom,
  };
}

/** Is `el` connected and laid out (non-zero box)? display:none / detached nodes
 *  are skipped so a hidden card never steals focus. */
function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 || r.height > 0;
}

/** The uppermost layer: the last one in the page; null for none. */
function topLayer(): Element | null {
  const layers = document.querySelectorAll('[data-focus-layer]');
  return layers.length > 0 ? layers[layers.length - 1] : null;
}

/** Whether `el` may take the focus: anything may, except behind a layer. */
function inReach(el: HTMLElement, layer: Element | null = topLayer()): boolean {
  return layer === null || layer.contains(el);
}

// 'nearest' keeps a thing visible with the least scroll: the right feel for
// the rows' sideways scroll and the screen's own alike.
function scrollTo(el: Element, block: 'nearest' | 'end' = 'nearest'): void {
  try {
    scrollShowing(el, block);
  } catch {
    /* jsdom / very old runtimes — non-fatal */
  }
}

/** Brings a focused item into view, with the part it belongs to and what
 *  takes no focus right before that; the item itself last, so that it shows
 *  whatever doesn't fit. */
function bringIntoView(el: HTMLElement): void {
  const whole = el.closest('[data-view-whole]');
  if (whole) {
    const before: Element[] = [];
    let e = whole.previousElementSibling;
    while (e && e.hasAttribute('data-view-with-next')) {
      before.unshift(e);
      e = e.previousElementSibling;
    }
    before.forEach((b) => scrollTo(b));
    scrollTo(whole);
  }
  scrollTo(el);
}

const isNavCode = (code: number): boolean =>
  code === TVKey.LEFT ||
  code === TVKey.UP ||
  code === TVKey.RIGHT ||
  code === TVKey.DOWN ||
  code === TVKey.ENTER;

/** The rail's region that holds `el`; null for none. */
const railOf = (el: Element): Element | null => el.closest('[data-focus-rail]');

/** Of the keys the rail answers, the one `e` is; null for another. OK is
 *  the remote's (and a keyboard's) Enter, not the number pad's. */
function railKeyOf(e: KeyboardEvent): RailKey | null {
  switch (e.keyCode || e.which) {
    case TVKey.LEFT:
      return 'left';
    case TVKey.UP:
      return 'up';
    case TVKey.RIGHT:
      return 'right';
    case TVKey.DOWN:
      return 'down';
    case TVKey.ENTER:
      return e.code === 'NumpadEnter' ? 'enter' : 'ok';
    case TVKey.BACK:
      return 'back';
    default:
      return null;
  }
}

/** `list` in the order of the page. */
const inPageOrder = <T extends { el: HTMLElement }>(list: T[]): T[] =>
  list.slice().sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));

/**
 * Score a candidate rect against the origin rect for movement in `dir`.
 * Lower is better; Infinity means "not a candidate in this direction".
 *
 * The heuristic is the one TV spatial-navigation libs converge on:
 *   - the candidate must lie in the requested direction (its centre must be
 *     past the origin centre on the primary axis);
 *   - primary-axis travel distance dominates the score so focus steps to the
 *     nearest row/column first;
 *   - cross-axis offset is added but down-weighted; an OVERLAP test pulls the
 *     score down hard for in-line candidates (keeps you in the same visual
 *     column going up/down a grid, and lands a row→row jump on the card nearest
 *     the current x).
 */
function score(origin: Rect, cand: Rect, dir: Direction): number {
  const horizontal = dir === 'left' || dir === 'right';
  let primary: number; // edge-to-edge gap along the movement axis
  let cross: number; // |offset| on the perpendicular axis (centre-to-centre)
  let overlap: number; // shared extent on the perpendicular axis (px)
  let centreDelta: number; // signed centre travel along the movement axis

  if (horizontal) {
    primary = dir === 'right' ? cand.left - origin.right : origin.left - cand.right;
    cross = Math.abs(cand.cy - origin.cy);
    overlap = Math.min(origin.bottom, cand.bottom) - Math.max(origin.top, cand.top);
    centreDelta = dir === 'right' ? cand.cx - origin.cx : origin.cx - cand.cx;
  } else {
    primary = dir === 'down' ? cand.top - origin.bottom : origin.top - cand.bottom;
    cross = Math.abs(cand.cx - origin.cx);
    overlap = Math.min(origin.right, cand.right) - Math.max(origin.left, cand.left);
    centreDelta = dir === 'down' ? cand.cy - origin.cy : origin.cy - cand.cy;
  }

  // Must actually be in the requested direction. Centre delta is robust to the
  // sub-pixel gaps that make edge-based `primary` slightly negative for
  // adjacent same-row cards.
  if (centreDelta <= 1) return Infinity;

  const primaryDist = Math.max(primary, 0);
  const inLine = overlap > 0;
  const CROSS_WEIGHT = 0.5;
  const OFFLINE_PENALTY = inLine ? 0 : 100000;

  return primaryDist + cross * CROSS_WEIGHT + OFFLINE_PENALTY;
}

/* ─────────────────────────  Engine + key driver  ───────────────────────── */

interface FocusDriver {
  engine: FocusEngine;
  handleKey(e: KeyboardEvent): void;
  /** A key let go. */
  handleKeyUp(e: KeyboardEvent): void;
  /** The keys went elsewhere: a press ends without its keyup. */
  lostKeys(): void;
  /** Another screen shows; `back` where the browser stepped back to it. */
  screenChanged(back: boolean): void;
  /** The page scrolled. */
  scrolled(): void;
}

/** Build the engine and its keydown driver together so the global key handler
 *  can reach `move()` and the remote subscribers (which aren't on the public
 *  engine surface) through shared closures. */
function createDriver(): FocusDriver {
  const registry = new Map<HTMLElement, Focusable>();
  const watchers = new Map<HTMLElement, Set<(focused: boolean) => void>>();
  // remoteSubs is iterated from the END so the most-recently-mounted subscriber
  // (player / overlay) gets first refusal over the underlying screen.
  const remoteSubs: RemoteSub[] = [];
  let currentEl: HTMLElement | null = null;
  let moves = 0;
  const ok = new OkPresses<HTMLElement>();
  // The screen shown: another after each navigation.
  let screen = 0;
  // Stepped back to it, and no key since: the browser's to scroll.
  let steppedBack = false;
  const rail = new RailKeys();
  // The page item a fresh Left opened the rail from, to come back to; null
  // where the rail was opened another way.
  let cameFrom: HTMLElement | null = null;
  // The rail's region that is open; null while it is closed.
  let openRail: Element | null = null;
  // The open rail's items as last seen, top to bottom: where the one with
  // the focus goes, the next one takes it.
  let railShown: HTMLElement[] = [];
  const railWatchers = new Set<(open: boolean) => void>();

  /** The focused item, as OK sees it: null for nothing, or nothing that
   *  takes OK. */
  const okItem = (): Focusable | null => {
    const entry = currentEl ? registry.get(currentEl) : undefined;
    return entry && !entry.disabled ? entry : null;
  };

  /** What OK came to, on the focused item. */
  const okDoes = (does: 'enter' | 'hold' | 'nothing', entry: Focusable | null, e: KeyboardEvent): void => {
    const run = does === 'enter' ? entry?.onEnter : does === 'hold' ? entry?.onHold : undefined;
    if (!run) return;
    e.preventDefault();
    run();
  };

  const notify = (el: HTMLElement, focused: boolean) => {
    const set = watchers.get(el);
    if (set) for (const cb of set) cb(focused);
  };

  /** The rail opens where the focus went into it, and closes where it left
   *  it: in the same step as the focus. */
  const railFollows = () => {
    const region = currentEl ? railOf(currentEl) : null;
    if (region) railShown = railItems(region).map((f) => f.el);
    if (region === openRail) return;
    if (openRail) openRail.removeAttribute('data-rail-open');
    if (region) region.setAttribute('data-rail-open', 'true');
    else cameFrom = null;
    const was = openRail !== null;
    openRail = region;
    if (was !== (region !== null)) for (const cb of railWatchers) cb(region !== null);
  };

  const setCurrent = (el: HTMLElement | null, scroll: boolean) => {
    if (el === currentEl) return;
    const prev = currentEl;
    currentEl = el;
    railFollows();
    if (prev) {
      prev.removeAttribute('data-focused');
      notify(prev, false);
    }
    if (el) {
      el.setAttribute('data-focused', 'true');
      registry.get(el)?.onFocus?.();
      notify(el, true);
      if (scroll) bringIntoView(el);
    }
  };

  const candidates = (): Focusable[] => {
    const out: Focusable[] = [];
    const layer = topLayer();
    for (const f of registry.values()) {
      if (f.disabled || !inReach(f.el, layer) || !isVisible(f.el)) continue;
      out.push(f);
    }
    return out;
  };

  /** What may take the focus on the page: anything but the rail. */
  const pageCandidates = (): Focusable[] => candidates().filter((f) => !railOf(f.el));

  /** What may take the focus in the rail `region`, top to bottom. */
  const railItems = (region: Element): Focusable[] => inPageOrder(candidates().filter((f) => region.contains(f.el)));

  /** Whether `el` may take the focus now. */
  const usable = (el: HTMLElement | null): el is HTMLElement => {
    const f = el ? registry.get(el) : undefined;
    return !!f && !f.disabled && isVisible(f.el) && inReach(f.el);
  };

  /** The rail's item it opens onto (`data-focus-enter`: the current item,
   *  else home), else its first; null where no rail is in reach. */
  const railLanding = (): HTMLElement | null => {
    const regions = document.querySelectorAll('[data-focus-rail]');
    for (let i = 0; i < regions.length; i++) {
      const items = railItems(regions[i]);
      const marked = items.find((f) => f.el.hasAttribute('data-focus-enter'));
      if (marked || items.length > 0) return (marked ?? items[0]).el;
    }
    return null;
  };

  /** First focusable in reading order (top-to-bottom, then left-to-right) —
   *  used for "nothing focused yet" fallback and focusFirst(). An 8px vertical
   *  tolerance keeps a single row's cards sorted left-to-right despite sub-pixel
   *  y jitter. */
  const pickFirst = (list: Focusable[], within?: HTMLElement): Focusable | null => {
    const pool = within ? list.filter((f) => within.contains(f.el)) : list;
    if (pool.length === 0) return null;
    return pool.reduce((a, b) => {
      const ra = rectOf(a.el);
      const rb = rectOf(b.el);
      if (Math.abs(ra.top - rb.top) > 8) return ra.top < rb.top ? a : b;
      return ra.left <= rb.left ? a : b;
    });
  };

  /** Of `list`, what DOWN may reach from an item outside every part read
   *  line by line (inside one, DOWN keeps to its lines): such a part
   *  (`data-focus-lines`) is entered at its first line only, so that an item
   *  further in, in line with the one left, isn't reached past it (settings'
   *  addons, under its last controls). No screen has anything under such a
   *  part, so UP needs no such rule. */
  const enteredDown = (list: Focusable[]): Focusable[] => {
    const firstLines = new Map<Element, number>();
    return list.filter((f) => {
      const lines = f.el.closest('[data-focus-lines]');
      if (!lines) return true;
      let bottom = firstLines.get(lines);
      if (bottom === undefined) {
        const boxes = list.filter((g) => lines.contains(g.el)).map((g) => rectOf(g.el));
        bottom = boxes.reduce((a, b) => (b.top < a.top ? b : a)).bottom;
        firstLines.set(lines, bottom);
      }
      return rectOf(f.el).top < bottom;
    });
  };

  /** UP or DOWN to the next line of `lines`, which hold what has the focus;
   *  false where there is none. */
  const moveInLines = (lines: Element, list: Focusable[], dir: 'up' | 'down'): boolean => {
    const others = list.filter((f) => f.el !== currentEl && lines.contains(f.el));
    const items = others.map((f) => placed(f.el, lines));
    const to = nextPlaced(placed(currentEl!, lines), items, dir);
    if (to >= 0) {
      moves++;
      setCurrent(others[to].el, true);
    }
    if (dir === 'down' && (to < 0 || nextPlaced(items[to], items, 'down') < 0)) {
      scrollTo(lines, 'end');
      bringIntoView(currentEl!);
    }
    return to >= 0;
  };

  /** The nearest of `list` from what has the focus in `dir`; null for none.
   *  No arrow goes to what only holds the focus (`data-focus-hold`). */
  const nearest = (list: Focusable[], dir: Direction): HTMLElement | null => {
    const origin = rectOf(currentEl!);
    let best: HTMLElement | null = null;
    let bestScore = Infinity;
    for (const f of dir === 'down' ? enteredDown(list) : list) {
      if (f.el === currentEl || f.el.hasAttribute('data-focus-hold')) continue;
      const s = score(origin, rectOf(f.el), dir);
      if (s < bestScore) {
        bestScore = s;
        best = f.el;
      }
    }
    return bestScore < Infinity ? best : null;
  };

  /** Whether RIGHT, which would go to `to`, is at the end of a row: what has
   *  the focus lies on a track that scrolls sideways (overflow-x hidden, not
   *  overflow-y: a box that clips both ways is no row), and `to` is nothing in
   *  its line. The focus then stays, instead of going to something above or
   *  below that stands further right. */
  const atRowsEnd = (to: HTMLElement | null): boolean => {
    const track = currentEl!.parentElement;
    if (!track) return false;
    const { overflowX, overflowY } = getComputedStyle(track);
    if (overflowX !== 'hidden' || overflowY === 'hidden') return false;
    if (!to) return true;
    const from = rectOf(currentEl!);
    const there = rectOf(to);
    return Math.min(from.bottom, there.bottom) <= Math.max(from.top, there.top);
  };

  /** An arrow on the page: it moves among the page's items, never into the
   *  rail (which only a fresh Left opens: @/lib/railKeys). */
  const move = (dir: Direction): boolean => {
    const list = pageCandidates();

    // Nothing focused (or the focused node went away, or a layer covers it) →
    // engage the first focusable so a stray arrow always lands somewhere: the
    // page's, else the rail's item it opens onto. So too from what only holds
    // the focus (`data-focus-hold`), where there is something else.
    const holding = !!currentEl && currentEl.hasAttribute('data-focus-hold') && list.length > 1;
    if (!currentEl || holding || !registry.has(currentEl) || !isVisible(currentEl) || !inReach(currentEl)) {
      const first = pickFirst(holding ? list.filter((f) => f.el !== currentEl) : list);
      const to = first ? first.el : railLanding();
      if (to) {
        moves++;
        setCurrent(to, true);
        return true;
      }
      return false;
    }
    if (list.length === 0) return false;

    const lines = dir === 'up' || dir === 'down' ? currentEl!.closest('[data-focus-lines]') : null;
    if (lines && moveInLines(lines, list, dir as 'up' | 'down')) return true;
    // The last line keeps DOWN: what lies lower elsewhere - the rail - is no
    // line of the screen's.
    if (lines && dir === 'down') return false;

    // UP and DOWN from a column of its own (`data-focus-own-column`: the
    // frame's rail) stay in it: on its first and its last item nothing moves,
    // and the key is used up, so that the page doesn't scroll with it.
    const upOrDown = dir === 'up' || dir === 'down';
    const column = upOrDown ? currentEl!.closest('[data-focus-own-column]') : null;
    const best = nearest(column ? list.filter((f) => column.contains(f.el)) : list, dir);
    if (dir === 'right' && atRowsEnd(best)) return true;
    if (best) {
      moves++;
      setCurrent(best, true);
      return true;
    }
    // Nothing that way. In a layer the key is used up too: left to the
    // browser, it would scroll the page that lies behind.
    return column !== null || topLayer() !== null;
  };

  /** The screen's first focus: what it marks as such (`data-focus-first`),
   *  or the first item in what it marks; else the page's first item. Null
   *  where nothing on the page can take the focus. */
  const firstFocus = (): HTMLElement | null => {
    const page = pageCandidates();
    const marks = document.querySelectorAll('[data-focus-first]');
    for (let i = 0; i < marks.length; i++) {
      const mark = marks[i] as HTMLElement;
      const own = page.find((f) => f.el === mark);
      const first = own ?? pickFirst(page, mark);
      if (first) return first.el;
    }
    const first = pickFirst(page);
    return first ? first.el : null;
  };

  /** What the rail's keys need to know of the screen now. */
  const sceneFor = (key: RailKey) => {
    const open = usable(currentEl) && railOf(currentEl) !== null;
    const landing = open || key !== 'left' ? null : railLanding();
    let backLeaves = false;
    if (key === 'back') {
      for (let i = remoteSubs.length - 1; i >= 0; i--) {
        if (remoteSubs[i].codes.indexOf(TVKey.BACK) >= 0) {
          backLeaves = remoteSubs[i].leavesApp();
          break;
        }
      }
    }
    return {
      open,
      rail: open || landing !== null,
      // Nothing focused: the page's first item takes the arrow.
      pageLeft: landing !== null && (!usable(currentEl) || nearest(pageCandidates(), 'left') !== null),
      pageTakes: open && firstFocus() !== null,
      backLeaves,
    };
  };

  /** Out of the rail, back on the page: on the item the rail was opened
   *  from, else the screen's first focus. False where nothing on the page
   *  can take it. */
  const closeRail = (toFirst: boolean): boolean => {
    const to = !toFirst && usable(cameFrom) ? cameFrom : firstFocus();
    if (!to) return false;
    moves++;
    setCurrent(to, true);
    return true;
  };

  /** What the rail's keys came to. */
  const railDoes = (does: RailMove): void => {
    const at = currentEl;
    switch (does) {
      case 'open': {
        const landing = railLanding();
        if (!landing) return;
        moves++;
        setCurrent(landing, false);
        cameFrom = usable(at) ? at : null;
        return;
      }
      case 'up':
      case 'down': {
        const region = at ? railOf(at) : null;
        if (!region) return;
        const items = railItems(region);
        const i = items.findIndex((f) => f.el === at);
        const to = items[does === 'up' ? i - 1 : i + 1];
        if (i < 0 || !to) return;
        moves++;
        setCurrent(to.el, false);
        return;
      }
      case 'close':
        closeRail(false);
        return;
      case 'ok': {
        const entry = at ? registry.get(at) : undefined;
        if (!entry || entry.disabled) return;
        // On the current item the view starts over: the focus first goes to
        // the screen's first focus, which closes the rail.
        if (at!.getAttribute('aria-current') === 'page') closeRail(true);
        ok.lost();
        entry.onEnter?.();
        return;
      }
      default:
        return;
    }
  };

  const engine: FocusEngine = {
    register(f) {
      registry.set(f.el, f);
      // Marks what can take the focus, for the screen tests that measure it.
      f.el.setAttribute('data-focusable', '');
    },
    unregister(el) {
      // The rail as it shows now, where the item going is still in it.
      const region = currentEl === el ? railOf(el) : null;
      if (region && el.isConnected) railShown = railItems(region).map((f) => f.el);
      registry.delete(el);
      watchers.delete(el);
      if (cameFrom === el) cameFrom = null;
      if (currentEl !== el) return;
      // A rail item that goes while it has the focus hands it on, in the same
      // step: to the next item below it as the rail showed them, else the one
      // above; the rail stays open.
      const at = railShown.indexOf(el);
      if (at >= 0) {
        const below = railShown.slice(at + 1).filter((item) => usable(item));
        const above = railShown.slice(0, at).filter((item) => usable(item));
        const to = below.length > 0 ? below[0] : above[above.length - 1];
        if (to) {
          setCurrent(to, false);
          return;
        }
      }
      // Elsewhere, don't auto-jump on unmount — let the screen's autoFocus or
      // the next arrow press re-establish focus. Just clear the pointer so a
      // stale node is never treated as current.
      currentEl = null;
      railFollows();
    },
    update(el, patch) {
      const entry = registry.get(el);
      if (entry) Object.assign(entry, patch);
    },
    focus(el, opts) {
      if (el && (!registry.has(el) || registry.get(el)!.disabled || !inReach(el))) return;
      setCurrent(el, opts?.scroll ?? true);
    },
    focusKey(key) {
      for (const f of registry.values()) {
        if (f.focusKey === key && !f.disabled && isVisible(f.el) && inReach(f.el)) {
          setCurrent(f.el, true);
          return true;
        }
      }
      return false;
    },
    focusFirst(within) {
      // Without a part to look in, the page's first item: not the rail's.
      const page = within ? [] : pageCandidates();
      const f = pickFirst(page.length > 0 ? page : candidates(), within);
      if (f) {
        setCurrent(f.el, true);
        return true;
      }
      return false;
    },
    subscribe(el, cb) {
      let set = watchers.get(el);
      if (!set) {
        set = new Set();
        watchers.set(el, set);
      }
      set.add(cb);
      return () => {
        set!.delete(cb);
      };
    },
    subscribeRemote(sub) {
      remoteSubs.push(sub);
      return () => {
        const i = remoteSubs.indexOf(sub);
        if (i >= 0) remoteSubs.splice(i, 1);
      };
    },
    current: () => currentEl,
    showCurrent() {
      if (currentEl) bringIntoView(currentEl);
    },
    currentKey: () => (currentEl ? registry.get(currentEl)?.focusKey : undefined),
    moves: () => moves,
    railOpen: () => openRail !== null,
    subscribeRail(cb) {
      railWatchers.add(cb);
      return () => {
        railWatchers.delete(cb);
      };
    },
  };

  const handleKey = (e: KeyboardEvent) => {
    const code = e.keyCode || e.which;
    steppedBack = false;

    // 0) The rail's keys, before the screen's: in the open rail every arrow,
    //    OK and BACK is the rail's, and the keys it holds back until they
    //    are let go do nothing anywhere.
    const key = railKeyOf(e);
    const does = key ? rail.keydown(key, e.repeat === true, sceneFor(key)) : 'pass';
    if (does !== 'pass' && does !== 'open') {
      e.preventDefault();
      railDoes(does);
      return;
    }

    // 1) Remote subscribers (BACK / MEDIA / CHANNEL / custom) get first refusal.
    //    Most-recently-mounted wins (iterate from the end). A subscriber that
    //    calls preventDefault ends dispatch — the engine then won't also act on
    //    the key (e.g. an overlay that wants UP/DOWN for itself). For non-nav
    //    keys (BACK/MEDIA/CHANNEL) the engine has nothing to do, so we stop
    //    after delivering to the top subscriber regardless.
    for (let i = remoteSubs.length - 1; i >= 0; i--) {
      const sub = remoteSubs[i];
      if (sub.codes.includes(code)) {
        sub.handler(e);
        if (e.defaultPrevented) return;
        if (!isNavCode(code)) return;
      }
    }

    // A fresh Left with nothing left of it on the page, which the screen
    // didn't take for itself, opens the rail.
    if (does === 'open') {
      e.preventDefault();
      railDoes(does);
      return;
    }

    // 2) Built-in spatial navigation for the D-pad arrows + ENTER.
    switch (code) {
      case TVKey.LEFT:
        if (move('left')) e.preventDefault();
        break;
      case TVKey.UP:
        if (move('up')) e.preventDefault();
        break;
      case TVKey.RIGHT:
        if (move('right')) e.preventDefault();
        break;
      case TVKey.DOWN:
        if (move('down')) e.preventDefault();
        break;
      case TVKey.ENTER: {
        const entry = okItem();
        const item = entry ? { holds: !!entry.onHold, once: !!entry.once } : null;
        okDoes(ok.keydown(entry ? entry.el : null, item, e.repeat === true, screen), entry, e);
        break;
      }
      default:
        break;
    }
  };

  const handleKeyUp = (e: KeyboardEvent) => {
    const key = railKeyOf(e);
    if (key && rail.keyup(key) === 'drop') {
      e.preventDefault();
      return;
    }
    if ((e.keyCode || e.which) !== TVKey.ENTER) return;
    const entry = okItem();
    okDoes(ok.keyup(entry ? entry.el : null, screen), entry, e);
  };

  return {
    engine,
    handleKey,
    handleKeyUp,
    lostKeys: () => {
      ok.lost();
      rail.lost();
    },
    screenChanged: (back) => {
      screen++;
      steppedBack = back;
    },
    scrolled: () => {
      if (!steppedBack || !currentEl) return;
      const box = currentEl.getBoundingClientRect();
      if (box.top < 0 || box.bottom > window.innerHeight) bringIntoView(currentEl);
    },
  };
}

/* ──────────────────────────────  Context  ──────────────────────────────── */

const FocusContext = createContext<FocusEngine | null>(null);

function useEngine(): FocusEngine {
  const e = useContext(FocusContext);
  if (!e) {
    throw new Error('useFocusable / useRemoteKey must be used inside <FocusProvider>');
  }
  return e;
}

// Module-level handle so the imperative helpers (focusKey/focusFirst) can be
// called from outside React (e.g. a route-change effect) without threading the
// engine through props. Set while the single provider is mounted.
let activeEngine: FocusEngine | null = null;

/* ──────────────────────────────  Provider  ─────────────────────────────── */

export function FocusProvider({ children }: { children: ReactNode }): JSX.Element {
  // One driver per provider instance, stable across re-renders.
  const driverRef = useRef<FocusDriver | null>(null);
  if (!driverRef.current) driverRef.current = createDriver();
  const driver = driverRef.current;
  // The helpers work from a screen's first layout effect on: those of the
  // children run before this provider's own, so the engine is known from its
  // render on - the app started on a screen that puts the focus at once.
  activeEngine = driver.engine;

  useLayoutEffect(() => {
    activeEngine = driver.engine;
    const onKey = (e: KeyboardEvent) => driver.handleKey(e);
    const onKeyUp = (e: KeyboardEvent) => driver.handleKeyUp(e);
    const onLost = () => driver.lostKeys();
    // A step back is the browser's own event; the app's navigations make
    // theirs (@/router).
    const onScreen = (e: Event) => driver.screenChanged(e.isTrusted);
    const onScroll = () => driver.scrolled();
    window.addEventListener('scroll', onScroll);
    // capture:true so we see the key before any element's own listeners and can
    // claim arrow/enter before the browser's default focus walk runs.
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onLost);
    window.addEventListener('popstate', onScreen, true);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('popstate', onScreen, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onLost);
      if (activeEngine === driver.engine) activeEngine = null;
    };
  }, [driver]);

  return <FocusContext.Provider value={driver.engine}>{children}</FocusContext.Provider>;
}

/* ────────────────────────────  useFocusable  ───────────────────────────── */

export interface UseFocusableOptions {
  onEnter?: () => void;
  /** What a held OK does (a list's row's actions). OK then acts on the
   *  key's release, where it wasn't held. */
  onHold?: () => void;
  /** Acts on a fresh press of OK only, and a held key's repeats press
   *  nothing after it (an action's button, the question before it, a row's
   *  actions). */
  once?: boolean;
  onFocus?: () => void;
  focusKey?: string;
  /** Takes the focus as it appears; `'if-free'` only where nothing has it
   *  then, so that it stays where the person put it. */
  autoFocus?: boolean | 'if-free';
  /** Scroll the element into view when autoFocus focuses it on mount
   *  (default true). False keeps the page where it is — for a first item
   *  below a header the screen wants seen on entry. */
  autoFocusScroll?: boolean;
  disabled?: boolean;
}

export interface UseFocusableResult {
  /** Attach to the focusable element: `<div ref={ref}>`. */
  ref: (el: HTMLElement | null) => void;
  /** True while this element holds focus — drives any extra in-component
   *  styling on top of the CSS `[data-focused]` ring. */
  focused: boolean;
}

export function useFocusable(opts: UseFocusableOptions = {}): UseFocusableResult {
  const engine = useEngine();
  const elRef = useRef<HTMLElement | null>(null);
  const unsubRef = useRef<(() => void) | undefined>(undefined);
  const [focused, setFocused] = useState(false);

  // Keep the latest callbacks/flags reachable from the stable registry entry
  // without re-registering each render.
  const optsRef = useRef(opts);
  optsRef.current = opts;

  // Puts the node into the engine: as it appears, and again where React mounts
  // the component a second time on the same node (StrictMode, `npm run dev`).
  const attachRef = useRef((el: HTMLElement) => {
    engine.register({
      el,
      onEnter: optsRef.current.onEnter ? () => optsRef.current.onEnter?.() : undefined,
      onHold: optsRef.current.onHold ? () => optsRef.current.onHold?.() : undefined,
      once: !!optsRef.current.once,
      onFocus: optsRef.current.onFocus ? () => optsRef.current.onFocus?.() : undefined,
      focusKey: optsRef.current.focusKey,
      disabled: !!optsRef.current.disabled,
    });
    unsubRef.current = engine.subscribe(el, setFocused);
    if (optsRef.current.autoFocus) {
      // Defer one microtask so all sibling focusables from the same commit
      // are registered first, and layout has settled for scrollIntoView.
      // A resolved promise rather than queueMicrotask, which the engines
      // of the TVs of 2018 to 2020 don't have (Chromium 71).
      void Promise.resolve().then(() => {
        const free = optsRef.current.autoFocus !== 'if-free' || engine.current() === null;
        if (elRef.current === el && engine.current() !== el && free) {
          engine.focus(el, { scroll: optsRef.current.autoFocusScroll !== false });
        }
      });
    }
  });

  // Stable ref callback: register synchronously as the DOM node appears (so
  // geometry is queryable immediately and autoFocus can fire), unregister on
  // detach.
  const refFn = useRef<(el: HTMLElement | null) => void>();
  if (!refFn.current) {
    refFn.current = (el: HTMLElement | null) => {
      const prev = elRef.current;
      if (prev && prev !== el) {
        unsubRef.current?.();
        unsubRef.current = undefined;
        engine.unregister(prev);
      }
      elRef.current = el;
      if (el) attachRef.current(el);
    };
  }

  // Push mutable fields to the engine entry every render so handlers never go
  // stale and a disabled toggle takes effect.
  useLayoutEffect(() => {
    const el = elRef.current;
    if (!el) return;
    engine.update(el, {
      onEnter: opts.onEnter ? () => optsRef.current.onEnter?.() : undefined,
      onHold: opts.onHold ? () => optsRef.current.onHold?.() : undefined,
      once: !!opts.once,
      onFocus: opts.onFocus ? () => optsRef.current.onFocus?.() : undefined,
      focusKey: opts.focusKey,
      disabled: !!opts.disabled,
    });
    if (opts.disabled && engine.current() === el) {
      el.removeAttribute('data-focused');
    }
  });

  // Final cleanup on unmount. StrictMode runs it once on a component that
  // stays, and its ref is not called again: the effect puts the node back.
  useEffect(() => {
    const kept = elRef.current;
    if (kept && !unsubRef.current) attachRef.current(kept);
    return () => {
      const el = elRef.current;
      if (el) {
        unsubRef.current?.();
        unsubRef.current = undefined;
        engine.unregister(el);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return { ref: refFn.current, focused };
}

/* ────────────────────────────  useRemoteKey  ───────────────────────────── */

/**
 * Subscribe to one or more raw remote key codes while the component is mounted.
 * Used by the player (MEDIA_*), Zap (CHANNEL_*) and every screen (BACK). The
 * handler runs BEFORE the engine's built-in arrow/enter navigation; call
 * `e.preventDefault()` inside the handler to stop the engine also acting on the
 * key (e.g. when an overlay wants UP/DOWN for itself).
 *
 * Most-recently-mounted subscriber for a given code fires first — so a player or
 * modal overlay on top of a screen intercepts before the screen does.
 */
export function useRemoteKey(
  keyCode: number | number[],
  handler: (e: KeyboardEvent) => void,
  opts: {
    /** Its BACK leaves the app (home's): from an open rail, with nothing on
     *  the page to go back to, BACK then does nothing. */
    leavesApp?: boolean;
  } = {},
): void {
  const engine = useEngine();
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  const leavesRef = useRef(false);
  leavesRef.current = !!opts.leavesApp;

  // Stabilise the code list so an inline array literal doesn't churn the
  // subscription on every render.
  const codes = Array.isArray(keyCode) ? keyCode : [keyCode];
  const codesKey = codes.join(',');

  useEffect(() => {
    const sub: RemoteSub = {
      codes: codesKey.split(',').map(Number),
      handler: (e) => handlerRef.current(e),
      leavesApp: () => leavesRef.current,
    };
    return engine.subscribeRemote(sub);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, codesKey]);
}

/* ─────────────────────────────  useRailOpen  ────────────────────────────── */

/** Whether the rail is open: one of its items has the focus. */
export function useRailOpen(): boolean {
  const engine = useEngine();
  const [open, setOpen] = useState(() => engine.railOpen());
  useEffect(() => {
    const off = engine.subscribeRail(setOpen);
    setOpen(engine.railOpen());
    return off;
  }, [engine]);
  return open;
}

/* ─────────────────────────  Imperative helpers  ─────────────────────────── */

/** Move focus to the focusable registered with the given focusKey. Returns
 *  false (no-op) if none is registered/visible. */
export function focusKey(key: string): boolean {
  return activeEngine?.focusKey(key) ?? false;
}

/** Move focus to the first focusable in reading order, optionally scoped to a
 *  container. Handy for "DOWN into the first result" after a screen loads. */
export function focusFirst(within?: HTMLElement): boolean {
  return activeEngine?.focusFirst(within) ?? false;
}

/** What has the focus; null for nothing. */
export function focusedElement(): HTMLElement | null {
  return activeEngine?.current() ?? null;
}

/** Brings what has the focus into view again, where what came above it moved
 *  it. */
export function showFocused(): void {
  activeEngine?.showCurrent();
}

/** The focusKey of what has the focus; null for nothing, or an item without
 *  one. */
export function focusedKey(): string | null {
  return activeEngine?.currentKey() ?? null;
}

/** How often the person moved the focus with an arrow: unchanged since a
 *  screen put the focus somewhere, the person has left it there. */
export function focusMoves(): number {
  return activeEngine?.moves() ?? 0;
}
