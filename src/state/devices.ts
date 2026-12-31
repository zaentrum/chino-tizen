// This TV among the person's devices (spec/portal/people.md, A person's own
// devices): one connection for the app (@/lib/deviceConnection), over which the
// others' asks come to the player on the screen (@/lib/devicePlayers) and are
// answered.
//
// It is there while somebody is signed in, the server says features.devices and
// the app is in front: an app put away plays nothing, so nothing keeps it. Put
// away and back again (Home, another source, multitasking) is gone and come.
// No title waits for it, and none stops because of it.

import { useEffect } from 'react';
import { authStore } from '@/auth/session';
import { DeviceConnection } from '@/lib/deviceConnection';
import { askQueue } from '@/lib/devicePlayers';
import { DEVICE_CAN, type Answer } from '@/lib/deviceAsks';
import { boundedFetch } from '@/lib/requests';
import { serverFeatures } from '@/state/contributions';
import { deviceSetting } from '@/state/deviceSetting';
import { appNetwork } from '@/state/network';
import { CLIENT, thisDevice } from '@/state/playSession';

/** The pause before a server that didn't say what it offers is asked again: it
 *  doubles, up to the longest. */
const ASK_AGAIN_MS = 1_000;
const ASK_AGAIN_MAX_MS = 60_000;

/** The answer to an ask, once more with a renewed sign-in where the server
 *  refuses this one. One that gets no answer is left: the next beat says what
 *  is so. */
async function answer(base: string, account: string, id: string, what: Answer): Promise<void> {
  const send = () =>
    boundedFetch(`${base}/v1/me/devices/asks/${encodeURIComponent(id)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authStore.tokenOf(account) ?? ''}` },
      body: JSON.stringify(what),
    });
  const res = await send();
  if (res.status === 401 && (await authStore.renew(account))) await send();
}

/** Keeps the account's connection while the signed-in app is shown. */
export function useDevices(account: string | null, server: string | null): void {
  useEffect(() => {
    if (!account || !server) return undefined;
    const base = server.replace(/\/+$/, '');
    let over = false;
    // Another connection of this installation took the place: not opened again
    // until the app was put away and comes to the front anew.
    let replaced = false;
    let token = authStore.tokenOf(account);
    let asking: ReturnType<typeof setTimeout> | null = null;
    let askAgainIn = ASK_AGAIN_MS;

    const connection = new DeviceConnection({
      url: `${base}/v1/me/devices/connect`,
      fetch: (url, init) => fetch(url, init),
      bearer: () => authStore.tokenOf(account),
      renewBearer: () => authStore.renew(account),
      body: () => ({ device: thisDevice(), client: CLIENT, shown: deviceSetting.shown(), can: DEVICE_CAN }),
      clocks: () => ({ wall: Date.now(), steady: performance.now() }),
      random: Math.random,
      ask: askQueue((id, what) => void answer(base, account, id, what).catch(() => undefined)),
      replaced: () => {
        replaced = true;
      },
    });

    const hidden = () => document.visibilityState === 'hidden';
    const come = () => {
      if (over || hidden() || replaced) return;
      if (serverFeatures.devices() === true) {
        connection.start();
        return;
      }
      if (serverFeatures.devices() === false || asking !== null) return;
      void serverFeatures.learn().then(() => {
        if (over || hidden() || asking !== null) return;
        if (serverFeatures.devices() !== null) {
          come();
          return;
        }
        asking = setTimeout(() => {
          asking = null;
          come();
        }, askAgainIn);
        askAgainIn = Math.min(ASK_AGAIN_MAX_MS, askAgainIn * 2);
      });
    };
    const go = () => {
      if (asking !== null) clearTimeout(asking);
      asking = null;
      connection.stop();
    };

    const seen = () => {
      if (hidden()) {
        go();
        return;
      }
      replaced = false;
      come();
    };
    // A new sign-in: the connection ends with the one it was opened with, so
    // the next is opened before that.
    const signedIn = authStore.subscribe(() => {
      const now = authStore.tokenOf(account);
      if (now === token) return;
      token = now;
      if (now) connection.renew();
      else go();
    });
    const shown = deviceSetting.subscribe(() => connection.renew());
    const network = appNetwork().subscribe((connected) => {
      if (connected) connection.renew();
    });
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('pagehide', go);
    come();

    return () => {
      over = true;
      signedIn();
      shown();
      network();
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('pagehide', go);
      go();
    };
  }, [account, server]);
}
