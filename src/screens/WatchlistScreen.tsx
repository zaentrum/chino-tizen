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
// The empty and couldn't-load states are section 8.10's (@/lib/watchlistStates).
// A row that couldn't load is tried again by itself, later each time, by a wait
// of its own: one ask at a time, none while the TV has no network or the app is
// hidden, and none after the screen is left. Its try again asks at once, and
// starts its wait anew.
//
// Data is the @/api watchlist methods: listWatchlists() for the hub, then
// getWatchlist(id) per list to hydrate its items (the membership endpoint only
// yields ids; the client hydrates them). Poster URLs are authorised with a
// stream token minted once on mount (artwork lives in chino-api's stream-token
// group). Create / rename use the shared on-screen keyboard. New lists, renames
// and deletes refresh the hub in place.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowLeft, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Item, Watchlist } from '@/api/types';
import { api } from '@/api/instance';
import { Frame } from '@/components/Frame';
import { FocusableCard } from '@/components/FocusableCard';
import { Spinner } from '@/components/Spinner';
import KeyboardOverlay from '@/components/KeyboardOverlay';
import { focusKey, focusedKey, showFocused, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { leftHere, openCard } from '@/tv/returning';
import { useReturnToCard } from '@/tv/useReturnToCard';
import type { CardsNow } from '@/lib/returnCard';
import { back } from '@/router';
import { appNetwork, useNetworkConnected, useReloadOnReturn } from '@/state/network';
import { EmptyState } from '@/components/EmptyState';
import { TRY_AGAIN } from '@/lib/contributionContent';
import {
  COULDNT_LOAD_LISTS,
  EMPTY_WATCHLIST_LINE,
  causeOf,
  nothingYet,
  retryDelayMs,
  whereFrom,
  type Cause,
} from '@/lib/watchlistStates';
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

/** Opens the title page of the card at place `at` of row `row`. */
type OpenCard = (row: string, item: Item, at: number) => void;

/** A list plus the items it holds (hydrated). `loading` is true while the
 *  per-list items fetch is in flight (the meta arrives first). */
interface ListEntry {
  list: Watchlist;
  items: Item[];
  loading: boolean;
  /** With Separate movies and shows on: the list's two rows, each as its own
   *  answer left it. */
  parts?: { movies: KindPart<Item>; shows: KindPart<Item> };
  /** The list's items were asked for and did not come: why. */
  failed?: Cause;
}

const PART_LOADING: KindPart<Item> = { state: 'loading', items: [], count: null };

/** One row that is asked for: a list's one row, or with movies and shows
 *  apart one of its two. */
interface RowAt {
  listId: string;
  kind?: 'movie' | 'series';
}

const rowIdOf = ({ listId, kind }: RowAt): string =>
  kind ? `${listId}|${kind === 'movie' ? 'movies' : 'shows'}` : listId;

const tryAgainKey = (rowId: string): string => `${rowId}/${TRY_AGAIN}`;

/** What the opened list's focus keys begin with. */
const MORE = 'more/';

function failedRows(entries: ListEntry[]): RowAt[] {
  const rows: RowAt[] = [];
  for (const { list, failed, parts } of entries) {
    if (failed) rows.push({ listId: list.id });
    if (parts?.movies.state === 'failed') rows.push({ listId: list.id, kind: 'movie' });
    if (parts?.shows.state === 'failed') rows.push({ listId: list.id, kind: 'series' });
  }
  return rows;
}

/** `entry` with each row or part still loading turned into couldn't load:
 *  what was asked for it is no longer waited for. */
function loadingFailed(entry: ListEntry, cause: Cause): ListEntry {
  const { parts } = entry;
  if (!parts) return entry.loading ? { ...entry, loading: false, failed: cause } : entry;
  const part = (p: KindPart<Item>): KindPart<Item> =>
    p.state === 'loading' ? { state: 'failed', items: [], count: null, cause } : p;
  return { ...entry, parts: { movies: part(parts.movies), shows: part(parts.shows) } };
}

/** A row of cards of these lists as it is drawn now, by the name its cards'
 *  focus keys begin with: a list's id, one of its two rows with movies and
 *  shows apart, and in the opened list either behind MORE. */
function cardsOfRow(entries: ListEntry[], row: string): CardsNow {
  const more = row.indexOf(MORE) === 0;
  const [listId, kind] = (more ? row.slice(MORE.length) : row).split('|');
  const entry = entries.find((e) => e.list.id === listId);
  // The hub's rows are capped, the opened list's are not.
  const shown = (items: Item[]) => (more ? items : items.slice(0, HUB_SHELF_CAP)).map((item) => item.id);
  if (!entry) return { ids: [], coming: false };
  // A row that is loading, or couldn't load and is tried again, may still fill.
  if (!kind) return { ids: shown(entry.items), coming: entry.loading || !!entry.failed };
  if (!entry.parts) return { ids: [], coming: false };
  const part = kind === 'movies' ? entry.parts.movies : entry.parts.shows;
  // Neither row is drawn before the movies are there.
  const drawn = !kindRowsShown(entry.parts.movies, entry.parts.shows).loading;
  return { ids: drawn ? shown(part.items) : [], coming: !drawn || part.state !== 'ready' };
}

/** Whether a list came with nothing in it. */
function isEmptyList({ items, loading, failed, parts }: ListEntry): boolean {
  if (parts) return [parts.movies, parts.shows].every((p) => p.state === 'ready' && p.items.length === 0);
  return !loading && !failed && items.length === 0;
}

/** The wait of a row that couldn't load: how often it was tried by itself,
 *  and when it is due again (performance.now's ms). */
interface Wait {
  tries: number;
  due: number;
}

/** Whether the app is shown: a TV hides it as a browser hides a page. */
const isShown = (): boolean => document.visibilityState !== 'hidden';
const onShownChange = (changed: () => void): (() => void) => {
  document.addEventListener('visibilitychange', changed);
  return () => document.removeEventListener('visibilitychange', changed);
};

/** The active name-entry overlay: creating a new list, or renaming one. */
type NameOverlay = { mode: 'create' } | { mode: 'rename'; list: Watchlist };

export default function WatchlistScreen(): JSX.Element {
  const [entries, setEntries] = useState<ListEntry[] | null>(null);
  // Why the lists themselves couldn't load, and what a failed action says.
  const [listsFailed, setListsFailed] = useState<Cause | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streamToken, setStreamToken] = useState<string | undefined>(undefined);
  // null = hub; a list id = that list's MORE (full-grid) view. BACK from a
  // title's page finds the view it was opened from.
  const [openId, setOpenId] = useState<string | null>(() => leftHere().view?.openId ?? null);
  // The list of the card that was opened, for the way back.
  const [leftList] = useState(() => leftHere().card?.row.replace(MORE, '').split('|')[0]);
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
      listsFailed !== null ||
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

  // What the lists hold, for what runs after an await.
  const held = useRef(entries);
  held.current = entries;
  // The rows asked for and unanswered, by id: a row is asked once at a time. A
  // load starts a set of its own, as it drops the answers of the one before.
  const busy = useRef(new Set<string>());
  // Whether a load is under way, and how many loads and rounds of tries ended.
  const loading = useRef(false);
  const [ended, setEnded] = useState(0);
  // The wait of each row that couldn't load, by its id.
  const waits = useRef(new Map<string, Wait>());
  // Leaving the screen ends what is under way: no row is asked after it.
  useEffect(
    () => () => {
      load.current += 1;
    },
    [],
  );
  // A row that filled while its try again had the focus: the focus goes on.
  const handOn = useRef<{ from: string; at: RowAt } | null>(null);

  // Asks for one row and draws what came. A row that was there stays when
  // asking again fails.
  const askRow = useCallback(async (at: RowAt, mine: number): Promise<void> => {
    const row = rowIdOf(at);
    const asked = busy.current;
    if (asked.has(row)) return;
    asked.add(row);
    let got: { list: Watchlist; items: Item[] } | null = null;
    let cause: Cause | null = null;
    try {
      got = await api.getWatchlist(at.listId, at.kind);
    } catch (e) {
      cause = causeOf(e);
    }
    asked.delete(row);
    if (load.current !== mine) return;
    // A row's wait starts anew with each answer it didn't get.
    const wait = waits.current.get(row);
    if (got) waits.current.delete(row);
    else if (wait) wait.due = performance.now() + retryDelayMs(wait.tries);
    const focused = focusedKey();
    const button = tryAgainKey(rowIdOf(at));
    if (got && (focused === button || focused === MORE + button)) handOn.current = { from: focused, at };
    const change = (e: ListEntry): ListEntry => {
      if (at.kind) {
        const key = at.kind === 'movie' ? 'movies' : 'shows';
        const parts = { movies: PART_LOADING, shows: PART_LOADING, ...e.parts };
        if (!got && parts[key].state === 'ready') return e;
        const part: KindPart<Item> = got
          ? { state: 'ready', items: got.items, count: got.list.count ?? got.items.length }
          : { state: 'failed', items: [], count: null, cause: cause! };
        return { ...e, parts: { ...parts, [key]: part } };
      }
      if (got) return { list: got.list, items: got.items, loading: false };
      return !e.loading && !e.failed ? e : { ...e, loading: false, failed: cause! };
    };
    setEntries((prev) =>
      prev && load.current === mine ? prev.map((e) => (e.list.id === at.listId ? change(e) : e)) : prev,
    );
  }, []);

  // Load the lists, then hydrate each list's items. The meta lands first so the
  // shelves render with their titles immediately; items fill in per-list. Each
  // load has a number: the answer of an older one never replaces a newer one's.
  // A row that is drawn already stays drawn until its new answer is there.
  const failedRef = useRef(false);
  const reload = useCallback(
    async (inBackground: boolean) => {
      const mine = ++load.current;
      const current = () => load.current === mine;
      busy.current = new Set();
      loading.current = true;
      setError(null);
      // The lists that did not come are asked again from the loading state, not from the failure.
      if (failedRef.current) {
        failedRef.current = false;
        setListsFailed(null);
        setEntries(null);
      }
      try {
        let lists: Watchlist[];
        try {
          lists = await api.listWatchlists();
        } catch (e) {
          if (!current()) return;
          const had = held.current;
          // Asked again by itself, what is drawn stays. A row still loading
          // then couldn't load: this load dropped the answer it waited for.
          if (inBackground && had && had.length > 0 && had.every((x) => !!x.parts === split)) {
            const cause = causeOf(e);
            setEntries((prev) => (prev && current() ? prev.map((x) => loadingFailed(x, cause)) : prev));
            return;
          }
          failedRef.current = true;
          setEntries([]);
          setListsFailed(causeOf(e));
          return;
        }
        if (!current()) return;
        setEntries((prev) =>
          lists.map((list): ListEntry => {
            const old = prev?.find((e) => e.list.id === list.id);
            if (old && !!old.parts === split) return { ...old, list };
            return split
              ? { list, items: [], loading: false, parts: { movies: PART_LOADING, shows: PART_LOADING } }
              : { list, items: [], loading: true };
          }),
        );
        await Promise.all(
          lists.map(async (list) => {
            if (!split) return askRow({ listId: list.id }, mine);
            // A list's two rows are asked for one after the other, movies first,
            // and each is drawn as it came (8.8.1).
            for (const kind of ['movie', 'series'] as const) {
              if (!current()) return;
              await askRow({ listId: list.id, kind }, mine);
            }
          }),
        );
      } finally {
        if (current()) {
          loading.current = false;
          setEnded((n) => n + 1);
        }
      }
    },
    [split, askRow],
  );

  useEffect(() => {
    void reload(true);
  }, [reload, reloads]);

  // A row's try again asks at once, whatever else is unanswered; with no
  // network it would only fail.
  const tryAgain = useCallback(
    (at: RowAt) => {
      if (appNetwork().connected()) void askRow(at, load.current);
    },
    [askRow],
  );

  // By itself: the rows whose wait is over, one after the other, and none
  // beside a load or an unanswered ask.
  const round = useRef(false);
  const tryDue = useCallback(async () => {
    if (round.current) return;
    const mine = load.current;
    round.current = true;
    try {
      for (const at of failedRows(held.current ?? [])) {
        if (load.current !== mine || loading.current || busy.current.size > 0) return;
        if (!appNetwork().connected() || !isShown()) return;
        const wait = waits.current.get(rowIdOf(at));
        if (!wait || wait.due > performance.now()) continue;
        wait.tries += 1;
        await askRow(at, mine);
      }
    } finally {
      round.current = false;
      setEnded((n) => n + 1);
    }
  }, [askRow]);

  const connected = useNetworkConnected();
  const shown = useSyncExternalStore(onShownChange, isShown);
  useEffect(() => {
    const now = performance.now();
    const rows = entries ? failedRows(entries).map(rowIdOf) : [];
    waits.current.forEach((_, row) => {
      if (rows.indexOf(row) < 0) waits.current.delete(row);
    });
    let next = Infinity;
    for (const row of rows) {
      const wait = waits.current.get(row) ?? { tries: 0, due: now + retryDelayMs(0) };
      waits.current.set(row, wait);
      // Without network a wait stands still, and starts anew with it. Hidden,
      // a row is due as soon as the app shows again.
      if (!connected) wait.due = Infinity;
      else if (!shown) wait.due = 0;
      else if (wait.due === Infinity) wait.due = now + retryDelayMs(wait.tries);
      next = Math.min(next, wait.due);
    }
    if (!connected || !shown || next === Infinity) return undefined;
    if (loading.current || round.current || busy.current.size > 0) return undefined;
    const timer = setTimeout(() => void tryDue(), Math.max(0, Math.ceil(next - now)));
    return () => clearTimeout(timer);
  }, [entries, connected, shown, ended, tryDue]);

  // The try again that had the focus is gone: its row's first card takes it,
  // or, where the row came with nothing, the list's name or back.
  useEffect(() => {
    const to = handOn.current;
    if (!to || !entries) return;
    handOn.current = null;
    const entry = entries.find((e) => e.list.id === to.at.listId);
    if (!entry) return;
    const part = to.at.kind ? entry.parts?.[to.at.kind === 'movie' ? 'movies' : 'shows'] : null;
    const first = (part ? part.items : entry.items)[0];
    const more = to.from.indexOf(MORE) === 0;
    const prefix = more ? MORE : '';
    if (first && focusKey(`${prefix}${rowIdOf(to.at)}/${first.id}`)) return;
    focusKey(more ? `${MORE}back` : `${to.at.listId}/name`);
  }, [entries]);

  // A row above that filled may have moved the focused item off the screen.
  useEffect(() => {
    showFocused();
  }, [entries]);

  // BACK from a title's page: the focus goes back to its card. Meanwhile it
  // stands on back in the opened list, else on the list's name.
  const returning = useReturnToCard(
    entries !== null,
    (row) => cardsOfRow(entries ?? [], row),
    () =>
      focusKey(`${MORE}back`) ||
      focusKey(`${leftList}/name`) ||
      (!!entries?.[0] && focusKey(`${entries[0].list.id}/name`)) ||
      focusKey(CREATE_KEY),
  );
  const open = (row: string, item: Item, at: number): void =>
    openCard(`/detail/${item.id}`, row, item.id, at, openId ? { openId } : undefined);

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
      await reload(false);
    } catch {
      setError("Couldn't create that list.");
    }
  };

  const renameList = async (id: string, raw: string): Promise<void> => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    try {
      await api.renameWatchlist(id, trimmed);
      await reload(false);
    } catch {
      setError("Couldn't rename that list.");
    }
  };

  const deleteList = async (id: string): Promise<void> => {
    try {
      await api.deleteWatchlist(id);
      setOpenId(null);
      await reload(false);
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
            onRetry={tryAgain}
            onBack={() => setOpenId(null)}
            returning={returning}
            onSelect={open}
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
            listsFailed={listsFailed}
            onReload={() => void reload(false)}
            onRetry={tryAgain}
            onNewList={() => {
              setName('');
              setOverlay({ mode: 'create' });
            }}
            onOpenList={(id) => setOpenId(id)}
            returning={returning}
            onSelect={open}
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
  listsFailed,
  onReload,
  onRetry,
  onNewList,
  onOpenList,
  returning,
  onSelect,
}: {
  entries: ListEntry[];
  note: RowNote;
  streamToken?: string;
  error: string | null;
  listsFailed: Cause | null;
  onReload: () => void;
  onRetry: (at: RowAt) => void;
  onNewList: () => void;
  onOpenList: (id: string) => void;
  /** The focus is on its way back to a card: no list's name takes it. */
  returning: boolean;
  onSelect: OpenCard;
}): JSX.Element {
  // The Watchlist empty and no list of one's own: one state for the page (figure 8.12).
  const nothing =
    !listsFailed &&
    (entries.length === 0 || (entries.length === 1 && !!entries[0].list.is_default && isEmptyList(entries[0])));
  // The list's name had the focus and went: create list takes it.
  useEffect(() => {
    if (nothing && !document.querySelector('[data-focused="true"]')) focusKey(CREATE_KEY);
  }, [nothing]);
  return (
    // Read line by line, New list's too: UP from the first row reaches it, and
    // DOWN from any card reaches a row's try again.
    <div data-focus-lines="">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="font-mono text-3xl font-bold text-text">watchlist</h1>
        {/* Create list comes back with the lists (figure 8.13). */}
        {listsFailed ? null : <NewListChip onEnter={onNewList} autoFocus={nothing} />}
      </div>

      {error ? <p className="mb-4 text-red">{error}</p> : null}

      {listsFailed ? (
        <EmptyState
          size="usual"
          error
          words={COULDNT_LOAD_LISTS}
          line={listsFailed.sentence}
          details={listsFailed.details}
          action={{ label: TRY_AGAIN, onEnter: onReload, autoFocus: true }}
        />
      ) : nothing ? (
        <EmptyState size="usual" words={nothingYet('Watchlist', true)} line={EMPTY_WATCHLIST_LINE} />
      ) : (
        <div>
          {entries.map((entry, i) => (
            <ListShelf
              key={entry.list.id}
              entry={entry}
              note={note}
              streamToken={streamToken}
              autoFocusFirst={i === 0 && !returning}
              onOpen={() => onOpenList(entry.list.id)}
              onSelect={onSelect}
              onRetry={onRetry}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** A row that couldn't load: the small empty state in place of its cards. */
function FailedRow({
  cause,
  focusKey,
  onFocus,
  onRetry,
}: {
  cause: Cause;
  focusKey: string;
  onFocus?: () => void;
  onRetry: () => void;
}): JSX.Element {
  return (
    <div data-view-whole="">
      <EmptyState
        size="small"
        error
        words={KIND_ROW_FAILED}
        line={cause.sentence}
        details={cause.details}
        action={{ label: TRY_AGAIN, onEnter: onRetry, focusKey, onFocus }}
      />
    </div>
  );
}

/** An empty list's state, in a row's place or the opened list's. */
function EmptyList({ list, size }: { list: Watchlist; size: 'small' | 'usual' }): JSX.Element {
  return <EmptyState size={size} words={nothingYet(list.name, list.is_default)} line={whereFrom(list.is_default)} />;
}

/** One hub shelf: a focusable header ("Name · count", ENTER opens MORE), then
 *  the list's poster row capped by a "See all" card — or its state when empty,
 *  still loading or not loaded. */
function ListShelf({
  entry,
  note,
  streamToken,
  autoFocusFirst,
  onOpen,
  onSelect,
  onRetry,
}: {
  entry: ListEntry;
  note: RowNote;
  streamToken?: string;
  autoFocusFirst: boolean;
  onOpen: () => void;
  onSelect: OpenCard;
  onRetry: (at: RowAt) => void;
}): JSX.Element {
  const { list, items, loading, failed, parts } = entry;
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
          <EmptyList list={list} size="small" />
        ) : (
          shown.rows.map((row) => {
            const at: RowAt = { listId: list.id, kind: row === 'movies' ? 'movie' : 'series' };
            return (
              <KindShelf
                key={row}
                name={row === 'movies' ? MOVIES_ROW : SHOWS_ROW}
                rowId={rowIdOf(at)}
                note={note}
                part={row === 'movies' ? parts.movies : parts.shows}
                streamToken={streamToken}
                onOpen={onOpen}
                onSelect={onSelect}
                onRetry={() => onRetry(at)}
              />
            );
          })
        )}
      </section>
    );
  }
  return (
    <section className="mb-8">
      <ShelfHeader list={list} autoFocus={autoFocusFirst} onEnter={onOpen} />
      {loading ? (
        <p className="px-1 py-3 text-sm text-muted">Loading…</p>
      ) : failed ? (
        <FailedRow cause={failed} focusKey={tryAgainKey(list.id)} onRetry={() => onRetry({ listId: list.id })} />
      ) : items.length === 0 ? (
        <EmptyList list={list} size="small" />
      ) : (
        <div className="flex items-stretch space-x-4 overflow-x-hidden py-3">
          {shelf.map((item, i) => (
            <FocusableCard
              key={item.id}
              item={item}
              streamToken={streamToken}
              focusKey={`${list.id}/${item.id}`}
              onEnter={() => onSelect(list.id, item, i)}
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
  onRetry,
}: {
  name: string;
  rowId: string;
  note: RowNote;
  part: KindPart<Item>;
  streamToken?: string;
  onOpen: () => void;
  onSelect: OpenCard;
  onRetry: () => void;
}): JSX.Element {
  return (
    <div className="mt-2">
      <h3 className="px-3 font-mono text-lg font-semibold text-muted">
        {kindRowName(name, part.state === 'ready' ? part.count : null)}
      </h3>
      {part.state === 'loading' ? (
        <p className="px-1 py-3 text-sm text-muted">Loading…</p>
      ) : part.state === 'failed' ? (
        <FailedRow
          cause={part.cause!}
          focusKey={tryAgainKey(rowId)}
          onFocus={note(rowId, tryAgainKey(rowId))}
          onRetry={onRetry}
        />
      ) : (
        <div className="flex items-stretch space-x-4 overflow-x-hidden py-3">
          {part.items.slice(0, HUB_SHELF_CAP).map((item, i) => (
            <FocusableCard
              key={item.id}
              item={item}
              streamToken={streamToken}
              focusKey={`${rowId}/${item.id}`}
              onFocus={note(rowId, `${rowId}/${item.id}`)}
              onEnter={() => onSelect(rowId, item, i)}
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
  const { ref, focused } = useFocusable({ onEnter, autoFocus, focusKey: `${list.id}/name` });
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

const CREATE_KEY = 'watchlist/create';

/** The "New list" chip in the hub header. */
function NewListChip({
  onEnter,
  autoFocus,
}: {
  onEnter: () => void;
  autoFocus?: boolean;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus, focusKey: CREATE_KEY });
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
  onRetry,
  onBack,
  returning,
  onSelect,
  onRename,
  onDelete,
}: {
  entry: ListEntry;
  streamToken?: string;
  onRetry: (at: RowAt) => void;
  onBack: () => void;
  /** The focus is on its way back to a card: back doesn't take it. */
  returning: boolean;
  onSelect: OpenCard;
  onRename: () => void;
  onDelete: () => void;
}): JSX.Element {
  const { list, items, loading, failed, parts } = entry;
  const shown = parts ? kindRowsShown(parts.movies, parts.shows) : null;
  return (
    // With something that couldn't load, read line by line: DOWN from back reaches its try again.
    <div data-focus-lines={failedRows([entry]).length > 0 ? '' : undefined}>
      {/* Header row: back · title · count · rename / delete actions. The default
          list can be renamed but never deleted (chino-api rejects it anyway). */}
      <div className="mb-6 flex items-center">
        <HeaderAction icon={<ArrowLeft className="h-5 w-5" />} label="Back" autoFocus={!returning} focusKey={`${MORE}back`} onEnter={onBack} />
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
          <EmptyList list={list} size="usual" />
        ) : (
          // A list by kind, opened: movies over its movies, then shows over its
          // shows, each in the full grid (8.8.1). Up and down go line by line
          // through both, a short line too.
          <div data-focus-lines="">
            {shown.rows.map((row) => {
              const part = row === 'movies' ? parts.movies : parts.shows;
              const at: RowAt = { listId: list.id, kind: row === 'movies' ? 'movie' : 'series' };
              return (
                <div key={row} className="mb-6">
                  <h3 className="mb-2 px-1 font-mono text-lg font-semibold text-muted">
                    {kindRowName(row === 'movies' ? MOVIES_ROW : SHOWS_ROW, part.state === 'ready' ? part.count : null)}
                  </h3>
                  {part.state === 'loading' ? (
                    <Spinner label="Loading…" fullscreen={false} />
                  ) : part.state === 'failed' ? (
                    <FailedRow
                      cause={part.cause!}
                      focusKey={MORE + tryAgainKey(rowIdOf(at))}
                      onRetry={() => onRetry(at)}
                    />
                  ) : (
                    <div className="flex flex-wrap !-mb-4 !-mr-4 [&>*]:mb-4 [&>*]:mr-4 py-2">
                      {part.items.map((item, i) => (
                        <FocusableCard
                          key={item.id}
                          item={item}
                          streamToken={streamToken}
                          focusKey={`${MORE}${rowIdOf(at)}/${item.id}`}
                          onEnter={() => onSelect(`${MORE}${rowIdOf(at)}`, item, i)}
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
      ) : failed ? (
        <EmptyState
          size="usual"
          error
          words={KIND_ROW_FAILED}
          line={failed.sentence}
          details={failed.details}
          action={{
            label: TRY_AGAIN,
            onEnter: () => onRetry({ listId: list.id }),
            focusKey: MORE + tryAgainKey(list.id),
          }}
        />
      ) : items.length === 0 ? (
        <EmptyList list={list} size="usual" />
      ) : (
        // The MORE grid reuses MediaRow's card so progress/watched badges match
        // the rest of the shell; a wrapping flex track gives the full-grid feel
        // (the focus engine scrolls the focused card into view).
        <div className="flex flex-wrap !-mb-4 !-mr-4 [&>*]:mb-4 [&>*]:mr-4 py-2">
          {items.map((item, i) => (
            <FocusableCard
              key={item.id}
              item={item}
              streamToken={streamToken}
              focusKey={`${MORE}${list.id}/${item.id}`}
              onEnter={() => onSelect(`${MORE}${list.id}`, item, i)}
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
  focusKey,
  onEnter,
}: {
  icon: JSX.Element;
  label: string;
  danger?: boolean;
  autoFocus?: boolean;
  focusKey?: string;
  onEnter: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus, focusKey });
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
