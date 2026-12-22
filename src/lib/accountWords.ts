// The words of who's watching and of the question before an account leaves the
// TV (docs/chino, start, 3.9), in one place until the message catalogue
// (2.C13) holds them. The remove question's words are Android TV's.

export const WHO_WORDS = {
  title: "who's watching?",
  /** The line under the heading, around the remote's OK drawn as a key. */
  removeBefore: 'Hold',
  removeKey: 'OK',
  removeAfter: 'on an account to remove it from this TV.',
  add: 'add account',
} as const;

export const REMOVE_WORDS = {
  title: 'remove account',
  text: "You'll need to sign in again to use this account on this TV.",
  cancel: 'cancel',
  confirm: 'remove account',
} as const;
