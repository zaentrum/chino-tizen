// The account page (change 16.C13, figure 16.14), opened from settings'
// account row, as chino-androidtv's: the account that is open, then sign out,
// focused as the page opens, and delete account, which asks first on a screen
// of its own. The TV's avatar opens settings and there is no who's watching on
// this TV yet, so switch account stands here too, after them.
//
// Sign out signs the open account out and no more: nothing is deleted on the
// server. With another account on the TV that one opens and settings show;
// with none left the app asks to sign in (App.tsx).

import { useEffect, useRef, useState } from 'react';
import { LogOut, Trash2, Users } from 'lucide-react';
import { AccountAvatar } from '@/components/AccountAvatar';
import { ChoiceList } from '@/components/settings/lists';
import { Button, Buttons, SettingsPage, useReadingOrder } from '@/components/settings/parts';
import { authStore, useAuth } from '@/auth/session';
import { back, depth, navigate, replace } from '@/router';
import { focusKey, useRemoteKey } from '@/tv/focus';
import { heldFocus } from '@/tv/heldFocus';
import { TVKey } from '@/tv/keys';
import { keepHere, leftHere, openFrom } from '@/tv/returning';
import * as words from '@/lib/settingsWords';

const SIGN_OUT_KEY = 'account-sign-out';
const DELETE_KEY = 'account-delete';
const SWITCH_KEY = 'account-switch';

export default function AccountScreen(): JSX.Element {
  const { account, accounts, signOut } = useAuth();

  // Back from where a button led — delete account, add account — with nothing
  // done there: the focus is on that button again (@/tv/returning).
  const [ledFrom] = useState(() => {
    const kept = leftHere().focus;
    return kept === DELETE_KEY || kept === SWITCH_KEY ? kept : null;
  });
  useEffect(() => {
    if (ledFrom) keepHere({ focus: undefined });
  }, [ledFrom]);
  const held = useRef(heldFocus());
  useEffect(() => {
    held.current.hold(ledFrom ? [ledFrom, SIGN_OUT_KEY] : [SIGN_OUT_KEY]);
  }, [ledFrom]);

  const [switching, setSwitching] = useState(false);
  const wasSwitching = useRef(false);
  useEffect(() => {
    if (switching) wasSwitching.current = true;
    else if (wasSwitching.current) {
      wasSwitching.current = false;
      focusKey(SWITCH_KEY);
    }
  }, [switching]);

  useRemoteKey(TVKey.BACK, () => {
    if (switching) setSwitching(false);
    else back();
  });
  useReadingOrder();

  const leave = (): void => {
    signOut();
    // With an account left on the TV, settings show for it.
    if (!authStore.getActiveAccount()) return;
    if (depth() > 0) back();
    else replace('/settings');
  };

  const entries = accounts
    .map((a) => ({
      key: a.sub,
      name: a.name,
      line: a.email,
      chosen: a.sub === account?.sub,
      onPick: () => {
        authStore.setActive(a.sub);
        setSwitching(false);
      },
    }))
    .concat({
      key: '',
      name: words.ADD_ACCOUNT,
      line: undefined,
      chosen: false,
      onPick: () => {
        keepHere({ focus: SWITCH_KEY });
        navigate('/settings/add-account');
      },
    });

  return (
    <SettingsPage over={switching ? <ChoiceList heading={words.SWITCH_ACCOUNT} entries={entries} /> : null}>
      <h1>{words.ACCOUNT_GROUP}</h1>
      {account ? (
        <div className="tv-profile">
          <AccountAvatar name={account.name} email={account.email} size={96} unit="px" />
          <div className="tv-account-words">
            <p className="tv-profile-name">{account.name}</p>
            {account.email ? <p className="tv-profile-mail">{account.email}</p> : null}
          </div>
        </div>
      ) : null}
      <div className="tv-profile-buttons">
        <Buttons>
          {/* Once a press (Button): with another account left, a held OK would
              else sign out one account after another. */}
          <Button label={words.SIGN_OUT} icon={<LogOut />} focusKey={SIGN_OUT_KEY} onPress={leave} />
          {account ? (
            <Button
              label={words.DELETE_ACCOUNT}
              icon={<Trash2 />}
              focusKey={DELETE_KEY}
              warning
              onPress={() => openFrom('/settings/delete-account')}
            />
          ) : null}
          <Button label={words.SWITCH_ACCOUNT} icon={<Users />} focusKey={SWITCH_KEY} onPress={() => setSwitching(true)} />
        </Buttons>
      </div>
    </SettingsPage>
  );
}
