// What the server's addons add to the app, as settings name it (docs/chino,
// addons in the apps, 19.10 and figure 19.25): the group **addons**, there
// while the server has a contribution for the person, with each addon by its
// name and what it adds, in the app's own words (19.13). It is read off the
// list the TV shows for the account active (@/lib/contributions), the one
// search, a title's screen and **more** draw from, so it names what the TV
// shows and nothing else. As chino-web's lib/serverAdds.ts and Android TV's
// ServerAdds.kt.
//
// Pure: serverAdds.test.ts runs it under node --test.

import type { Contribution, Slot } from './contributions.ts';

/** The group's heading (19.13). */
export const ADDONS = 'addons';

/** What an addon can add, in the app's own words, in the order 19.13 gives
 *  them: a group in search, a section on a title's page, its pages. */
export const ADDS = ['search', "a title's page", 'pages'] as const;
export type Adds = (typeof ADDS)[number];

/** Where a contribution shows, in those words: a page of the addon's own and
 *  a page for one thing are both its pages. */
export function addsOf(slot: Slot): Adds {
  switch (slot) {
    case 'search.group':
      return 'search';
    case 'title.section':
      return "a title's page";
    case 'page':
    case 'detail':
      return 'pages';
  }
}

/** An addon's row in the group: its key, which tells two addons of one name
 *  apart; its name, as the list first gives it; and what it adds, each once,
 *  in the order of ADDS. */
export interface AddonAdds {
  addon: string;
  name: string;
  adds: Adds[];
}

/**
 * The group's rows for the person's `list`: each addon the list names, in the
 * order it first names them, with what it adds; null where the list names no
 * contribution - the server offers none, none is approved for the person,
 * every one is switched off, or the list isn't known - and settings have no
 * group (19.12).
 */
export function addonsGroup(list: readonly Contribution[]): AddonAdds[] | null {
  const rows: { addon: string; name: string; adds: Set<Adds> }[] = [];
  for (const c of list) {
    let row = rows.find((r) => r.addon === c.addon);
    if (!row) {
      row = { addon: c.addon, name: c.addonTitle, adds: new Set() };
      rows.push(row);
    }
    row.adds.add(addsOf(c.slot));
  }
  if (rows.length === 0) return null;
  return rows.map((r) => ({ addon: r.addon, name: r.name, adds: ADDS.filter((a) => r.adds.has(a)) }));
}

/** What an addon adds, as its row's value says it: "search, a title's page,
 *  pages" (16.C36). */
export function addsText(adds: readonly Adds[]): string {
  return adds.join(', ');
}
