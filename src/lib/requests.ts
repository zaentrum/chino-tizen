// How long a request to the server or its sign-in service may take: 10
// seconds to connect and 20 to read, as Android TV's chino-api client has
// them, and then the connection's case, "Can't reach the server." (change
// 17.C2 of the specification).
//
// Android TV's limits are OkHttp's: to connect is the TCP connection, and to
// read is the longest wait for the next byte, the wait for the answer's
// headers included. A browser's fetch shows neither the connection nor the
// bytes before the headers, so here:
//   - the answer's status and headers come within 30 seconds of the request
//     (HEADERS_LIMIT_MS: 10 to connect, then 20 to read the first of them);
//   - its body is read with 20 seconds allowed without a byte
//     (READ_LIMIT_MS), counted again from each part that comes, so a long
//     body that keeps coming is read to its end.
// Past either, the request is aborted where the engine has an
// AbortController, and the promise rejects with ServerUnreachableError,
// whose message is the sentence. An older TV engine without AbortController
// still gives up at the same moment; its request then runs on unheard. A
// renewal of the sign-in has a longer limit of its own (./renewal.ts).
// Pure: requests.test.ts runs it under node --test against a fake fetch and
// fake timers.

/** OkHttp's connect limit, the TCP connection. */
export const CONNECT_LIMIT_MS = 10000;
/** OkHttp's read limit: the longest wait for the next byte. */
export const READ_LIMIT_MS = 20000;
/** From the request until the answer's headers have come. */
export const HEADERS_LIMIT_MS = CONNECT_LIMIT_MS + READ_LIMIT_MS;

/** The connection's case, in chapter 17's words. */
export const CANT_REACH_SERVER = "Can't reach the server.";

/** A request that got no answer, or not all of it, in time. */
export class ServerUnreachableError extends Error {
  constructor() {
    super(CANT_REACH_SERVER);
    this.name = 'ServerUnreachableError';
  }
}

/** A renewal of the sign-in that the sign-in service didn't accept, in chapter
 *  17's words for a refused request. */
export class RequestNotAcceptedError extends Error {
  constructor() {
    super("The server didn't accept the request. Check for an app update.");
    this.name = 'RequestNotAcceptedError';
  }
}

/**
 * The line a screen shows today for what failed, followed by the error's
 * text, with one full stop at its end: "Could not load this title: Can't
 * reach the server." and not two where the error's text has its own.
 */
export function failedLine(words: string, error: string | null | undefined): string {
  const line = error ? `${words}: ${error}` : words;
  return line.endsWith('.') ? line : `${line}.`;
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/**
 * A request's stop, held by whoever waits for it: stop() ends the wait - an
 * action not answered in its time (@/lib/contributionActions) - and the
 * request is aborted where the engine has an AbortController. What asks
 * looks at `stopped` before it sends anything more.
 */
export class Stop {
  private ended = false;
  private readonly told: (() => void)[] = [];

  /** Whether stop() was called. */
  get stopped(): boolean {
    return this.ended;
  }

  stop(): void {
    this.ended = true;
    for (const then of this.told.splice(0)) {
      try {
        then();
      } catch {
        /* an abort that throws stops nothing more */
      }
    }
  }

  /** Runs `then` once it is stopped: at once, where it is. */
  onStop(then: () => void): void {
    if (this.ended) then();
    else this.told.push(then);
  }
}

/**
 * new AbortController(), for a TV engine that may have none (Chromium 56 and
 * 63): there nothing is aborted and `sent` is undefined, while
 * `signal.aborted` still says whether abort() was called, so that a late
 * answer can be dropped. `sent` is what a fetch takes. The app makes no
 * AbortController anywhere else but below (tools/old-engine-globals.test.js).
 */
export function aborter(): {
  readonly signal: { readonly aborted: boolean };
  readonly sent: AbortSignal | undefined;
  abort(): void;
} {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const signal = { aborted: false };
  return {
    signal,
    sent: ctrl?.signal,
    abort(): void {
      signal.aborted = true;
      ctrl?.abort();
    },
  };
}

/** What `ask` gives within `ms`; null where it fails or takes longer. Past the
 *  time its request is aborted where the engine can, and given up anyway. */
export function answerWithin<T>(ms: number, ask: (signal: AbortSignal | undefined) => Promise<T>): Promise<T | null> {
  const ctrl = aborter();
  return new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => {
      ctrl.abort();
      resolve(null);
    }, ms);
    const end = (value: T | null): void => {
      clearTimeout(timer);
      resolve(value);
    };
    ask(ctrl.sent).then(end, () => end(null));
  });
}

/**
 * fetch(input, init), within the limits above. `doFetch` is for tests; the
 * browser's fetch otherwise. The request's own signal is this function's;
 * `stop` aborts it too.
 * The answer's json(), text(), arrayBuffer() and blob() are held to the read
 * limit; the app reads no answer as form data.
 */
export function boundedFetch(
  input: string,
  init: Omit<RequestInit, 'signal'> = {},
  doFetch: Fetch = (i, n) => fetch(i, n),
  stop?: Stop,
): Promise<Response> {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const abort = (): void => ctrl?.abort();
  const answer = doFetch(input, ctrl ? { ...init, signal: ctrl.signal } : init);
  if (stop) stop.onStop(abort);
  return headersWithin(answer, abort).then((res) => readWithin(res, abort));
}

/** The answer, or ServerUnreachableError once HEADERS_LIMIT_MS have passed
 *  without it. */
function headersWithin(answer: Promise<Response>, abort: () => void): Promise<Response> {
  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      abort();
      reject(new ServerUnreachableError());
    }, HEADERS_LIMIT_MS);
    answer.then(
      (res) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(res);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** The answer, its body's reads held to READ_LIMIT_MS without a byte. An
 *  answer without a body (a 204) has nothing to wait for. */
function readWithin(res: Response, abort: () => void): Response {
  const stream = res.body;
  if (!stream || typeof stream.getReader !== 'function') return res;
  const bytes = () => readBytes(stream, abort);
  const text = () => bytes().then((b) => new TextDecoder().decode(b));
  Object.assign(res, {
    text,
    json: () => text().then((t): unknown => JSON.parse(t)),
    arrayBuffer: () => bytes().then((b) => b.buffer),
    blob: () => bytes().then((b) => new Blob([b], { type: res.headers.get('Content-Type') ?? '' })),
  });
  return res;
}

/** The whole body, or ServerUnreachableError once READ_LIMIT_MS have passed
 *  without a part of it. */
function readBytes(stream: ReadableStream<Uint8Array>, abort: () => void): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    let reader: ReadableStreamDefaultReader<Uint8Array>;
    try {
      reader = stream.getReader();
    } catch (error) {
      reject(error);
      return;
    }
    const parts: Uint8Array[] = [];
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitForMore = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        abort();
        reader.cancel().catch(() => undefined);
        reject(new ServerUnreachableError());
      }, READ_LIMIT_MS);
    };
    const next = (): void => {
      reader.read().then(
        ({ done, value }) => {
          if (settled) return;
          if (done) {
            settled = true;
            clearTimeout(timer);
            resolve(joined(parts));
            return;
          }
          if (value) parts.push(value);
          waitForMore();
          next();
        },
        (error: unknown) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(error);
        },
      );
    };
    waitForMore();
    next();
  });
}

function joined(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let size = 0;
  for (const part of parts) size += part.byteLength;
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.byteLength;
  }
  return all;
}
