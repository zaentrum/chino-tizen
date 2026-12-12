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
import { CloudOff, Inbox, RotateCw } from 'lucide-react';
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
  type Place,
  type Shown,
} from '@/lib/contributionContent';
import { placeAccount, readFor } from '@/state/contributions';
import { AddonPicture } from './AddonPicture';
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

/** What a place shows of `c` with `values`, and its "try again". Asked when
 *  it opens, again for another account or other values, and stopped when it
 *  goes. */
export function useContentPlace(
  c: Pick<Contribution, 'addon' | 'key' | 'template' | 'addonTitle'>,
  place: Place,
  values: Readonly<Record<string, string>>,
): { shown: Shown; retry: () => void } {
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
      }),
    // `path` stands for the addon, the key and the values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path, place, c.template, c.addonTitle, sub],
  );
  useEffect(() => {
    p.open();
    return () => p.close();
  }, [p]);
  const shown = useSyncExternalStore(
    (listener) => p.subscribe(listener),
    () => p.shown(),
  );
  return { shown, retry: () => p.retry() };
}

/** The picture of a template: the addon's, through AddonPicture. */
export const addonPicture = (path: string): ReactNode => <AddonPicture picture={path} />;

/** Grey blocks in the shape of what loads, for a page after 0.4 seconds. A
 *  poster's is two wide and three high. */
export function AddonBlocks({ template }: { template: Template }) {
  const block = 'bg-surface-2';
  const cards = (n: number) => (
    <div className="flex py-3">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={`mr-4 h-[16.5rem] w-44 shrink-0 last:mr-0 ${block}`} />
      ))}
    </div>
  );
  let shape: ReactNode;
  if (template === 'list') {
    shape = (
      <div>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className={`mb-3 h-24 w-full last:mb-0 ${block}`} />
        ))}
      </div>
    );
  } else if (template === 'detail') {
    shape = (
      <div className="flex">
        <div className={`mr-10 h-[21rem] w-56 shrink-0 ${block}`} />
        <div className="flex-1">
          <div className={`mb-4 h-12 w-2/3 ${block}`} />
          <div className={`mb-4 h-6 w-1/3 ${block}`} />
          <div className={`h-24 w-full ${block}`} />
        </div>
      </div>
    );
  } else {
    shape = (
      <div>
        <div className={`mb-6 h-7 w-64 ${block}`} />
        {cards(6)}
        <div className={`mb-6 mt-6 h-7 w-64 ${block}`} />
        {cards(6)}
      </div>
    );
  }
  return (
    <div role="status" aria-label={LOADING_NAME} aria-busy="true" data-state="blocks">
      {shape}
    </div>
  );
}

/** A list with nothing in it, or a page all of whose rows are left out:
 *  "nothing here yet", and the addon's sentence where it declares one. */
export function AddonEmpty({ sentence }: { sentence: string }) {
  return (
    <div className="flex flex-col items-center px-4 py-12 text-center" data-state="empty">
      <Inbox className="h-16 w-16 text-border-2" aria-hidden="true" />
      <div className="mt-4 text-2xl font-semibold text-fg">{NOTHING_HERE_YET}</div>
      {sentence ? <p className="mt-2 max-w-2xl text-lg text-muted">{sentence}</p> : null}
    </div>
  );
}

/** "try again", the design system's button, which takes the focus. */
function TryAgain({ onRetry }: { onRetry: () => void }) {
  const { ref, focused } = useFocusable({ onEnter: onRetry, autoFocus: true, focusKey: 'addon/try-again' });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      aria-label={TRY_AGAIN}
      className="mt-6 inline-flex cursor-default select-none items-center border border-border-2 bg-surface-2 px-6 py-3 font-mono text-xl text-text data-[focused=true]:bg-border-2"
    >
      <RotateCw className="mr-3 h-5 w-5" aria-hidden="true" />
      {TRY_AGAIN}
    </div>
  );
}

/** A page that couldn't load: "couldn't load this page", why, and "try
 *  again" with the focus. */
export function AddonFailed({ reason, onRetry }: { reason: string; onRetry: () => void }) {
  return (
    <div className="flex flex-col items-center px-4 py-12 text-center" data-state="failed">
      <CloudOff className="h-16 w-16 text-border-2" aria-hidden="true" />
      <div className="mt-4 text-2xl font-semibold text-fg">{COULDNT_LOAD_PAGE}</div>
      <p className="mt-2 max-w-2xl text-lg text-muted">{reason}</p>
      <TryAgain onRetry={onRetry} />
    </div>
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
}: {
  content: Content;
  addonTitle: string;
  keyPrefix: string;
  now: number;
  onOpen?: OnOpen;
  onAction?: OnAction;
  onActions?: OnActions;
  busy?: string | null;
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
  ...rest
}: {
  c: Pick<Contribution, 'addonTitle' | 'template'>;
  shown: Shown;
  retry: () => void;
  onGone?: () => void;
  now: number;
  onOpen?: OnOpen;
  onAction?: OnAction;
  onActions?: OnActions;
  busy?: string | null;
  notice?: ReactNode;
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
      return <AddonFailed reason={shown.reason} onRetry={retry} />;
    case 'content':
      return <AddonContent content={shown.content} addonTitle={c.addonTitle} keyPrefix="page" focusFirst {...rest} />;
  }
}
