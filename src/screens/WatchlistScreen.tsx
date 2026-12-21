// The watchlist HUB — the cross-client lists surface (chino-web's
// WatchlistSection / chino-androidtv's WatchlistScreen.kt parity). Two views
// behind one route:
//
//   HUB  — a title + a "New list" chip, then one horizontal MediaRow per list
//          (the default list first, the rest as returned by /me/watchlists).
//          A "See all" card at the end of each shelf — and ENTER on the shelf's
//          focusable header — opens that list's MORE view.
//   With Separate movies and shows on (16.C25, 8.C18, where the server says
//   features.watchlist_kinds) each list keeps its name and count as its heading
//   over two rows, movies · n then shows · n, each its own answer
//   (?kind=movie, then ?kind=series); MORE is split the same way.
//   MORE — the full poster grid for one list, with a back affordance and
//          rename (any list) + delete (non-default only) actions. BACK returns
//          to the hub.
//
// Data is the @/api watchlist methods: listWatchlists() for the hub, then
// getWatchlist(id) per list to hydrate its items (the membership endpoint only
// yields ids; the client hydrates them). Poster URLs are authorised with a
// stream token minted once on mount (artwork lives in chino-api's stream-token
// group). Create / rename use the shared on-screen keyboard. New lists, renames
// and deletes refresh the hub in place.

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Item, Watchlist } from '@/api/types';
import { api } from '@/api/instance';
import { Frame } from '@/components/Frame';
import { FocusableCard } from '@/components/FocusableCard';
import { Spinner } from '@/components/Spinner';
import KeyboardOverlay from '@/components/KeyboardOverlay';
import { focusKey, focusedKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { navigate, back } from '@/router';
import { useReloadOnReturn } from '@/state/network';
import {
  KIND_ROW_FAILED,
  MOVIES_ROW,
  SHOWS_ROW,
  kindRowName,
  kindRowsShown,
  type KindPart,
} from '@/lib/watchlistKind';
import { watchlistKind, useWatchlistKind } from '@/state/watchlistKind';

/** What the two rows of a list by kind were left on in the overview (8.8.1):
 *  up and down move from row to row, and a row that was left on a card is
 *  entered on that card, where the engine would take the card nearest the one
 *  moved from. Only where the row has been left; before that, between lists
 *  and in the opened list, whose kinds are grids of several lines, the engine
 *  moves. */
function useRowMemory(): { note: (rowId: string, key: string) => () => void } {
  const left = useRef(new Map<string, string>()); // row → the focus key it was left on
  const rowOf = useRef(new Map<string, string>()); // focus key → its row
  const step = (dir: 'up' | 'down') => (e: KeyboardEvent) => {
    const key = focusedKey();
    const row = key ? rowOf.current.get(key) : undefined;
    const at = row ? /^(.*)\|(movies|shows)$/.exec(row) : null;
    if (!at || (dir === 'down') !== (at[2] === 'movies')) return;
    const target = left.current.get(`${at[1]}|${dir === 'down' ? 'shows' : 'movies'}`);
    if (target && focusKey(target)) e.preventDefault();
  };
  useRemoteKey(TVKey.DOWN, step('down'));
  useRemoteKey(TVKey.UP, step('up'));
  return {
    note: (rowId, key) => () => {
      left.current.set(rowId, key);
      rowOf.current.set(key, rowId);
    },
  };
}

type RowNote = (rowId: string, key: string) => () => void;

/** A list plus the items it holds (hydrated). `loading` is true while the
 *  per-list items fetch is in flight (the meta arrives first). */
interface ListEntry {
  list: Watchlist;
  items: Item[];
  loading: boolean;
  /** With Separate movies and shows on: the list's two rows, each as its own
   *  answer left it. */
  parts?: { movies: KindPart<Item>; shows: KindPart<Item> };
  /** The list's items were asked for and did not come. */
  failed?: boolean;
}

const PART_LOADING: KindPart<Item> = { state: 'loading', items: [], count: null };

/** The active name-entry overlay: creating a new list, or renaming one. */
type NameOverlay = { mode: 'create' } | { mode: 'rename'; list: Watchlist };

export default function WatchlistScreen(): JSX.Element {
  const [entries, setEntries] = useState<ListEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streamToken, setStreamToken] = useState<string | undefined>(undefined);
  // null = hub; a list id = that list's MORE (full-grid) view.
  const [openId, setOpenId] = useState<string | null>(null);
  const [overlay, setOverlay] = useState<NameOverlay | null>(null);
  const [name, setName] = useState('');
  // Separate movies and shows: the choice last known on this TV draws the
  // lists at once, and again where the server's answer differs (8.8.1). A
  // server that can't fill a list by kind shows the lists as with it off.
  const kinds = useWatchlistKind();
  const split = kinds.on && kinds.offered !== false;
  // The latest load: an answer to an older one (the setting changed meanwhile) is dropped.
  const load = useRef(0);
  const memory = useRowMemory();

  // Asks for everything again, once, when the network comes back while the
  // lists are not there (failed, or still coming). A list by kind keeps that
  // on its two rows.
  const reloads = useReloadOnReturn(
    entries === null ||
      error !== null ||
      entries.some(
        (e) => e.loading || e.failed || [e.parts?.movies, e.parts?.shows].some((p) => p && p.state !== 'ready'),
      ),
  );

  useEffect(() => {
    void watchlistKind.read();
  }, [reloads]);

  // Mint a stream token for poster artwork (best-effort — posters degrade to a
  // placeholder if it fails).
  useEffect(() => {
    let cancelled = false;
    void api
      .streamToken()
      .then((t) => {
        if (!cancelled) setStreamToken(t);
      })
      .catch(() => {
        /* posters fall back to the card placeholder */
      });
    return () => {
      cancelled = true;
    };
  }, [reloads]);

  // Load the lists, then hydrate each list's items. The meta lands first so the
  // shelves render with their titles immediately; items fill in per-list. Each
  // load has a number: the answer of an older one never replaces a newer one's.
  const failedRef = useRef(false);
  const reload = useCallback(async () => {
    const mine = ++load.current;
    const current = () => load.current === mine;
    setError(null);
    // The lists that did not come are asked again from the loading state, not from the failure.
    if (failedRef.current) {
      failedRef.current = false;
      setEntries(null);
    }
    const update = (id: string, change: (e: ListEntry) => ListEntry) =>
      setEntries((prev) => (prev && current() ? prev.map((e) => (e.list.id === id ? change(e) : e)) : prev));
    try {
      const lists = await api.listWatchlists();
      if (!current()) return;
      setEntries(
        lists.map((list) =>
          split
            ? { list, items: [], loading: false, parts: { movies: PART_LOADING, shows: PART_LOADING } }
            : { list, items: [], loading: true },
        ),
      );
      await Promise.all(
        lists.map(async (list) => {
          if (split) {
            // A list's two rows are asked for one after the other, movies first,
            // and each is drawn as it came (8.8.1).
            for (const kind of ['movie', 'series'] as const) {
              if (!current()) return;
              const key = kind === 'movie' ? 'movies' : 'shows';
              let part: KindPart<Item>;
              try {
                const { items, list: meta } = await api.getWatchlist(list.id, kind);
                part = { state: 'ready', items, count: meta.count ?? items.length };
              } catch {
                part = { state: 'failed', items: [], count: null };
              }
              update(list.id, (e) => ({ ...e, parts: { movies: PART_LOADING, shows: PART_LOADING, ...e.parts, [key]: part } }));
            }
            return;
          }
          try {
            const { list: meta, items } = await api.getWatchlist(list.id);
            update(list.id, () => ({ list: meta, items, loading: false }));
          } catch {
            update(list.id, (e) => ({ ...e, loading: false, failed: true }));
          }
        }),
      );
    } catch {
      if (!current()) return;
      failedRef.current = true;
      setEntries([]);
      setError("Couldn't load your lists.");
    }
  }, [split]);

  useEffect(() => {
    void reload();
  }, [reload, reloads]);

  // BACK: from a MORE view return to the hub; from the hub pop the route.
  useRemoteKey(TVKey.BACK, () => {
    if (overlay) {
      setOverlay(null);
      return;
    }
    if (openId) {
      setOpenId(null);
      return;
    }
    back();
  });

  const openEntry = entries?.find((e) => e.list.id === openId) ?? null;

  // --- list mutations ------------------------------------------------------

  const createList = async (raw: string): Promise<void> => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    try {
      await api.createWatchlist(trimmed);
      await reload();
    } catch {
      setError("Couldn't create that list.");
    }
  };

  const renameList = async (id: string, raw: string): Promise<void> => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    try {
      await api.renameWatchlist(id, trimmed);
      await reload();
    } catch {
      setError("Couldn't rename that list.");
    }
  };

  const deleteList = async (id: string): Promise<void> => {
    try {
      await api.deleteWatchlist(id);
      setOpenId(null);
      await reload();
    } catch {
      setError("Couldn't delete that list.");
    }
  };

  const submitOverlay = (): void => {
    const current = overlay;
    setOverlay(null);
    if (!current) return;
    if (current.mode === 'create') void createList(name);
    else void renameList(current.list.id, name);
  };

  // --- render --------------------------------------------------------------

  return (
    <Frame
      current="watchlist"
      layer={
        // Create / rename name entry — shared on-screen QWERTY.
        overlay ? (
          <KeyboardOverlay
            value={name}
            onChange={setName}
            onSubmit={submitOverlay}
            onClose={() => setOverlay(null)}
            title={overlay.mode === 'create' ? 'New list' : 'Rename list'}
            placeholder="List name"
          />
        ) : null
      }
    >
      <main className="flex-1 overflow-y-auto px-10 py-6">
        {entries == null ? (
          <Spinner label="Loading your lists…" />
        ) : openEntry ? (
          <MoreView
            entry={openEntry}
            streamToken={streamToken}
            onBack={() => setOpenId(null)}
            onSelect={(item) => navigate(`/detail/${item.id}`)}
            onRename={() => {
              setName(openEntry.list.name);
              setOverlay({ mode: 'rename', list: openEntry.list });
            }}
            onDelete={() => void deleteList(openEntry.list.id)}
          />
        ) : (
          <HubView
            entries={entries}
            note={memory.note}
            streamToken={streamToken}
            error={error}
            onNewList={() => {
              setName('');
              setOverlay({ mode: 'create' });
            }}
            onOpenList={(id) => setOpenId(id)}
            onSelect={(item) => navigate(`/detail/${item.id}`)}
          />
        )}
      </main>
    </Frame>
  );
}

