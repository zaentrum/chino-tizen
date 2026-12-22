// The app's one network state (@/lib/network), for its screens: whether the
// network is there, and a count that moves once each time it comes back
// while a screen has nothing to show.

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createNetwork, type Network, type TvNetwork } from '@/lib/network';

let shared: Network | null = null;

/** The state, started on first use: the TV's webapis are loaded by then
 *  (main.tsx loads them before it mounts the app). */
export function appNetwork(): Network {
  if (!shared) {
    const webapis = window.webapis as unknown as { network?: TvNetwork } | undefined;
    shared = createNetwork({ tv: webapis?.network ?? null, events: window, navigator });
  }
  return shared;
}

const subscribe = (onChange: () => void): (() => void) => appNetwork().subscribe(onChange);
const read = (): boolean => appNetwork().connected();

/** Whether the network is there; the component draws again when it changes. */
export function useNetworkConnected(): boolean {
  return useSyncExternalStore(subscribe, read);
}

// Screens that say network → not connected themselves (the player's failure
// screen): the notice over the screen leaves out the same fact meanwhile.
let saying = 0;
const sayingListeners = new Set<() => void>();
const sayingChanged = (): void => sayingListeners.forEach((l) => l());
const subscribeSaying = (onChange: () => void): (() => void) => {
  sayingListeners.add(onChange);
  return () => {
    sayingListeners.delete(onChange);
  };
};

/** While `on`, the calling screen says the lost network itself. */
export function useNetworkSaidHere(on: boolean): void {
  useEffect(() => {
    if (!on) return undefined;
    saying += 1;
    sayingChanged();
    return () => {
      saying -= 1;
      sayingChanged();
    };
  }, [on]);
}

/** Whether a screen says the lost network itself. */
export function useNetworkSaidAtAll(): boolean {
  return useSyncExternalStore(subscribeSaying, () => saying > 0);
}

// Where the notice for a lost network lies. On a screen with the top bar it is
// a field of the bar; with no bar, or a layer over it, it floats at the top
// right. Exactly one of the two is drawn.
let bars = 0;
let covers = 0;
const placeListeners = new Set<() => void>();
const placeChanged = (): void => placeListeners.forEach((l) => l());
const subscribePlace = (onChange: () => void): (() => void) => {
  placeListeners.add(onChange);
  return () => {
    placeListeners.delete(onChange);
  };
};

/** While mounted, the top bar is on the screen. */
export function useTopBarShown(): void {
  useLayoutEffect(() => {
    bars += 1;
    placeChanged();
    return () => {
      bars -= 1;
      placeChanged();
    };
  }, []);
}

/** While mounted, a layer lies over the whole screen, the top bar included. */
export function useCoversTopBar(): void {
  useLayoutEffect(() => {
    covers += 1;
    placeChanged();
    return () => {
      covers -= 1;
      placeChanged();
    };
  }, []);
}

/** Which form of the notice is drawn now: in the bar, or floating. */
export function useNoticePlace(): 'bar' | 'float' {
  return useSyncExternalStore(subscribePlace, () => (bars > 0 && covers === 0 ? 'bar' : 'float'));
}

/** Whether the notice for a lost network is to be drawn at all. */
export function useNoticeWanted(): boolean {
  const connected = useNetworkConnected();
  // A screen that says it itself (the player's failure screen) is not said twice.
  const said = useNetworkSaidAtAll();
  return !connected && !said;
}

// Who is told that a renewal of the sign-in got an answer after getting none
// (@/auth/session).
const renewedListeners = new Set<() => void>();

/** What failed for lack of that renewal can be asked again. */
export function signInBack(): void {
  renewedListeners.forEach((l) => l());
}

/**
 * A count for a screen's loading effect to depend on: it goes up once each
 * time the network comes back, or a renewal of the sign-in that had failed
 * gets an answer, while `needed` is true (the screen has nothing to show, or
 * only an error), so the screen loads again once. A screen with its data is
 * left as it is.
 */
export function useReloadOnReturn(needed: boolean): number {
  const [count, setCount] = useState(0);
  const neededRef = useRef(needed);
  neededRef.current = needed;
  useOnReturn(() => {
    if (neededRef.current) setCount((n) => n + 1);
  });
  return count;
}

/**
 * Calls `back` each time the network comes back, or a renewal of the sign-in
 * that had failed gets an answer; `gone` each time the network is lost.
 */
export function useOnReturn(back: () => void, gone?: () => void): void {
  const told = useRef({ back, gone });
  told.current = { back, gone };
  useEffect(() => {
    const again = (): void => told.current.back();
    renewedListeners.add(again);
    const unsubscribe = appNetwork().subscribe((connected) => {
      if (connected) again();
      else told.current.gone?.();
    });
    return () => {
      renewedListeners.delete(again);
      unsubscribe();
    };
  }, []);
}
