// node --test (type stripping, Node >= 22.18): change 11.C38, the TV's screen
// saver stays away while the player is on the screen (section 11.12), against
// a stubbed webapis.appcommon and a stubbed document. Excluded from the app's
// tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { holdOffScreenSaver, SCREEN_SAVER_OFF, SCREEN_SAVER_ON } from './screenSaver.ts';

/** webapis.appcommon as the TV has it, recording every state it was set to. */
function stubAppCommon() {
  const states: number[] = [];
  return {
    states,
    appcommon: {
      AppCommonScreenSaverState: { SCREEN_SAVER_OFF: 0, SCREEN_SAVER_ON: 1 },
      setScreenSaver(state: number, onsuccess?: () => void) {
        states.push(state);
        onsuccess?.();
      },
    },
  };
}

/** The app's document: in front ('visible') or in the background ('hidden'). */
function stubDocument(visibilityState: 'visible' | 'hidden' = 'visible') {
  const listeners = new Set<() => void>();
  return {
    visibilityState,
    listeners,
    addEventListener(_type: 'visibilitychange', listener: () => void) {
      listeners.add(listener);
    },
    removeEventListener(_type: 'visibilitychange', listener: () => void) {
      listeners.delete(listener);
    },
    /** The TV hides the app, or shows it again. */
    turn(next: 'visible' | 'hidden') {
      this.visibilityState = next;
      for (const listener of [...listeners]) listener();
    },
  };
}

test('11.C38: the states are numbered as Samsung numbers them', () => {
  assert.equal(SCREEN_SAVER_OFF, 0);
  assert.equal(SCREEN_SAVER_ON, 1);
});

test('11.C38: the player that shows keeps the screen saver away', () => {
  const tv = stubAppCommon();
  holdOffScreenSaver({ appcommon: tv.appcommon, document: stubDocument() });
  assert.deepEqual(tv.states, [SCREEN_SAVER_OFF]);
});

test('11.C38: the player that closes lets the screen saver back, once', () => {
  const tv = stubAppCommon();
  const doc = stubDocument();
  const release = holdOffScreenSaver({ appcommon: tv.appcommon, document: doc });
  release();
  release();
  assert.deepEqual(tv.states, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON]);
  assert.equal(doc.listeners.size, 0);
  doc.turn('hidden');
  doc.turn('visible');
  assert.deepEqual(tv.states, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON], 'a closed player asks nothing more');
});

test('11.C38: in the background the screen saver comes back, and stays away again with the player back in front', () => {
  const tv = stubAppCommon();
  const doc = stubDocument();
  holdOffScreenSaver({ appcommon: tv.appcommon, document: doc });
  doc.turn('hidden');
  assert.deepEqual(tv.states, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON]);
  doc.turn('visible');
  assert.deepEqual(tv.states, [SCREEN_SAVER_OFF, SCREEN_SAVER_ON, SCREEN_SAVER_OFF]);
});

test('11.C38: a player that opens while the app is in the background leaves the screen saver to the TV', () => {
  const tv = stubAppCommon();
  const doc = stubDocument('hidden');
  holdOffScreenSaver({ appcommon: tv.appcommon, document: doc });
  assert.deepEqual(tv.states, [SCREEN_SAVER_ON]);
  doc.turn('visible');
  assert.deepEqual(tv.states, [SCREEN_SAVER_ON, SCREEN_SAVER_OFF]);
});

test("11.C38: the states are the TV's own where its appcommon names them", () => {
  const states: number[] = [];
  const appcommon = {
    AppCommonScreenSaverState: { SCREEN_SAVER_OFF: 20, SCREEN_SAVER_ON: 21 },
    setScreenSaver: (state: number) => void states.push(state),
  };
  holdOffScreenSaver({ appcommon, document: stubDocument() })();
  assert.deepEqual(states, [20, 21]);
});

test('11.C38: without webapis.appcommon, or with one that fails, nothing is asked and nothing throws', () => {
  const doc = stubDocument();
  assert.doesNotThrow(() => holdOffScreenSaver({ appcommon: undefined, document: doc })());
  assert.doesNotThrow(() => holdOffScreenSaver({ appcommon: {}, document: doc })());
  const throwing = {
    setScreenSaver() {
      throw new Error('NotSupportedError');
    },
  };
  assert.doesNotThrow(() => {
    const release = holdOffScreenSaver({ appcommon: throwing, document: doc });
    doc.turn('hidden');
    release();
  });
  const failing = {
    setScreenSaver(_state: number, _onsuccess?: () => void, onerror?: (error: unknown) => void) {
      onerror?.(new Error('UnknownError'));
    },
  };
  assert.doesNotThrow(() => holdOffScreenSaver({ appcommon: failing, document: doc })());
});
