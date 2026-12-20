// The app's one network state (@/lib/network), for its screens: whether the
// network is there, and a count that moves once each time it comes back
// while a screen has nothing to show.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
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

/**
 * A count for a screen's loading effect to depend on: it goes up once each
 * time the network comes back while `needed` is true (the screen has nothing
 * to show, or only an error), so the screen loads again once. A screen with
 * its data is left as it is.
 */
export function useReloadOnReturn(needed: boolean): number {
  const [count, setCount] = useState(0);
  const neededRef = useRef(needed);
  neededRef.current = needed;
  useEffect(
    () =>
      appNetwork().subscribe((connected) => {
        if (connected && neededRef.current) setCount((n) => n + 1);
      }),
    [],
  );
  return count;
}
