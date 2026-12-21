// Search surface for the Tizen TV shell. Rail + top-bar chrome (parity with
// Browse / Watchlist) with the LIVE search field hosted in-line below the top
// bar: activating it opens the on-screen QWERTY (@/components/KeyboardOverlay),
// and every edit re-runs a debounced search. Results are one title grid with a
// "Cast & crew" people row under it, like chino-androidtv ui/search/SearchScreen.kt and
// chino-web's single results grid.
//
// The focus: while the keyboard is open it stays on the keyboard, whatever the
// search finds behind it. As the keyboard closes - done, or BACK - it goes to
// the first result (the first title card, else the first person chip where
// only people match), or back to the field where there is none yet. Results
// that come later take it from the field, but only where the person has left
// it since: a focus they moved stays where it is.
//
// One call per search, api.search (GET /api/v1/search, @/lib/search): the
// titles of SEARCH_TYPES — films and series — ranked together by the server,
// best first, and the people, ranked apart, for the row. The grid shows the
// titles in exactly that order: no client re-rank, no grouping by type.
// Episodes are not asked for; SEARCH_TYPES says how they would be. A
// server older than the search (404) is searched as before: films, then
// series, and people best-effort (an older server without /people just leaves
// the row empty rather than failing the whole search). The 250ms debounce
// matches the reference VM (SearchViewModel.kt) so we don't hammer chino-api
// on every keystroke.
//
// The groups of the server's addons for the same words stand after the
// library's results, or under its message where it has none to show
// (@/components/addons/SearchGroups; docs/chino, addons in the apps, 19.5.1).
// A search that finds no titles and no people shows what addons put in the
// search.empty slot under them (@/components/ExtensionSlot), with the query
// as {q}, as chino-web does — and a search that failed shows none: nothing
// was looked up.
//
// BACK from what a card opened returns to the words and the results, with the
// focus on the card (@/tv/returning): on an addon's card once its group shows
// again, else on the first result, or the field.

import { useCallback, useEffect, useRef, useState } from 'react';
import { Search as SearchIcon } from 'lucide-react';
import type { Item, Person } from '@/api/types';
import { api } from '@/api/instance';
import { SEARCH_TYPES } from '@/lib/search';
import { Frame } from '@/components/Frame';
import FocusableCard from '@/components/FocusableCard';
import Spinner from '@/components/Spinner';
import KeyboardOverlay from '@/components/KeyboardOverlay';
import { ExtensionSlot } from '@/components/ExtensionSlot';
import { SearchGroups } from '@/components/addons/SearchGroups';
import { PersonAvatar } from '@/components/PersonAvatar';
import { focusFirst, focusKey, focusMoves, focusedElement, showFocused, useFocusable, useRemoteKey } from '@/tv/focus';
import { heldFocus } from '@/tv/heldFocus';
import { TVKey } from '@/tv/keys';
import { RETURN_WITHIN_MS, giveBack, keepHere, leftHere, openFrom } from '@/tv/returning';
import { back } from '@/router';
import { useReloadOnReturn } from '@/state/network';

// How many titles a search asks for: films and series together (from a server
// older than the search, each type's list). Matches the SearchViewModel
// PAGE_SIZE — enough to fill the grid without paging.
const PAGE_SIZE = 60;
// Cap the people row. Matches SearchViewModel.PEOPLE_LIMIT.
const PEOPLE_LIMIT = 12;
// Debounce window for live search — same as the reference VM / mobile screen,
// and as the addons' groups wait after a key (@/lib/searchGroups
// GROUP_AFTER_KEY_MS, which says what leans on the two).
const DEBOUNCE_MS = 250;
// The search field's focusKey: focus returns there when the keyboard closes.
const SEARCH_FIELD_KEY = 'search-field';

type SearchState =
  | { kind: 'empty' }
  | { kind: 'searching' }
  | { kind: 'nomatches'; q: string }
  | { kind: 'error'; q: string; message: string }
  | { kind: 'results'; q: string; items: Item[]; people: Person[] };

