// Holds the focus where a screen has nothing to give it to — a title's screen
// while its title is read and where it can't be, a person's page the same way,
// home while it loads and with nothing on it — so that it is never on nothing
// (zaentrum/zaentrum#724). Nothing of it shows: no ring, no fill, and OK on it
// does nothing. An arrow goes where it would go from nothing, and none goes to
// it. It takes the focus only where nothing has it, and what the screen draws
// next in its place takes it the same way.
import type { ReactNode } from 'react';
import { useFocusable } from '@/tv/focus';

export function FocusHold({ children, className }: { children: ReactNode; className?: string }): JSX.Element {
  const { ref } = useFocusable({ autoFocus: 'if-free', autoFocusScroll: false });
  return (
    <div ref={ref} data-focus-hold="" className={className} style={{ outline: 'none' }}>
      {children}
    </div>
  );
}
