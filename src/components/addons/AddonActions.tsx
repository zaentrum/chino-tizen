// An addon's actions on a page of the TV (docs/chino, addons in the apps,
// 19.7, figures 19.23 and 19.24; @/lib/contributionActions): the page's
// actions, sent for the account active; the question before one, a list
// row's actions, the toasts at the screen's foot and the warning banner.
//
// The question and a row's actions stand over the whole screen as a layer of
// the focus engine: only what is in them takes the focus, and BACK closes
// them. The question opens with the focus on **cancel**, a row's actions on
// the first. No repeat of the OK that opened them picks anything in them,
// and none of the OK that answered them presses anything after: their items
// act once a press (@/lib/okPresses). They look as the app's own question and
// menu do (@/components/dialogFaces), laid out with margins for the engines
// of older TVs. Neither the toasts nor the banner take the focus; each is a
// polite live region, there before its words, so a screen reader hears each
// once as it comes - the same words again after a moment's silence.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, TriangleAlert } from 'lucide-react';
import { useCoversTopBar } from '@/state/network';
import {
  DIALOG_SCRIM,
  MENU_CARD,
  MENU_HEADING,
  MENU_LABEL,
  MENU_ROW,
  MENU_ROW_FOCUSED,
  QUESTION_BUTTON,
  QUESTION_BUTTON_LOOK,
  QUESTION_CARD,
  QUESTION_TEXT,
  QUESTION_TITLE,
} from '@/components/dialogFaces';
import { useAuth } from '@/auth/session';
import {
  PageActions,
  actionsFor,
  destroysUnasked,
  questionOf,
  sendAction,
  type ActionsShown,
  type Failure,
  type Toast,
} from '@/lib/contributionActions';
import { TV_TIMERS, contentPath, type ContentAction, type ListItem } from '@/lib/contributionContent';
import type { Contribution } from '@/lib/contributions';
import { calls, contributionsStore, placeAccount } from '@/state/contributions';
import { focusKey, focusedElement, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';

/** A page's actions, and what they show: for the page of `c` opened with
 *  `values`, whose content `readAgain` reads again. Made anew for another
 *  page or another account; stopped when the page goes. */
export function usePageActions(
  c: Pick<Contribution, 'addon' | 'key' | 'addonTitle'>,
  values: Readonly<Record<string, string>>,
  readAgain: () => void,
): { actions: PageActions; shown: ActionsShown } {
  const { account } = useAuth();
  const sub = account ? account.sub : null;
  const path = contentPath(c, values);
  const again = useRef(readAgain);
  again.current = readAgain;
  const actions = useMemo(
    () =>
      new PageActions({
        addonTitle: c.addonTitle,
        timers: TV_TIMERS,
        account: placeAccount,
        send: (sentFor, action, stop) =>
          sendAction(
            () => placeAccount() === sentFor,
            (actionPath, body) => calls.action(actionPath, body, sentFor, stop),
            c,
            action,
          ),
        readAgain: () => again.current(),
        readListAgain: () => void contributionsStore.read(),
      }),
    // `path` stands for the addon, the key and the values.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [path, c.addonTitle, sub],
  );
  useEffect(() => () => actions.stop(), [actions]);
  const shown = useSyncExternalStore(
    (listener) => actions.subscribe(listener),
    () => actions.shown(),
  );
  return { actions, shown };
}

/** How long a live region is silent before it says the same words again. */
export const SAID_AGAIN_AFTER_MS = 250;

/**
 * What a polite live region says of `said`: once, as it comes; for a new
 * `at` with the same words, the region is silent for a moment first, so that
 * a screen reader hears them again. '' for nothing.
 */
export function useHeard(said: string, at: unknown): string {
  const [heard, setHeard] = useState('');
  // The words the region was last given; '' once it was silent.
  const last = useRef('');
  useEffect(() => {
    if (last.current !== said || !said) {
      last.current = said;
      setHeard(said);
      return undefined;
    }
    setHeard('');
    const timer = setTimeout(() => setHeard(said), SAID_AGAIN_AFTER_MS);
    return () => clearTimeout(timer);
  }, [said, at]);
  return heard;
}

/** A layer over the whole screen: the screen dimmed behind it, what it holds
 *  in its middle. */
function Layer({ children, ...aria }: { children: JSX.Element; role: string; 'aria-label'?: string; 'aria-labelledby'?: string; 'aria-describedby'?: string }) {
  useCoversTopBar();
  return (
    <div
      data-focus-layer=""
      aria-modal="true"
      {...aria}
      className={`fixed left-0 top-0 flex h-full w-full items-center justify-center ${DIALOG_SCRIM}`}
    >
      {children}
    </div>
  );
}

/** A question's button: acts on a fresh press. */
function QuestionButton({
  label,
  look,
  focusKey: key,
  onEnter,
}: {
  label: string;
  look: keyof typeof QUESTION_BUTTON_LOOK;
  focusKey: string;
  onEnter: () => void;
}) {
  const { ref, focused } = useFocusable({ onEnter, once: true, focusKey: key });
  return (
    <div ref={ref} data-focused={focused} data-look={look} role="button" aria-label={label} className={`cursor-default select-none ${QUESTION_BUTTON} ${QUESTION_BUTTON_LOOK[look]}`}>
      {label}
    </div>
  );
}

/** The focusKey of the question's **cancel**. */
export const QUESTION_CANCEL_KEY = 'addon/question/cancel';

/**
 * The question before an action (figure 19.23), over the whole screen: titled
 * with the action's label, the addon's sentence, then **cancel** and the
 * action again as the confirming button - the danger button where the addon
 * marks the action so, else the emphasized one. On a TV it has no ✕: the
 * focus starts on **cancel** and stays in it, and BACK is cancel.
 */
export function AddonQuestion({ action, onCancel, onConfirm }: { action: ContentAction; onCancel: () => void; onConfirm: () => void }) {
  const q = questionOf(action);
  useRemoteKey(TVKey.BACK, onCancel);
  useLayoutEffect(() => {
    focusKey(QUESTION_CANCEL_KEY);
  }, []);
  if (!q) return null;
  return (
    <Layer role="dialog" aria-labelledby="addon-question-title" aria-describedby="addon-question-text">
      <div className={`flex flex-col items-center ${QUESTION_CARD}`} data-question="">
        <h2 id="addon-question-title" className={QUESTION_TITLE}>
          {q.title}
        </h2>
        <p id="addon-question-text" className={`mt-4 ${QUESTION_TEXT}`}>
          {q.sentence}
        </p>
        <div className="mt-4 flex">
          <div className="mr-3">
            <QuestionButton label={q.cancel} look="default" focusKey={QUESTION_CANCEL_KEY} onEnter={onCancel} />
          </div>
          <QuestionButton label={q.confirm} look={q.danger ? 'danger' : 'emphasized'} focusKey="addon/question/confirm" onEnter={onConfirm} />
        </div>
      </div>
    </Layer>
  );
}

/** An item of a row's actions: acts once a press - a held OK sends its
 *  action once and presses nothing after it. */
function ActionItem({ action, onPick }: { action: ContentAction; onPick: (action: ContentAction) => void }) {
  const { ref, focused } = useFocusable({ onEnter: () => onPick(action), once: true, focusKey: rowActionKey(action) });
  return (
    <div
      ref={ref}
      data-focused={focused}
      data-danger={action.danger}
      role="menuitem"
      aria-label={action.label}
      className={`mb-1 last:mb-0 ${MENU_ROW} ${focused ? MENU_ROW_FOCUSED : ''}`}
    >
      <span className={action.danger ? `${MENU_LABEL} !text-red` : MENU_LABEL}>{action.label}</span>
    </div>
  );
}

const rowActionKey = (action: ContentAction): string => `addon/row-actions/${action.key}`;

/**
 * A list row's actions, which a held OK opens (19.5.3, figure 19.13), over
 * the whole screen: the row's title over them, named "actions for" it for a
 * screen reader; the focus on the first, kept in them; BACK closes them.
 * `onPick` is told the action picked.
 */
export function RowActions({ item, onPick, onClose }: { item: ListItem; onPick: (action: ContentAction) => void; onClose: () => void }) {
  useRemoteKey(TVKey.BACK, onClose);
  useLayoutEffect(() => {
    focusKey(rowActionKey(item.actions[0]));
  }, []);
  // Read again without the action that had the focus: the first that is safe
  // to take it does, and where none is, the actions close - the focus never
  // moves by itself onto one that destroys without asking.
  const offered = item.actions.map((a) => a.key).join(' ');
  useLayoutEffect(() => {
    if (focusedElement() !== null) return;
    const safe = item.actions.find((a) => !destroysUnasked(a));
    if (safe) focusKey(rowActionKey(safe));
    else onClose();
  }, [offered]);
  return (
    <Layer role="dialog" aria-label={actionsFor(item.title)}>
      <div className={MENU_CARD} data-row-actions="">
        <p className={`mb-1 truncate pb-2 ${MENU_HEADING}`} aria-hidden="true">
          {item.title}
        </p>
        <div role="menu" aria-label={actionsFor(item.title)}>
          {item.actions.map((action) => (
            <ActionItem key={action.key} action={action} onPick={onPick} />
          ))}
        </div>
      </div>
    </Layer>
  );
}

/**
 * Where an action's toast appears (figure 19.24): the design system's
 * toaster, at the foot of the screen in its middle, three at the most, the
 * newest last; each leaves by itself after five seconds. Nothing in it takes
 * the focus. Its region is there before the first toast.
 */
export function AddonToaster({ toasts }: { toasts: readonly Toast[] }) {
  const newest = toasts.length > 0 ? toasts[toasts.length - 1] : null;
  const heard = useHeard(newest ? newest.text : '', newest ? newest.id : null);
  return (
    <div className="pointer-events-none fixed bottom-0 left-0 z-40 flex w-full flex-col items-center pb-12">
      <p role="status" aria-live="polite" className="sr-only" data-said="toast">
        {heard}
      </p>
      {toasts.map((t) => (
        <div key={t.id} aria-hidden="true" data-toast="" className="mt-2 flex border border-border-2 bg-surface-2">
          <div className="w-[3px] bg-signal-green" />
          <div className="flex items-center py-3 pl-[14px] pr-6">
            <Check className="mr-[10px] h-4 w-4 shrink-0 text-signal-green" aria-hidden="true" />
            <span className="text-lg text-fg">{t.text}</span>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Where an action failed (19.7, 19.12): the design system's warning banner,
 * with the app's own sentence, "That didn't work: requests didn't answer.".
 * It stands until the person leaves the page or an action works, and takes
 * no focus. Its region is there before the banner: a screen reader hears it
 * with "warning:" before it, once for each failure.
 */
export function AddonWarning({ failure }: { failure: Failure | null }) {
  const heard = useHeard(failure ? `warning: ${failure.sentence}` : '', failure ? failure.at : null);
  return (
    <div>
      <p role="status" aria-live="polite" className="sr-only" data-said="warning">
        {heard}
      </p>
      {failure ? (
        <div aria-hidden="true" data-warning="" className="mb-6 inline-flex max-w-[720px] border border-signal-amber bg-signal-amber/10">
          <div className="w-[3px] bg-signal-amber" />
          <div className="flex items-center py-3 pl-[13px] pr-3">
            <TriangleAlert className="mr-3 h-5 w-5 shrink-0 text-signal-amber" aria-hidden="true" />
            <span className="text-lg text-fg">{failure.sentence}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
