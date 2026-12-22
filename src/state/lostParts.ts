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
  useOnReturn(() => {
    if (!wholeRef.current) parts.back();
  });
  return parts;
}

/** The first thing of the page's rows that starts on the screen; null where
 *  none does. Not a row of which only the foot shows: what comes between it and
 *  the next would push everything else down. */
function firstInView(): HTMLElement | null {
  const items = document.querySelectorAll<HTMLElement>('[data-page-content] [data-focused]');
  return (
    Array.from(items).find((el) => {
      const { top } = el.getBoundingClientRect();
      return top >= 0 && top < window.innerHeight;
    }) ?? null
  );
}

/** Draws what came later, and scrolls so that what has the focus is where it
 *  was on the screen, with what arrived above it. */
export function drawInPlace(draw: () => void): void {
  // What has the focus keeps its place, on the rail and in the top bar too,
  // though the rows beside it may then move. Only with the focus nowhere is it
  // the first row on the screen that stays.
  const anchor = focusedElement() ?? firstInView();
  if (!anchor) draw();
  else keepPlace(anchor, () => flushSync(draw));
}
