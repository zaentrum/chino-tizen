// The connection this TV keeps to the server while the app is in front and
// signed in (spec/portal/people.md, A person's own devices): a
// text/event-stream asked with a POST, the bearer in its header. `hello` says
// the server took it, each `ask` what another device of the person's wants of
// this one. It is opened again when it ends, soon where it was cut and after
// longer where the server refused it, but not after `: replaced`, which says
// another connection of this installation has the place.
//
// It is read as a stream by fetch, on every TV: what has been read is let go,
// so the memory it takes stays as it is however long it is open, which an
// XMLHttpRequest's growing text does not. A TV of 2018 (Chromium 56) has no
// AbortController: there it is ended by cancelling the reader of its body.
//
// The library is chino-web's (lib/deviceConnection.ts), with what a TV that
// only obeys needs: no list of the others is kept. Pure:
// deviceConnection.test.ts runs it under node --test, against the stand-in of
// tests/fixtures/deviceServer.ts.

import { askOf, clockSet, eventStream, holdsUntil, parsed, type Ask, type Clocks, type Said } from './deviceStream.ts';
import { aborter } from './requests.ts';

/** The server says something every 20 seconds: after this long without a
 *  word the connection is gone. */
export const SILENCE_MS = 45_000;
/** The pauses before one that was cut, or got no answer, is opened again, the
 *  last one from then on. */
export const RETRY_MS = [1_000, 2_000, 4_000, 8_000];
/** A connection that stood this long starts the pauses over. Not each hello:
 *  a server or a proxy that greets and closes at once would be asked every
 *  second without end. */
export const STOOD_MS = 60_000;
/** After an answer that refuses it: what Retry-After says, at most five
 *  minutes, and a minute where it says nothing, or 0. */
export const REFUSED_MS = 60_000;
export const LONGEST_REFUSED_MS = 5 * 60_000;

export interface ConnectionDeps {
  /** The connect route's address. */
  url: string;
  fetch(url: string, init: RequestInit): Promise<Response>;
  /** The bearer a request may go with now. */
  bearer(): string | null;
  /** A new one, after the server refused this: null where the sign-in gives
   *  none. */
  renewBearer(): Promise<string | null>;
  /** Who connects: device, client, shown, can. */
  body(): unknown;
  clocks(): Clocks;
  random(): number;
  /** An ask that still holds; `holds` says whether it still does, as it is
   *  about to be done. */
  ask(ask: Ask, holds: () => boolean): void;
  /** Another connection of this installation has the place: not opened
   *  again. */
  replaced(): void;
}

/** The requests to connect that have no answer yet and cannot be ended, by
 *  address. Without AbortController (Chromium 56) such a one stays open until
 *  the server answers or the engine gives it up, and an engine has six to a
 *  server, the player's own among them: while one is out, no further one is
 *  sent there, whoever would send it. */
const unanswered = new Map<string, Promise<void>>();

/** The answer's body, ended unread. */
function letGo(res: Response): void {
  try {
    void res.body?.cancel().catch(() => undefined);
  } catch {
    /* nothing to end */
  }
}

export class DeviceConnection {
  private readonly d: ConnectionDeps;
  /** Which connection is the one: what an earlier one says is not heard. */
  private turn = 0;
  private running = false;
  private ctrl: ReturnType<typeof aborter> | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private pause: ReturnType<typeof setTimeout> | null = null;
  private silence: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  /** A bearer was renewed for a 401, and no hello came since. */
  private renewed = false;
  /** When this connection was greeted, on the clock that isn't set. */
  private greetedAt: number | null = null;
  /** Waiting out a refusal that a new bearer doesn't lift. */
  private waiting = false;

  constructor(deps: ConnectionDeps) {
    this.d = deps;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.attempt = 0;
    void this.open();
  }

  stop(): void {
    this.running = false;
    this.drop();
  }

  /** Opened anew at once: a new bearer, the network back, or this TV says
   *  something else of itself. A refusal's wait is not cut short by it. */
  renew(): void {
    if (!this.running || this.waiting) return;
    this.drop();
    this.attempt = 0;
    void this.open();
  }

  private drop(): void {
    this.turn++;
    this.ctrl?.abort();
    this.ctrl = null;
    // Where nothing can be aborted, this is what ends the request.
    void this.reader?.cancel().catch(() => undefined);
    this.reader = null;
    if (this.pause !== null) clearTimeout(this.pause);
    if (this.silence !== null) clearTimeout(this.silence);
    this.pause = null;
    this.silence = null;
  }

  private again(refusedFor?: number): void {
    this.drop();
    if (!this.running) return;
    if (this.greetedAt !== null && this.d.clocks().steady - this.greetedAt >= STOOD_MS) this.attempt = 0;
    this.greetedAt = null;
    const usual = RETRY_MS[Math.min(this.attempt, RETRY_MS.length - 1)];
    // A refusal's wait is none of these, and nothing is added to it.
    if (refusedFor === undefined) this.attempt++;
    // A little different for each, so a server that stopped is not asked by
    // all at once.
    const wait = refusedFor ?? usual + Math.floor(this.d.random() * usual * 0.25);
    this.pause = setTimeout(() => {
      this.pause = null;
      void this.open();
    }, wait);
  }

