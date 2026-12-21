// The network's state, from one place. Where the TV has Samsung's network API
// (webapis.network, privilege network.public in config.xml) the state is the
// TV's: isConnectedToGateway() at the start, addNetworkStateChangeListener()
// for every change after it. A TV whose engine lacks the API, or that refuses
// the call, and every desktop browser take it from the browser: navigator.onLine
// and the window's online / offline events. Nothing here throws for a missing
// or failing API: the state is then the browser's.
//
// Pure: network.test.ts runs it under node --test against a stubbed TV API and
// stubbed browser events.

/** webapis.network.NetworkState, as Samsung numbers it. */
export const INTERNET_CONNECTED = 0;
export const GATEWAY_CONNECTED = 4;
export const GATEWAY_DISCONNECTED = 5;
export const INTERNET_DISCONNECTED = 9;

/** The part of webapis.network the app uses. */
export interface TvNetwork {
  isConnectedToGateway?: () => boolean;
  addNetworkStateChangeListener?: (listener: (state: number) => void) => number;
  removeNetworkStateChangeListener?: (id: number) => void;
}

/** The part of the window that says when the browser goes on and off the network. */
export interface BrowserEvents {
  addEventListener(type: 'online' | 'offline', listener: () => void): void;
  removeEventListener(type: 'online' | 'offline', listener: () => void): void;
}

/** What the state is read from: any of it may be missing. */
export interface NetworkEnv {
  tv?: TvNetwork | null;
  events?: BrowserEvents | null;
  navigator?: { onLine?: boolean } | null;
}

export interface Network {
  /** Whether the network is there now. */
  connected(): boolean;
  /** `listener` is told each change of state, with the new one. Returns what stops it. */
  subscribe(listener: (connected: boolean) => void): () => void;
  /** Lets go of the TV's listener and the browser's events. */
  stop(): void;
}

/** The TV's own source, started; null where the API is missing or refuses. */
function startTv(
  tv: TvNetwork | null | undefined,
  set: (connected: boolean) => void,
): { connected: boolean; stop: () => void } | null {
  if (
    !tv ||
    typeof tv.isConnectedToGateway !== 'function' ||
    typeof tv.addNetworkStateChangeListener !== 'function'
  ) {
    return null;
  }
  try {
    const connected = !!tv.isConnectedToGateway();
    // Lost means the TV does not reach its gateway, at the start and after
    // every change alike. The app's server often stands in the viewer's home:
    // a state that only says the internet is gone leaves it reachable.
    const id = tv.addNetworkStateChangeListener((state) => {
      if (state === INTERNET_CONNECTED || state === GATEWAY_CONNECTED) set(true);
      else if (state === GATEWAY_DISCONNECTED) set(false);
      else {
        // The internet gone, or a cable or a wifi module attached or detached:
        // the state does not say whether the gateway is reached, the gateway does.
        try {
          set(!!tv.isConnectedToGateway?.());
        } catch {
          /* the state stands */
        }
      }
    });
    return {
      connected,
      stop: () => {
        try {
          tv.removeNetworkStateChangeListener?.(id);
        } catch {
          /* gone with the app */
        }
      },
    };
  } catch {
    return null;
  }
}

/** Starts reading the state from `env`. */
export function createNetwork(env: NetworkEnv): Network {
  const listeners = new Set<(connected: boolean) => void>();
  let state = true;
  const set = (next: boolean): void => {
    if (next === state) return;
    state = next;
    for (const l of Array.from(listeners)) l(next);
  };

  let stopSource: () => void;
  const tv = startTv(env.tv, set);
  if (tv) {
    state = tv.connected;
    stopSource = tv.stop;
  } else {
    state = env.navigator?.onLine !== false;
    const online = (): void => set(true);
    const offline = (): void => set(false);
    env.events?.addEventListener('online', online);
    env.events?.addEventListener('offline', offline);
    stopSource = () => {
      env.events?.removeEventListener('online', online);
      env.events?.removeEventListener('offline', offline);
    };
  }

  return {
    connected: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    stop() {
      stopSource();
      listeners.clear();
    },
  };
}
