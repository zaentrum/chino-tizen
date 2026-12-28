// What lies over settings: a select's list and the list of accounts, the
// report dialog's card, and the toast (docs/chino, 16.3.4 and 16.4.5), as
// chino-androidtv's ChoiceMenu and its toast. A list is a layer of the focus
// engine's: the arrows stay in it, whatever their direction; BACK closes it
// (the screen's), and the screen gives the focus back to what opened it.

import { useEffect, type ReactNode } from 'react';
import { useFocusable } from '@/tv/focus';
import { useCoversTopBar } from '@/state/network';

/** The dimmed screen with a card in its middle. */
export function Over({ label, className, children }: { label: string; className: string; children: ReactNode }): JSX.Element {
  useCoversTopBar();
  return (
    <div data-focus-layer="" className="tv-scrim">
      <div role="dialog" aria-label={label} className={className}>
        {children}
      </div>
    </div>
  );
}

/** One entry of a list. */
export interface Entry {
  key: string;
  name: string;
  /** Under the name: an account's address. */
  line?: string;
  /** The one set now: marked, and the list opens on it. */
  chosen?: boolean;
  onPick: () => void;
}

/** A list over the page under its heading, the chosen entry focused. */
export function ChoiceList({ heading, entries }: { heading: string; entries: Entry[] }): JSX.Element {
  const chosen = entries.some((e) => e.chosen);
  return (
    <Over label={heading} className="tv-list">
      <div aria-hidden className="tv-list-head">
        {heading}
      </div>
      <div className="tv-list-rows">
        {entries.map((entry, i) => (
          <ListRow key={entry.key} entry={entry} first={chosen ? !!entry.chosen : i === 0} />
        ))}
      </div>
    </Over>
  );
}

function ListRow({ entry, first }: { entry: Entry; first: boolean }): JSX.Element {
  // Once a press: the press that opened the list, still held, picks nothing.
  const { ref, focused } = useFocusable({ onEnter: entry.onPick, autoFocus: first, once: true });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="option"
      aria-selected={!!entry.chosen}
      className={`tv-list-row${entry.line ? ' tv-list-row-two' : ''}`}
    >
      <span>{entry.name}</span>
      {entry.line ? <span className="tv-list-line">{entry.line}</span> : null}
    </div>
  );
}

/** How long a toast stays. */
export const TOAST_MS = 5000;

/** A short line at the screen's foot, gone again after TOAST_MS. It takes no
 *  focus. */
export function Toast({ text, onDone }: { text: string; onDone: () => void }): JSX.Element {
  useEffect(() => {
    const timer = window.setTimeout(onDone, TOAST_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <div className="tv-toast">
      <span role="status">{text}</span>
    </div>
  );
}