  /** The stream is given up where nothing comes for SILENCE_MS. */
  private listen(turn: number): void {
    if (this.silence !== null) clearTimeout(this.silence);
    this.silence = setTimeout(() => {
      if (turn === this.turn) this.again();
    }, SILENCE_MS);
  }

  private async open(renewed?: string): Promise<void> {
    const turn = ++this.turn;
    this.greetedAt = null;
    this.waiting = false;
    const out = unanswered.get(this.d.url);
    if (out) {
      // The try follows as soon as that one ends or answers.
      void out.then(() => {
        if (turn === this.turn) void this.open(renewed);
      });
      return;
    }
    const bearer = renewed ?? this.d.bearer();
    if (!bearer) {
      this.again();
      return;
    }
    const ctrl = aborter();
    this.ctrl = ctrl;
    const sent = this.d.clocks();
    this.listen(turn);
    try {
      const request = this.d.fetch(this.d.url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(this.d.body()),
        cache: 'no-store',
        ...(ctrl.sent ? { signal: ctrl.sent } : {}),
      });
      if (!ctrl.sent) {
        const over = () => {
          unanswered.delete(this.d.url);
        };
        unanswered.set(this.d.url, request.then(over, over));
      }
      const res = await request;
      // Given up before it was answered: ended now, where it couldn't be then.
      if (turn !== this.turn) {
        letGo(res);
        return;
      }
      const stream = /^\s*text\/event-stream/i.test(res.headers.get('Content-Type') ?? '') ? res.body : null;
      if (!res.ok || !stream || typeof stream.getReader !== 'function') {
        await this.refused(turn, res);
        return;
      }
      await this.read(turn, stream, sent);
    } catch {
      /* no server, or the stream broke */
    }
    if (turn === this.turn) this.again();
  }

  /** Any answer that isn't the stream. */
  private async refused(turn: number, res: Response): Promise<void> {
    const body = parsed(await res.text().catch(() => ''));
    if (turn !== this.turn) return;
    // The account is gone: nothing to connect with.
    if (body?.error === 'account_deleted') {
      this.stop();
      return;
    }
    // A bearer the server no longer takes: a new one, and one try at once.
    if (res.status === 401 && !this.renewed) {
      this.renewed = true;
      const next = await this.d.renewBearer().catch(() => null);
      // Opened anew meanwhile, with the renewed sign-in.
      if (turn !== this.turn) return;
      if (next) {
        this.drop();
        void this.open(next);
        return;
      }
    }
    const after = res.headers.get('Retry-After') ?? '';
    const seconds = /^\s*\d+\s*$/.test(after) ? Number(after) : 0;
    this.again(seconds > 0 ? Math.min(LONGEST_REFUSED_MS, seconds * 1000) : REFUSED_MS);
    this.waiting = res.status !== 401;
  }

  private async read(turn: number, stream: ReadableStream<Uint8Array>, sent: Clocks): Promise<void> {
    const reader = stream.getReader();
    this.reader = reader;
    // A stream that breaks rejects this as well as the read below, and
    // Chromium 56 counts it as an error of the page where nothing listens.
    void reader.closed?.catch(() => undefined);
    const decoder = new TextDecoder();
    let arrived: number | null = null;
    let greeted = false;
    const say = eventStream((said: Said) => {
      if (turn !== this.turn) return;
      if ('comment' in said) {
        if (said.comment === 'replaced') {
          this.stop();
          this.d.replaced();
        }
        return;
      }
      if (said.event === 'hello') {
        const data = parsed(said.data);
        if (!data || typeof data.ref !== 'string') return;
        greeted = true;
        this.greetedAt = this.d.clocks().steady;
        this.renewed = false;
        arrived = typeof data.arrived === 'number' ? data.arrived : null;
      } else if (said.event === 'ask' && greeted) {
        const ask = askOf(parsed(said.data));
        if (!ask) return;
        const now = this.d.clocks();
        // The clock was set since the request went: how old the ask is can't
        // be told. It is left, and the connection opened anew.
        if (clockSet(sent, now)) {
          this.renew();
          return;
        }
        const until = holdsUntil(ask.until, arrived, sent);
        const holds = () => {
          const at = this.d.clocks();
          return this.running && until !== null && !clockSet(sent, at) && at.wall <= until;
        };
        // Late: neither carried out nor answered.
        if (holds()) this.d.ask(ask, holds);
      }
      // The list of the others and the catalog's news are not this TV's here.
    });
    for (;;) {
      const { done, value } = await reader.read();
      if (done || turn !== this.turn) return;
      this.listen(turn);
      say(decoder.decode(value, { stream: true }));
    }
  }
}
