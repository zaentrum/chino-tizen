// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { avatarColour, avatarInitials, avatarSeed, AVATAR_COLOURS } from './accountAvatar.ts';

const row = (name: string, email: string, initials: string, colour: string) => ({ name, email, initials, colour });

// The same table, line for line, is in the tests of chino's four apps,
// worked out apart from their code: a name, an email address, the initials,
// the colour. All twelve colours are in it.
const shared = [
  row("Demo User", "", "du", "58A6FF"), // a name alone, as it is written
  row("Demo", "viewer@example.com", "d", "EAB308"), // the email before the name
  row("Someone", "someone@example.org", "s", "4ADE80"),
  row("", "", "?", "58A6FF"), // neither
  row("Alex Urban", "alex.urban@example.com", "au", "9E86FF"),
  row("Alex Urban", "  Alex.Urban@Example.COM ", "au", "9E86FF"), // the same account, its email in another case
  row("Anna", "", "a", "FF6B6B"), // one word
  row("  Anna ", "   ", "a", "FF6B6B"), // the same: blanks around the name, a blank email
  row("Anna", "anna@example.com", "a", "14B8A6"),
  row("Ada Maria Lind", "ada@example.org", "am", "E879F9"), // three words
  row("demo.user", "demo.user@example.com", "du", "FB923C"), // a user name with a dot
  row("first_last-name", "", "fl", "EAB308"), // an underscore, a hyphen
  row("Mia\u00A0Lou", "", "ml", "9E86FF"), // a no-break space is a space
  row("Iris Ivy", "iris@example.com", "ii", "38BDF8"), // i, in a Turkish locale too
  row("\u00C9lodie \u00C5ngstr\u00F6m", "elodie@example.com", "\u00E9\u00E5", "F472B6"), // letters with an accent
  row("\uD83E\uDD8A Fox", "fox@example.org", "\uD83E\uDD8Af", "FB923C"), // a first character of two UTF-16 units
  row("\uD801\uDC14\uD801\uDC2F\uD801\uDC45", "", "\uD801\uDC3C", "FFB454"), // a capital of two UTF-16 units
  row("Long Address", "a.long.address.for.one.account@example.com", "la", "2EA043"), // far past 32 bits
];

test('3.C12: the initials and the colour are the ones every app gives an account', () => {
  for (const { name, email, initials, colour } of shared) {
    assert.equal(avatarInitials(name), initials, `the initials of '${name}'`);
    assert.equal(avatarColour(avatarSeed(name, email)), `#${colour}`, `the colour of '${name}' '${email}'`);
  }
  assert.deepEqual(new Set(shared.map((s) => `#${s.colour}`)), new Set(AVATAR_COLOURS));
});

// The top bar's is drawn by the screen tests. Who's watching, its question and
// the code's dialog draw the same one at their own sizes: their source says so.
test("3.C12: who's watching, its question and the code's dialog draw the one avatar, with the account's name and email address", () => {
  const sources: [string, number][] = [
    ['../screens/onboarding/AccountPickerScreen.tsx', 2],
    ['../components/EnterCodeDialog.tsx', 1],
  ];
  for (const [path, drawn] of sources) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    const avatars = source.match(/<AccountAvatar name=\{account\.name\} email=\{account\.email\} size=\{\w+\} unit="px" \/>/g);
    assert.equal(avatars?.length, drawn, path);
    assert.doesNotMatch(source, /toUpperCase|hsl\(/);
  }
});
