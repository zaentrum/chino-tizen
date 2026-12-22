// Self-contained focusable primitives for the onboarding screens. The shared
// @/components/Button + @/components/Spinner exist (owned by the shell agent)
// but their exact prop shapes aren't pinned in the build contract, so the
// onboarding flow — which must work before the rest of the shell mounts —
// uses these local copies to stay decoupled. Styling follows the shared design
// tokens; focus is driven by the global @/tv/focus engine via [data-focused].

import type { ReactNode } from 'react';
import { useFocusable } from '@/tv/focus';
import { navigate } from '@/router';
import { PRIVACY_CONTROL, PRIVACY_FROM_SIGN_IN } from '@/lib/privacyWords';
import { QUESTION_BUTTON, QUESTION_BUTTON_LOOK } from '@/components/dialogFaces';

interface FocusButtonProps {
  children: ReactNode;
  onEnter: () => void;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Stretch to fill the parent width (used for stacked recent-server rows). */
  full?: boolean;
  /** Destructive styling for "Remove" confirmations. */
  variant?: 'default' | 'danger' | 'primary';
  /** More classes, for a button that has a face of its own. */
  className?: string;
  /** The key the focus is given back by (@/tv/focus focusKey). */
  focusKey?: string;
  /** Acts on a fresh press of OK only: a question's button. */
  once?: boolean;
}

/** A D-pad focusable button. Disabled buttons are skipped by the focus engine. */
export function FocusButton({
  children,
  onEnter,
  disabled,
  autoFocus,
  full,
  variant = 'default',
  className,
  focusKey,
  once,
}: FocusButtonProps): JSX.Element {
  const { ref, focused } = useFocusable({
    focusKey,
    once,
    onEnter: () => {
      if (!disabled) onEnter();
    },
    autoFocus: autoFocus && !disabled,
    disabled,
  });
  return (
    <button
      ref={ref}
      type="button"
      disabled={disabled}
      data-focused={focused}
      className={[
        QUESTION_BUTTON,
        full ? 'w-full' : '',
        disabled ? 'cursor-default opacity-50' : '',
        variant === 'primary' ? 'tv-primary border-accent bg-accent text-bg' : QUESTION_BUTTON_LOOK[variant],
        className ?? '',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

/** The control that opens the privacy policy, on a screen shown before
 *  sign-in. The policy lies over the screen; BACK returns to it as it was. */
export function PrivacyButton(): JSX.Element {
  return (
    <FocusButton focusKey={PRIVACY_FROM_SIGN_IN} onEnter={() => navigate('/privacy')}>
      {PRIVACY_CONTROL}
    </FocusButton>
  );
}

/** A simple spinning ring; matches the loading affordance used elsewhere. */
export function OnboardingSpinner(): JSX.Element {
  return (
    <div
      className="h-12 w-12 animate-spin rounded-full border-4 border-border-2 border-t-accent"
      role="status"
      aria-label="Loading"
    />
  );
}
