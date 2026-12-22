// An addon's actions on the TV (docs/chino, addons in the apps, 19.7, figures
// 19.23 and 19.24): a button on a page for one thing, an item of a list
// row's actions, which a held OK opens. An action is sent to portal-api
// alone - POST /api/portal/contributions/chino/{addon}/{key}/actions/{action},
// with the values of its `with` as its body - with the bearer of the account
// it was pressed for (@/lib/contributionCalls action), renewed once where it
// ran out; portal-api signs a pass of its own for the addon's call, so the
// person's token never reaches the addon (19.4.1, 19.4.2). Where another
// account is active by the time it is sent, nothing is sent.
//
// An action that declares a question asks it first (questionOf). While it is
// sent its button rests, so a second press sends nothing, for 15 seconds at
// the most (withinTime); then the request is stopped, and isn't sent again.
// Once the addon took it the TV shows the declared toast and reads the
// contribution again, keeping what shows until the new answer is in
// (@/lib/contributionContent ContentPlace.readAgain); where it failed, the warning banner says so in the app's own
// sentence (19.13), no toast, and nothing on the page changes; a 404 asks for
// the list again, as the contribution may be gone. The banner stands until an
// action works or the page goes. What an action comes to after the page
// went, or once another account is active, settles nothing.
//
// As Android TV's ContributionActions.kt and AddonActions.kt, and
// chino-web's lib/contributionActions.ts. Pure: contributionActions.test.ts
// runs it under node --test on a clock of its own.

import { CONTRIBUTIONS_PATH, plainText, type Contribution } from './contributions.ts';
import { CONTENT_LIMITS, actionId, type ContentAction, type ContentAnswer, type Timers } from './contributionContent.ts';
import { Stop } from './requests.ts';

export { actionId };

/** Whether a press of `action` destroys at once: marked so by the addon, and
 *  asked nothing first. The focus never moves onto one by itself. */
export function destroysUnasked(action: Pick<ContentAction, 'label' | 'confirm' | 'danger'>): boolean {
  return action.danger && !questionOf(action);
}

// ─── the request ─────────────────────────────────────────────────────────────

/** portal-api's route for action `action` of contribution `c`. */
export function actionPath(c: Pick<Contribution, 'addon' | 'key'>, action: string): string {
  return `${CONTRIBUTIONS_PATH}/${encodeURIComponent(c.addon)}/${encodeURIComponent(c.key)}/actions/${encodeURIComponent(action)}`;
}

/** What an action is sent with: the values of its `with`, as JSON. */
export function actionBody(action: Pick<ContentAction, 'with'>): string {
  return JSON.stringify(action.with);
}

// ─── what it came to ─────────────────────────────────────────────────────────

/** What an action came to: taken, with the toast portal-api filled ('' where
 *  the addon declares none); failed - refused where portal-api or the addon
 *  said no (a 4xx), else not answered (nothing answered, or a 5xx); or not
 *  sent, as another account is active now, and nothing is said. */
export type ActionOutcome =
  | { kind: 'done'; toast: string }
  | { kind: 'failed'; refused: boolean; status: number | null }
  | { kind: 'dropped' };

/** The toast of an answer: `done.toast`, plain text, 120 characters at the
 *  most; '' where there is none. */
export function toastOf(body: unknown): string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return '';
  const done = (body as { done?: unknown }).done;
  if (!done || typeof done !== 'object' || Array.isArray(done)) return '';
  return plainText((done as { toast?: unknown }).toast, CONTENT_LIMITS.actionToast).trim();
}

/** What an answer of `status` comes to, its body read where it was taken;
 *  `status` null where nothing answered. */
export function outcomeOf(status: number | null, body: unknown): ActionOutcome {
  if (status !== null && status >= 200 && status < 300) return { kind: 'done', toast: toastOf(body) };
  return { kind: 'failed', refused: status !== null && status >= 400 && status < 500, status };
}

/** Not answered: nothing came, in time or at all. */
export const NOT_ANSWERED: ActionOutcome = Object.freeze(outcomeOf(null, null));

/** How long an action is waited for: portal-api gives the addon ten
 *  seconds, and a connection that hangs past that is no answer. */
export const ACTION_TIMEOUT_MS = 15000;

/**
 * What `send` came to, or not answered where nothing came within `ms` on
 * `timers`: then its stop is pulled - the request is aborted, and nothing is
 * sent again - and an action's button never rests for ever. A send that
 * broke is not answered; what it comes to after its time counts for nothing.
 * Never rejects.
 */
