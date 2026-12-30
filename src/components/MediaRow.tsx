// Horizontal shelf of poster cards. The home / browse / search / watchlist
// shelf primitive, mirroring chino-web's MediaRow + the androidtv LazyRow
// shelves. On TV there's no scrollbar or hover chevron: the @/tv/focus engine
// moves focus LEFT/RIGHT between cards and calls scrollIntoView on the focused
// card, so the row only has to (a) print the section title and (b) lay the
// cards out in a single horizontally-overflowing flex track. overflow-x is
// hidden (not auto) because focus-driven scrollIntoView does the scrolling —
// a visible scrollbar would just be 10-foot clutter.
import type { Item } from '@/api/types';
import { cardKey } from '@/lib/returnCard';
import { FocusableCard } from './FocusableCard';
import { ROW_TITLE } from './cardFaces';

interface MediaRowProps {
  title: string;
  items: Item[];
  /** `at`: the card's place in the row. */
  onSelect: (item: Item, at: number) => void;
  /** Stream token threaded to each card's poster URL. */
  streamToken?: string;
  /** autoFocus the first card of this row (one row per screen should set it). */
  autoFocusFirst?: boolean;
  /** The row's name in its cards' focus keys (@/lib/returnCard), so that a
   *  screen can give one of them the focus. */
  row?: string;
  /** The title in the monospace face (home's five rows, 4.C10). */
  mono?: boolean;
}

export function MediaRow({
  title,
  items,
  onSelect,
  streamToken,
  autoFocusFirst = false,
  row,
  mono = false,
}: MediaRowProps) {
  // Empty shelves collapse entirely — same as web's `if (items.length === 0)
  // return null`, so a zeroed filter / missing rail doesn't leave a bare title.
  if (items.length === 0) return null;
  return (
    <div className="mb-8">
      <h2 className={`mb-4 ${ROW_TITLE}${mono ? ' font-mono' : ''}`}>{title}</h2>
      {/* 1rem between cards and py-3 give the focused card's scale-105 room to grow without
          clipping; overflow-x-hidden because the focus engine scrolls. */}
      <div className="flex space-x-4 overflow-x-hidden py-3">
        {items.map((item, i) => (
          <FocusableCard
            key={item.id}
            item={item}
            streamToken={streamToken}
            autoFocus={autoFocusFirst && i === 0}
            focusKey={row ? cardKey(row, item.id) : undefined}
            onEnter={() => onSelect(item, i)}
          />
        ))}
      </div>
    </div>
  );
}

export default MediaRow;