/* ──────────────────────────────  Hub  ───────────────────────────────────── */

function HubView({
  entries,
  note,
  streamToken,
  error,
  onNewList,
  onOpenList,
  onSelect,
}: {
  entries: ListEntry[];
  note: RowNote;
  streamToken?: string;
  error: string | null;
  onNewList: () => void;
  onOpenList: (id: string) => void;
  onSelect: (item: Item) => void;
}): JSX.Element {
  return (
    <div>
      <div className="mb-6 flex items-center justify-between">
        <h1 className="font-mono text-3xl font-bold text-text">watchlist</h1>
        <NewListChip onEnter={onNewList} autoFocus={entries.length === 0} />
      </div>

      {error ? <p className="mb-4 text-red">{error}</p> : null}

      {entries.length === 0 && error ? null : entries.length === 0 ? (
        <p className="mt-8 text-muted">
          You don’t have any lists yet. Create one, then save titles with the + button on any movie
          or show.
        </p>
      ) : (
        entries.map((entry, i) => (
          <ListShelf
            key={entry.list.id}
            entry={entry}
            note={note}
            streamToken={streamToken}
            autoFocusFirst={i === 0}
            onOpen={() => onOpenList(entry.list.id)}
            onSelect={onSelect}
          />
        ))
      )}
    </div>
  );
}

