// Notices — what addons told the signed-in person ("your title is ready"),
// newest first. Reached from the top bar's bell, which counts the unread; the
// list is the shared one (@/state/notices), asked for again on entry. The
// portal's bell (zaentrum-portal src/shell/NoticesBell.tsx) on a 10-foot
// screen:
//
//   ┌──────┬───────────────────────────────────────────────────────┐
//   │ Side │ TopBar (search · notices · account)                    │
//   │ Rail ├───────────────────────────────────────────────────────┤
//   │      │ notifications                           mark all read  │
//   │      │ ▌Example · 5m                                [Delete]  │
//   │      │ ▌Your title is ready                                   │
//   │      │ ▌It is in your library now.                            │
//   │      │ ▌open title                                            │
//   └──────┴───────────────────────────────────────────────────────┘
//
// Each notice shows whom it is from and when, its title and its body: the
// addon's plain text, the body's line breaks kept (@/lib/notices). A TV
// cannot show a web page, so a notice's link is not followed — its text
// stands alone. An unread one carries the accent bar.
//
// Focus lands on the newest; back from what a notice opened, on that notice.
// UP/DOWN walk the list, RIGHT reaches a notice's Delete. ENTER opens a
// notice: it is read, and one about a title opens that title's detail screen
// ("open title" says so); else one that names a page of its addon's opens that page
// in the app ("open page"), where the person's list names it as a page for
// one thing (docs/chino, addons in the apps, 19.5.6) - one whose page the
// server no longer offers is only read. mark all read shows while any is
// unread. After a delete focus moves to the next notice's Delete, else the
// one before, else the bell — a run of deletes is a run of ENTERs. BACK pops
// the route.

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Trash2 } from 'lucide-react';
import { Frame } from '@/components/Frame';
import { NOTICES_BELL_KEY } from '@/components/TopBar';
import { Spinner } from '@/components/Spinner';
import { EmptyState } from '@/components/EmptyState';
import { focusKey, focusedElement, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { back } from '@/router';
import { noticesStore, useNotices } from '@/state/notices';
import { useReloadOnReturn } from '@/state/network';
import { useContributions } from '@/state/contributions';
import { OPEN_PAGE, noticePage } from '@/lib/addonPages';
import { keepHere, leftHere, openFrom } from '@/tv/returning';
import {
  NOTICE_WORDS,
  ageText,
  deleteLabel,
  focusAfterRemoval,
  fromText,
  noticeItemRoute,
  type Notice,
} from '@/lib/notices';

const rowKey = (id: string): string => `notice:${id}`;
const deleteKey = (id: string): string => `notice-delete:${id}`;

export default function NoticesScreen(): JSX.Element {
  const list = useNotices();
  // The pages a notice may open: the person's list, as the TV shows it.
  const { contributions } = useContributions();
  // Where a notice leads: its title first, else its page; null for nowhere.
  const leadsTo = (n: Notice): string | null => noticeItemRoute(n) ?? noticePage(n, contributions);
  // The entry's own ask has answered (or not got through): until then, a
  // list not read yet is loading; after, it is nothing to show.
  const [asked, setAsked] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useRemoteKey(TVKey.BACK, () => back());

  // Ask again on entry — the bell's count may be a minute old — and keep the
  // ages current while the screen is open.
  // When the network comes back with no list to show, it asks at once, not at
  // the next poll.
  const reloads = useReloadOnReturn(list === null);
  useEffect(() => {
    let alive = true;
    setAsked(false);
    void noticesStore.refresh().then(() => {
      if (alive) setAsked(true);
    });
    return () => {
      alive = false;
    };
  }, [reloads]);
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(tick);
  }, []);
  useEffect(() => {
    setNow(Date.now());
  }, [list]);

  // The notice focus lands on: the one that opened what BACK returned from,
  // else the newest, when the screen first has a list to show — and only
  // then. One that arrives later, or comes back (a delete chino-api did not
  // make), takes no focus.
  const landing = useRef<string | null | undefined>(undefined);
  if (landing.current === undefined && list) {
    const from = leftHere().focus;
    const opened = list.notices.find((n) => rowKey(n.id) === from);
    landing.current = opened ? opened.id : list.notices[0]?.id ?? null;
    if (from) keepHere({ focus: undefined });
  }
  const landOn = landing.current;
  useEffect(() => {
    if (landing.current) landing.current = null;
  });

  // The notice that has the focus, or last had it. Where the list read again
  // drops it and leaves nothing focused - it went while what it opened was
  // shown - the focus lands as after a delete: on the next notice, else the
  // one before, else the bell.
  const focusedNotice = useRef<string | null>(null);
  const shown = useRef(list);
  useEffect(() => {
    const before = shown.current;
    shown.current = list;
    const id = focusedNotice.current;
    if (!before || !list || !id || focusedElement() !== null) return;
    if (list.notices.some((n) => n.id === id)) return;
    const i = before.notices.findIndex((n) => n.id === id);
    if (i < 0) return;
    const still = (n: Notice): boolean => list.notices.some((m) => m.id === n.id);
    const next = before.notices.slice(i + 1).find(still) ?? before.notices.slice(0, i).reverse().find(still);
    focusKey(next ? rowKey(next.id) : NOTICES_BELL_KEY);
  }, [list]);

  const open = (n: Notice): void => {
    noticesStore.read(n.id);
    const route = leadsTo(n);
    if (route) openFrom(route);
  };

  const remove = (n: Notice): void => {
    if (!list) return;
    // Focus moves first, while the notice that takes it is where it was.
    const next = focusAfterRemoval(list, n.id);
    focusKey(next ? deleteKey(next) : NOTICES_BELL_KEY);
    noticesStore.remove(n.id);
  };

  const readAll = (): void => {
    // The button goes once nothing is unread: focus moves to the newest.
    const first = list?.notices[0];
    if (first) focusKey(rowKey(first.id));
    noticesStore.readAll();
  };

  return (
    <Frame current="notifications">
      <main className="flex-1 overflow-y-auto px-10 py-6">
        <div className="flex max-w-6xl flex-col">
          {/* As tall with mark all read as without: the list stays put when it goes. */}
          <div className="mb-6 flex min-h-[3.1rem] items-center justify-between">
            <h1 className="text-3xl font-bold text-text">{NOTICE_WORDS.title}</h1>
            {list && list.unread > 0 ? <ReadAllButton onEnter={readAll} /> : null}
          </div>

          {list === null ? (
            asked ? null : <Spinner label="Loading notices…" fullscreen={false} />
          ) : !list.available ? null : list.notices.length === 0 ? (
            <EmptyState words={NOTICE_WORDS.none} />
          ) : (
            <ul className="flex flex-col space-y-4">
              {list.notices.map((n) => (
                <NoticeRow
                  key={n.id}
                  notice={n}
                  leads={noticeItemRoute(n) ? NOTICE_WORDS.openTitle : leadsTo(n) ? OPEN_PAGE : null}
                  now={now}
                  autoFocus={n.id === landOn}
                  onOpen={() => open(n)}
                  onDelete={() => remove(n)}
                  onFocus={() => {
                    focusedNotice.current = n.id;
                  }}
                />
              ))}
            </ul>
          )}
        </div>
      </main>
    </Frame>
  );
}

