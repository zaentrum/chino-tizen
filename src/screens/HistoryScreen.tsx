// The watch history on a page of its own (change 16.C29), opened from settings'
// account group, as chino-androidtv's ui/history draws it: above it the choice
// all, movies, shows; a heading for each year with its total, inside it a
// heading for each month with its count, both opening and closing; a row for
// each viewing, with its day in a boxed square, the poster (an episode's
// still) and the title. The page opens with the current month, else the
// newest, expanded. A month's viewings are read when it is expanded, a page at
// a time. A server without dated viewings has one list in place of the months,
// each row with its date.
//
// Opening a title and coming back keeps what was expanded and read, with the
// focus on the row that opened it.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/api/instance';
import type { Item } from '@/api/types';
import { useAuth } from '@/auth/session';
import { EmptyState } from '@/components/EmptyState';
import { RAIL_SETTINGS_KEY } from '@/components/SideRail';
import { Button, Buttons, SettingsPage } from '@/components/settings/parts';
import { causeOf } from '@/lib/watchlistStates';
import { zoneName } from '@/lib/watchedDay';
import {
  LOAD_AHEAD,
  PAGE,
  dateOfViewing,
  dayOfViewing,
  episodeCode,
  monthHeading,
  monthNow,
  monthsOf,
  oneRowPerFile,
  openingMonth,
  yearHeading,
  yearsOf,
  type HistoryKind,
  type MonthCount,
} from '@/lib/watchHistory';
import * as words from '@/lib/settingsWords';
import { back } from '@/router';
import { focusKey, focusedElement, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { keepHere, leftHere, openFrom } from '@/tv/returning';

const KINDS: { kind: HistoryKind; name: string }[] = [
  { kind: 'all', name: words.HISTORY_ALL },
  { kind: 'movies', name: words.HISTORY_MOVIES },
  { kind: 'shows', name: words.HISTORY_SHOWS },
];

/** What is read of a month. */
interface Read {
  items: Item[];
  loading: boolean;
  more: boolean;
  /** Why the last page couldn't be read: null where nothing failed. */
  failed: { cause: string | null } | null;
}

interface History {
  kind: HistoryKind;
  status: 'loading' | 'ready' | 'listed' | 'failed';
  cause: string | null;
  months: MonthCount[];
  years: string[];
  open: string[];
  read: Record<string, Read>;
  listed: Item[];
  /** The show of an episode, by its id. */
  shows: Record<string, string>;
}

const empty = (kind: HistoryKind): History => ({
  kind,
  status: 'loading',
  cause: null,
  months: [],
  years: [],
  open: [],
  read: {},
  listed: [],
  shows: {},
});

/** The page as it was left to open a title, for the way back to it. */
let left: { account: string; history: History } | null = null;

export default function HistoryScreen(): JSX.Element {
  const { account } = useAuth();
  const sub = account?.sub ?? '';
  // Back from a title: the page as it was, the focus on its row.
  const [from] = useState(() => {
    const key = leftHere().focus;
    const kept = key && left && left.account === sub ? { key, history: left.history } : null;
    left = null;
    return kept;
  });
  const [history, setHistory] = useState<History>(() => from?.history ?? empty('all'));
  const now = useRef(history);
  // Which reading of the months an answer is of.
  const reading = useRef(0);
  const [token, setToken] = useState('');
  const zone = useRef(zoneName());

  const update = (change: (h: History) => History): void => {
    now.current = change(now.current);
    setHistory(now.current);
  };

  const nameShows = (items: Item[], turn: number): void => {
    const asked: Record<string, boolean> = {};
    for (const item of items) {
      const show = item.type === 'episode' ? item.parent_id : undefined;
      if (!show || asked[show] || now.current.shows[show]) continue;
      asked[show] = true;
      api.getItem(show).then(
        (s) => {
          if (turn === reading.current) update((h) => ({ ...h, shows: { ...h.shows, [show]: s.title } }));
        },
        () => undefined, // The episode stands under its own name.
      );
    }
  };

  const readMonth = (month: string): void => {
    const turn = reading.current;
    const had = now.current.read[month];
    if (had && (had.loading || !had.more)) return;
    const items = had ? had.items : [];
    // A failure stays shown while it is tried again, so that its button keeps
    // the focus.
    update((h) => ({ ...h, read: { ...h.read, [month]: { items, loading: true, more: true, failed: had ? had.failed : null } } }));
    api.viewings(month, now.current.kind, zone.current, PAGE, items.length).then(
      (rows) => {
        if (turn !== reading.current) return;
        const count = now.current.months.filter((m) => m.month === month)[0]?.count ?? 0;
        const all = items.concat(rows);
        // The retry's button goes with the failure: the month's heading takes
        // the focus first.
        if (focusedElement()?.closest(`[data-retry="${month}"]`)) focusKey(`history-month-${month}`);
        update((h) => ({
          ...h,
          read: { ...h.read, [month]: { items: all, loading: false, more: rows.length >= PAGE && all.length < count, failed: null } },
        }));
        nameShows(rows, turn);
      },
      (error: unknown) => {
        if (turn !== reading.current) return;
        update((h) => ({
          ...h,
          read: { ...h.read, [month]: { items, loading: false, more: true, failed: { cause: causeOf(error).sentence } } },
        }));
      },
    );
  };

  const readAll = (kind: HistoryKind): void => {
    const turn = ++reading.current;
    // A failure stays shown while it is tried again, so that its button keeps
    // the focus.
    update((h) => ({ ...empty(kind), shows: h.shows, status: h.status === 'failed' && h.kind === kind ? 'failed' : 'loading', cause: h.cause }));
    const failed = (error: unknown) => {
      if (turn === reading.current) update((h) => ({ ...h, status: 'failed', cause: causeOf(error).sentence }));
    };
    api.viewingMonths(kind, zone.current).then((raw) => {
      if (turn !== reading.current) return;
      if (raw === null) {
        api.watched(PAGE).then((rows) => {
          if (turn !== reading.current) return;
          const items = oneRowPerFile(rows);
          update((h) => ({ ...h, status: 'listed', listed: items }));
          nameShows(items, turn);
        }, failed);
        return;
      }
      const months = monthsOf(raw);
      const first = openingMonth(months, monthNow(new Date()));
      update((h) => ({ ...h, status: 'ready', months, years: first ? [first.slice(0, 4)] : [], open: first ? [first] : [] }));
      if (first) readMonth(first);
    }, failed);
  };

  useEffect(() => {
    if (from) {
      keepHere({ focus: undefined });
      // A month that was still being read when the page was left keeps the
      // rows it has, the next page still to be read; one with none is read
      // anew.
      update((h) => {
        const read: Record<string, Read> = {};
        for (const month of Object.keys(h.read)) {
          const was = h.read[month];
          if (!was.loading) read[month] = was;
          else if (was.items.length > 0) read[month] = { ...was, loading: false, more: true };
        }
        return { ...h, read };
      });
      for (const month of now.current.open) if (!now.current.read[month]) readMonth(month);
    } else {
      readAll('all');
    }
    return () => {
      reading.current++;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let here = true;
    api.streamToken().then(
      (t) => {
        if (here) setToken(t);
      },
      () => undefined, // The rows stand without their pictures.
    );
    return () => {
      here = false;
    };
  }, []);

  // Something has the focus at every moment: the row left, else the choice,
  // else (the list without months) its first row, and where that list is
  // empty the rail's Settings.
  const returning = useRef(from?.key ?? null);
  useEffect(() => {
    if (returning.current && focusKey(returning.current)) returning.current = null;
    else if (!focusedElement()) {
      if (focusKey(`history-chip-${history.kind}`) || focusKey('history-row-listed-0')) return;
      if (history.status === 'listed') focusKey(RAIL_SETTINGS_KEY);
    }
  }, [history.status, history.kind, history.listed.length]);

  useRemoteKey(TVKey.BACK, () => back());

  // From a row, and from the choice's first, LEFT goes to the rail; RIGHT
  // stays at the right end. With an empty list there is nothing beside the
  // rail: RIGHT stays on it, rather than reach the search above.
  useRemoteKey([TVKey.LEFT, TVKey.RIGHT], (e) => {
    const el = focusedElement();
    const toLeft = (e.keyCode || e.which) === TVKey.LEFT;
    const bare = now.current.status === 'listed' && now.current.listed.length === 0;
    if (bare && !toLeft && el?.closest('[data-focus-own-column]')) e.preventDefault();
    if (!el?.closest('[data-settings-column]')) return;
    if (el.closest('[data-history-chips]') && (toLeft ? el.previousElementSibling : el.nextElementSibling)) return;
    e.preventDefault();
    if (toLeft) focusKey(RAIL_SETTINGS_KEY);
  });

  const toggleYear = (year: string): void => {
    update((h) => ({ ...h, years: h.years.indexOf(year) >= 0 ? h.years.filter((y) => y !== year) : h.years.concat(year) }));
  };
  const toggleMonth = (month: string): void => {
    const open = now.current.open.indexOf(month) < 0;
    update((h) => ({ ...h, open: open ? h.open.concat(month) : h.open.filter((m) => m !== month) }));
    if (open && !now.current.read[month]) readMonth(month);
  };

  const openTitle = (id: string): void => {
    left = { account: sub, history: now.current };
    openFrom(`/detail/${encodeURIComponent(id)}`);
  };

  const row = (item: Item, key: string, listed: boolean, onFocus?: () => void): ReactNode => (
    <EntryRow
      key={key}
      focusKey={key}
      item={item}
      show={item.parent_id ? history.shows[item.parent_id] : undefined}
      token={token}
      listed={listed}
      onFocus={onFocus}
      onOpen={() => openTitle(item.id)}
    />
  );

  let body: ReactNode;
  if (history.status === 'failed') {
    body = (
      <EmptyState
        size="usual"
        error
        words={words.HISTORY_FAILED}
        line={history.cause}
        action={{ label: words.TRY_AGAIN, onEnter: () => readAll(history.kind) }}
      />
    );
  } else if (history.status === 'loading') {
    body = <GreyRows count={5} />;
  } else if (history.status === 'listed') {
    body = history.listed.length
      ? history.listed.map((item, i) => row(item, `history-row-listed-${i}`, true))
      : <NothingWatched />;
  } else if (history.months.length === 0) {
    body = history.kind === 'all' ? <NothingWatched /> : <EmptyState size="usual" words={words.HISTORY_NO_MATCH} />;
  } else {
    body = yearsOf(history.months).map((year) => {
      const yearOpen = history.years.indexOf(year.year) >= 0;
      return (
        <div key={year.year}>
          <Heading
            focusKey={`history-year-${year.year}`}
            text={yearHeading(year)}
            open={yearOpen}
            level={0}
            onToggle={() => toggleYear(year.year)}
          />
          {yearOpen
            ? year.months.map((m) => {
                const open = history.open.indexOf(m.month) >= 0;
                const read = history.read[m.month];
                const items = read ? read.items : [];
                return (
                  <div key={m.month}>
                    <Heading
                      focusKey={`history-month-${m.month}`}
                      text={monthHeading(m.month)}
                      count={m.count}
                      open={open}
                      level={1}
                      onToggle={() => toggleMonth(m.month)}
                    />
                    {open ? (
                      <>
                        {items.map((item, i) =>
                          row(item, `history-row-${m.month}-${i}`, false, () => {
                            // Near the last row read: the month's next page.
                            if (i >= items.length - LOAD_AHEAD && !now.current.read[m.month]?.failed) readMonth(m.month);
                          }),
                        )}
                        {read && read.failed ? (
                          <div data-retry={m.month} className="tv-history-failed">
                            <p>{words.MONTH_FAILED}</p>
                            {read.failed.cause ? <p className="tv-history-cause">{read.failed.cause}</p> : null}
                            <Buttons>
                              <Button label={words.TRY_AGAIN} onPress={() => readMonth(m.month)} />
                            </Buttons>
                          </div>
                        ) : items.length === 0 && (!read || read.loading) ? (
                          <GreyRows count={2} />
                        ) : null}
                      </>
                    ) : null}
                  </div>
                );
              })
            : null}
        </div>
      );
    });
  }

  return (
    <SettingsPage wide>
      <div data-view-whole="">
        <h1 data-view-with-next="">{words.WATCH_HISTORY}</h1>
        {history.status === 'listed' ? null : (
          <div className="tv-history-chips" data-history-chips="">
            {KINDS.map(({ kind, name }) => (
              <Chip
                key={kind}
                focusKey={`history-chip-${kind}`}
                name={name}
                chosen={history.kind === kind}
                onPick={() => {
                  if (kind !== now.current.kind) readAll(kind);
                }}
              />
            ))}
          </div>
        )}
      </div>
      {body}
    </SettingsPage>
  );
}

function Chip({ name, chosen, focusKey: key, onPick }: { name: string; chosen: boolean; focusKey: string; onPick: () => void }): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onPick, focusKey: key, once: true });
  return (
    <div ref={ref} data-focused={focused} role="button" aria-pressed={chosen} className="tv-button">
      {name}
    </div>
  );
}

