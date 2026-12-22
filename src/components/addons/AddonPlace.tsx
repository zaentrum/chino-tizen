// A contribution in its place (docs/chino, addons in the apps, 19.5 and
// 19.12): its content asked for when the place opens, with the values the
// place hands over and the bearer of the account active, and drawn in the
// state the read is in - a group in search and a section on a title's
// screen show their content and nothing else; a page shows nothing for 0.4
// seconds, then grey blocks in the shape of what loads, then its content,
// "nothing here yet" with the addon's sentence, or "couldn't load this page"
// with the reason and "try again", which takes the focus.
//
// The read is the account's it was asked for: chosen another, the place asks
// again for it, and an answer for the one before shows nowhere. A place that
// went settles nothing with what comes after it.
import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { useAuth } from '@/auth/session';
import { useFocusable } from '@/tv/focus';
import type { Contribution, Template } from '@/lib/contributions';
import {
  COULDNT_LOAD_PAGE,
  ContentPlace,
  NOTHING_HERE_YET,
  TRY_AGAIN,
  TV_TIMERS,
  contentPath,
  type Content,
  type ContentAction,
  type FollowedRows,
  type Place,
  type Shown,
  type Told,
} from '@/lib/contributionContent';
import { placeAccount, readFor } from '@/state/contributions';
import { AddonPicture } from './AddonPicture';
import { personsLocale } from './AddonProgress';
import {
  CardsTemplate,
  DetailTemplate,
  FactsTemplate,
  ListTemplate,
  RowsTemplate,
  type OnAction,
  type OnActions,
  type OnOpen,
} from './AddonTemplates';

/** The text "Loading", as a screen reader hears a page that loads. */
export const LOADING_NAME = 'Loading';

/** What a place shows of `c` with `values`, its "try again", and its read
 *  again after an action, which keeps what shows until it is answered. Asked
 *  when it opens, again for another account or other values, and stopped
 *  when it goes. */
export function useContentPlace(
  c: Pick<Contribution, 'addon' | 'key' | 'template' | 'addonTitle'>,
  place: Place,
  values: Readonly<Record<string, string>>,
  followFrom?: FollowedRows,
): { shown: Shown; rows: FollowedRows; retry: () => void; readAgain: () => void; told: Told } {
  const { account } = useAuth();
  const sub = account ? account.sub : null;
  const path = contentPath(c, values);
  const p = useMemo(
    () =>
      new ContentPlace({
        place,
        addonTitle: c.addonTitle,
        timers: TV_TIMERS,
        account: placeAccount,
        read: readFor({ addon: c.addon, key: c.key, template: c.template }, values),
        locale: personsLocale(),
        followFrom,
      }),
    // `path` stands for the addon, the key and the values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path, place, c.template, c.addonTitle, sub],
  );
  // Asked when it opens; a page with something on its way reads again while
  // the app is seen, and not while it is hidden (19.8).
  useEffect(() => {
    const seen = () => p.seen(document.visibilityState !== 'hidden');
    seen();
    p.open();
    document.addEventListener('visibilitychange', seen);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      p.close();
    };
  }, [p]);
  const shown = useSyncExternalStore(
    (listener) => p.subscribe(listener),
    () => p.shown(),
  );
  const rows = useSyncExternalStore(
    (listener) => p.subscribe(listener),
    () => p.rows(),
  );
  const told = useSyncExternalStore(
    (listener) => p.subscribe(listener),
    () => p.told(),
  );
  return { shown, rows, retry: () => p.retry(), readAgain: () => p.readAgain(), told };
}

/** The picture of a template: the addon's, through AddonPicture. */
export const addonPicture = (path: string): ReactNode => <AddonPicture picture={path} />;

/** A grey block of what loads. */
const BLOCK = 'bg-surface-2';

/** A line of card blocks, as many as a shelf has room for and the last cut at
 *  the screen's edge, none squeezed: each a poster and two bars for its
 *  title and its line. */
function BlockCards() {
  return (
    <div className="flex overflow-hidden py-[18px]">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="mr-4 w-44 shrink-0">
          <div className={`pt-[150%] ${BLOCK}`} />
          <div className={`mt-[18px] h-[24px] w-3/4 ${BLOCK}`} />
          <div className={`mt-[12px] h-[18px] w-1/3 ${BLOCK}`} />
        </div>
      ))}
    </div>
  );
}

/** Grey blocks in the shape of what loads, for a page after 0.4 seconds, as
 *  the design system's loading and progress has them and Android TV draws
 *  them: rows of cards, a list's rows, or a page for one thing. A screen
 *  reader hears "Loading"; they take no focus. */
