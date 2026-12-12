// What a card or a row of an addon opens (docs/chino, addons in the apps,
// 19.5.4): a library title, the app's own screen of it. A page for one thing
// of the same addon has no screen here yet, so it leads nowhere, and its card
// or its row is drawn as one without an open.
//
// Pure: addonPages.test.ts runs it under node --test.

import type { Card, CardRow, Content, ContentOpen } from './contributionContent.ts';

/** A library title's screen, the app's own. */
export function titlePath(id: string): string {
  return `/detail/${encodeURIComponent(id)}`;
}

/** Where an open of an addon's content leads, as a path of the app; null
 *  where it leads nowhere. */
export function openPath(open: ContentOpen): string | null {
  return 'item' in open ? titlePath(open.item) : null;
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
