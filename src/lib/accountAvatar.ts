// An account's avatar (docs/chino, getting started, 3.5.4): a square with the
// account's initials, dark on the account's own colour. The same rule in
// chino's four apps, so an account looks the same on every device (3.C12).

/** The avatars' twelve colours, the theme's accent and green among them
 *  (tailwind.config.ts). Their order is part of the rule: every app has the
 *  same. */
export const AVATAR_COLOURS = [
  '#58A6FF', // brand blue, the accent
  '#FFB454', // amber
  '#2EA043', // emerald, the green
  '#9E86FF', // violet
  '#FF6B6B', // coral
  '#14B8A6', // teal
  '#E879F9', // fuchsia
  '#EAB308', // mustard
  '#38BDF8', // sky
  '#F472B6', // pink
  '#4ADE80', // lime
  '#FB923C', // orange
];

/** The account's initials: the first letters of the first two words of its
 *  name, lowercase whatever the TV's language - "Alex Urban" is "au", "Anna"
 *  is "a"; "?" without a name. Array.from: a letter of two UTF-16 units
 *  stays whole. */
export function avatarInitials(name: string): string {
  return (
    name
      .split(/[\s._-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => Array.from(word)[0].toLowerCase())
      .join('') || '?'
  );
}

/** What the account's colour is picked by: its email address, however a
 *  sign-in writes it, or its name when it has none. */
export function avatarSeed(name: string, email: string): string {
  return email.trim().toLowerCase() || name.trim();
}

/** The colour of a seed (avatarSeed): a hash over its UTF-16 units in 32
 *  signed bits, as the phone and Android TV count, picks one of the twelve. */
export function avatarColour(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = (Math.imul(hash, 31) + seed.charCodeAt(i)) | 0;
  const n = AVATAR_COLOURS.length;
  return AVATAR_COLOURS[((hash % n) + n) % n];
}
