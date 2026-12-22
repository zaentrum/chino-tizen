// node --test (type stripping, Node >= 22.18): the keys the app registers
// with the TV are exactly the keys a screen the app shows handles. A key
// added to the registration without a handler fails, and so does a media or
// channel key a screen handles that is not registered (the TV would not
// deliver it). The arrows, OK and RETURN arrive without registration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { REGISTERED_KEYS, TVKey } from '../tv/keys.ts';

const src = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/** The TV's name of each key a screen can handle that needs registering. */
const TIZEN_NAME: Record<string, string> = {
  MEDIA_PLAY_PAUSE: 'MediaPlayPause',
  MEDIA_PLAY: 'MediaPlay',
  MEDIA_PAUSE: 'MediaPause',
  MEDIA_STOP: 'MediaStop',
  MEDIA_REWIND: 'MediaRewind',
  MEDIA_FAST_FORWARD: 'MediaFastForward',
  CHANNEL_UP: 'ChannelUp',
  CHANNEL_DOWN: 'ChannelDown',
  COLOR_RED: 'ColorF0Red',
  COLOR_GREEN: 'ColorF1Green',
  COLOR_YELLOW: 'ColorF2Yellow',
  COLOR_BLUE: 'ColorF3Blue',
  DIGIT_ZERO: '0',
  DIGIT_ONE: '1',
  DIGIT_TWO: '2',
  DIGIT_THREE: '3',
  DIGIT_FOUR: '4',
  DIGIT_FIVE: '5',
  DIGIT_SIX: '6',
  DIGIT_SEVEN: '7',
  DIGIT_EIGHT: '8',
  DIGIT_NINE: '9',
};

/** The screens the app shows: those App.tsx imports. */
function shownScreens(): string[] {
  const app = src('App.tsx');
  return [...app.matchAll(/from '\.\/(screens\/[^']+)'/g)].map((m) => `${m[1]}.tsx`);
}

/** The components the screens are made of. */
function components(dir = 'components'): string[] {
  const here = new URL(`../${dir}/`, import.meta.url);
  return readdirSync(here, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? components(`${dir}/${e.name}`) : e.name.endsWith('.tsx') ? [`${dir}/${e.name}`] : [],
  );
}

test('the registration holds exactly the keys a shown screen handles', () => {
  const screens = shownScreens();
  assert.ok(screens.length > 10, 'the screens App.tsx shows were found');

  const handled = new Set<string>();
  for (const file of [...screens, ...components()]) {
    for (const m of src(file).matchAll(/TVKey\.([A-Z_]+)/g)) {
      if (m[1] in TIZEN_NAME) handled.add(TIZEN_NAME[m[1]]);
    }
  }
  assert.deepEqual([...REGISTERED_KEYS].sort(), [...handled].sort());
});

test('the player handles the Stop key', () => {
  assert.ok(REGISTERED_KEYS.includes('MediaStop'));
  assert.match(src('screens/PlayerScreen.tsx'), /useRemoteKey\(TVKey\.MEDIA_STOP/);
});

test('every registered key has a code', () => {
  const codes = new Set(Object.keys(TVKey));
  for (const name of REGISTERED_KEYS) {
    const constant = Object.keys(TIZEN_NAME).find((k) => TIZEN_NAME[k] === name);
    assert.ok(constant && codes.has(constant), `${name} has a code in TVKey`);
  }
});
