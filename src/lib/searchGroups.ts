// An addon's group in search (docs/chino, addons in the apps, 19.5.1): a
// group of its own for each contribution to `search.group`, two at the most,
// after the library's own results - under the cast & crew and the titles, and
// where the library found nothing under its "no results", before an addon's
// buttons of the slot `search.empty`.
//
// The group is asked with the words of the library's search, from the second
// character on, a quarter of a second after the last key (wordsPause), and it
// never holds the library's results back: it shows when it is answered. It is
// left out, with its heading, where it holds nothing, where it failed, and
// where it isn't answered within 3 seconds (contributionContent.ts,
// askContent). A screen reader hears it after the library's search is done:
// its heading and how many it holds, once for the words.
//
// Read as chino-web reads it (src/lib/searchGroups.ts). Pure:
// searchGroups.test.ts runs it under node --test.

import { SLOT_LIMITS, inSlot, type Contribution } from './contributions.ts';
import type { Timers } from './contributionContent.ts';

/** A group is asked from the second character of the words on. */
export const GROUP_FROM_CHARACTERS = 2;

/** How long after the last key a group is asked (19.5.1). As long as search's
 *  own wait for the library (SearchScreen's DEBOUNCE_MS), whose timer is set
 *  first: so the library's search for new words always begins the moment
 *  before their group is asked. SearchGroups' `done` compares the words all
 *  the same, so that a group is heard only after the library's search for its
 *  own words; with the two waits as they are, nothing else could happen. Who
 *  changes one wait keeps that comparison. */
export const GROUP_AFTER_KEY_MS = 250;

/** The words a group is handed are 200 characters at the most (19.3.2). */
export const SEARCH_WORDS_LIMIT = 200;

/**
 * The words a group is asked with: the words of the library's search, without
 * the spaces around them, the first 200 characters of them; null where they
 * hold fewer than two characters, and nothing is asked.
 */
export function groupWords(query: string): string | null {
  const chars = Array.from(query.trim());
  if (chars.length < GROUP_FROM_CHARACTERS) return null;
  return chars.slice(0, SEARCH_WORDS_LIMIT).join('');
}

/** The groups search shows: the contributions to `search.group`, in the
 *  order of the list, two at the most. */
export function searchGroupsOf(list: readonly Contribution[]): Contribution[] {
  return inSlot(list, 'search.group').slice(0, SLOT_LIMITS['search.group']);
}

/** What a screen reader hears of a group, after the library's search (19.13):
 *  "requests · not in the library, 3 results". */
export function groupSaid(c: Pick<Contribution, 'addonTitle' | 'title'>, count: number): string {
  return `${c.addonTitle} · ${c.title}, ${count} ${count === 1 ? 'result' : 'results'}`;
}

/** A group's own key: the contribution and the words it is asked with.
 *  Other words are another group, with a count of its own. */
export function groupKey(c: Pick<Contribution, 'addon' | 'key'>, words: string): string {
  return `${c.addon}/${c.key} ${words}`;
}

/** How many cards each group shows, by its key (groupKey). */
export type GroupCounts = Readonly<Record<string, number>>;

/** The counts with group `key`'s set to `count`, and without it for 0 - left
 *  out, or gone: one that comes back starts from none. The same counts where
 *  it is so already. */
export function counted(counts: GroupCounts, key: string, count: number): GroupCounts {
  if ((counts[key] ?? 0) === count) return counts;
  const next: Record<string, number> = { ...counts };
  if (count > 0) next[key] = count;
  else delete next[key];
  return next;
}

/**
 * What a screen reader hears of the groups `groups` for `words` once the
 * library's search is done for them (`done`): each group that shows, in the
 * order they stand, with the count it gave for these words - never one given
 * for others; '' until then, and where none shows.
 */
export function saidFor(groups: readonly Contribution[], words: string | null, counts: GroupCounts, done: boolean): string {
  if (words === null || !done) return '';
  return groups
    .map((c) => ({ c, count: counts[groupKey(c, words)] ?? 0 }))
    .filter((g) => g.count > 0)
    .map((g) => groupSaid(g.c, g.count))
    .join('. ');
}

/**
 * The words the library's search is done for, as search keeps it: the words
 * once the library's search for them is done, kept while it searches again
 * for the same words, so the groups aren't said once more; none when the
 * words change, until it is done for the new ones. `before` is what it was.
 */
export function libraryDoneFor(before: string | null, words: string | null, libraryDone: boolean): string | null {
  if (words === null) return null;
  if (libraryDone) return words;
  return before === words ? before : null;
}

/**
 * The words the groups are asked with, as the person types: new words drop
 * the groups of the words before at once - an answer for other words never
 * shows - and are handed over a quarter of a second after the last key, from
 * the second character on. The same words again keep what shows.
 */
export function wordsPause(show: (words: string | null) => void, timers: Timers): { typed(query: string): void; stop(): void } {
  let shown: string | null = null;
  let timer: unknown = null;
  const set = (words: string | null): void => {
    if (words === shown) return;
    shown = words;
    show(words);
  };
  const stop = (): void => {
    if (timer !== null) timers.clearTimeout(timer);
    timer = null;
  };
  return {
    typed(query) {
      stop();
      const next = groupWords(query);
      if (next === shown) return;
      set(null);
      if (next === null) return;
      timer = timers.setTimeout(() => {
        timer = null;
        set(next);
      }, GROUP_AFTER_KEY_MS);
    },
    stop,
  };
}
