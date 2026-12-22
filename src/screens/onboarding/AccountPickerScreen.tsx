// Who's watching (docs/chino, start, 3.5, figure 3.10; changes 3.C11 and
// 3.C16): the accounts on the TV, the one used last first and focused, and add
// account. OK opens home as the account, after its code where it has one;
// holding OK asks whether to remove it from this TV. The app shows it as it
// starts with two accounts or more, from the avatar in the top bar, after 15
// minutes away where an account has a code, and wherever no account is open
// (@/App). RETURN closes what is asked; else it goes back to where the screen
// was opened from, and where nobody is open it leaves the app.

import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { authStore, useAuth } from '@/auth/session';
import type { Account } from '@/auth/types';
import { AccountAvatar } from '@/components/AccountAvatar';
import { DIALOG_SCRIM, QUESTION_CARD, QUESTION_TEXT, QUESTION_TITLE } from '@/components/dialogFaces';
import { EnterCodeDialog } from '@/components/EnterCodeDialog';
import { Spinner } from '@/components/Spinner';
import { FocusButton } from './shared';
import { focusKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { backOrHome, navigate, replace, useRoute } from '@/router';
import { leaveApp } from '@/tv/tizen';
import { howToOpen, learnLock } from '@/state/accountLock';
import { lastUsedFirst } from '@/lib/accounts';
import { CODE_WORDS, REMOVE_WORDS, WHO_WORDS } from '@/lib/accountWords';

/** An avatar's side, CSS px on the 1920-wide page (figure 3.10). */
const AVATAR = 224;

const tileKey = (sub: string): string => `who-${sub}`;

export default function AccountPickerScreen(): JSX.Element {
  const { accounts, account: open } = useAuth();
  const { path } = useRoute();
  const [removing, setRemoving] = useState<Account | null>(null);
  // The account whose code is asked.
  const [asking, setAsking] = useState<Account | null>(null);
  // Where the focus goes once a question has closed.
  const [focusAt, setFocusAt] = useState<string | null>(null);
  // The accounts whose code the server gave no answer about.
  const [unanswered, setUnanswered] = useState<Record<string, boolean>>({});
  // The account that is being opened, while the server is asked. What is asked
  // of another since, or leaving the screen, drops the answer.
  const [opening, setOpening] = useState<string | null>(null);
  const wanted = useRef<string | null>(null);
  const shown = lastUsedFirst(accounts);

  /** Something else was asked for: an account still being opened isn't. */
  const leaveOpening = (): void => {
    wanted.current = null;
    setOpening(null);
  };

  // Back after 15 minutes away (@/App): nobody is open. Closed only here, once
  // the screen that was open has gone and sent what it had to as its account.
  // What was asked here goes too, with the digits typed into it.
  useEffect(() => {
    if (window.location.search !== '?lock') return;
    authStore.close();
    leaveOpening();
    const asked = asking ?? removing;
    if (asked) setFocusAt(asked.sub);
    setAsking(null);
    setRemoving(null);
    replace('/who');
  }, [path]);

  // What the server says of each account's code, asked as the screen opens.
  useEffect(() => {
    let here = true;
    for (const { sub, ended } of authStore.getAccounts()) {
      // An ended sign-in can't ask: choosing it signs in again.
      if (ended) continue;
      void learnLock(sub).then((learned) => {
        if (here) setUnanswered((was) => ({ ...was, [sub]: learned === 'noAnswer' }));
      });
    }
    return () => {
      here = false;
      wanted.current = null;
    };
  }, []);

  useEffect(() => {
    if (focusAt === null) return;
    focusKey(tileKey(focusAt));
    setFocusAt(null);
  }, [focusAt]);

  useRemoteKey(
    TVKey.BACK,
    (_, again) => {
      // A held RETURN is one press: what it closed stays the only thing.
      if (again) return;
      if (removing) {
        setRemoving(null);
        setFocusAt(removing.sub);
      } else if (open) backOrHome();
      else leaveApp();
    },
    { leavesApp: !open && !removing },
  );

  const openAs = (sub: string): void => {
    authStore.setActive(sub);
    replace('/');
  };

  const pick = async (sub: string): Promise<void> => {
    if (wanted.current !== null) return;
    // The account that is open is open already.
    if (sub === open?.sub) {
      replace('/');
      return;
    }
    wanted.current = sub;
    setOpening(sub);
    const how = await howToOpen(sub);
    if (wanted.current !== sub) return;
    wanted.current = null;
    setOpening(null);
    if (how === 'open') openAs(sub);
    else if (how === 'code') setAsking(authStore.getAccounts().find((a) => a.sub === sub) ?? null);
    else if (how === 'signIn') navigate('/who/add');
    else setUnanswered((was) => ({ ...was, [sub]: true }));
  };

  const closeCode = (sub: string): void => {
    setAsking(null);
    setFocusAt(sub);
  };

  const remove = (gone: Account): void => {
    const next = shown.find((a) => a.sub !== gone.sub);
    authStore.remove(gone.sub);
    setRemoving(null);
    if (next) setFocusAt(next.sub);
  };

  return (
    <main className="flex min-h-screen flex-col items-center px-24 pt-[170px]">
      <h1 className="text-[68px] font-semibold leading-[96px] text-fg">{WHO_WORDS.title}</h1>
      <p className="mt-6 text-[32px] text-muted">
        {WHO_WORDS.removeBefore}{' '}
        <kbd className="mx-1 inline-block border border-border-2 bg-surface-2 px-3 align-middle font-mono text-[24px] leading-[36px]">
          {WHO_WORDS.removeKey}
        </kbd>{' '}
        {WHO_WORDS.removeAfter}
      </p>

      <div className="mt-[88px] flex flex-wrap items-start justify-center">
        {shown.map((account, i) => (
          <AccountTile
            key={account.sub}
            account={account}
            autoFocus={i === 0}
            busy={opening === account.sub}
            // Without the server an account with a code can't be chosen; one
            // whose last answer was no code opens as with it (3.5.5).
            needsServer={unanswered[account.sub] === true && account.lockSet !== false && account.sub !== open?.sub}
            onSelect={() => void pick(account.sub)}
            onRemove={() => {
              leaveOpening();
              setRemoving(account);
            }}
          />
        ))}
        <AddTile
          onSelect={() => {
            leaveOpening();
            navigate('/who/add');
          }}
          autoFocus={shown.length === 0}
        />
      </div>

      {removing ? (
        <RemoveQuestion
          account={removing}
          onCancel={() => {
            setRemoving(null);
            setFocusAt(removing.sub);
          }}
          onRemove={() => remove(removing)}
        />
      ) : null}
      {asking ? (
        <EnterCodeDialog
          account={asking}
          onOpened={() => openAs(asking.sub)}
          onClose={() => closeCode(asking.sub)}
          onRefused={() => {
            setAsking(null);
            navigate('/who/add');
          }}
        />
      ) : null}
    </main>
  );
}

/** A tile of the row: its avatar's square, ringed while it has the focus,
 *  and a name under it. */
const TILE = 'tv-account flex w-[320px] flex-col items-center py-2 outline-none';

function AccountTile({
  account,
  autoFocus,
  busy,
  needsServer,
  onSelect,
  onRemove,
}: {
  account: Account;
  autoFocus: boolean;
  busy: boolean;
  needsServer: boolean;
  onSelect: () => void;
  onRemove: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({
    onEnter: onSelect,
    onHold: onRemove,
    autoFocus,
    focusKey: tileKey(account.sub),
  });
  return (
    <button
      ref={ref}
      type="button"
      data-focused={focused}
      aria-label={account.name}
      aria-disabled={needsServer || undefined}
      aria-busy={busy || undefined}
      className={TILE}
    >
      <span className="tv-account-face relative flex">
        <span className={`flex ${needsServer ? 'opacity-40' : ''}`}>
          <AccountAvatar name={account.name} email={account.email} size={AVATAR} unit="px" />
        </span>
        {busy ? (
          <span className="absolute bottom-0 left-0 right-0 top-0 flex items-center justify-center bg-black/60">
            <Spinner fullscreen={false} />
          </span>
        ) : null}
      </span>
      <span className={`mt-5 max-w-[288px] truncate text-[30px] ${focused ? 'text-fg' : 'text-text'}`}>
        {account.name}
      </span>
      {needsServer ? <span className="mt-1 text-[24px] text-muted">{CODE_WORDS.needsServer}</span> : null}
    </button>
  );
}

function AddTile({ onSelect, autoFocus }: { onSelect: () => void; autoFocus: boolean }): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onSelect, autoFocus, once: true });
  return (
    <button ref={ref} type="button" data-focused={focused} className={TILE}>
      <span className="tv-account-face flex h-[224px] w-[224px] items-center justify-center bg-surface-2">
        <Plus size={64} className="text-fg" />
      </span>
      <span className={`mt-5 font-mono text-[30px] ${focused ? 'text-fg' : 'text-text'}`}>{WHO_WORDS.add}</span>
    </button>
  );
}