export default function SearchScreen(): JSX.Element {
  // Back from what a card opened, the words search was left with; else seed
  // the query from ?q= so a deep-link / a navigate('/search?q=…') lands on a
  // pre-run search (the router strips the query, but it stays in the URL).
  const [query, setQuery] = useState(() => {
    const { words } = leftHere();
    if (words !== undefined) return words;
    try {
      return new URLSearchParams(window.location.search).get('q') ?? '';
    } catch {
      return '';
    }
  });
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState<SearchState>({ kind: 'empty' });
  // A stream token authorises the poster <img> URLs (artwork lives in the
  // stream-token group). Best-effort: minted once on mount, posters just render
  // their placeholder if it never arrives.
  const [streamToken, setStreamToken] = useState<string | undefined>(undefined);

  const closeKeyboard = (): void => setEditing(false);

  // BACK: close the keyboard if it's open, otherwise pop the route.
  useRemoteKey(TVKey.BACK, () => {
    if (editing) {
      closeKeyboard();
      return;
    }
    back();
  });

  // How many groups of the server's addons show, and the words the library's
  // search is done for, whatever it found.
  const [groupsShown, setGroupsShown] = useState(0);
  const searchedFor = state.kind === 'empty' || state.kind === 'searching' ? null : state.q;
  // A group that doesn't show within its time doesn't come any more.
  const [groupsOver, setGroupsOver] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setGroupsOver(true), RETURN_WITHIN_MS);
    return () => window.clearTimeout(timer);
  }, []);

  // The focus goes back to the card that opened what BACK returned from.
  // While that card's group, or the library's results, are asked for again,
  // the focus is on the first result, else on the field, at once
  // (zaentrum/zaentrum#724); the card takes it once it shows, where the
  // person hasn't moved it meanwhile. Else the screen puts it where nothing
  // has it - the keyboard closed, the
  // screen opened, the results it was on went: on the first result, else on
  // the field, so that DOWN reaches what the screen offers (the no-match
  // state's addon buttons). Results that come while the field holds it take
  // it, where the person hasn't moved it since the screen put it there.
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const putOnField = useRef<number | null>(null);
  const held = useRef(heldFocus());
  useEffect(() => {
    if (editing) {
      // The person types on: no card of the words before has the focus back.
      keepHere({ focus: undefined });
      return;
    }
    const toCard = giveBack(leftHere().focus?.startsWith('group/') ? !groupsOver : searchedFor === null, held.current.mayGive);
    if (toCard === 'back') return;
    if (toCard === 'waiting') {
      held.current.put(() => (resultsRef.current !== null && focusFirst(resultsRef.current)) || focusKey(SEARCH_FIELD_KEY));
      return;
    }
    const nothing = focusedElement() === null;
    if (!nothing && putOnField.current !== focusMoves()) {
      // On an addon's card while the library's results come above it, say.
      showFocused();
      return;
    }
    if (resultsRef.current && focusFirst(resultsRef.current)) {
      putOnField.current = null;
    } else if (nothing && focusKey(SEARCH_FIELD_KEY)) {
      putOnField.current = focusMoves();
    }
  }, [editing, state, searchedFor, groupsShown, groupsOver]);

  // Asks for everything again, once, when the network comes back while the
  // search has no answer (it failed, or is still going): the stream token and
  // the last words the viewer typed.
  const reloads = useReloadOnReturn(state.kind === 'error' || state.kind === 'searching');

  useEffect(() => {
    let alive = true;
    void api
      .streamToken()
      .then((t) => {
        if (alive) setStreamToken(t);
      })
      .catch(() => {
        /* artwork falls back to the unauthorised placeholder */
      });
    return () => {
      alive = false;
    };
  }, [reloads]);

  // Debounced live search. A per-keystroke timer is reset on every change; the
  // latest run wins via a monotonically increasing token so a slow earlier
  // request can't clobber a newer result.
  const runRef = useRef(0);
  const timerRef = useRef<number | undefined>(undefined);

  const runSearch = useCallback((q: string) => {
    const trimmed = q.trim();
    keepHere({ words: trimmed });
    if (trimmed === '') {
      setState({ kind: 'empty' });
      return;
    }
    setState({ kind: 'searching' });
    const run = ++runRef.current;
    // One search: films and series ranked together, best first, for the one
    // grid as they come — the reference clients render a single results grid
    // rather than per-type shelves — and the people for the "Cast & crew" row.
    // A server older than the search is searched as before (films, then
    // series; people best-effort: 404 → empty row, not a failed search).
    api
      .search({ q: trimmed, types: SEARCH_TYPES, limit: PAGE_SIZE, people: PEOPLE_LIMIT })
      .then(({ items, people }) => {
        if (run !== runRef.current) return; // a newer search superseded this one
        if (items.length === 0 && people.length === 0) {
          setState({ kind: 'nomatches', q: trimmed });
        } else {
          setState({ kind: 'results', q: trimmed, items, people });
        }
      })
      .catch((e: unknown) => {
        if (run !== runRef.current) return;
        setState({ kind: 'error', q: trimmed, message: e instanceof Error ? e.message : 'Search failed' });
      });
  }, []);

  const onQueryChange = useCallback(
    (next: string) => {
      setQuery(next);
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => runSearch(next), DEBOUNCE_MS);
    },
    [runSearch],
  );

  // The network came back: the last words are searched again.
  useEffect(() => {
    if (reloads > 0 && query.trim() !== '') runSearch(query);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloads]);

  // Run the seeded ?q= search once on mount.
  useEffect(() => {
    if (query.trim() !== '') runSearch(query);
    return () => {
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Frame
      current="search"
      layer={
        editing ? (
          <KeyboardOverlay
            value={query}
            onChange={onQueryChange}
            // "Done" closes the keyboard, and the focus goes to the first result:
            // the "done typing → browse" handoff the androidtv IME search action
            // performs.
            onSubmit={closeKeyboard}
            onClose={closeKeyboard}
            title="Search"
            placeholder="Search movies, shows…"
          />
        ) : null
      }
    >
      <div className="flex-1 overflow-y-auto">
        <div className="px-10 py-6" data-focus-lines="">
          {/* In-line live search field: activating opens the QWERTY overlay. */}
          <SearchField value={query} onEnter={() => setEditing(true)} />

          {/* The library's own answer first, then the addons' groups, then
              the addons' buttons - the groups in one place whatever the
              library's answer is, so one that shows stays as that comes. A
              message alone stands in the middle of the room it has. */}
          <div
            className={`mt-8 flex flex-col ${
              groupsShown === 0 && (state.kind === 'empty' || state.kind === 'nomatches' || state.kind === 'error')
                ? 'min-h-[40vh] items-center justify-center text-center'
                : ''
            }`}
          >
            {state.kind === 'results' ? (
              <div ref={resultsRef}>
                <Results query={query} items={state.items} people={state.people} streamToken={streamToken} />
              </div>
            ) : state.kind === 'searching' ? (
              <Spinner label={`Searching for “${query}”…`} fullscreen={false} />
            ) : state.kind === 'nomatches' ? (
              <SearchMessage headline={`No results for “${query}”`} />
            ) : state.kind === 'error' ? (
              <SearchMessage headline="Search failed" hint={state.message} isError />
            ) : (
              <SearchMessage
                headline="Search the library"
                hint="Open the keyboard to look up a movie or show title."
              />
            )}
            <SearchGroups query={query} searchedFor={searchedFor} onShown={setGroupsShown} />
            {state.kind === 'nomatches' ? (
              <div className={groupsShown === 0 ? 'mt-7' : 'mt-8 self-start'}>
                <ExtensionSlot slot="search.empty" vars={{ q: state.q }} />
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </Frame>
  );
}

/** Read-only display of the live query; activating it opens the keyboard. The
 *  leading magnifier + placeholder mirror the top-bar / mobile / web search. */
function SearchField({ value, onEnter }: { value: string; onEnter: () => void }): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, focusKey: SEARCH_FIELD_KEY });
  return (
    <button
      ref={ref}
      type="button"
      data-focused={focused}
      className={`flex h-12 w-full max-w-2xl items-center space-x-3 rounded-lg border bg-surface px-4 text-left outline-none transition-colors ${
        focused ? 'border-accent' : 'border-border-2'
      }`}
    >
      <SearchIcon className="h-5 w-5 shrink-0 text-text" />
      {value ? (
        <span className="truncate text-text">{value}</span>
      ) : (
        <span className="truncate text-muted">Search movies, shows…</span>
      )}
    </button>
  );
}

