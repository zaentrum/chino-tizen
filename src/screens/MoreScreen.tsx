// **more** (docs/chino, addons in the apps, 19.5.5, figure 19.18): the pages
// the server's addons offer, behind the rail's item of that name - a TV's
// avatar opens who's watching, so they can't be in its menu as on a computer.
//
//   ┌──────┬───────────────────────────────────────────────────────┐
//   │ Side │ TopBar (search · notices · account)                    │
//   │ Rail ├───────────────────────────────────────────────────────┤
//   │      │ more                                                   │
//   │  …   │ ▌🌐 discover                               requests    │
//   │  ⚙   │  ≡ requests                                requests    │
//   └──────┴───────────────────────────────────────────────────────┘
//
// The pages in the list's order, four at the most: each with its icon, its
// title and the addon's name, quieter, at its end, heard as "discover ·
// requests". The focus starts on the first; back from a page, on that page's
// item, or on the first where that page is gone. OK opens a page. Once the
// list is known without a page, the TV goes back one step, once; until then
// the rail holds the focus. As Android TV's MoreScreen.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { SideRail, RAIL_HOME_KEY, RAIL_MORE_KEY } from '@/components/SideRail';
import { TopBar } from '@/components/TopBar';
import { SLOT_ICONS } from '@/components/slotIcons';
import { MORE, moreItemName, pagePath, pagesInMore } from '@/lib/addonPages';
import type { Contribution } from '@/lib/contributions';
import { useContributions } from '@/state/contributions';
import { focusFirst, focusKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { heldFocus } from '@/tv/heldFocus';
import { TVKey } from '@/tv/keys';
import { keepHere, leftHere, openFrom } from '@/tv/returning';
import { back } from '@/router';

/** The focusKey of a page's item on **more**: BACK from the page gives it
 *  the focus. */
export const moreItemKey = (c: Pick<Contribution, 'addon' | 'key'>): string => `more/${c.addon}/${c.key}`;

export default function MoreScreen(): JSX.Element {
  const view = useContributions();
  const pages = pagesInMore(view.contributions);
  useRemoteKey(TVKey.BACK, () => back());

  // Once the list is known without a page: one step back, once.
  const none = pages.length === 0 && view.known.kind !== 'waiting';
  const left = useRef(false);
  useEffect(() => {
    if (none && !left.current) {
      left.current = true;
      back();
    }
  }, [none]);

  // The focus: on the item whose page BACK came from, where that page is
  // still offered, else on the first; on the rail while there is none.
  const held = useRef(heldFocus());
  const listRef = useRef<HTMLDivElement | null>(null);
  const offered = pages.length > 0;
  useLayoutEffect(() => {
    if (!offered) {
      held.current.hold([RAIL_MORE_KEY, RAIL_HOME_KEY]);
      return;
    }
    if (!held.current.mayGive()) return;
    const { focus } = leftHere();
    if (focus) keepHere({ focus: undefined });
    if (focus && focusKey(focus)) return;
    if (listRef.current) focusFirst(listRef.current);
  }, [offered]);

  return (
    <div className="flex h-screen w-full bg-bg text-text">
      <SideRail active="more" />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="flex-1 overflow-y-auto px-10 py-6" data-focus-lines="">
          <h1 className="mb-6 font-mono text-4xl font-bold text-fg">{MORE}</h1>
          <div ref={listRef} className="flex max-w-[38.2rem] flex-col">
            {pages.map((c) => (
              <MoreItem key={moreItemKey(c)} c={c} />
            ))}
          </div>
        </main>
      </div>
    </div>
  );
}

/** A page's item: its icon, its title, and the addon's name, quieter, at its
 *  end - heard as "discover · requests". OK opens the page. */
function MoreItem({ c }: { c: Contribution }): JSX.Element {
  const { ref, focused } = useFocusable({
    onEnter: () => openFrom(pagePath({ addon: c.addon, key: c.key, values: {} })),
    focusKey: moreItemKey(c),
  });
  const Icon = SLOT_ICONS[c.icon];
  return (
    <div
      ref={ref}
      data-focused={focused}
      data-more-page=""
      role="link"
      aria-label={moreItemName(c)}
      className={`mb-4 flex cursor-default select-none items-center px-4 py-4 last:mb-0 ${focused ? 'bg-surface-2' : 'bg-surface'}`}
    >
      <Icon className="mr-6 h-7 w-7 shrink-0 text-text" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate font-mono text-xl text-fg">{c.title}</span>
      <span className="ml-6 max-w-[12rem] shrink-0 truncate font-mono text-base text-muted">{c.addonTitle}</span>
    </div>
  );
}
