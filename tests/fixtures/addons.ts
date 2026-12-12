// What portal-api answered about the server's addons with the sample addon
// installed (tests/fixtures/recorded/, recorded for chino-web), as answers
// of the fake server (fakeServer.ts): the list, a contribution's content,
// and the addon's pictures.
import { readFileSync } from 'node:fs';
import type { Answer, Answers } from './fakeServer';

const RECORDED = new URL('./recorded/', import.meta.url);

export interface Recorded {
  request: { method: string; path: string };
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

/** The recorded answer `name` (recorded/<name>.json). */
export function recorded(name: string): Recorded {
  return JSON.parse(readFileSync(new URL(`${name}.json`, RECORDED), 'utf8')) as Recorded;
}

/** The recorded answer `name` as the fake server gives it. */
export function answerOf(name: string): Answer {
  const r = recorded(name);
  const headers: Record<string, string> = {};
  if (r.headers.etag) headers.ETag = r.headers.etag;
  return { status: r.status, body: r.body === null ? undefined : r.body, headers };
}

/** The list's path, as the TV asks it. */
export const LIST_PATH = '/api/portal/contributions/chino?schema=1';

/** A server that offers what its addons add, with the sample addon's list
 *  and its pictures; `more` over it. */
export function addonServer(more: Answers = {}): Answers {
  const pictures = JSON.parse(readFileSync(new URL('pictures.json', RECORDED), 'utf8')) as Record<
    string,
    { file: string; 'content-type': string }
  >;
  const answers: Answers = {
    '/api/config': { body: { features: { extensions: true } } },
    [LIST_PATH]: answerOf('list'),
  };
  for (const path of Object.keys(pictures)) {
    answers[path] = {
      raw: readFileSync(new URL(`pictures/${pictures[path].file}`, RECORDED)),
      contentType: pictures[path]['content-type'],
    };
  }
  return { ...answers, ...more };
}

/** The recorded content `name` with `n` of its cards, each opening what
 *  `open` says for its place in the line, or what it opened. */
export function cardsOf(name: string, n: number, open?: (i: number) => unknown): Answer {
  const r = recorded(name);
  const body = r.body as { items: { title: string; open?: unknown }[] };
  const items = Array.from({ length: n }, (_, i) => {
    const card = { ...body.items[i % body.items.length], title: `Open title ${i + 1}` };
    return open ? { ...card, open: open(i) } : card;
  });
  return { status: 200, body: { ...body, items } };
}

/** The list with the contributions `keys` name, in their order. */
export function listOf(...keys: string[]): Answer {
  const body = recorded('list').body as { contributions: { key: string }[] };
  return { status: 200, body: { ...body, contributions: keys.map((key) => body.contributions.find((c) => c.key === key)) } };
}

/** A promise the test settles by hand: an answer held until it says. */
export function held<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
