// Self-contained focusable primitives for the onboarding screens. The shared
// @/components/Button + @/components/Spinner exist (owned by the shell agent)
// but their exact prop shapes aren't pinned in the build contract, so the
// onboarding flow — which must work before the rest of the shell mounts —
// uses these local copies to stay decoupled. Styling follows the shared design
// tokens; focus is driven by the global @/tv/focus engine via [data-focused].

import type { ReactNode } from 'react';
import { useFocusable } from '@/tv/focus';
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
}: FocusButtonProps): JSX.Element {
  const { ref, focused } = useFocusable({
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
