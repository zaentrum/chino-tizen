// Holds the focus where a screen has nothing to give it to — a title's screen
// while its title is read, and where it can't be — so that it is never on
// nothing (zaentrum/zaentrum#724). Nothing of it shows: no ring, no fill, and
// OK on it does nothing. What the screen draws next in its place takes the
// focus as from nothing.
import type { ReactNode } from 'react';
import { useFocusable } from '@/tv/focus';

export function FocusHold({ children }: { children: ReactNode }): JSX.Element {
  const { ref } = useFocusable({ autoFocus: true, autoFocusScroll: false });
  return (
    <div ref={ref} style={{ outline: 'none' }}>
      {children}
    </div>
  );
}