/** A year's or a month's heading: OK opens or closes it, the focus on it. */
function Heading({
  text,
  count,
  open,
  level,
  focusKey: key,
  onToggle,
}: {
  text: string;
  count?: number;
  open: boolean;
  level: 0 | 1;
  focusKey: string;
  onToggle: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onToggle, focusKey: key, once: true });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      aria-expanded={open}
      aria-label={count === undefined ? text : `${text}, ${count}`}
      data-level={level}
      className="tv-history-row tv-history-head"
    >
      <span aria-hidden className="tv-history-mark">
        {open ? '▾' : '▸'}
      </span>
      <span>{text}</span>
      {count === undefined ? null : <span className="tv-history-count">{count}</span>}
    </div>
  );
}

/** One viewing: OK opens the title. */
function EntryRow({
  item,
  show,
  token,
  listed,
  focusKey: key,
  onFocus,
  onOpen,
}: {
  item: Item;
  /** An episode's show, where it is known. */
  show?: string;
  token: string;
  /** A row of the list without months: its date at its end, no day. */
  listed: boolean;
  focusKey: string;
  onFocus?: () => void;
  onOpen: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onOpen, onFocus, focusKey: key, once: true });
  const episode = item.type === 'episode';
  const title = episode ? show ?? item.title : item.title;
  const code = episode ? episodeCode(item.season_number, item.episode_number, item.episode_end) : '';
  const day = listed ? dateOfViewing(item.watched_at) : dayOfViewing(item.watched_at);
  const under = episode ? [code, item.title] : [item.year ? String(item.year) : ''];
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      aria-label={[day, title].concat(under).filter(Boolean).join(', ')}
      className={`tv-history-row tv-history-entry${listed ? ' tv-history-listed' : ''}`}
    >
      {listed ? null : <span className="tv-history-day">{day}</span>}
      <span className={`tv-history-picture${episode ? ' tv-history-still' : ''}`}>
        {token ? (
          <img
            src={episode ? api.backdropUrl(item, token) : api.posterUrl(item, token)}
            alt=""
            onError={(e) => {
              e.currentTarget.style.visibility = 'hidden';
            }}
          />
        ) : null}
      </span>
      <span className="tv-history-words">
        <span className="tv-history-title">
          <span className="tv-history-name">{title}</span>
          {!episode && item.year ? <span className="tv-history-year">{item.year}</span> : null}
        </span>
        {episode ? (
          <span className="tv-history-episode">
            {code ? <span className="tv-history-code">{code}</span> : null}
            {code ? <span aria-hidden className="tv-history-dot">·</span> : null}
            <span className="tv-history-name">{item.title}</span>
          </span>
        ) : null}
      </span>
      {listed && day ? <span className="tv-history-date">{day}</span> : null}
    </div>
  );
}

function NothingWatched(): JSX.Element {
  return <EmptyState size="usual" words={words.HISTORY_EMPTY} line={words.HISTORY_EMPTY_LINE} />;
}

/** Grey rows in the shape of the history, while it loads. */
function GreyRows({ count }: { count: number }): JSX.Element {
  const rows = [];
  for (let i = 0; i < count; i++) rows.push(<div key={i} data-grey="" className="tv-history-grey" />);
  return <>{rows}</>;
}
