// The words of who's watching, of the question before an account leaves the TV
// and of an account's code (docs/chino, start, 3.5.5 and 3.9), in one place
// until the message catalogue (2.C13) holds them. The remove question's words
// are Android TV's; the code's are the specification's, as the phone has them.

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

export const CODE_WORDS = {
  title: 'enter code',
  /** What the dialog is heard as: whose code it asks. */
  dialog: (name: string): string => `Enter the code for ${name}`,
  field: 'Code',
  hint: '4 to 8 digits.',
  forgot: 'Forgot it? Set a new one in chino in a browser, or ask an admin of this server.',
  delete: 'delete',
  unlock: 'unlock',
  cancel: 'cancel',
  close: 'close',
  unreachable: "The server checks this code, and it can't be reached.",
  retry: 'try again',
  /** Under an account that has a code while the server can't be asked. */
  needsServer: 'needs the server',
  wrong: (triesLeft: number): string => `That isn't the code. ${triesLeft} ${triesLeft === 1 ? 'try' : 'tries'} left.`,
  /** `minutes` as @/lib/accountLock minutesLeft gives them: 0 under one. */
  locked: (minutes: number): string =>
    `Too many wrong codes. Try again in ${
      minutes === 0 ? 'less than a minute' : minutes === 1 ? '1 minute' : `${minutes} minutes`
    }.`,
} as const;
