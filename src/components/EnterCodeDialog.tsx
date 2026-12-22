// An account's code before it opens (docs/chino, start, 3.5.5; change 3.C16):
// the dialog enter code with the account's avatar and name, the field Code, and
// on a TV a pad of the ten digits, which the remote's own digit keys type into
// as well. The server checks the code; the app keeps none. BACK closes it, as
// cancel does.

import { useEffect, useRef, useState } from 'react';
import type { Account } from '@/auth/types';
import { AccountAvatar } from '@/components/AccountAvatar';
import { DIALOG_SCRIM, QUESTION_BUTTON_LOOK, QUESTION_CARD, QUESTION_TITLE } from '@/components/dialogFaces';
import { FocusButton } from '@/screens/onboarding/shared';
import { focusKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { useCoversTopBar } from '@/state/network';
import { checkCodeFor } from '@/state/accountLock';
import { CODE_MAX, CODE_MIN, minutesLeft } from '@/lib/accountLock';
import { CODE_WORDS } from '@/lib/accountWords';

/** The remote's digit keys, in the order of their digits. */
const DIGIT_KEYS = [
  TVKey.DIGIT_ZERO,
  TVKey.DIGIT_ONE,
  TVKey.DIGIT_TWO,
  TVKey.DIGIT_THREE,
  TVKey.DIGIT_FOUR,
  TVKey.DIGIT_FIVE,
  TVKey.DIGIT_SIX,
  TVKey.DIGIT_SEVEN,
  TVKey.DIGIT_EIGHT,
  TVKey.DIGIT_NINE,
];

const FIRST_KEY = 'code-1';

export function EnterCodeDialog({
  account,
  onOpened,
  onClose,
  onRefused,
}: {
  account: Account;
  /** The code is the account's, or it has none any more. */
  onOpened: () => void;
  onClose: () => void;
  /** The account's sign-in has ended. */
  onRefused: () => void;
}): JSX.Element {
  useCoversTopBar();
  const [code, setCode] = useState('');
  const [checking, setChecking] = useState(false);
  // The tries left after the last wrong code.
  const [triesLeft, setTriesLeft] = useState<number | null>(null);
  // Until when the server takes no code, and the time as last read.
  const [until, setUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [unreachable, setUnreachable] = useState(false);
  const locked = until !== null;

  // An answer that comes once the dialog has closed does nothing.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  useEffect(() => {
    if (until === null) return undefined;
    const id = window.setInterval(() => {
      const at = Date.now();
      setNow(at);
      if (at >= until) setUntil(null);
    }, 1000);
    return () => window.clearInterval(id);
  }, [until]);

  // The banner and its button gone, the pad's first key takes the focus.
  const hadBanner = useRef(false);
  useEffect(() => {
    if (hadBanner.current && !unreachable && !locked) focusKey(FIRST_KEY);
    hadBanner.current = unreachable;
  }, [unreachable, locked]);

  const type = (digit: string): void => {
    if (checking || locked) return;
    setCode((typed) => (typed.length < CODE_MAX ? typed + digit : typed));
  };

  const send = async (): Promise<void> => {
    if (checking || locked || code.length < CODE_MIN) return;
    setChecking(true);
    setTriesLeft(null);
    const answer = await checkCodeFor(account.sub, code);
    if (!here.current) return;
    setChecking(false);
    if (answer.kind === 'right' || answer.kind === 'noCode') return onOpened();
    if (answer.kind === 'refused') return onRefused();
    if (answer.kind === 'wrong') {
      setCode('');
      setTriesLeft(answer.triesLeft);
      setUnreachable(false);
    } else if (answer.kind === 'locked') {
      const at = Date.now();
      setCode('');
      setNow(at);
      setUntil(at + answer.seconds * 1000);
      setUnreachable(false);
    } else setUnreachable(true);
  };

  // A held key is one press: one digit, one RETURN.
  useRemoteKey(TVKey.BACK, (_, again) => {
    if (!again) onClose();
  });
  useRemoteKey(DIGIT_KEYS, (e, again) => {
    e.preventDefault();
    if (!again) type(String((e.keyCode || e.which) - TVKey.DIGIT_ZERO));
  });

  const digit = (d: string): JSX.Element => (
    <PadButton label={d} onEnter={() => type(d)} autoFocus={d === '1'} keyName={`code-${d}`} />
  );

  return (
    <div
      role="dialog"
      aria-label={CODE_WORDS.dialog(account.name)}
      data-focus-layer=""
      className={`fixed bottom-0 left-0 right-0 top-0 flex items-center justify-center ${DIALOG_SCRIM}`}
    >
      <div className={`flex flex-col items-center space-y-2 ${QUESTION_CARD}`}>
        <h2 className={QUESTION_TITLE}>{CODE_WORDS.title}</h2>
        <AccountAvatar name={account.name} email={account.email} size={80} unit="px" />
        <p className="max-w-full truncate text-base text-fg">{account.name}</p>

        {locked ? (
          <p role="alert" className="py-4 text-center text-base text-red">
            {CODE_WORDS.locked(minutesLeft(Math.ceil((until - now) / 1000)))}
          </p>
        ) : (
          <>
            <div className="flex w-full flex-col space-y-1">
              <span className="text-sm text-muted">{CODE_WORDS.field}</span>
              <div
                data-code-field=""
                className="h-[60px] w-full overflow-hidden rounded-lg border border-border-2 bg-surface-2 text-center text-[36px] leading-[56px] tracking-[0.3em] text-fg"
              >
                {'•'.repeat(code.length)}
              </div>
              {triesLeft === null ? (
                <span className="text-sm text-muted">{CODE_WORDS.hint}</span>
              ) : (
                <span role="alert" className="text-sm text-red">
                  {CODE_WORDS.wrong(triesLeft)}
                </span>
              )}
            </div>
            <p className="text-center text-sm text-muted">{CODE_WORDS.forgot}</p>
          </>
        )}

        {unreachable && !locked ? (
          <div className="flex w-full flex-col items-center space-y-2">
            <p role="alert" data-banner="" className="w-full border border-signal-amber bg-signal-amber/10 px-4 py-2 text-sm text-text">
              {CODE_WORDS.unreachable}
            </p>
            <FocusButton onEnter={() => void send()} autoFocus once>
              {CODE_WORDS.retry}
            </FocusButton>
          </div>
        ) : null}

        {locked ? null : (
          <div className="flex flex-col space-y-2">
            <div className="flex space-x-3">
              {digit('1')}
              {digit('2')}
              {digit('3')}
            </div>
            <div className="flex space-x-3">
              {digit('4')}
              {digit('5')}
              {digit('6')}
            </div>
            <div className="flex space-x-3">
              {digit('7')}
              {digit('8')}
              {digit('9')}
            </div>
            <div className="flex space-x-3">
              <PadButton label={CODE_WORDS.delete} onEnter={() => (checking ? undefined : setCode((typed) => typed.slice(0, -1)))} />
              {digit('0')}
              <PadButton
                label={CODE_WORDS.unlock}
                onEnter={() => void send()}
                emphasized
                dimmed={code.length < CODE_MIN}
                busy={checking}
              />
            </div>
          </div>
        )}

        {/* cancel reads close while no code is taken, and takes the focus. */}
        <FocusButton key={locked ? 'close' : 'cancel'} onEnter={onClose} autoFocus={locked} once>
          {locked ? CODE_WORDS.close : CODE_WORDS.cancel}
        </FocusButton>
      </div>
    </div>
  );
}

/** A key of the pad: once a press, so that a held OK types one digit. */
function PadButton({
  label,
  onEnter,
  autoFocus,
  keyName,
  emphasized,
  dimmed,
  busy,
}: {
  label: string;
  onEnter: () => void;
  autoFocus?: boolean;
  keyName?: string;
  emphasized?: boolean;
  dimmed?: boolean;
  busy?: boolean;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus, focusKey: keyName, once: true });
  return (
    <button
      ref={ref}
      type="button"
      data-focused={focused}
      aria-label={label}
      aria-disabled={dimmed || undefined}
      aria-busy={busy || undefined}
      className={[
        'flex h-[60px] w-[148px] items-center justify-center rounded-lg border text-lg outline-none',
        emphasized ? QUESTION_BUTTON_LOOK.emphasized : QUESTION_BUTTON_LOOK.default,
        dimmed ? 'opacity-50' : '',
      ].join(' ')}
    >
      {busy ? (
        <span className="h-7 w-7 animate-spin rounded-full border-4 border-bg/30 border-t-bg" role="status" aria-label="Loading" />
      ) : (
        label
      )}
    </button>
  );
}