export function withinTime(timers: Timers, ms: number, send: (stop: Stop) => Promise<ActionOutcome>): Promise<ActionOutcome> {
  const stop = new Stop();
  return new Promise<ActionOutcome>((resolve) => {
    let over = false;
    const timer = timers.setTimeout(() => {
      if (over) return;
      over = true;
      stop.stop();
      resolve(NOT_ANSWERED);
    }, ms);
    const end = (outcome: ActionOutcome): void => {
      if (over) return;
      over = true;
      timers.clearTimeout(timer);
      resolve(outcome);
    };
    let sent: Promise<ActionOutcome>;
    try {
      sent = send(stop);
    } catch {
      sent = Promise.resolve(NOT_ANSWERED);
    }
    sent.then(end, () => end(NOT_ANSWERED));
  });
}

/**
 * Sends action `action` of `c` at portal-api: what it came to. `signedIn`
 * says, at the moment of the send, whether the account it was pressed for is
 * still the one active - where it isn't, nothing is sent, and it is dropped.
 * `post` sends a path and a body under that account, with its bearer,
 * renewed where it ran out. Whatever throws on the way - the look at who is
 * active included - is not answered. Never rejects.
 */
export async function sendAction(
  signedIn: () => boolean,
  post: (path: string, body: string) => Promise<ContentAnswer>,
  c: Pick<Contribution, 'addon' | 'key'>,
  action: Pick<ContentAction, 'key' | 'with'>,
): Promise<ActionOutcome> {
  let answer: ContentAnswer;
  try {
    if (!signedIn()) return { kind: 'dropped' };
    answer = await post(actionPath(c, action.key), actionBody(action));
  } catch {
    return NOT_ANSWERED;
  }
  return outcomeOf(answer.status, answer.body);
}

// ─── the words ───────────────────────────────────────────────────────────────

/** The question before an action (figure 19.23, 19.13): its title and its
 *  confirming button are the action's label, its sentence the addon's, and
 *  the confirming button is the danger button where the addon marks the
 *  action so, else the emphasized one, after **cancel**. */
export interface Question {
  title: string;
  sentence: string;
  cancel: string;
  confirm: string;
  danger: boolean;
}

export const CANCEL = 'cancel';

/** The question `action` asks first; null where the addon declares none:
 *  the action is sent at once. */
export function questionOf(action: Pick<ContentAction, 'label' | 'confirm' | 'danger'>): Question | null {
  if (!action.confirm) return null;
  return { title: action.label, sentence: action.confirm, cancel: CANCEL, confirm: action.label, danger: action.danger };
}

/** "That didn't work: requests refused it." or "… didn't answer." (19.13). */
export function actionFailed(refused: boolean, addonTitle: string): string {
  return `That didn't work: ${addonTitle} ${refused ? 'refused it.' : "didn't answer."}`;
}

/** A row's actions, as a screen reader hears them: "actions for Wing It!"
 *  (19.9, 19.13). */
export function actionsFor(title: string): string {
  return `actions for ${title}`;
}

// ─── one button, one send ────────────────────────────────────────────────────

// ─── the toasts ──────────────────────────────────────────────────────────────

/** How long a toast stays, and how many show at once (the design system's). */
export const TOAST_MS = 5000;
export const TOASTS_AT_ONCE = 3;

export interface Toast {
  id: number;
  text: string;
}

/** The toasts that show, the newest last; each leaves by itself after five
 *  seconds on `timers`. `changed` is told whenever they change. */
export class Toasts {
  private list: readonly Toast[] = [];
  private next = 1;
  private readonly timer = new Map<number, unknown>();
  private readonly timers: Timers;
  private readonly changed: () => void;

  constructor(timers: Timers, changed: () => void) {
    this.timers = timers;
    this.changed = changed;
  }

  shown(): readonly Toast[] {
    return this.list;
  }

  private drop(id: number): void {
    const t = this.timer.get(id);
    if (t !== undefined) this.timers.clearTimeout(t);
    this.timer.delete(id);
    this.list = this.list.filter((toast) => toast.id !== id);
  }

  /** Shows `text`; nothing for none. The oldest goes where more than three
   *  would show. */
  show(text: string): void {
    if (!text) return;
    const id = this.next++;
    this.list = [...this.list, { id, text }];
    while (this.list.length > TOASTS_AT_ONCE) this.drop(this.list[0].id);
    this.timer.set(
      id,
      this.timers.setTimeout(() => {
        this.drop(id);
        this.changed();
      }, TOAST_MS),
    );
    this.changed();
  }

  /** Every toast goes now, and none of their timers runs. */
  clear(): void {
    Array.from(this.timer.keys()).forEach((id) => this.drop(id));
    this.list = [];
    this.changed();
  }
}

