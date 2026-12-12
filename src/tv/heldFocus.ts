// Where a screen keeps the focus while what it is to give it to isn't drawn
// yet - an addon's page while its list or its content loads, or is read again
// on the way back: on an item of the rail, so that something has the focus
// at every moment (zaentrum/zaentrum#724), and the ring shows where an arrow
// starts from. Once the screen draws what is to have it, it gives it on -
// where the person hasn't moved it since.
import { focusKey, focusMoves, focusedElement } from './focus';

export interface HeldFocus {
  /** Puts the focus on the first of `keys` there is, where nothing has it or
   *  it is still where this put it. */
  hold(keys: readonly string[]): void;
  /** Whether the screen may give the focus on: nothing has it, or it is still
   *  where hold() put it. */
  mayGive(): boolean;
}

export function heldFocus(): HeldFocus {
  // The person's moves when the focus was put on the rail; null: not held.
  let heldAt: number | null = null;
  const mayGive = (): boolean => focusedElement() === null || (heldAt !== null && focusMoves() === heldAt);
  return {
    hold(keys) {
      if (!mayGive()) return;
      for (const key of keys) {
        if (focusKey(key)) {
          heldAt = focusMoves();
          return;
        }
      }
    },
    mayGive,
  };
}
