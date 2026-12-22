// Samsung TV remote key codes (as delivered to a `keydown` handler) plus the
// registration call for the keys the platform does NOT deliver by default
// (media transport, colour, channel). Arrow keys + Enter + Back arrive without
// registration. Mirrors the chino-androidtv DPAD map so UX stays in parity.

export const TVKey = {
  LEFT: 37,
  UP: 38,
  RIGHT: 39,
  DOWN: 40,
  ENTER: 13,
  BACK: 10009,
  MENU: 10133,
  MEDIA_PLAY_PAUSE: 10252,
  MEDIA_PLAY: 415,
  MEDIA_PAUSE: 19,
  MEDIA_STOP: 413,
  MEDIA_REWIND: 412,
  MEDIA_FAST_FORWARD: 417,
  CHANNEL_UP: 427,
  CHANNEL_DOWN: 428,
  COLOR_RED: 403,
  COLOR_GREEN: 404,
  COLOR_YELLOW: 405,
  COLOR_BLUE: 406,
  DIGIT_ZERO: 48,
  DIGIT_ONE: 49,
  DIGIT_TWO: 50,
  DIGIT_THREE: 51,
  DIGIT_FOUR: 52,
  DIGIT_FIVE: 53,
  DIGIT_SIX: 54,
  DIGIT_SEVEN: 55,
  DIGIT_EIGHT: 56,
  DIGIT_NINE: 57,
} as const;

// The keys registered with the TV: only those a screen the app shows handles
// (the player: play, pause, play/pause, stop, rewind, fast forward; the zap
// screen: channel up and down; an account's code: the digits). The test of
// this file holds the list to that.
export const REGISTERED_KEYS = [
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaStop',
  'MediaRewind',
  'MediaFastForward',
  'ChannelUp',
  'ChannelDown',
  '0',
  '1',
  '2',
  '3',
  '4',
  '5',
  '6',
  '7',
  '8',
  '9',
] as const;

// Register the extra remote keys so they reach our keydown handler. Names are
// the Tizen TV input-device key names. Safe no-op off-device.
export function registerRemoteKeys(): void {
  const dev = window.tizen?.tvinputdevice;
  if (!dev) return;
  for (const name of REGISTERED_KEYS) {
    try {
      dev.registerKey(name);
    } catch {
      /* key not supported on this model — ignore */
    }
  }
}