// ─── a page's actions ────────────────────────────────────────────────────────

/** Where an action failed: the banner's sentence, and the how-many-th
 *  failure it is, so that a second one alike is heard again. */
export interface Failure {
  sentence: string;
  at: number;
}

/** What a page's actions show: the question, the banner, the toasts, and
 *  the buttons that rest (by actionId). One object until something
 *  changes. */
export interface ActionsShown {
  asking: ContentAction | null;
  failure: Failure | null;
  toasts: readonly Toast[];
  busy: ReadonlySet<string>;
}

export interface PageActionsParts {
  addonTitle: string;
  timers: Timers;
  /** The account active now; null for none. */
  account(): string | null;
  /** Sends an action for `account`, stopped by `stop`: what it came to. */
  send(account: string, action: ContentAction, stop: Stop): Promise<ActionOutcome>;
  /** Reads the page's content again, keeping what shows meanwhile. */
  readAgain(): void;
  /** Asks for the list of contributions again. */
  readListAgain(): void;
}

/**
 * The actions of one page: what its buttons and its rows' actions do
 * (press), the question that shows and its two buttons (confirm, cancel),
 * the banner and the toasts. An action is sent for the account active when
 * it is pressed - or confirmed - while its button rests, once at a time;
 * once the page went (stop), what an action under way comes to settles
 * nothing: its request is not stopped, as it may have reached the addon
 * already.
 */
export class PageActions {
  private readonly parts: PageActionsParts;
  private readonly sent = new Set<string>();
  private readonly toastList: Toasts;
  private open = true;
  private failures = 0;
  private current: ActionsShown = { asking: null, failure: null, toasts: [], busy: new Set() };
  private readonly listeners = new Set<() => void>();

  constructor(parts: PageActionsParts) {
    this.parts = parts;
    this.toastList = new Toasts(parts.timers, () => this.change({ toasts: this.toastList.shown() }));
  }

  shown(): ActionsShown {
    return this.current;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private change(next: Partial<ActionsShown>): void {
    this.current = { ...this.current, ...next };
    this.listeners.forEach((listener) => listener());
  }

  private accountNow(): string | null {
    try {
      return this.parts.account();
    } catch {
      return null;
    }
  }

  /** Whether the button of `action` rests: it is sent now. */
  busy(action: Pick<ContentAction, 'key' | 'with'>): boolean {
    return this.sent.has(actionId(action));
  }

  /** A button, or a row's action, pressed: asks first, or sends - once at a
   *  time; nothing once the page went. A button that rests takes no press,
   *  and a row with an action under way opens no actions: what is pressed
   *  is never under way. */
  press(action: ContentAction): void {
    if (!this.open) return;
    if (questionOf(action)) this.change({ asking: action });
    else this.sendNow(action);
  }

  /** The question's confirming button: it goes, and the action is sent. */
  confirm(): void {
    const action = this.current.asking;
    if (!action) return;
    this.change({ asking: null });
    this.sendNow(action);
  }

  /** The question's cancel, or BACK: it goes, and nothing is sent. */
  cancel(): void {
    if (this.current.asking) this.change({ asking: null });
  }

  /** The page went: nothing settles any more, and the toasts go. */
  stop(): void {
    this.open = false;
    this.sent.clear();
    this.toastList.clear();
  }

  private sendNow(action: ContentAction): void {
    const sentFor = this.accountNow();
    const id = actionId(action);
    if (sentFor === null || !this.open || this.sent.has(id)) return;
    this.sent.add(id);
    this.change({ busy: new Set(this.sent) });
    void withinTime(this.parts.timers, ACTION_TIMEOUT_MS, (stop) => this.parts.send(sentFor, action, stop)).then((outcome) => {
      if (!this.open) return;
      this.sent.delete(id);
      this.change({ busy: new Set(this.sent) });
      this.settle(sentFor, outcome);
    });
  }

  private settle(sentFor: string, outcome: ActionOutcome): void {
    // Another account active meanwhile: nothing of this one shows.
    if (this.accountNow() !== sentFor) return;
    if (outcome.kind === 'done') {
      if (this.current.failure) this.change({ failure: null });
      this.toastList.show(outcome.toast);
      this.parts.readAgain();
    } else if (outcome.kind === 'failed') {
      this.change({ failure: { sentence: actionFailed(outcome.refused, this.parts.addonTitle), at: ++this.failures } });
      // The contribution may be gone: the list says so at its next read.
      if (outcome.status === 404) this.parts.readListAgain();
    }
  }
}