/** One hub shelf: a focusable header ("Name · count", ENTER opens MORE), then
 *  the list's poster row capped by a "See all" card — or a hint when empty /
 *  still loading. */
function ListShelf({
  entry,
  note,
  streamToken,
  autoFocusFirst,
  onOpen,
  onSelect,
}: {
  entry: ListEntry;
  note: RowNote;
  streamToken?: string;
  autoFocusFirst: boolean;
  onOpen: () => void;
  onSelect: (item: Item) => void;
}): JSX.Element {
  const { list, items, loading, parts } = entry;
  // Hub shelves are capped — the MORE view shows everything.
  const shelf = items.slice(0, HUB_SHELF_CAP);
  if (parts) {
    // A list by kind (8.8.1): its name and count as the heading, with its
    // movies and its shows as two rows under it. A list with nothing in it
    // shows what it shows with the setting off.
    const shown = kindRowsShown(parts.movies, parts.shows);
    return (
      <section className="mb-8">
        <ShelfHeader list={list} autoFocus={autoFocusFirst} onEnter={onOpen} />
        {shown.loading ? (
          <p className="px-1 py-3 text-sm text-muted">Loading…</p>
        ) : shown.rows.length === 0 ? (
          <p className="px-1 py-3 text-sm text-muted">
            Save titles with the + button on any movie or show.
          </p>
        ) : (
          shown.rows.map((row) => (
            <KindShelf
              key={row}
              name={row === 'movies' ? MOVIES_ROW : SHOWS_ROW}
              rowId={`${list.id}|${row}`}
              note={note}
              part={row === 'movies' ? parts.movies : parts.shows}
              streamToken={streamToken}
              onOpen={onOpen}
              onSelect={onSelect}
            />
          ))
        )}
      </section>
    );
  }
  return (
    <section className="mb-8">
      <ShelfHeader list={list} autoFocus={autoFocusFirst} onEnter={onOpen} />
      {loading ? (
        <p className="px-1 py-3 text-sm text-muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="px-1 py-3 text-sm text-muted">
          Save titles with the + button on any movie or show.
        </p>
      ) : (
        <div className="flex items-stretch space-x-4 overflow-x-hidden py-3">
          {shelf.map((item) => (
            <FocusableCard
              key={item.id}
              item={item}
              streamToken={streamToken}
              onEnter={() => onSelect(item)}
            />
          ))}
          <SeeAllCard onEnter={onOpen} />
        </div>
      )}
    </section>
  );
}