/** The question before an account leaves this TV; cancel has the focus, and
 *  the remote stays on the question's two buttons. */
function RemoveQuestion({
  account,
  onCancel,
  onRemove,
}: {
  account: Account;
  onCancel: () => void;
  onRemove: () => void;
}): JSX.Element {
  return (
    <div
      role="dialog"
      aria-label={REMOVE_WORDS.title}
      data-focus-layer=""
      className={`fixed bottom-0 left-0 right-0 top-0 flex items-center justify-center ${DIALOG_SCRIM}`}
    >
      <div className={`flex flex-col items-center space-y-4 ${QUESTION_CARD}`}>
        <h2 className={QUESTION_TITLE}>{REMOVE_WORDS.title}</h2>
        <AccountAvatar name={account.name} email={account.email} size={144} unit="px" />
        <p className="max-w-full truncate text-[30px] text-fg">{account.name}</p>
        <p className={QUESTION_TEXT}>{REMOVE_WORDS.text}</p>
        <div className="flex space-x-3">
          <FocusButton onEnter={onCancel} autoFocus once>
            {REMOVE_WORDS.cancel}
          </FocusButton>
          <FocusButton onEnter={onRemove} variant="danger" once>
            {REMOVE_WORDS.confirm}
          </FocusButton>
        </div>
      </div>
    </div>
  );
}
