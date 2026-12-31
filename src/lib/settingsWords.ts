// The words of settings, its account page, its watch history page and its
// report dialog (docs/chino, chapter 16; 16.9 lists them). Every visible word
// of those screens stands here, or with the group it belongs to
// (homeRows.ts, watchlistKind.ts, serverAdds.ts, privacyWords.ts). Group
// names are lowercase; a row is a name and its value.

export const SETTINGS = 'settings';

/** The groups' headings, in the order settings draws them (16.3). The names
 *  of watchlist and addons are with their own words. */
export const ACCOUNT_GROUP = 'account';
export const LANGUAGE_GROUP = 'language';
export const BINGE_GROUP = 'binge watching';
export const HOME_GROUP = 'home rows';
export const SERVER_GROUP = 'server';
export const FEEDBACK_GROUP = 'feedback';
export const ABOUT_GROUP = 'about';

export const AUDIO = 'Audio';
export const ORIGINAL = 'Original';
export const SUBTITLES = 'Subtitles';
export const OFF = 'off';

export const SKIP_INTROS = 'Auto-skip intros';
export const AUTO_PLAY = 'Auto-play next episode';
export const COUNTDOWN = 'Countdown before skip or next episode';
export const seconds = (n: number): string => `${n} s`;

export const CONNECTED_TO = 'Connected to';
/** Stays until the server can be changed without it (16.C14). */
export const SERVER_SIGNS_OUT = 'Connecting to a different server signs out the accounts on this one.';
export const CHANGE_SERVER = 'change server';

export const VERSION = 'Version';

/* ─────────────────────────────  Account page  ───────────────────────────── */

export const SIGN_OUT = 'sign out';
export const DELETE_ACCOUNT = 'delete account';
export const SWITCH_ACCOUNT = 'switch account';
export const ADD_ACCOUNT = 'add account';

/* ──────────────────────────  The person's devices  ──────────────────────── */

export const DEVICES_GROUP = 'devices';
export const SHOW_ON_DEVICES = 'Show on my other devices';

/* ──────────────────────────────  Report a bug  ──────────────────────────── */

export const REPORT_A_BUG = 'report a bug';
export const REPORT_GOES_TO = 'Goes to: the people who run this server';
export const REPORT_ASK = "What's going wrong? Pick the closest match.";
export const REPORT_SENDING = 'Sending the report…';
export const REPORT_NOT_SENT = "Couldn't send the report.";
export const REPORTING_OFF = "Bug reporting is switched off on this server, so this report can't be sent.";

/** The toast after a report went. */
export function reportSentText(id: number, duplicate: boolean): string {
  return duplicate ? `Already reported as #${id}, your details added` : `Report sent as #${id}`;
}

/* ──────────────────────────────  Watch history  ─────────────────────────── */

export const WATCH_HISTORY = 'watch history';
export const HISTORY_ALL = 'all';
export const HISTORY_MOVIES = 'movies';
export const HISTORY_SHOWS = 'shows';
export const HISTORY_EMPTY = 'nothing watched yet';
export const HISTORY_EMPTY_LINE = 'A movie or an episode shows here once you finish it, or mark it as watched.';
export const HISTORY_FAILED = "couldn't load your watch history";
export const HISTORY_NO_MATCH = 'nothing matches this choice';
export const MONTH_FAILED = "couldn't load this month";
export const TRY_AGAIN = 'try again';