export function AddonBlocks({ template }: { template: Template }) {
  let shape: ReactNode;
  if (template === 'list') {
    shape = (
      <div>
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="mb-[16px] flex bg-surface px-4 py-3 last:mb-0">
            <div className={`mr-6 h-[120px] w-[80px] shrink-0 ${BLOCK}`} />
            <div className="pt-[6px]">
              <div className={`h-[27px] w-[336px] ${BLOCK}`} />
              <div className={`mt-[12px] h-[21px] w-[108px] ${BLOCK}`} />
              <div className={`mt-[12px] h-[21px] w-[420px] ${BLOCK}`} />
            </div>
          </div>
        ))}
      </div>
    );
  } else if (template === 'detail') {
    shape = (
      <div>
        <div className="flex">
          <div className={`mr-10 h-[360px] w-[240px] shrink-0 ${BLOCK}`} />
          <div className="flex-1">
            <div className={`h-[60px] w-1/2 ${BLOCK}`} />
            <div className={`mt-[24px] h-[24px] w-2/5 ${BLOCK}`} />
            <div className={`mt-[24px] h-[24px] w-[90%] ${BLOCK}`} />
            <div className={`mt-[12px] h-[24px] w-[70%] ${BLOCK}`} />
            <div className={`mt-[30px] h-[60px] w-[240px] ${BLOCK}`} />
          </div>
        </div>
        <div className={`mt-[60px] h-[36px] w-[336px] ${BLOCK}`} />
        <div className="mt-[24px]">
          <BlockCards />
        </div>
      </div>
    );
  } else {
    shape = (
      <div>
        {Array.from({ length: 2 }, (_, i) => (
          <div key={i} className="pb-[48px]">
            <div className={`h-[36px] w-[336px] ${BLOCK}`} />
            <div className="mt-[24px]">
              <BlockCards />
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div role="status" aria-label={LOADING_NAME} aria-busy="true" data-state="blocks">
      {shape}
    </div>
  );
}

/** The design system's empty-state picture, of the nothing-yet kind or of
 *  the error kind: a window, and a prompt in it or a broken line, in its 160
 *  by 120 units, drawn two pixels to the unit as chapter 19's figure has it. */
function Illustration({ error }: { error: boolean }) {
  const frame = '#646C7A';
  const soft = '#2A3142';
  const accent = error ? '#F85149' : '#58A6FF';
  const line = (x1: number, y1: number, x2: number, y2: number, c: string) => (
    <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={c} strokeWidth={1.5} strokeLinecap="square" />
  );
  return (
    <svg width={320} height={240} viewBox="0 0 160 120" fill="none" aria-hidden="true" data-illustration={error ? 'error' : 'nothing-yet'}>
      <rect x={24.75} y={18.75} width={110.5} height={82.5} stroke={frame} strokeWidth={1.5} />
      {line(24.75, 30.75, 135.25, 30.75, frame)}
      {line(31, 24.75, 35, 24.75, soft)}
      {line(39, 24.75, 43, 24.75, soft)}
      {line(47, 24.75, 51, 24.75, soft)}
      {error ? (
        <>
          {line(36, 66, 64, 66, frame)}
          {line(96, 66, 124, 66, frame)}
          <rect x={64.75} y={60.75} width={10.5} height={10.5} stroke={accent} strokeWidth={1.5} />
          <rect x={84.75} y={60.75} width={10.5} height={10.5} stroke={accent} strokeWidth={1.5} />
          {line(77, 50, 80, 56, soft)}
          {line(83, 50, 80, 56, soft)}
        </>
      ) : (
        <>
          {line(42, 52, 52, 60, accent)}
          {line(52, 60, 42, 68, accent)}
          {line(58, 68.25, 72, 68.25, soft)}
        </>
      )}
    </svg>
  );
}

/** The design system's empty state: its picture, a heading in the mono face,
 *  and what follows it. */
function StateBlock({ error, title, children }: { error: boolean; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-4 py-[72px] text-center" data-state={error ? 'failed' : 'empty'}>
      <Illustration error={error} />
      <h2 className="mt-6 text-[32px] font-semibold text-fg">{title}</h2>
      {children}
    </div>
  );
}

/** A list with nothing in it, or a page all of whose rows are left out:
 *  "nothing here yet", and the addon's sentence where it declares one. */
export function AddonEmpty({ sentence }: { sentence: string }) {
  return <StateBlock error={false} title={NOTHING_HERE_YET}>{sentence ? <p className="mt-3 max-w-2xl text-lg text-muted">{sentence}</p> : null}</StateBlock>;
}

/** The focusKey of a failed page's "try again". */
export const TRY_AGAIN_KEY = 'addon/try-again';

/** "try again", the design system's button, which takes the focus as it
 *  shows - where it `autoFocus`es; a screen that places the focus itself
 *  gives it there (TRY_AGAIN_KEY). */
function TryAgain({ onRetry, autoFocus }: { onRetry: () => void; autoFocus: boolean }) {
  const { ref, focused } = useFocusable({ onEnter: onRetry, autoFocus, focusKey: TRY_AGAIN_KEY });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      aria-label={TRY_AGAIN}
      className="mt-8 inline-flex cursor-default select-none items-center border border-border-2 bg-surface-2 px-6 py-3 font-mono text-xl text-text data-[focused=true]:bg-border-2"
    >
      {TRY_AGAIN}
    </div>
  );
}

/** A page that couldn't load: "couldn't load this page", why, and "try
 *  again", with the focus where `focusFirst` (the default). */
export function AddonFailed({ reason, onRetry, focusFirst = true }: { reason: string; onRetry: () => void; focusFirst?: boolean }) {
  return (
    <StateBlock error title={COULDNT_LOAD_PAGE}>
      <p className="mt-3 max-w-2xl text-lg text-muted">{reason}</p>
      <TryAgain onRetry={onRetry} autoFocus={focusFirst} />
    </StateBlock>
  );
}

/** A content in its template. `focusFirst` puts the focus where the
 *  template's starts. */
export function AddonContent({
  content,
  addonTitle,
  keyPrefix,
  now,
  onOpen,
  onAction,
  onActions,
  busy,
  focusFirst,
  notice,
  rowKeys,
}: {
  content: Content;
  /** A list's rows' keys, followed from read to read (followRows). */
  rowKeys?: readonly string[];
  addonTitle: string;
  keyPrefix: string;
  now: number;
  onOpen?: OnOpen;
  onAction?: OnAction;
  onActions?: OnActions;
  busy?: (action: ContentAction) => boolean;
  focusFirst?: boolean;
  notice?: ReactNode;
}) {
  switch (content.template) {
    case 'cards':
      return <CardsTemplate items={content.items} onOpen={onOpen} focusFirst={focusFirst} keyPrefix={keyPrefix} picture={addonPicture} />;
    case 'facts':
      return <FactsTemplate facts={content.facts} now={now} />;
    case 'rows':
      return <RowsTemplate rows={content.rows} onOpen={onOpen} focusFirst={focusFirst} picture={addonPicture} />;
    case 'list':
      return (
        <ListTemplate
          items={content.items}
          now={now}
          onOpen={onOpen}
          onActions={onActions}
          focusFirst={focusFirst}
          picture={addonPicture}
          keys={rowKeys}
        />
      );
    case 'detail':
      return (
        <DetailTemplate
          detail={content.detail}
          addonTitle={addonTitle}
          now={now}
          onOpen={onOpen}
          onAction={onAction}
          busy={busy}
          focusFirst={focusFirst}
          notice={notice}
          picture={addonPicture}
        />
      );
  }
}

/** What a page shows: its blocks, its content, its empty state, or that it
 *  couldn't load. `onGone` is the slot's: the page goes back one step, told
 *  once however often the slot draws. */
export function PageShown({
  c,
  shown,
  retry,
  onGone,
  focusFirst = true,
  ...rest
}: {
  c: Pick<Contribution, 'addonTitle' | 'template'>;
  shown: Shown;
  retry: () => void;
  onGone?: () => void;
  /** Whether the content puts the focus where its template's starts, and
   *  "try again" on itself, as they are drawn (the default); a screen that
   *  places the focus itself says no. */
  focusFirst?: boolean;
  now: number;
  onOpen?: OnOpen;
  onAction?: OnAction;
  onActions?: OnActions;
  busy?: (action: ContentAction) => boolean;
  notice?: ReactNode;
  rowKeys?: readonly string[];
}) {
  const goBack = useRef(onGone);
  goBack.current = onGone;
  const gone = shown.shows === 'gone';
  useEffect(() => {
    if (gone && goBack.current) goBack.current();
  }, [gone]);
  switch (shown.shows) {
    case 'nothing':
    case 'gone':
      return null;
    case 'blocks':
      return <AddonBlocks template={c.template} />;
    case 'empty':
      return <AddonEmpty sentence={shown.sentence} />;
    case 'failed':
      return <AddonFailed reason={shown.reason} onRetry={retry} focusFirst={focusFirst} />;
    case 'content':
      return <AddonContent content={shown.content} addonTitle={c.addonTitle} keyPrefix="page" focusFirst={focusFirst} {...rest} />;
  }
}
