// A play session (spec/portal/people.md, A play session): one player on one
// device, opened before it asks for a stream, kept alive by a beat, closed as
// the player leaves. chino-api keeps who plays what; the player plays with the
// session's pass in place of the stream token.
//
// The server decides little here that the player may not ignore: only a clear
// refusal (too_many_streams, title_not_found) keeps a title from playing, and
// a session an admin or the person ended. A server from before the sessions, a
// failure or no answer, and the title plays as before there were sessions.
//
// The library is chino-web's, with what a TV needs: there are no tabs, the
// app is hidden and shown again by the TV, and AVPlay's addresses cannot be
// rewritten, so a new pass is a new start of the play (onRenew). Pure:
// playSession.test.ts runs it under node --test, with a stand-in fetch;
// state/playSession.ts ties it to a screen.

import { RequestNotAcceptedError } from './requests.ts';

/** How long the player waits for an opening before it plays without one. */
export const OPEN_LIMIT_MS = 5_000;
/** How long a beat may take. */
export const BEAT_LIMIT_MS = 5_000;
/** How long a close, or a stop of another stream, may take. */
export const CLOSE_LIMIT_MS = 5_000;
/** When a beat that got no answer is sent again. */
export const BEAT_RETRY_MS = 5_000;
/** A beat refused this often in a row is sent at the beat's own pace. */
export const BEAT_RETRIES = 3;
/** A session not told to beat at another pace beats this often. */
export const BEAT_MS = 30_000;
/** The pause before a lost session is opened anew: it doubles every time, up
 *  to REOPEN_MAX_MS. */
export const REOPEN_FIRST_MS = 5_000;
export const REOPEN_MAX_MS = 60_000;
/** The least time between two starts for a pass the server calls ended while
 *  its beat says alive. */
export const REBUILD_GAP_MS = 5_000;
/** A Retry-After longer than this is not waited for. */
export const RETRY_AFTER_MAX_MS = 10_000;
/** How long a handed-over session is taken up. */
export const HANDOVER_MS = 30_000;
/** A session that runs out this soon after it opened counts against opening
 *  another: twice in a row and the player plays without one, for a while. */
export const SHORT_LIVED_MS = 10_000;

export type PlayKind = 'play' | 'zap';

export interface PlayTitle {
  itemId: string;
  extraId?: string | null;
}

/** What a beat says of the player. 'loading', and everything below `height`,
 *  only for a server that says features.devices (@/lib/deviceAsks
 *  fullReport): an older one refuses 'loading'. */
export interface PlayReport {
  state: 'playing' | 'paused' | 'loading';
  positionSec?: number;
  height?: number;
  durationSec?: number;
  rate?: number;
  audio?: string;
  subtitle?: string | null;
  part?: 'intro' | 'recap' | 'credits' | null;
}

/** No two beats for a change closer than this. */
export const CHANGE_GAP_MS = 500;

/** A stream that counts against the limit, as the refusal lists it. */
export interface PlayingSession {
  id: string;
  device?: { name?: string; kind?: string };
  title?: string;
  state?: string;
  startedAt?: string;
}

export type PlaySessionState =
  | { kind: 'opening' }
  /** A session is open: `pass` plays. */
  | { kind: 'open'; pass: string }
  /** None held just now - the app was hidden, or a paused player's session
   *  ran out: it opens again as the player plays (resume). */
  | { kind: 'parked' }
  /** No session: the player plays with its stream token, as before. */
  | { kind: 'none' }
  /** The title is not there, or the account may not see it. */
  | { kind: 'missing' }
  /** The renewal the opening needed was not accepted by the sign-in service:
   *  `message` says so, as on every screen (@/lib/requests). */
  | { kind: 'refused'; message: string }
  /** The account plays on as many devices as it may. */
  | { kind: 'busy'; maxStreams: number; sessions: PlayingSession[] }
  /** An admin or the person ended the stream: nothing starts it again. */
  | { kind: 'stopped'; by: 'admin' | 'self'; name?: string };

/** Who ended a session, as a 410 session_ended says it. */
export interface Ended {
  by?: string;
  name?: string;
}

/** What a check found: the session is alive; the pass is another one now, or
 *  none; the player may not go on; nothing answered. */
export type CheckResult = 'alive' | 'renewed' | 'ended' | 'unknown';

