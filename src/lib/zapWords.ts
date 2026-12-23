// Zap's words for what it cannot show, in one place: what couldn't load where
// it gets no stream token (sections 10.10 and 17.8 of the specification), what
// a title that does not play says (17.9, 17.10), why (17.7, 17.11) and the
// buttons.

export const ZAP_WORDS = {
  couldntLoad: "couldn't load the movies and shows",
  removed: "this title isn't in the library anymore",
  noAccess: "you don't have access to this",
  signInRefused: "The server didn't accept your sign-in.",
  serverProblem: 'The server ran into a problem.',
  busy: 'The server is busy.',
  notAccepted: "The server didn't accept the request. Check for an app update.",
  tryAgain: 'try again',
  back: 'back',
  // The keys that move on, as the info's hint line has them.
  keyNext: '▼ / CH+ Next',
  keyPrevious: 'CH- Back',
} as const;
