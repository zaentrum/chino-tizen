// The faces of chino's own card and row, shared by the library's and an
// addon's (docs/chino, addons in the apps, 19.6: a card is drawn "in the
// faces a library card has", a page's row is chino's own row): one set of
// classes, so the two can't drift apart. Inside the app an addon's card or
// row looks exactly like the app's own; a change to that look is the app's
// own numbered change, in both at once.

/** A card's title, on one line. */
export const CARD_TITLE = 'truncate font-medium text-text';

/** The line under a card's title. */
export const CARD_LINE = 'text-sm text-muted';

/** A row's title over its cards. */
export const ROW_TITLE = 'text-2xl font-semibold text-text';
