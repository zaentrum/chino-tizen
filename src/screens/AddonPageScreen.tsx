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
// again, so that the page leaves **more** (19.12). Where the app started on
// the page, with nothing of its own behind it, Home takes its place.
//
// The focus starts on the first card of the first row, on a list's first
// row, on a page for one thing's first action, else its first card; back
// from what a card or a row opened, on that card or row again, or on the
// page's first where it is gone. While the page has nothing drawn to give it
// to - the list or the content loading, or read again on the way back - the
// rail's **more** holds it, or Home where **more** isn't on the rail, so that
// something has the focus at every moment. A focus the person moved
// meanwhile stays where they moved it: the content's first, the card it comes
// back to and "try again" take it only from the rail that held it.
//
// The page's actions (19.7, @/components/addons/AddonActions): a page for one
// thing's buttons, and a list row's actions, which a held OK opens - a row
// with an action under way opens none. The question before an action and a
// row's actions stand over the whole screen; once they go, the focus is back
// on the button or the row that opened them. Where the content read again
// after an action took away what had the focus - a button the addon put a
// status in the place of - the page's first takes it, else the rail, but never
// a button that destroys without asking; a list's row gone, the row that took
// its place (@/components/addons/AddonTemplates).
//
// A page that shows a progress reads itself again while it is seen (19.8,
// 19.C21); the focus stays on its row, and a screen reader is told a step
// that changed and a progress's end. The warning banner stands under a page for one thing's name, at the
// head of any other page; the toasts at the screen's foot.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Frame } from '@/components/Frame';
import { RAIL_HOME_KEY, RAIL_MORE_KEY } from '@/components/SideRail';
import { AddonQuestion, AddonToaster, AddonWarning, RowActions, useHeard, usePageActions } from '@/components/addons/AddonActions';
import { AddonBlocks, AddonFailed, PageShown, TRY_AGAIN_KEY, useContentPlace } from '@/components/addons/AddonPlace';
import { AddonHeading, ROW_FOCUS, rowFocusKey, type OnAction, type OnActions } from '@/components/addons/AddonTemplates';
import { actionId, destroysUnasked, questionOf } from '@/lib/contributionActions';
import { listFailedSentence, opensOf, pageLookup, reachableOpens, valuesOfRoute } from '@/lib/addonPages';
import { BLOCKS_AFTER_MS, TV_TIMERS, blocksAfter, type ContentAction, type ListItem } from '@/lib/contributionContent';
import type { Contribution } from '@/lib/contributions';
import { focusOnRead } from '@/lib/contributionProgress';
import { contributionsStore, useContributions } from '@/state/contributions';
import { focusFirst, focusKey, focusedElement, focusedKey, showFocused, useRemoteKey } from '@/tv/focus';
import { heldFocus, type HeldFocus } from '@/tv/heldFocus';
import { TVKey } from '@/tv/keys';
import { keepHere, leftHere, openFrom } from '@/tv/returning';
import { back, backOrHome, useRoute } from '@/router';

/** Where the focus waits while the page has nothing drawn to take it. */
const RAIL = [RAIL_MORE_KEY, RAIL_HOME_KEY];

