// An addon's sections on a title's screen (docs/chino, addons in the apps,
// 19.5.2): a section for each contribution to `title.section`, three at the
// most, after "more like this", or last on the screen where the title has
// none - facts, or a row of cards.
//
// The screen hands a section the catalog's id of the title, and nothing else:
// portal-api reads the title's kind and its identities outside the library
// from the catalog itself, and doesn't ask the addon for a section that takes
// an identity the title lacks (19.3.2). A section is asked once the screen's
// own parts show, and again only for another title or another list of
// contributions; one with nothing in it and one that failed are left out with
// their heading. Nothing of an addon joins the row of actions.
//
// Read as chino-web reads it (src/lib/titleSections.ts). Pure:
// titleSections.test.ts runs it under node --test.

import { SLOT_LIMITS, inSlot, type Contribution } from './contributions.ts';

/** The sections a title's screen shows: the contributions to
 *  `title.section`, in the order of the list, three at the most. */
export function titleSectionsOf(list: readonly Contribution[]): Contribution[] {
  return inSlot(list, 'title.section').slice(0, SLOT_LIMITS['title.section']);
}

/**
 * The catalog id a title's screen asks its sections for: a movie's or a
 * series' own; for an episode, its show's, as an episode's screen is its
 * show's. null for anything else, and for an episode without a show: no
 * section is asked.
 */
export function sectionTitleId(title: { id: string; type?: string; parent_id?: string }): string | null {
  if (title.type === 'movie' || title.type === 'series') return title.id || null;
  if (title.type === 'episode') return title.parent_id || null;
  return null;
}

/** What a section is handed: the title's catalog id, as `title`. */
export function sectionValues(titleId: string): { title: string } {
  return { title: titleId };
}
