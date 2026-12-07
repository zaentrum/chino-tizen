// The TV's screen saver while the player shows (change 11.C38, section 11.12
// of the specification: "While the player is on the screen, the phone and TV
// apps keep the screen on, and the TV's screen saver stays away.").
//
// The player holds the screen saver off through Samsung's
// webapis.appcommon.setScreenSaver from the moment it shows until it closes.
// While the app is in the background the player isn't on the screen: the TV
// hides the app's document, and shows it again when the app comes back, so
// the screen saver is let back then and held off again on the way back. A
// pause leaves the player on the screen, and the screen saver away.
//
// Where webapis or its appcommon is missing (a desktop browser, an older
// firmware) nothing is asked, and a call that throws or fails is let go: the
// screen saver never makes the player fail. Pure: screenSaver.test.ts runs it
// under node --test against a stubbed appcommon and document.

/** webapis.appcommon.AppCommonScreenSaverState, as Samsung numbers it. */
export const SCREEN_SAVER_OFF = 0;
export const SCREEN_SAVER_ON = 1;

/** The part of webapis.appcommon the player uses. */
export interface AppCommon {
  setScreenSaver?: (state: number, onsuccess?: () => void, onerror?: (error: unknown) => void) => void;
  AppCommonScreenSaverState?: { SCREEN_SAVER_OFF?: number; SCREEN_SAVER_ON?: number };
}

/** The part of the document that says whether the app is in front. */
export interface AppVisibility {
  readonly visibilityState: string;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

/**
 * Holds the screen saver off while the app is in front, from now until the
 * returned release is called, which lets it back. Call it when the player
 * shows; release when it closes.
 */
export function holdOffScreenSaver(env: {
  appcommon: AppCommon | null | undefined;
  document: AppVisibility;
}): () => void {
  const { appcommon, document: doc } = env;
  const set = (on: boolean): void => {
    if (!appcommon || typeof appcommon.setScreenSaver !== 'function') return;
    const states = appcommon.AppCommonScreenSaverState;
    const state = on
      ? states?.SCREEN_SAVER_ON ?? SCREEN_SAVER_ON
      : states?.SCREEN_SAVER_OFF ?? SCREEN_SAVER_OFF;
    try {
      appcommon.setScreenSaver(state, () => undefined, () => undefined);
    } catch {
      /* the TV's own screen saver, as without the call */
    }
  };
  const follow = (): void => set(doc.visibilityState === 'hidden');

  follow();
  doc.addEventListener('visibilitychange', follow);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    doc.removeEventListener('visibilitychange', follow);
    set(true);
  };
}
