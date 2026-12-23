// Zap's words for a stream it gets no token for, in one place: what couldn't
// load (sections 10.10 and 17.8 of the specification), why (17.7, 17.11) and
// the button.

export const ZAP_WORDS = {
  couldntLoad: "couldn't load the movies and shows",
  signInRefused: "The server didn't accept your sign-in.",
  serverProblem: 'The server ran into a problem.',
  busy: 'The server is busy.',
  notAccepted: "The server didn't accept the request. Check for an app update.",
  tryAgain: 'try again',
} as const;
