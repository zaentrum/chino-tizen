// An addon's page in the frame (docs/chino, addons in the apps, 19.5.3 and
// 19.5.4, figures 19.10, 19.13 and 19.16): rows of cards or a list under the
// heading that names the addon and the page, or a page for one thing, which
// its template heads with the addon's name. **more** is current on the rail
// while it shows. As Android TV's AddonPageScreen.
//
// The page is looked up in the person's list of the connected server
// (@/lib/addonPages pageLookup). While the list is still asked for, it waits
// as a page loads; where the list couldn't be read, it couldn't load, and
// "try again" asks for the list again. Once the list is known without the
// page, or the page's read answers that it is gone - switched off, or the
// addon removed - the TV goes back one step, once, and asks for the list
// again, so that the page leaves **more** (19.12).
//
// The focus starts on the first card of the first row, on a list's first
// row, on a page for one thing's first action, else its first card; back
// from what a card or a row opened, on that card or row again, or on the
// page's first where it is gone. While the page has nothing drawn to give it
// to - the list or the content loading, or read again on the way back - the
// rail's **more** holds it, or Home where **more** isn't on the rail, so that
// something has the focus at every moment. A focus the person moved
// meanwhile stays where they moved it.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SideRail, RAIL_HOME_KEY, RAIL_MORE_KEY } from '@/components/SideRail';
import { TopBar } from '@/components/TopBar';
import { AddonBlocks, AddonFailed, PageShown, useContentPlace } from '@/components/addons/AddonPlace';
import { AddonHeading } from '@/components/addons/AddonTemplates';
import { listFailedSentence, opensOf, pageLookup, reachableOpens, valuesOfRoute } from '@/lib/addonPages';
import { BLOCKS_AFTER_MS, TV_TIMERS, blocksAfter } from '@/lib/contributionContent';
import type { Contribution } from '@/lib/contributions';
import { contributionsStore, useContributions } from '@/state/contributions';
import { focusFirst, focusKey, useRemoteKey } from '@/tv/focus';
import { heldFocus, type HeldFocus } from '@/tv/heldFocus';
import { TVKey } from '@/tv/keys';
import { keepHere, leftHere, openFrom } from '@/tv/returning';
import { back, useRoute } from '@/router';

/** Where the focus waits while the page has nothing drawn to take it. */
const RAIL = [RAIL_MORE_KEY, RAIL_HOME_KEY];

export default function AddonPageScreen(): JSX.Element {
  const { path, params } = useRoute();
  const query = path.indexOf('?') >= 0 ? path.slice(path.indexOf('?')) : '';
  const values = useMemo(() => valuesOfRoute(query), [query]);
  const view = useContributions();
  const lookup = pageLookup(view.contributions, { addon: params.addon, key: params.key, values }, view.known);
  useRemoteKey(TVKey.BACK, () => back());

  // Gone: one step back, once however often it is told, and the list asked
  // for again beyond the page, so that the page leaves more.
  const left = useRef(false);
  const gone = useCallback(() => {
    if (left.current) return;
    left.current = true;
    void contributionsStore.read();
    back();
  }, []);
  useEffect(() => {
    if (lookup.kind === 'gone') gone();
  }, [lookup.kind, gone]);

  const held = useRef(heldFocus());
  const shows = lookup.kind;
  useLayoutEffect(() => {
    // The page's own content places the focus once it is drawn; "try again"
    // takes it as it shows.
    if (shows === 'waiting' || shows === 'gone') held.current.hold(RAIL);
  }, [shows]);

  return (
    <div className="flex h-screen w-full bg-bg text-text">
      <SideRail active="addon" />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="flex-1 overflow-y-auto px-10 py-6" data-focus-lines="">
          {lookup.kind === 'page' ? (
            <PageOf key={`${lookup.c.addon}/${lookup.c.key}`} c={lookup.c} values={lookup.values} held={held.current} onGone={gone} />
          ) : lookup.kind === 'waiting' ? (
            <ListWaited detail={Object.keys(values).length > 0} />
          ) : lookup.kind === 'failed' ? (
            <AddonFailed reason={listFailedSentence(lookup.status)} onRetry={() => void contributionsStore.read()} />
          ) : null}
        </main>
      </div>
    </div>
  );
}

/** A page whose list is still asked for: nothing for 0.4 seconds, then the
 *  blocks of a page loading - of a page for one thing where it was opened
 *  with values, else of rows. */
function ListWaited({ detail }: { detail: boolean }): JSX.Element | null {
  const [waited, setWaited] = useState(false);
  useEffect(() => blocksAfter(TV_TIMERS, BLOCKS_AFTER_MS, () => setWaited(true)), []);
  return waited ? <AddonBlocks template={detail ? 'detail' : 'rows'} /> : null;
}

/** The page of `c`, opened with `values`, once the list names it: its
 *  content, read for as long as the page shows. */
function PageOf({
  c,
  values,
  held,
  onGone,
}: {
  c: Contribution;
  values: Readonly<Record<string, string>>;
  held: HeldFocus;
  onGone: () => void;
}): JSX.Element {
  const { shown, retry } = useContentPlace(c, 'page', values);
  const { contributions } = useContributions();
  const opens = useMemo(() => opensOf(c.addon, contributions), [c.addon, contributions]);
  const reachable = useMemo(
    () => (shown.shows === 'content' ? { ...shown, content: reachableOpens(shown.content, opens) } : shown),
    [shown, opens],
  );
  const now = useMemo(() => Date.now(), [shown]);
  const contentRef = useRef<HTMLDivElement | null>(null);

  // The focus, as the page is drawn: back to the card or the row it was left
  // from, else the page's first; on the rail while nothing is drawn to take
  // it. "try again" takes it itself.
  const state = shown.shows;
  useLayoutEffect(() => {
    if (state === 'failed') return;
    if (state !== 'content') {
      held.hold(RAIL);
      return;
    }
    const { focus } = leftHere();
    if (focus) keepHere({ focus: undefined });
    if (!held.mayGive()) return;
    if (focus && focusKey(focus)) return;
    if (contentRef.current && focusFirst(contentRef.current)) return;
    held.hold(RAIL);
  }, [state, held]);

  return (
    <div ref={contentRef}>
      {/* A page for one thing is named by what it shows: its template puts
          the addon's name over it. */}
      {c.slot === 'detail' ? null : <AddonHeading page addonTitle={c.addonTitle} title={c.title} />}
      <PageShown
        c={c}
        shown={reachable}
        retry={retry}
        onGone={onGone}
        focusFirst={false}
        now={now}
        onOpen={(open) => {
          const to = opens(open);
          if (to) openFrom(to);
        }}
      />
    </div>
  );
}
