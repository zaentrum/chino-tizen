// The play session of the player on the screen (@/lib/playSession): opened
// once there is a title, told of every other it goes on to, ended as the app
// is hidden or goes, and as the player is left.
//
// What leaves the TV when: Back closes the player, and Home, another source
// and the screen going off hide the app - each sends the session's DELETE at
// once. An app the TV ends without hiding it first sends nothing, and the
// server ends the session 90 seconds after its last beat.

import { useEffect, useRef, useState } from 'react';
import { authStore } from '@/auth/session';
import { installationId, tvName, type TvNames } from '@/lib/device';
import { closeWithAccount, handover, PlaySession, type PlayKind, type PlaySessionState, type PlayTitle } from '@/lib/playSession';
import { boundedFetch } from '@/lib/requests';

/** What this app calls itself to the server. */
export const CLIENT = 'chino-tizen';

/** The session on its way from one player to the next (the next episode). */
const passedOn = handover();
/** The servers that have kept a session since the app started. */
const keepers = new Set<string>();

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** This TV as it says who it is: to its play sessions, and to the person's
 *  other devices. */
export function thisDevice(): { id: string; name: string; kind: string } {
  return { id: installationId(storage()), name: tvName(window as unknown as TvNames), kind: 'tv' };
}

/** What the screen around the player does for its session. */
export interface PlaySessionScreen {
  /** Its addresses must be built anew, with this pass (null: with the stream
   *  token). */
  renew: (pass: string | null) => void;
  /** It is about to change: a player still on the screen is asked where it
   *  stands. */
  changing?: (next: PlaySessionState) => void;
  /** The app is hidden: the play stops for now. */
  hide: () => void;
  /** The app is back: for a screen that plays by itself. */
  show?: () => void;
  /** Whether a session is opened anew as soon as the app is back, not only as
   *  the player plays again. */
  resumeNow: () => boolean;
  /** Whether it has shown a picture yet. */
  shown: () => boolean;
}

export interface PlaySessionHold {
  state: PlaySessionState;
  /** null until the first opening begins. */
  session: PlaySession | null;
}

export function usePlaySession(
  kind: PlayKind,
  title: PlayTitle | null,
  screen: PlaySessionScreen,
): PlaySessionHold {
  const titleRef = useRef(title);
  titleRef.current = title;
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const [hold, setHold] = useState<PlaySessionHold>({ state: { kind: 'opening' }, session: null });
  const sessionRef = useRef<PlaySession | null>(null);
  const ready = !!title;

  useEffect(() => {
    if (!ready || !titleRef.current) return undefined;
    const account = authStore.getActiveAccount()?.sub;
    const base = authStore.getApiBase();
    // Nobody signed in, or no server: nothing to open one with.
    if (!account || !base) {
      setHold({ state: { kind: 'none' }, session: null });
      return undefined;
    }
    // The account's bearer as it was last seen: a session of an account that
    // was signed out meanwhile is still ended with its own.
    let bearer = authStore.tokenOf(account);
    const session = new PlaySession({
      kind,
      base: base.replace(/\/+$/, ''),
      account,
      fetch: (url, init) => boundedFetch(url, init),
      bearer: () => (bearer = authStore.tokenOf(account) ?? bearer),
      renewSignIn: async () => !!(await authStore.renew(account)),
      device: thisDevice,
      client: CLIENT,
      handover: passedOn,
      keepers,
    });
    sessionRef.current = session;
    session.onRenew = (pass) => screenRef.current.renew(pass);
    const unsubscribe = session.subscribe((state) => {
      screenRef.current.changing?.(state);
      setHold({ state, session });
    });
    // Built while the app is hidden - the next episode after Home: nothing is
    // opened until the app is back.
    if (document.visibilityState === 'hidden') session.release();
    void session.start(titleRef.current);
    const seen = () => {
      if (document.visibilityState === 'hidden') {
        // A player without a session is left as it is; nothing is opened for
        // it either while the app is hidden.
        if (session.holds()) screenRef.current.hide();
        session.release(screenRef.current.shown());
        return;
      }
      session.returned();
      screenRef.current.show?.();
      if (screenRef.current.resumeNow()) session.resume();
      session.tick();
    };
    const online = () => session.tick();
    const leave = () => session.close();
    const signedIn = closeWithAccount(session, authStore, account, () => {
      bearer = authStore.tokenOf(account) ?? bearer;
    });
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('online', online);
    window.addEventListener('pagehide', leave);
    return () => {
      signedIn();
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('online', online);
      window.removeEventListener('pagehide', leave);
      unsubscribe();
      session.close();
      sessionRef.current = null;
      setHold({ state: { kind: 'opening' }, session: null });
    };
  }, [kind, ready]);

  useEffect(() => {
    if (titleRef.current) sessionRef.current?.setTitle(titleRef.current);
  }, [title?.itemId, title?.extraId]);

  return hold;
}
