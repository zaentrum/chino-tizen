// The way back: BACK returns to a screen as it was left, with the focus on
// the card that was opened. A screen is drawn anew when BACK returns to it,
// so what it needs for that is kept with its entry in the history - the
// focusKey of the card, for search its words, for a screen of rows where the
// card stood and what was shown - for the account that left it alone: another
// account chosen meanwhile comes back to a fresh screen.
import { authStore } from '@/auth/session';
import { navigate } from '@/router';
import { GROUP_WITHIN_MS, type FollowedRows } from '@/lib/contributionContent';
import { cardKey, type CardPlace } from '@/lib/returnCard';
import { GROUP_AFTER_KEY_MS } from '@/lib/searchGroups';
import { focusKey, focusedKey } from './focus';

/** How long a screen waits for the card that is to have the focus back,
 *  where the card's row is asked for again: as long as a group in search may
 *  take to show, and a little. */
export const RETURN_WITHIN_MS = GROUP_AFTER_KEY_MS + GROUP_WITHIN_MS + 500;

/** What a screen's entry in the history keeps for the way back to it. */
export interface Left {
  /** The card that was opened, by its focusKey. */
  focus?: string;
  /** A list's row that was opened: where it stood, and the rows as they were
   *  followed then (@/lib/contributionContent followRows). */
  at?: number;
  rows?: FollowedRows;
  /** Search's words. */
  words?: string;
  /** Where the opened card stood, on a screen of rows of cards. */
  card?: CardPlace;
  /** What such a screen showed, to show again: a grid's filters, the list
   *  that was opened. */
  view?: { genre?: string; sort?: string; openId?: string };
}

interface Kept extends Left {
  account: string;
}

const account = (): string | null => authStore.getActiveAccount()?.sub ?? null;

/** What the present entry keeps for the account active; nothing on an entry
 *  first opened. */
export function leftHere(): Left {
  const state = window.history.state as { left?: Kept } | null;
  const left = state ? state.left : undefined;
  return left && left.account === account() ? left : {};
}

/** Keeps `left` with the present entry, over what it keeps. */
export function keepHere(left: Left): void {
  const active = account();
  if (active === null) return;
  window.history.replaceState({ ...window.history.state, left: { ...leftHere(), ...left, account: active } }, '');
}

/** Opens `path` from the card that has the focus: BACK gives it the focus
 *  back. */
export function openFrom(path: string): void {
  keepHere({ focus: focusedKey() ?? undefined, card: undefined, view: undefined });
  navigate(path);
}

/** Opens `path` from the card of title `id`, at place `at` of its row: BACK
 *  gives it the focus back (@/tv/useReturnToCard). */
export function openCard(path: string, row: string, id: string, at: number, view?: Left['view']): void {
  keepHere({ focus: cardKey(row, id), card: { row, at }, view });
  navigate(path);
}

/**
 * Gives the focus back to the card the screen was left from, once, where the
 * screen may give it (`mayGive`: nothing has the focus, or it is still where
 * the screen put it - @/tv/heldFocus): 'back' where the card has it now.
 * 'waiting' while the card isn't there and may still come (`mayCome`: its row
 * is asked for again) - the screen keeps the focus meanwhile; 'none' where no
 * card is to have it back - none was opened, it doesn't come any more, or the
 * person moved the focus meanwhile, and it stays where they moved it.
 * `where` names the card that is to have it, where that may be another one
 * than was opened; null for none.
 */
export function giveBack(
  mayCome: boolean,
  mayGive: () => boolean,
  where: (focus: string) => string | null = (focus) => focus,
): 'back' | 'waiting' | 'none' {
  const { focus } = leftHere();
  if (!focus) return 'none';
  const to = mayGive() ? where(focus) : null;
  const back = to !== null && focusKey(to);
  if (!back && mayCome && mayGive()) return 'waiting';
  keepHere({ focus: undefined, card: undefined, view: undefined });
  return back ? 'back' : 'none';
}
