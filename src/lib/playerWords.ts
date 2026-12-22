// The player's words for a sign-in the server does not take, in one place:
// what couldn't happen (chapter 11, figure 11.12) and why (chapter 17,
// section 17.11).

export const PLAYER_WORDS = {
  unplayable: "couldn't play this title",
  signInRefused: "The server didn't accept your sign-in.",
} as const;
