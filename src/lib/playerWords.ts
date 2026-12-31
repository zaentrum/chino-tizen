// The player's words for a sign-in the server does not take, in one place:
// what couldn't happen (chapter 11, figure 11.12) and why (chapter 17,
// section 17.11).

export const PLAYER_WORDS = {
  unplayable: "couldn't play this title",
  signInRefused: "The server didn't accept your sign-in.",
} as const;

/** How much of a sender's name the line over the controls shows. */
const NAME_SHOWN = 32;

/** The line that says another of the person's devices asked for what is on the
 *  screen (spec/chino/casting.md 14.10), by the name the ask gives: plain text,
 *  cut after 32 characters; "from another device" without one. */
export function fromDevice(name: string): string {
  if (!name.trim()) return 'from another device';
  const letters = Array.from(name);
  return `from ${letters.length > NAME_SHOWN ? `${letters.slice(0, NAME_SHOWN).join('')}…` : name}`;
}