export default function AddonPageScreen(): JSX.Element {
  const { path, params } = useRoute();
  const query = path.indexOf('?') >= 0 ? path.slice(path.indexOf('?')) : '';
  const values = useMemo(() => valuesOfRoute(query), [query]);
  const view = useContributions();
  const lookup = pageLookup(view.contributions, { addon: params.addon, key: params.key, values }, view.known);
  useRemoteKey(TVKey.BACK, () => back());

  // Gone: one step back, once however often it is told - Home where nothing
  // is behind - and the list asked for again beyond the page, so that the
  // page leaves more.
  const left = useRef(false);
  const gone = useCallback(() => {
    if (left.current) return;
    left.current = true;
    void contributionsStore.read();
    backOrHome();
  }, []);
  useEffect(() => {
    if (lookup.kind === 'gone') gone();
  }, [lookup.kind, gone]);

  const held = useRef(heldFocus());
  const shows = lookup.kind;
  useLayoutEffect(() => {
    // The page's own content places the focus once it is drawn. "try again"
    // takes it as it shows - from the rail that held it, not from where the
    // person moved it meanwhile.
    if (shows === 'waiting' || shows === 'gone') held.current.hold(RAIL);
    else if (shows === 'failed' && held.current.mayGive()) focusKey(TRY_AGAIN_KEY);
  }, [shows]);

  return (
    <Frame current="more">
      <main className="flex-1 overflow-y-auto px-10 py-6" data-focus-lines="">
        {lookup.kind === 'page' ? (
          <PageOf key={`${lookup.c.addon}/${lookup.c.key}`} c={lookup.c} values={lookup.values} held={held.current} onGone={gone} />
        ) : lookup.kind === 'waiting' ? (
          <ListWaited detail={Object.keys(values).length > 0} />
        ) : lookup.kind === 'failed' ? (
          <AddonFailed reason={listFailedSentence(lookup.status)} onRetry={() => void contributionsStore.read()} focusFirst={false} />
        ) : null}
      </main>
    </Frame>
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
  // The rows as they were, where the page is come back to.
  const [leftAs] = useState(() => leftHere());
  const { shown, rows, retry, readAgain, told } = useContentPlace(c, 'page', values, leftAs.rows);
  // What a read again changed, told once: a step, an end (19.8).
  const heard = useHeard(told.text, told.at);
  const { actions, shown: acts } = usePageActions(c, values, readAgain);
  // The row whose actions show: its focusKey, its count of the reads that
  // closed them and what it held, as they opened; null for none.
  const [menu, setMenu] = useState<{ row: string; closes: number; item: ListItem } | null>(null);
  // Where the focus goes once the row's actions and the question are gone:
  // the row, or the button that asked.
  const giveBack = useRef<string | null>(null);
  // Where that row stood, for a row the list read again lost meanwhile.
  const giveBackAt = useRef(0);
  const { contributions } = useContributions();
  const opens = useMemo(() => opensOf(c.addon, contributions), [c.addon, contributions]);
  const reachable = useMemo(
    () => (shown.shows === 'content' ? { ...shown, content: reachableOpens(shown.content, opens) } : shown),
    [shown, opens],
  );
  // Where the row of the focusKey `row` stands now; -1 where it left.
  const placeOfRow = (row: string): number => rows.keys.indexOf(row.slice(ROW_FOCUS.length));
  // The open actions show, and a press sends, what their row held as they
  // opened, whatever a read brings meanwhile, as chino-web's menu does; one
  // that asks first is asked only while its row still offers it (below). They
  // close once the row left or has no action any more, or one of the rows
  // known by the same left (followRows).
  const menuItem = useMemo((): ListItem | null => {
    if (menu === null || reachable.shows !== 'content' || reachable.content.template !== 'list') return null;
    const at = placeOfRow(menu.row);
    const now = reachable.content.items[at];
    return now && now.actions.length > 0 && rows.closes[at] === menu.closes ? menu.item : null;
  }, [menu, reachable, rows]);
  useEffect(() => {
    if (menu !== null && menuItem === null) setMenu(null);
  }, [menu, menuItem]);
  const over = menuItem !== null || acts.asking !== null;
  const now = useMemo(() => Date.now(), [shown]);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const onAction: OnAction = (action) => {
    if (!actions.busy(action) && questionOf(action)) giveBack.current = `action/${action.key}`;
    actions.press(action);
  };
  // A row with an action under way opens none: its actions rest.
  const onActions: OnActions = (item, row) => {
    if (item.actions.some((a) => actions.busy(a))) return;
    giveBack.current = row;
    setMenu({ row, closes: rows.closes[placeOfRow(row)], item });
  };
  // Picked, an action is pressed as a button is; the focus goes back to the
  // row, past the question too.
  const pick = (action: ContentAction): void => {
    setMenu(null);
    actions.press(action);
  };

  // The content's first takes the focus, where it is moved there by itself:
  // on a page for one thing the first button that is safe to take it, never
  // one that destroys without asking, else its first card. False for none.
  const giveFirst = (): boolean => {
    if (shown.shows === 'content' && shown.content.template === 'detail') {
      const { actions: offered, sections } = shown.content.detail;
      const safe = offered.find((a) => !destroysUnasked(a));
      if (safe && focusKey(`action/${safe.key}`)) return true;
      return sections.length > 0 && focusKey('section/0:0');
    }
    return !!contentRef.current && focusFirst(contentRef.current);
  };
  // The row that took the place `at` of the row `row`, which left the list
  // (19.8). False where `row` is no row, or none is left.
  const giveRow = (row: string, at: number): boolean => {
    if (row.indexOf(ROW_FOCUS) !== 0) return false;
    const next = focusOnRead(row.slice(ROW_FOCUS.length), at, rows.keys);
    return next.to === 'row' && focusKey(rowFocusKey(rows.keys[next.index]));
  };

  // The focus, as the page is drawn: back to the card or the row it was left
  // from - a row that left meanwhile: the one in its place - else the page's
  // first, or "try again" where it couldn't load; on the rail while nothing
  // is drawn to take it.
  const state = shown.shows;
  useLayoutEffect(() => {
    if (state === 'failed') {
      // "try again", where the person hasn't moved the focus meanwhile.
      if (held.mayGive()) focusKey(TRY_AGAIN_KEY);
      return;
    }
    if (state !== 'content') {
      held.hold(RAIL);
      return;
    }
    const { focus, at } = leftHere();
    if (focus) keepHere({ focus: undefined, at: undefined, rows: undefined });
    if (!held.mayGive()) return;
    if (focus && (focusKey(focus) || (at !== undefined && giveRow(focus, at)))) return;
    // As the page opens, its first as the template has it.
    if (contentRef.current && focusFirst(contentRef.current)) return;
    held.hold(RAIL);
  }, [state, held]);

  // While a row's actions or the question stand over the list: where that row
  // last stood.
  useLayoutEffect(() => {
    const to = giveBack.current;
    if (to === null || to.indexOf(ROW_FOCUS) !== 0) return;
    const at = placeOfRow(to);
    if (at >= 0) giveBackAt.current = at;
  }, [rows, over]);

  // A question holds only while what it was asked on - the row, or the page
  // for one thing - still offers its action, by key and values: else it closes
  // and nothing is sent (19.7). Before anyone can confirm what was drawn.
  useLayoutEffect(() => {
    const asked = acts.asking;
    if (!asked) return;
    const content = reachable.shows === 'content' ? reachable.content : null;
    const offered =
      content?.template === 'detail'
        ? content.detail.actions
        : content?.template === 'list'
          ? content.items[placeOfRow(giveBack.current ?? '')]?.actions
          : undefined;
    if (!offered?.some((a) => actionId(a) === actionId(asked))) actions.cancel();
  }, [reachable, rows, acts.asking, actions]);

  // The question or the row's actions gone: the focus back on what opened
  // them; where the content read again took that away, the row in its place
  // (19.8), or the page's first, else the rail.
  useLayoutEffect(() => {
    if (over) return;
    const to = giveBack.current;
    giveBack.current = null;
    if (to === null) return;
    // A button that destroys without asking since it was pressed takes no
    // focus by itself.
    const unasked =
      shown.shows === 'content' &&
      shown.content.template === 'detail' &&
      shown.content.detail.actions.some((a) => `action/${a.key}` === to && destroysUnasked(a));
    if ((!unasked && focusKey(to)) || giveRow(to, giveBackAt.current) || giveFirst()) return;
    held.hold(RAIL);
  }, [over, held]);

  // The content read again, without what had the focus: the page's first
  // takes it, else the rail. A focus the person moved elsewhere stays there,
  // and so does the focus the question or a row's actions hold while they
  // show. What has the focus stays in view where what came above it moved it.
  const content = shown.shows === 'content' ? shown.content : null;
  useLayoutEffect(() => {
    if (content === null) return;
    if (focusedElement() !== null) {
      showFocused();
      return;
    }
    if (giveFirst()) return;
    held.hold(RAIL);
  }, [content, held]);

  // A page for one thing has the banner under its name, in its template;
  // any other page, and one for one thing not drawn yet, at its head.
  const within = content !== null && content.template === 'detail';
  const warning = <AddonWarning failure={acts.failure} />;
  return (
    <div ref={contentRef}>
      {/* A page for one thing is named by what it shows: its template puts
          the addon's name over it. */}
      {c.slot === 'detail' ? null : <AddonHeading page addonTitle={c.addonTitle} title={c.title} />}
      {within ? null : warning}
      <PageShown
        c={c}
        shown={reachable}
        retry={retry}
        onGone={onGone}
        focusFirst={false}
        now={now}
        onOpen={(open) => {
          const to = opens(open);
          if (!to) return;
          // A list's row left for what it opens: where it stands, and the rows
          // as followed, for the way back.
          const from = focusedKey();
          if (from && from.indexOf(ROW_FOCUS) === 0) keepHere({ at: placeOfRow(from), rows });
          openFrom(to);
        }}
        rowKeys={rows.keys}
        onAction={onAction}
        onActions={onActions}
        busy={(action) => acts.busy.has(actionId(action))}
        notice={warning}
      />
      <p role="status" aria-live="polite" className="sr-only" data-said="progress">
        {heard}
      </p>
      <AddonToaster toasts={acts.toasts} />
      {menuItem ? <RowActions key={menu!.row} item={menuItem} onPick={pick} onClose={() => setMenu(null)} /> : null}
      {acts.asking ? <AddonQuestion action={acts.asking} onCancel={() => actions.cancel()} onConfirm={() => actions.confirm()} /> : null}
    </div>
  );
}
