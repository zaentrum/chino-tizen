// An addon's pages on a TV, and the way to them (docs/chino, addons in the
// apps, 19.5.3 to 19.5.5): what a card or a row of an addon opens, a page of
// the addon's own or a page for one thing in the frame, and the pages behind
// **more**, at the rail's foot.
//
// A card or a row of a library title opens the app's own screen of it; one
// that names a page for one thing of the same addon opens that page, where
// the person's list names it; any other opens nothing, and is drawn as a card
// or a row without an open.
//
// A page is named by its addon, its contribution and, for a page for one
// thing, the values that opened it: /addon/<addon>/<key>?<values>. It is
// looked up in the person's list of the server the TV is connected to (19.8):
// one the list doesn't name, or names in a slot of no page, is gone once the
// list is known - the TV goes back one step - and a page waits while the list
// is still asked for. As Android TV's AddonPages.kt and chino-web's
// lib/addonPages.ts.
//
// Pure: addonPages.test.ts runs it under node --test.

import type { Card, CardRow, Content, ContentOpen } from './contributionContent.ts';
import { SLOT_LIMITS, findContribution, inSlot, type Contribution, type ListKnown, type Slot } from './contributions.ts';
import { CANT_REACH_SERVER } from './requests.ts';

/** A library title's screen, the app's own. */
export function titlePath(id: string): string {
  return `/detail/${encodeURIComponent(id)}`;
}

/** A page of an addon: the addon, the contribution, and what opened a page
 *  for one thing - its values, by their names. */
export interface AddonRoute {
  addon: string;
  key: string;
  values: Readonly<Record<string, string>>;
}

/** **more**'s path. */
export const MORE_PATH = '/more';

/** `values` as they travel with a page's route: form-encoded, sorted by name;
 *  '' for none. */
export function routeValues(values: Readonly<Record<string, string>>): string {
  const q = new URLSearchParams();
  for (const name of Object.keys(values).sort()) q.append(name, values[name]);
  return q.toString();
}

/** The values `query` carries (routeValues), with or without its "?"; a pair
 *  with no name is left out. */
export function valuesOfRoute(query: string): Record<string, string> {
  const out: Record<string, string> = {};
  let q: URLSearchParams;
  try {
    q = new URLSearchParams(query.charAt(0) === '?' ? query.slice(1) : query);
  } catch {
    return out;
  }
  q.forEach((value, name) => {
    if (name && !Object.prototype.hasOwnProperty.call(out, name)) out[name] = value;
  });
  return out;
}

/** The app's path of a page. */
export function pagePath(route: AddonRoute): string {
  const values = routeValues(route.values);
  return `/addon/${encodeURIComponent(route.addon)}/${encodeURIComponent(route.key)}${values ? `?${values}` : ''}`;
}

/** The slots whose contributions are pages: an addon's own, and a page for
 *  one thing. */
export const PAGE_SLOTS: readonly Slot[] = ['page', 'detail'];

/**
 * Where `open` of `addon`'s content leads, as a path of the app: a library
 * title to the app's own screen of it; a page for one thing of the same addon
 * to its page, with the values the open gives - where the person's `list`
 * names that page. null where it leads nowhere.
 */
export function leadsTo(open: ContentOpen, addon: string, list: readonly Contribution[]): string | null {
  if ('item' in open) return titlePath(open.item);
  const page = findContribution(list, addon, open.key);
  return page && page.slot === 'detail' ? pagePath({ addon, key: open.key, values: open.with }) : null;
}

/** Where the opens of `addon`'s content lead, by the person's `list`. */
export function opensOf(addon: string, list: readonly Contribution[]): Leads {
  return (open) => leadsTo(open, addon, list);
}

type Leads = (open: ContentOpen) => string | null;

/** A card, its open taken off where it leads nowhere. */
function reachableCard(card: Card, leads: Leads): Card {
  return card.open && leads(card.open) === null ? { ...card, open: null } : card;
}

function reachableRows(rows: readonly CardRow[], leads: Leads): CardRow[] {
  return rows.map((row) => ({ ...row, items: row.items.map((card) => reachableCard(card, leads)) }));
}

/**
 * The content with each open that leads nowhere taken off, so that its card
 * or its row is drawn and opens nothing, as one without an open: nothing is
 * called a link that isn't one.
 */
export function reachableOpens(content: Content, leads: Leads): Content {
  switch (content.template) {
    case 'cards':
      return { ...content, items: content.items.map((card) => reachableCard(card, leads)) };
    case 'rows':
      return { ...content, rows: reachableRows(content.rows, leads) };
    case 'list':
      return {
        ...content,
        items: content.items.map((item) => (item.open && leads(item.open) === null ? { ...item, open: null } : item)),
      };
    case 'detail':
      return { ...content, detail: { ...content.detail, sections: reachableRows(content.detail.sections, leads) } };
    case 'facts':
      return content;
  }
}

// ─── a page, looked up ───────────────────────────────────────────────────────

/** What the page of a route shows, by the list. */
export type PageLookup =
  /** The list names it: the page, with what it is handed. */
  | { kind: 'page'; c: Contribution; values: Readonly<Record<string, string>> }
  /** The list is still asked for: nothing for 0.4 seconds, then blocks. */
  | { kind: 'waiting' }
  /** The list couldn't be read and the TV knows none: why - the server's
   *  status, or null where it couldn't be reached - and "try again". */
  | { kind: 'failed'; status: number | null }
  /** The list is known and doesn't name it: the TV goes back one step. */
  | { kind: 'gone' };

/**
 * What the page of `route` shows, by the person's `list` and what the TV
 * `known`s of it. A page of the addon's own is handed nothing (19.3.2); a
 * page for one thing the values that opened it.
 */
export function pageLookup(list: readonly Contribution[], route: AddonRoute, known: ListKnown): PageLookup {
  const c = findContribution(list, route.addon, route.key);
  if (c && PAGE_SLOTS.indexOf(c.slot) >= 0) return { kind: 'page', c, values: c.slot === 'detail' ? route.values : {} };
  if (c) return { kind: 'gone' };
  switch (known.kind) {
    case 'waiting':
      return { kind: 'waiting' };
    case 'answered':
    case 'off':
      return { kind: 'gone' };
    case 'unreachable':
      return { kind: 'failed', status: null };
    case 'failed':
      return { kind: 'failed', status: known.status };
  }
}

/** Why the list couldn't be read, in chapter 17's sentence: no answer, a
 *  busy server, a request it didn't take, the server's problem. */
export function listFailedSentence(status: number | null): string {
  if (status === null || status === 408) return CANT_REACH_SERVER;
  if (status === 429) return 'The server is busy.';
  if (status >= 400 && status < 500) return "The server didn't accept the request. Check for an app update.";
  return 'The server ran into a problem.';
}

// ─── the pages behind more ───────────────────────────────────────────────────

/** The pages **more** offers: the contributions to `page`, in the order of
 *  the list, four at the most (19.5.5). None: no **more** on the rail. */
export function pagesInMore(list: readonly Contribution[]): Contribution[] {
  return inSlot(list, 'page').slice(0, SLOT_LIMITS.page);
}

/** The word of the rail's item and of the page it opens (19.13). */
export const MORE = 'more';

/** A page's item on **more**, as a screen reader hears it: its title, then
 *  the addon's name - "discover · requests" (19.13). */
export function moreItemName(c: Pick<Contribution, 'title' | 'addonTitle'>): string {
  return `${c.title} · ${c.addonTitle}`;
}