/** A session on its way from one player to the next (the next episode). */
export interface Handed {
  account: string;
  kind: PlayKind;
  id: string;
  pass: string;
  beatMs: number;
  at: number;
}

/** Where a handed session waits: the app's memory. */
export interface Handover {
  put(h: Handed): void;
  take(): Handed | null;
}

export function handover(): Handover {
  let held: Handed | null = null;
  return {
    put(h) {
      held = h;
    },
    take() {
      const h = held;
      held = null;
      return h;
    },
  };
}

export interface PlaySessionDeps {
  kind: PlayKind;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** The API's root, ending in /api. */
  base: string;
  /** Whose player it is (the account's sub). */
  account: string;
  /** That account's bearer as it is now. */
  bearer: () => string | null;
  /** Renews that account's sign-in; false where no new one is given. */
  renewSignIn: () => Promise<boolean>;
  device: () => { id: string; name: string; kind: string };
  client: string;
  handover: Handover;
  /** The API roots of the servers known to keep sessions, over the app's
   *  players. */
  keepers: Set<string>;
}

/** Signing out, and switching who is watching, end `session`: it closes once
 *  `account` is no longer the active one. `seen` runs at every change of the
 *  store, before that. Returns the end of the watch. */
export function closeWithAccount(
  session: { close: () => void },
  store: { subscribe: (listener: () => void) => () => void; getActiveAccount: () => { sub: string } | null },
  account: string,
  seen?: () => void,
): () => void {
  return store.subscribe(() => {
    seen?.();
    if (store.getActiveAccount()?.sub !== account) session.close();
  });
}

interface Session {
  id: string;
  pass: string;
  beatMs: number;
  openedAt: number;
}

type Opened =
  | { kind: 'open'; session: Session; title: string }
  | { kind: 'busy'; maxStreams: number; sessions: PlayingSession[] }
  | { kind: 'missing' }
  | { kind: 'refused'; message: string }
  | { kind: 'none'; unanswered?: boolean };

const titleKey = (t: PlayTitle) => `${t.itemId}/${t.extraId ?? ''}`;

/** The wait a Retry-After of whole seconds asks for, in ms; null for none, or
 *  for one too long to wait. */
export function retryAfterMs(header: string | null | undefined): number | null {
  if (!header || !/^\s*\d+\s*$/.test(header)) return null;
  const ms = Number(header) * 1000;
  return ms <= RETRY_AFTER_MAX_MS ? ms : null;
}

const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** A request of a session's pass, asked again after the Retry-After of a 503
 *  (session_unchecked: nothing was played, the session has not ended). */
export async function askAgain(ask: () => Promise<Response>, tries = 3): Promise<Response> {
  for (let n = 1; ; n++) {
    const r = await ask();
    const wait = r.status === 503 ? retryAfterMs(r.headers.get('Retry-After')) : null;
    if (wait === null || n >= tries) return r;
    await pause(wait);
  }
}

/** The code a refusal's body names, read off the XHR of an hls.js request;
 *  '' where there is none. */
export function refusalCode(xhr: unknown): string {
  try {
    let body: unknown = (xhr as Partial<XMLHttpRequest> | null | undefined)?.response;
    if (body instanceof ArrayBuffer) body = new TextDecoder().decode(body);
    if (typeof body === 'string') body = JSON.parse(body);
    const code = (body as { error?: unknown } | null | undefined)?.error;
    return typeof code === 'string' ? code : '';
  } catch {
    return '';
  }
}

/** `text` without the passes of the addresses in it: nothing that leaves the
 *  TV as a report may carry one. */
