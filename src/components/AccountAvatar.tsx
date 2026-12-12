// An account's avatar: a square with its initials in the mono face, dark on
// the account's own colour, as in chino's other apps (@/lib/accountAvatar).
// The top bar and who's watching draw it.

import { avatarColour, avatarInitials, avatarSeed } from '@/lib/accountAvatar';

interface AccountAvatarProps {
  name: string;
  email?: string;
  /** The square's side, in rem. */
  size: number;
}

/** The design system's least for a label on a TV, 14 of the TV's px: 28 on
 *  the 1920 the app draws, in rem of the root's 22 (index.css). */
const LEAST_LETTERS = 28 / 22;

export function AccountAvatar({ name, email, size }: AccountAvatarProps): JSX.Element {
  return (
    <div
      // The account's name is beside it, or on the control it is in: a screen
      // reader hears that, never the letters.
      aria-hidden
      data-avatar
      className="flex shrink-0 select-none items-center justify-center font-mono font-semibold leading-none text-bg"
      style={{
        width: `${size}rem`,
        height: `${size}rem`,
        fontSize: `${Math.max(LEAST_LETTERS, size * 0.4)}rem`,
        backgroundColor: avatarColour(avatarSeed(name, email ?? '')),
      }}
    >
      {avatarInitials(name)}
    </div>
  );
}

export default AccountAvatar;
