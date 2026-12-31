// The viewer's word on a title (6.C31), wired to the server (PUT and DELETE
// /api/v1/items/{id}/wrong), the TV's accounts and what the server offers.
// See @/lib/wrongTitle for what it does.
import { useEffect, useState } from 'react';
import { authStore } from '@/auth/session';
import { WrongTitles, follow, sendWrong, type WrongShown } from '@/lib/wrongTitle';
import { serverFeatures } from '@/state/contributions';
import { drawInPlace } from '@/state/lostParts';

export const wrongTitles = new WrongTitles({
  account: () => authStore.getActiveAccount()?.sub ?? null,
  send: (sub, id, say, stop) => sendWrong({ apiBase: authStore.getApiBase() ?? '', session: authStore }, sub, id, say, stop),
});

follow(wrongTitles, authStore);

/** The title's word for the account active, live. */
export function useWrong(id: string): WrongShown {
  const [shown, setShown] = useState(() => wrongTitles.shown(id));
  useEffect(() => {
    const sub = () => setShown(wrongTitles.shown(id));
    const off = wrongTitles.subscribe(sub);
    sub();
    return off;
  }, [id]);
  return shown;
}

/** Whether the server takes the word (`features.wrongTitle`), asked for the
 *  title shown where the server hasn't answered yet. The page doesn't wait:
 *  what comes late is drawn without moving what has the focus. */
export function useWrongOffered(id: string): boolean {
  const [offered, setOffered] = useState(() => serverFeatures.wrongTitle() === true);
  useEffect(() => {
    let gone = false;
    void serverFeatures.learn().then(() => {
      if (!gone) drawInPlace(() => setOffered(serverFeatures.wrongTitle() === true));
    });
    return () => {
      gone = true;
    };
  }, [id]);
  return offered;
}