export function withoutPasses(text: string): string {
  return text.replace(/([?&](?:stream|token)=)[^&\s"'#)]+/g, '$1…');
}

/** Who ended it, off a 410's body; empty where the body says nothing. */
export async function endedOf(r: Response): Promise<Ended> {
  const j = await bodyOf(r);
  return {
    by: typeof j.by === 'string' ? j.by : undefined,
    name: typeof j.name === 'string' && j.name.trim() ? j.name.trim() : undefined,
  };
}

async function bodyOf(r: Response): Promise<Record<string, unknown>> {
  try {
    const j: unknown = await r.json();
    return j && typeof j === 'object' ? (j as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** `work`'s answer, or a rejection once `ms` have passed without it. */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const limit = setTimeout(() => reject(new Error('no answer in time')), ms);
    work.then(
      (value) => {
        clearTimeout(limit);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(limit);
        reject(error);
      },
    );
  });
}

export class PlaySession {
  state: PlaySessionState = { kind: 'opening' };
  /** What a beat says of the player; the player on the screen sets it. Before
   *  it does, a title is on its way to play. */
  report: () => PlayReport = () => ({ state: 'playing' });
  /** The play's addresses must be built anew, with this pass (null: with the
   *  stream token). */
  onRenew: ((pass: string | null) => void) | null = null;

  private readonly d: PlaySessionDeps;
  private readonly listeners = new Set<(s: PlaySessionState) => void>();
  private title: PlayTitle = { itemId: '' };
  /** The title the session was last told. */
  private told = '';
  private session: Session | null = null;
  /** The pass the player's addresses carry: undefined before it has any,
   *  null for the stream token. */
  private loaded: string | null | undefined;
  private beatTimer: ReturnType<typeof setTimeout> | null = null;
  private reopenTimer: ReturnType<typeof setTimeout> | null = null;
  private rebuildTimer: ReturnType<typeof setTimeout> | null = null;
  private rebuiltAt = -REBUILD_GAP_MS;
  private sentAt = 0;
  /** A change waiting for its beat, and one that came while a beat was out. */
  private changeTimer: ReturnType<typeof setTimeout> | null = null;
  private changedSince = false;
  private beating: Promise<CheckResult> | null = null;
  private opening: Promise<CheckResult> | null = null;
  private closed = false;
  private handed = false;
  /** The app is hidden: no beat, no opening. */
  private away = false;
  /** There was a session: one that is lost is opened anew. */
  private held = false;
  private beatFailures = 0;
  private reopens = 0;
  private shortLived = 0;

  constructor(deps: PlaySessionDeps) {
    this.d = deps;
  }

  subscribe(listener: (s: PlaySessionState) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The session's pass, while one is open. */
  pass(): string | null {
    return this.state.kind === 'open' ? this.state.pass : null;
  }

  /** Whether it waits for the player to play before it opens again. */
  parked(): boolean {
    return this.state.kind === 'parked';
  }

  /** Whether a session is held, or one is on its way or wanted back: a player
   *  without any plays as before there were sessions. */
  holds(): boolean {
    return !this.closed && (this.session !== null || this.opening !== null || (this.held && this.state.kind === 'none'));
  }

  private set(state: PlaySessionState): void {
    this.state = state;
    let renew: string | null | undefined;
    if (state.kind === 'open') {
      if (this.loaded !== undefined && this.loaded !== state.pass) renew = state.pass;
      this.loaded = state.pass;
    } else if (state.kind === 'none') {
      if (typeof this.loaded === 'string') renew = null;
      this.loaded = null;
    } else if (state.kind !== 'parked' && state.kind !== 'opening') {
      // No player on the screen: the next is built from the start.
      this.loaded = undefined;
    }
    if (renew !== undefined) this.onRenew?.(renew);
    this.listeners.forEach((l) => l(state));
  }

  /** Opens the player's session, or takes up the one handed to it. */
  async start(title: PlayTitle): Promise<void> {
    this.title = title;
    // A player mounted and unmounted at once (React's StrictMode) opens none.
    await Promise.resolve();
    if (this.closed) return;
    if (this.takeUp()) {
      // Handed to a player nobody sees: ended like any other, and its title has
      // shown nothing.
      if (this.away) {
        this.held = false;
        this.drop();
      } else void this.beat();
      return;
    }
    await this.reopen();
  }

  /** The player goes on to another title: a beat names it at once. Where the
   *  one before was not there to open a session for, this one is asked. */
  setTitle(title: PlayTitle): void {
    if (titleKey(title) === titleKey(this.title)) return;
    this.title = title;
    if (this.state.kind === 'missing') void this.reopen();
    else if (this.session && !this.away) void this.beat();
  }

  /** Opens a session, a new one where there was one. */
  reopen(): Promise<CheckResult> {
    if (this.closed || this.state.kind === 'stopped') return Promise.resolve('ended');
    if (this.opening) return this.opening;
    this.stopTimers();
    // Nothing is opened for an app nobody sees: it is wanted once it is back.
    if (this.away) {
      this.set({ kind: 'parked' });
      return Promise.resolve('unknown');
    }
    this.opening = this.openWithin().then((opened) => {
      this.opening = null;
      const found = this.take(opened);
      this.sayLate();
      return found;
    });
    return this.opening;
  }

  private take(answer: Opened): CheckResult {
    if (this.closed) {
      if (answer.kind === 'open') this.end(answer.session.id);
      return 'unknown';
    }
    // Stopped by someone while it was on its way: it stays stopped.
    if (this.state.kind === 'stopped') {
      if (answer.kind === 'open') this.end(answer.session.id);
      return 'ended';
    }
    // The limit is checked as a title is opened, never while it plays, and a
    // title that plays is not ended by a title_not_found or a renewal that is
    // not accepted either: a session wanted back that is told so is tried for
    // again.
    const ends = answer.kind === 'busy' || answer.kind === 'missing' || answer.kind === 'refused';
    const opened: Opened = ends && this.held ? { kind: 'none' } : answer;
    // A server known to keep sessions that gave no answer: as for a lost one.
    if (!this.away && opened.kind === 'none' && opened.unanswered && this.d.keepers.has(this.d.base)) this.held = true;
    // The app was hidden while the opening was under way: nothing is held for
    // a player nobody sees, and a title it never got to play is asked for as
    // it is opened, the limit included.
    if (this.away && (opened.kind === 'open' || opened.kind === 'none' || opened.kind === 'refused')) {
      if (opened.kind === 'open') this.end(opened.session.id);
      this.session = null;
      this.set({ kind: 'parked' });
      return 'unknown';
    }
    if (opened.kind === 'open') {
      this.session = opened.session;
      this.told = opened.title;
      this.held = true;
      this.beatFailures = 0;
      this.sentAt = Date.now();
      this.set({ kind: 'open', pass: opened.session.pass });
      this.schedule(opened.session.beatMs);
      // The player went on while it was opening.
      if (opened.title !== titleKey(this.title)) void this.beat();
      return 'renewed';
    }
    this.session = null;
    if (opened.kind === 'none') {
      // Asked again only where a session is wanted back (held): a server
      // not known to keep them is left alone.
      this.set({ kind: 'none' });
      this.reopenLater();
      return 'renewed';
    }
    this.set(opened);
    return 'ended';
  }

  /** The opening, given up on after OPEN_LIMIT_MS: a session that opens later
   *  is closed at once. */
  private openWithin(): Promise<Opened> {
    const sent = this.open();
    return new Promise((resolve) => {
      let late = false;
      const limit = setTimeout(() => {
        late = true;
        resolve({ kind: 'none', unanswered: true });
      }, OPEN_LIMIT_MS);
      void sent.then((opened) => {
        clearTimeout(limit);
        if (!late) resolve(opened);
        else if (opened.kind === 'open') this.end(opened.session.id);
      });
    });
  }

  private headers(): Record<string, string> {
    const bearer = this.d.bearer();
    return {
      'Content-Type': 'application/json',
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    };
  }

  private url(path = ''): string {
    return `${this.d.base}/v1/play/sessions${path}`;
  }

  /** A request of the sessions, once more with a renewed sign-in where the
   *  server refuses this one; with the bearer of now, and no renewal, where
   *  another renewal has replaced the refused one meanwhile. A renewal that
   *  gets no answer, or that is not accepted, fails the request (@/lib/renewal). */
  private async signed(ask: () => Promise<Response>): Promise<Response> {
    const sent = this.d.bearer();
    const r = await ask();
    if (r.status !== 401) return r;
    if (this.d.bearer() === sent && !(await this.d.renewSignIn())) return r;
    return ask();
  }

  private async open(): Promise<Opened> {
    try {
      const title = this.title;
      const body = JSON.stringify({
        kind: this.d.kind,
        itemId: title.itemId,
        extraId: title.extraId ?? null,
        device: this.d.device(),
        client: this.d.client,
      });
      const r = await this.signed(() =>
        askAgain(() => this.d.fetch(this.url(), { method: 'POST', headers: this.headers(), body }), 2),
      );
      const j = await bodyOf(r);
      const { keepers, base } = this.d;
      if (r.status === 201 && typeof j.id === 'string' && typeof j.stream === 'string') {
        keepers.add(base);
        const seconds = typeof j.beatSeconds === 'number' && j.beatSeconds > 0 ? j.beatSeconds : BEAT_MS / 1000;
        return {
          kind: 'open',
          session: { id: j.id, pass: j.stream, beatMs: seconds * 1000, openedAt: Date.now() },
          title: titleKey(title),
        };
      }
      if (r.status === 409 && j.error === 'too_many_streams') {
        keepers.add(base);
        const sessions = Array.isArray(j.sessions) ? (j.sessions as PlayingSession[]) : [];
        const max = typeof j.maxStreams === 'number' ? j.maxStreams : Math.max(1, sessions.length);
        return { kind: 'busy', maxStreams: max, sessions };
      }
      if (r.status === 404) {
        if (j.error === 'title_not_found') {
          keepers.add(base);
          return { kind: 'missing' };
        }
        // A 404 without that code is of a server from before the sessions.
        keepers.delete(base);
      }
      // Overtaken by a newer opening of this TV: nothing is shown or ended, and
      // it is asked for again as a lost session is.
      if (r.status === 410 && j.error === 'session_ended' && j.by === 'self') {
        keepers.add(base);
        return { kind: 'none', unanswered: true };
      }
      return { kind: 'none', unanswered: r.status >= 500 };
    } catch (e) {
      // The server was reached and said no to the renewal: not "no answer".
      if (e instanceof RequestNotAcceptedError) return { kind: 'refused', message: e.message };
      return { kind: 'none', unanswered: true };
    }
  }

  private schedule(ms: number): void {
    if (this.beatTimer !== null) clearTimeout(this.beatTimer);
    this.beatTimer = this.away ? null : setTimeout(() => void this.beat(), Math.max(0, ms));
  }

  private stopTimers(): void {
    if (this.beatTimer !== null) clearTimeout(this.beatTimer);
    if (this.reopenTimer !== null) clearTimeout(this.reopenTimer);
    if (this.rebuildTimer !== null) clearTimeout(this.rebuildTimer);
    this.beatTimer = this.reopenTimer = this.rebuildTimer = null;
    this.stopChange();
  }

  /** No beat for a change is waited for. */
  private stopChange(): void {
    if (this.changeTimer !== null) clearTimeout(this.changeTimer);
    this.changeTimer = null;
    this.changedSince = false;
  }

  /** A session that was lost is asked for again, with growing pauses, while
   *  the player plays on with its stream token. */
  private reopenLater(grow = true): void {
    if (!this.held || this.closed || this.away || this.state.kind !== 'none') return;
    if (this.reopenTimer !== null) clearTimeout(this.reopenTimer);
    const wait = Math.min(REOPEN_MAX_MS, REOPEN_FIRST_MS * Math.pow(2, this.reopens));
    if (grow) this.reopens++;
    this.reopenTimer = setTimeout(() => {
      this.reopenTimer = null;
      // A paused player takes no place before it plays.
      if (this.report().state === 'paused') this.reopenLater(false);
      else void this.reopen();
    }, wait);
  }

  /** A beat, where one is due: called on what a TV still hears after it slept
   *  - the play's time, the app seen again, the network back. */
  tick(): void {
    const s = this.session;
    if (s && !this.closed && !this.away && Date.now() - this.sentAt >= s.beatMs) void this.beat();
  }

  /** The player plays: a parked session opens anew. Whether one is on its way
   *  now - none is while the app is hidden. */
  resume(): boolean {
    if (this.state.kind !== 'parked' || this.closed || this.away) return false;
    void this.reopen();
    return true;
  }

  /** The app is hidden: the session ends now, nothing beats, and nothing is
   *  opened until the app is back (returned) and the player plays (resume).
   *  `shown`: whether the title has shown a picture. One that has not is asked
   *  for again as it is opened, the limit included. */
  release(shown = true): void {
    if (this.closed || this.away) return;
    this.away = true;
    this.stopTimers();
    // A lost session is still wanted back: only one that goes now is let go.
    if (!shown && this.state.kind !== 'none') this.held = false;
    this.drop();
  }

  /** Ends the session held, if any: it is opened anew later. */
  private drop(): void {
    const s = this.session;
    if (!s) return;
    this.session = null;
    this.end(s.id);
    this.set({ kind: 'parked' });
  }

  /** The app is back. */
  returned(): void {
    if (!this.away) return;
    this.away = false;
    this.reopenLater(false);
  }

  /** A request of the pass was answered 410 session_ended: `ended` is what
   *  its body says of who did it, where it could be read. */
  async gone(ended: Ended = {}): Promise<void> {
    const s = this.session;
    if (!s || this.closed) return;
    // An admin ends nothing of the app's own: no beat need be asked.
    if (ended.by === 'admin') {
      await this.ended(s, ended, this.report().state !== 'paused');
      return;
    }
    // Else the beat says where the session stands: the address may be one
    // from before.
    const found = await this.beat();
    if (found === 'alive' || (found === 'unknown' && this.session === s)) this.rebuild();
  }

  /** Builds the addresses anew with the pass they have: at once the first
   *  time, then REBUILD_GAP_MS apart. */
  private rebuild(): void {
    if (this.rebuildTimer !== null || this.closed || this.away) return;
    const go = () => {
      this.rebuildTimer = null;
      this.rebuiltAt = Date.now();
      if (this.state.kind === 'open') this.onRenew?.(this.state.pass);
    };
    const wait = this.rebuiltAt + REBUILD_GAP_MS - Date.now();
    if (wait <= 0) go();
    else this.rebuildTimer = setTimeout(go, wait);
  }

  private beat(): Promise<CheckResult> {
    if (this.opening) return this.opening;
    if (this.beating) return this.beating;
    const s = this.session;
    if (!s || this.closed || this.away) {
      return Promise.resolve(this.state.kind === 'stopped' || this.state.kind === 'busy' ? 'ended' : 'unknown');
    }
    this.beating = this.sendBeat(s).then(
      (found) => {
        this.beating = null;
        this.sayLate();
        return found;
      },
      () => {
        this.beating = null;
        return 'unknown' as const;
      },
    );
    return this.beating;
  }

  /** The player changed something a beat says - a start, a pause, a seek, a
   *  track, another part of the title: one goes soon, for the person's other
   *  devices. While beats go unanswered it waits for the next one due. */
  changed(): void {
    if (this.closed || this.handed || this.away || !this.session || this.beatFailures > 0) return;
    if (this.beating || this.opening) {
      this.changedSince = true;
      return;
    }
    if (this.changeTimer !== null) return;
    this.changeTimer = setTimeout(
      () => {
        this.changeTimer = null;
        void this.beat();
      },
      Math.max(0, this.sentAt + CHANGE_GAP_MS - Date.now()),
    );
  }

  /** A change that came while a beat or an opening was out. */
  private sayLate(): void {
    if (!this.changedSince) return;
    this.changedSince = false;
    this.changed();
  }

  private async sendBeat(s: Session): Promise<CheckResult> {
    if (this.beatTimer !== null) clearTimeout(this.beatTimer);
    // This beat says what a change waiting for one would have.
    this.stopChange();
    this.sentAt = Date.now();
    const title = this.title;
    const named = titleKey(title);
    // What the player did as it asked: a refused request may stop it before
    // the answer is in.
    const report = this.report();
    const body = JSON.stringify({
      ...report,
      ...(named === this.told ? {} : { itemId: title.itemId, extraId: title.extraId ?? null }),
    });
    const sent = this.d.bearer();
    const ask = async (): Promise<{ r: Response; ended: Ended }> => {
      const r = await this.d.fetch(this.url(`/${s.id}/beat`), { method: 'POST', headers: this.headers(), body });
      return { r, ended: r.status === 410 ? await endedOf(r) : {} };
    };
    let answer: { r: Response; ended: Ended };
    try {
      answer = await within(ask(), BEAT_LIMIT_MS);
    } catch {
      if (this.session === s && !this.closed) this.schedule(BEAT_RETRY_MS);
      return 'unknown';
    }
    const { r, ended } = answer;
    // An admin's stop holds, whatever became of the session meanwhile.
    if (ended.by === 'admin' && !this.closed) {
      if (this.session && this.session !== s) this.end(this.session.id);
      return this.ended(s, ended, false);
    }
    // Any other answer for a session that is not the current one says nothing: one
    // that is being replaced - the server ends it as it opens the next - no
    // more than one that was let go.
    if (this.session !== s || this.closed || this.opening) return 'unknown';
    if (r.status === 204) {
      this.told = named;
      this.beatFailures = 0;
      if (Date.now() - s.openedAt >= SHORT_LIVED_MS) this.reopens = this.shortLived = 0;
      // The player went on while it was on its way.
      this.schedule(named === titleKey(this.title) ? s.beatMs - (Date.now() - this.sentAt) : 0);
      return 'alive';
    }
    if (r.status === 410) return this.ended(s, ended, report.state !== 'paused');
    // A server without the routes, rolled back mid-play: with the stream token,
    // and asked again as for any lost session.
    if (r.status === 404) {
      this.session = null;
      this.set({ kind: 'none' });
      this.reopenLater();
      return 'renewed';
    }
    // The next beat goes with a renewed sign-in; one renewed meanwhile will do.
    if (r.status === 401 && this.d.bearer() === sent) void this.d.renewSignIn().catch(() => false);
    this.beatFailures++;
    const soon = this.beatFailures <= BEAT_RETRIES ? BEAT_RETRY_MS : s.beatMs;
    this.schedule(retryAfterMs(r.headers.get('Retry-After')) ?? soon);
    return 'unknown';
  }

  private ended(s: Session, ended: Ended, playing: boolean): CheckResult | Promise<CheckResult> {
    if (ended.by === 'admin' || ended.by === 'self') {
      this.session = null;
      this.stopTimers();
      this.set({ kind: 'stopped', by: ended.by, name: ended.name });
      return 'ended';
    }
    // Ran out: its beats didn't reach the server. A paused player takes its
    // place again only as it plays.
    if (!playing) {
      this.session = null;
      this.stopTimers();
      this.set({ kind: 'parked' });
      return 'unknown';
    }
    this.shortLived = Date.now() - s.openedAt < SHORT_LIVED_MS ? this.shortLived + 1 : 0;
    if (this.shortLived >= 2) {
      this.session = null;
      this.stopTimers();
      this.set({ kind: 'none' });
      this.reopenLater();
      return 'renewed';
    }
    return this.reopen();
  }

  /** Stops one of the streams that count, and opens this player's session. */
  async stopStream(id: string): Promise<{ ok: true } | { ok: false; status: number | null }> {
    try {
      const r = await within(
        this.signed(() =>
          askAgain(() => this.d.fetch(this.url(`/${encodeURIComponent(id)}`), { method: 'DELETE', headers: this.headers() }), 2),
        ),
        CLOSE_LIMIT_MS,
      );
      // Gone meanwhile is stopped all the same.
      if (!r.ok && r.status !== 404) return { ok: false, status: r.status };
    } catch (e) {
      // A renewal that was not accepted reads as a request that was not.
      return { ok: false, status: e instanceof RequestNotAcceptedError ? 400 : null };
    }
    await this.reopen();
    return { ok: true };
  }

  private end(id: string): void {
    // keepalive, where the engine knows it: it leaves as the app goes.
    void within(
      this.signed(() => this.d.fetch(this.url(`/${id}`), { method: 'DELETE', headers: this.headers(), keepalive: true })),
      CLOSE_LIMIT_MS,
    ).catch(() => undefined);
  }

  /** The player leaves: its session is closed, unless it was handed over. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.stopTimers();
    if (this.session && !this.handed) this.end(this.session.id);
    this.session = null;
  }

  /** The player goes on to another screen of the same player (the next
   *  episode): the session stays, for that screen to take up. */
  handOver(): void {
    const s = this.session;
    if (!s || this.closed) return;
    this.d.handover.put({
      account: this.d.account,
      kind: this.d.kind,
      id: s.id,
      pass: s.pass,
      beatMs: s.beatMs,
      at: Date.now(),
    });
    this.handed = true;
  }

  private takeUp(): boolean {
    const h = this.d.handover.take();
    if (!h || h.kind !== this.d.kind || h.account !== this.d.account) return false;
    if (!(Date.now() - h.at < HANDOVER_MS)) return false;
    this.session = { id: h.id, pass: h.pass, beatMs: h.beatMs, openedAt: Date.now() };
    this.held = true;
    this.told = '';
    this.sentAt = Date.now();
    this.set({ kind: 'open', pass: h.pass });
    return true;
  }
}
