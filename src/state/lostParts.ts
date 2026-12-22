// A screen's lost parts (@/lib/lostParts), asked again when the network
// returns, and what comes later drawn without moving what has the focus.
import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { LostParts } from '@/lib/lostParts';
import { keepPlace } from '@/lib/scrollIntoView';
import { useOnReturn } from '@/state/network';
import { focusedElement } from '@/tv/focus';

/**
 * The screen's lost parts. While `whole` is true the screen asks for
 * everything again itself (useReloadOnReturn), and no part is asked alone.
 */
export function useLostParts(whole: boolean): LostParts {
  const [parts] = useState(() => new LostParts());
  const wholeRef = useRef(whole);
  wholeRef.current = whole;
  useOnReturn(
    () => {
      if (!wholeRef.current) parts.back();
    },
    () => parts.lost(),
  );
  return parts;
}

/** The first thing of the page's rows that is on the screen, in part at
 *  least; null where none is. */
function firstInView(): HTMLElement | null {
  const items = document.querySelectorAll<HTMLElement>('[data-page-content] [data-focused]');
  return (
    Array.from(items).find((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return bottom > 0 && top < window.innerHeight;
    }) ?? null
  );
}

/** Draws what came later, and scrolls so that what has the focus is where it
 *  was on the screen, with what arrived above it. */
export function drawInPlace(draw: () => void): void {
  const focused = focusedElement();
  // The rail lies fixed beside the page: with the focus there, or nowhere,
  // it is the first row in view that stays.
  const anchor = focused && !focused.closest('[data-focus-rail]') ? focused : firstInView();
  if (!anchor) draw();
  else keepPlace(anchor, () => flushSync(draw));
}
