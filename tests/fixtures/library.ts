// A library for the fake server (fakeServer.ts): made-up titles and people,
// as chino-api's search and its other calls answer them.
import type { Answer, Answers } from './fakeServer';

/** `n` films called "<name> 1", "<name> 2", ... */
export function films(n: number, name = 'Film') {
  return Array.from({ length: n }, (_, i) => ({ id: `${name.toLowerCase()}-${i + 1}`, type: 'movie', title: `${name} ${i + 1}`, year: 2001 + i }));
}

/** `n` people called "<name> 1", "<name> 2", ... */
export function people(n: number, name = 'Person') {
  return Array.from({ length: n }, (_, i) => ({ id: `${name.toLowerCase()}-${i + 1}`, name: `${name} ${i + 1}`, credits: i + 1 }));
}

/** What GET /api/v1/search answers. */
export function found(items: unknown[] = [], persons: unknown[] = []): Answer {
  return { body: { items, people: persons } };
}

/** A title's own screen: GET /api/v1/items/{id}, what is like it, and for a
 *  series its episodes. */
export function title(
  item: { id: string; type: string; title: string; [more: string]: unknown },
  { similar = [], episodes }: { similar?: unknown[]; episodes?: Answers[string] } = {},
): Answers {
  return {
    [`/api/v1/items/${item.id}`]: { body: item },
    [`/api/v1/items/${item.id}/similar`]: { body: { items: similar, total: similar.length } },
    ...(episodes ? { [`/api/v1/series/${item.id}/episodes`]: episodes } : {}),
  };
}