/** One notice: a focusable card — whom from · when, the title, the body,
 *  and where it leads: "open title" for a title, "open page" for a page of its
 *  addon's — and its Delete to the right. */
function NoticeRow({
  notice,
  leads,
  now,
  autoFocus,
  onOpen,
  onDelete,
  onFocus,
}: {
  notice: Notice;
  /** The words of where OK leads; null for nowhere. */
  leads: string | null;
  now: number;
  autoFocus: boolean;
  onOpen: () => void;
  onDelete: () => void;
  /** The notice or its Delete takes the focus. */
  onFocus: () => void;
}): JSX.Element {
  const row = useFocusable({ onEnter: onOpen, onFocus, autoFocus, focusKey: rowKey(notice.id) });
  const del = useFocusable({ onEnter: onDelete, onFocus, focusKey: deleteKey(notice.id) });
  const unread = notice.readAt === null;
  const age = ageText(notice.createdAt, now);
  return (
    <li className="flex items-start space-x-4">
      <div
        ref={row.ref}
        data-focused={row.focused}
        className={`flex min-w-0 flex-1 cursor-default select-none flex-col space-y-1 border-l-4 px-5 py-4 transition-colors ${
          unread ? 'border-accent' : 'border-transparent'
        } ${row.focused ? 'bg-surface-2' : 'bg-surface'}`}
      >
        <div className="flex items-center space-x-2 text-base text-muted">
          <span className="truncate">{fromText(notice)}</span>
          {age ? <span className="shrink-0">· {age}</span> : null}
        </div>
        <p className={`break-words text-xl ${unread ? 'font-semibold text-fg' : 'text-text'}`}>
          {unread ? <span className="sr-only">{NOTICE_WORDS.unread} </span> : null}
          {notice.title}
        </p>
        {notice.body ? (
          <p className="whitespace-pre-line break-words text-lg text-muted">{notice.body}</p>
        ) : null}
        {leads ? (
          <span className="!mt-2 inline-flex items-center text-base text-accent" data-leads="">
            {leads}
            <ChevronRight className="ml-1 h-4 w-4" />
          </span>
        ) : null}
      </div>
      <div
        ref={del.ref}
        data-focused={del.focused}
        aria-label={deleteLabel(notice.title)}
        className={`inline-flex shrink-0 cursor-default select-none items-center space-x-2 rounded-full px-4 py-2 text-base text-red transition-colors ${
          del.focused ? 'bg-surface-2' : 'bg-surface'
        }`}
      >
        <Trash2 className="h-5 w-5" />
        <span>Delete</span>
      </div>
    </li>
  );
}

/** mark all read, the quiet button, in the header while any notice is unread. */
function ReadAllButton({ onEnter }: { onEnter: () => void }): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`inline-flex cursor-default select-none items-center rounded-full px-5 py-2.5 text-lg transition-colors ${
        focused ? 'bg-surface-2 text-accent' : 'text-text'
      }`}
    >
      {NOTICE_WORDS.markAllRead}
    </div>
  );
}
