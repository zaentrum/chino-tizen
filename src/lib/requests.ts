// How long a request to the server may take: 10 seconds to connect and 20 to
// read, as Android TV's chino-api client has them, and then the connection's
// case, "Can't reach the server." (change 17.C2 of the specification).
//
// A browser's fetch shows neither the connection nor the reads from it, so
// the two limits are counted where it can see them:
//   - to connect: from the request until the answer's status and headers have
//     come, 10 seconds. It holds the connection, the request going out and
//     the server's wait before it answers.
//   - to read: from when the answer's body is read (json(), text(), ...)
//     until all of it has come, 20 seconds.
// Past either, the request is aborted where the engine has an
// AbortController, and the promise rejects with ServerUnreachableError,
// whose message is the sentence. An older TV engine without AbortController
// still gives up at the same moment; its request then runs on unheard.
// Pure: requests.test.ts runs it under node --test against a fake fetch and
// fake timers.

/** From the request until the answer's headers have come. */
export const CONNECT_LIMIT_MS = 10000;
/** From reading the answer's body until all of it has come. */
export const READ_LIMIT_MS = 20000;

/** The connection's case, in chapter 17's words. */
export const CANT_REACH_SERVER = "Can't reach the server.";

/** A request that got no answer, or not all of it, in time. */
export class ServerUnreachableError extends Error {
  constructor() {
    super(CANT_REACH_SERVER);
    this.name = 'ServerUnreachableError';
  }
}

export type Fetch = (input: string, init: RequestInit) => Promise<Response>;

const BODY_READS = ['json', 'text', 'blob', 'arrayBuffer', 'formData'] as const;

/**
 * fetch(input, init), within the limits above. `doFetch` is for tests; the
 * browser's fetch otherwise. The request's own signal is this function's.
 */
export function boundedFetch(
  input: string,
  init: Omit<RequestInit, 'signal'> = {},
  doFetch: Fetch = (i, n) => fetch(i, n),
): Promise<Response> {
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const abort = (): void => ctrl?.abort();
  const answer = doFetch(input, ctrl ? { ...init, signal: ctrl.signal } : init);
  return within(CONNECT_LIMIT_MS, answer, abort).then((res) => readWithin(res, abort));
}

/** `work`, or ServerUnreachableError once `ms` have passed without it. */
function within<T>(ms: number, work: Promise<T>, abort: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      abort();
      reject(new ServerUnreachableError());
    }, ms);
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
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

/** The answer, its body's reads each held to READ_LIMIT_MS. */
function readWithin(res: Response, abort: () => void): Response {
  const body = res as unknown as Record<string, unknown>;
  for (const name of BODY_READS) {
    const read = body[name];
    if (typeof read !== 'function') continue;
    body[name] = () => within(READ_LIMIT_MS, (read as () => Promise<unknown>).call(res), abort);
  }
  return res;
}