/** One row of a list by kind: its name and its own count ("movies · 4", which
 *  take no focus), then its posters ended by see all, which opens the list. A
 *  row that couldn't load keeps its name, without a count. */
function KindShelf({
  name,
  rowId,
  note,
  part,
  streamToken,
  onOpen,
  onSelect,
}: {
  name: string;
  rowId: string;
  note: RowNote;
  part: KindPart<Item>;
  streamToken?: string;
  onOpen: () => void;
  onSelect: (item: Item) => void;
}): JSX.Element {
  return (
    <div className="mt-2">
      <h3 className="px-3 font-mono text-lg font-semibold text-muted">
        {kindRowName(name, part.state === 'ready' ? part.count : null)}
      </h3>
      {part.state === 'loading' ? (
        <p className="px-1 py-3 text-sm text-muted">Loading…</p>
      ) : part.state === 'failed' ? (
        <p className="px-1 py-3 text-sm text-muted">{KIND_ROW_FAILED}</p>
      ) : (
        <div className="flex items-stretch space-x-4 overflow-x-hidden py-3">
          {part.items.slice(0, HUB_SHELF_CAP).map((item) => (
            <FocusableCard
              key={item.id}
              item={item}
              streamToken={streamToken}
              focusKey={`${rowId}/${item.id}`}
              onFocus={note(rowId, `${rowId}/${item.id}`)}
              onEnter={() => onSelect(item)}
            />
          ))}
          <SeeAllCard onEnter={onOpen} focusKey={`${rowId}/see all`} onFocus={note(rowId, `${rowId}/see all`)} />
        </div>
      )}
    </div>
  );
}

/** Focusable shelf header — "Name · count". ENTER opens the list's MORE view. */
function ShelfHeader({
  list,
  autoFocus,
  onEnter,
}: {
  list: Watchlist;
  autoFocus?: boolean;
  onEnter: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`inline-flex cursor-default select-none items-center space-x-3 rounded-lg px-3 py-2 transition-colors ${
        focused ? 'bg-surface-2' : ''
      }`}
    >
      <h2 className="text-2xl font-semibold text-text">{list.name}</h2>
      {list.count != null ? <span className="text-lg text-muted">· {list.count}</span> : null}
      {list.is_default ? (
        <span className="text-xs uppercase tracking-wide text-muted">Default</span>
      ) : null}
    </div>
  );
}

/** Tile that mirrors a poster card's footprint and opens the MORE view. */
function SeeAllCard({
  onEnter,
  focusKey,
  onFocus,
}: {
  onEnter: () => void;
  focusKey?: string;
  onFocus?: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, focusKey, onFocus });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`flex w-44 shrink-0 cursor-default select-none flex-col items-center justify-center rounded-lg bg-surface-2 transition-transform ${
        focused ? 'scale-105' : ''
      }`}
    >
      {/* Match the 2:3 poster aspect so the card lines up with its neighbours. */}
      <div className="flex h-[16.5rem] w-full flex-col items-center justify-center space-y-2 text-accent">
        <ArrowLeft className="h-7 w-7 rotate-180" />
        <span className="text-lg font-medium">see all</span>
      </div>
    </div>
  );
}

/** The "New list" chip in the hub header. */
function NewListChip({
  onEnter,
  autoFocus,
}: {
  onEnter: () => void;
  autoFocus?: boolean;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`inline-flex cursor-default select-none items-center rounded-full border px-5 py-2.5 text-lg transition-colors ${
        focused ? 'border-accent bg-surface-2 text-accent' : 'border-border-2 bg-surface text-text'
      }`}
    >
      <Plus className="mr-2 h-5 w-5" />
      New list
    </div>
  );
}

/* ──────────────────────────────  More  ──────────────────────────────────── */