interface ResultsProps {
  query: string;
  items: Item[];
  people: Person[];
  streamToken?: string;
}

/**
 * Results view: the title grid, then the "Cast & crew" people row under it
 * (9.C16); where only people match, they stand at the top, above the count.
 * Both in the server's order. They take no focus by themselves: the
 * keyboard may still be open over them.
 */
function Results({ query, items, people, streamToken }: ResultsProps): JSX.Element {
  const hasPeople = people.length > 0;
  const countLabel =
    items.length === 1 ? `1 result for “${query}”` : `${items.length} results for “${query}”`;

  const peopleRow = (
    <section>
      <h2 className="mb-4 text-2xl font-semibold text-text">Cast &amp; crew</h2>
      <div className="flex space-x-4 overflow-x-hidden py-2">
        {people.map((person) => (
          <PersonChip
            key={person.id}
            person={person}
            streamToken={streamToken}
            focusKey={`person/${person.id}`}
            onEnter={() => openFrom(`/person/${person.id}`)}
          />
        ))}
      </div>
    </section>
  );

  return (
    <div className="flex flex-col space-y-8">
      {hasPeople && items.length === 0 ? peopleRow : null}

      <section>
        <h2 className="mb-4 text-2xl font-semibold text-text">{countLabel}</h2>
        {items.length === 0 ? (
          <p className="text-muted">No matching titles.</p>
        ) : (
          // Grid wraps to fill the content area; the focus engine handles
          // up/down/left/right between cards geometrically. 1rem around each and py give the
          // focused card's scale-105 room to grow without clipping.
          <div className="flex flex-wrap !-mb-4 !-mr-4 [&>*]:mb-4 [&>*]:mr-4 py-2">
            {items.map((item) => (
              <FocusableCard
                key={item.id}
                item={item}
                streamToken={streamToken}
                focusKey={`title/${item.id}`}
                onEnter={() => openFrom(`/detail/${item.id}`)}
              />
            ))}
          </div>
        )}
      </section>

      {hasPeople && items.length > 0 ? peopleRow : null}
    </div>
  );
}

