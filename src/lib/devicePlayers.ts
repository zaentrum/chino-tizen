// The player's screen as another device's asks reach it: the player while
// there is one, or what stands in its place and says why there is none. The
// connection (state/devices.ts) does what is asked through here, one ask after
// the other. Pure: devicePlayers.test.ts runs it under node --test.

import { refused, type Answer, type Obeyed } from './deviceAsks.ts';
import type { Ask } from './deviceStream.ts';

export interface ScreenPlayer {
  obey(ask: Ask, holds: () => boolean): Promise<Obeyed | null>;
}

let screen: ScreenPlayer | null = null;

/** The screen takes the asks from here on; the call that leaves them. Once one
 *  of them leaves the player (next, stop), every further one is `not_now`
 *  until the next one is there: a pause right behind a next must not be
 *  answered as done while the next one plays. */
export function takeAsks(player: ScreenPlayer): () => void {
  let leaving = false;
  const taken: ScreenPlayer = {
    obey: async (ask, holds) => {
      if (leaving) return refused('not_now');
      const obeyed = await player.obey(ask, holds);
      if (obeyed?.after) leaving = true;
      return obeyed;
    },
  };
  screen = taken;
  return () => {
    if (screen === taken) screen = null;
  };
}

/** A page that shows no player, but says why: `stop` leaves it all the same,
 *  every other ask is refused with `reason`. */
export function noPlayer(reason: string, leave: () => void): ScreenPlayer {
  return {
    obey: async (ask) => (ask.do === 'stop' ? { answer: { done: true }, after: leave } : refused(reason)),
  };
}

/** Does what is asked, one ask after the other, and has each answered. The
 *  answer to one does not hold up the next. */
export function askQueue(answer: (id: string, what: Answer) => void): (ask: Ask, holds: () => boolean) => void {
  let line: Promise<void> = Promise.resolve();
  return (ask, holds) => {
    line = line.then(async () => {
      // Measured again as its turn comes.
      if (!holds()) return;
      let obeyed: Obeyed | null;
      try {
        obeyed = screen ? await screen.obey(ask, holds) : refused('not_now');
      } catch {
        obeyed = refused('not_now');
      }
      if (!obeyed) return;
      answer(ask.id, obeyed.answer);
      try {
        obeyed.after?.();
      } catch {
        /* the next ask is done all the same */
      }
    });
  };
}

// ---- who asked for the next episode ------------------------------------------

/** How long the next episode's player takes it. */
export const ASKED_FROM_MS = 20_000;

let held: { from: string; itemId: string; account: string | null; at: number } | null = null;

/** Who asked for the episode `itemId` goes along to its player. */
export function holdAskedFrom(from: string, itemId: string, account: string | null, now = Date.now()): void {
  held = { from, itemId, account, at: now };
}

/** Who asked for the episode this player shows, said once: "" for a sender
 *  without a name, null where nobody did. No other title's player takes it, and
 *  no other account's. */
export function takeAskedFrom(itemId: string, account: string | null, now = Date.now()): string | null {
  const h = held;
  if (!h || h.itemId !== itemId) return null;
  held = null;
  return now - h.at < ASKED_FROM_MS && h.account === account ? h.from : null;
}