function MoreView({
  entry,
  streamToken,
  onBack,
  onSelect,
  onRename,
  onDelete,
}: {
  entry: ListEntry;
  streamToken?: string;
  onBack: () => void;
  onSelect: (item: Item) => void;
  onRename: () => void;
  onDelete: () => void;
}): JSX.Element {
  const { list, items, loading, parts } = entry;
  const shown = parts ? kindRowsShown(parts.movies, parts.shows) : null;
  return (
    <div>
      {/* Header row: back · title · count · rename / delete actions. The default
          list can be renamed but never deleted (chino-api rejects it anyway). */}
      <div className="mb-6 flex items-center">
        <HeaderAction icon={<ArrowLeft className="h-5 w-5" />} label="Back" autoFocus onEnter={onBack} />
        <h1 className="ml-4 text-3xl font-bold text-text">{list.name}</h1>
        {list.count != null ? <span className="ml-4 text-xl text-muted">· {list.count}</span> : null}
        <div className="ml-auto flex items-center space-x-3">
          <HeaderAction icon={<Pencil className="h-5 w-5" />} label="Rename" onEnter={onRename} />
          {!list.is_default ? (
            <HeaderAction
              icon={<Trash2 className="h-5 w-5" />}
              label="Delete"
              danger
              onEnter={onDelete}
            />
          ) : null}
        </div>
      </div>

      {parts && shown ? (
        shown.loading ? (
          <Spinner label="Loading…" fullscreen={false} />
        ) : shown.rows.length === 0 ? (
          <p className="mt-8 text-muted">
            “{list.name}” is empty. Save titles with the + button on any movie or show.
          </p>
        ) : (
          // A list by kind, opened: movies over its movies, then shows over its
          // shows, each in the full grid (8.8.1). Up and down go line by line
          // through both, a short line too.
          <div data-focus-lines="">
            {shown.rows.map((row) => {
              const part = row === 'movies' ? parts.movies : parts.shows;
              return (
                <div key={row} className="mb-6">
                  <h3 className="mb-2 px-1 font-mono text-lg font-semibold text-muted">
                    {kindRowName(row === 'movies' ? MOVIES_ROW : SHOWS_ROW, part.state === 'ready' ? part.count : null)}
                  </h3>
                  {part.state === 'loading' ? (
                    <Spinner label="Loading…" fullscreen={false} />
                  ) : part.state === 'failed' ? (
                    <p className="px-1 py-3 text-sm text-muted">{KIND_ROW_FAILED}</p>
                  ) : (
                    <div className="flex flex-wrap !-mb-4 !-mr-4 [&>*]:mb-4 [&>*]:mr-4 py-2">
                      {part.items.map((item) => (
                        <FocusableCard
                          key={item.id}
                          item={item}
                          streamToken={streamToken}
                          onEnter={() => onSelect(item)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : loading ? (
        <Spinner label="Loading…" fullscreen={false} />
      ) : items.length === 0 ? (
        <p className="mt-8 text-muted">
          “{list.name}” is empty. Save titles with the + button on any movie or show.
        </p>
      ) : (
        // The MORE grid reuses MediaRow's card so progress/watched badges match
        // the rest of the shell; a wrapping flex track gives the full-grid feel
        // (the focus engine scrolls the focused card into view).
        <div className="flex flex-wrap !-mb-4 !-mr-4 [&>*]:mb-4 [&>*]:mr-4 py-2">
          {items.map((item) => (
            <FocusableCard
              key={item.id}
              item={item}
              streamToken={streamToken}
              onEnter={() => onSelect(item)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** A pill-shaped focusable header action (back / rename / delete). */
function HeaderAction({
  icon,
  label,
  danger,
  autoFocus,
  onEnter,
}: {
  icon: JSX.Element;
  label: string;
  danger?: boolean;
  autoFocus?: boolean;
  onEnter: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus });
  return (
    <div
      ref={ref}
      data-focused={focused}
      aria-label={label}
      className={`inline-flex cursor-default select-none items-center space-x-2 rounded-full px-4 py-2 text-base transition-colors ${
        focused ? 'bg-surface-2' : 'bg-surface'
      } ${danger ? 'text-red' : 'text-text'}`}
    >
      {icon}
      <span>{label}</span>
    </div>
  );
}

// Hub shelves preview at most this many posters; the See-all / MORE view shows
// the full list. Mirrors the androidtv HUB_SHELF_CAP. (The hub shelf hand-rolls
// its card track rather than reusing <MediaRow> so it can append the See-all
// card to the end of the row — something the plain row primitive can't do.)
const HUB_SHELF_CAP = 12;