/**
 * One focusable "Cast & crew" person chip: their portrait (initials without
 * one — chino-web's search cards), the name, and "· N titles". ENTER opens the
 * Person surface. Fixed width so D-pad focus across the row stays sane.
 * Mirrors the androidtv PersonChip.
 */
function PersonChip({
  person,
  streamToken,
  onEnter,
  focusKey,
}: {
  person: Person;
  streamToken?: string;
  onEnter: () => void;
  focusKey: string;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, focusKey });
  const credits = person.credits ?? 0;
  // The portrait is served like a poster (stream-token group): only once the
  // token is there.
  const portrait =
    person.has_profile && streamToken ? api.assetUrl(person.profile_url, streamToken) : undefined;
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`flex w-64 shrink-0 cursor-default select-none items-center space-x-3 rounded-lg border px-3 py-3 transition-colors ${
        focused ? 'border-accent bg-surface-2' : 'border-border-2 bg-surface'
      }`}
    >
      <PersonAvatar name={person.name} src={portrait} size={48} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-text">{person.name}</div>
        <div className="truncate text-sm text-muted">· {creditLabel(credits)}</div>
      </div>
    </div>
  );
}

/** "· N titles" copy, singularising at 1. Matches the Person header label. */
function creditLabel(credits: number): string {
  return credits === 1 ? '1 title' : `${credits} titles`;
}

/** Headline + optional hint for empty / no-match / error states. */
function SearchMessage({ headline, hint, isError }: { headline: string; hint?: string; isError?: boolean }): JSX.Element {
  return (
    <div>
      <p className={`text-2xl font-semibold ${isError ? 'text-red' : 'text-text'}`}>{headline}</p>
      {hint ? <p className="mt-3 text-muted">{hint}</p> : null}
    </div>
  );
}
