// What the engines of older TVs lack, and the build does not fill in, is not
// called in the app without a check. The build's classic script (Chromium 56
// and 63) fills in the language's own additions, but no AbortController; its
// module script, which Chromium 69 and 76 run, fills in nothing
// (vite.config.ts). A call listed here has one place that checks for it, or
// none at all.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

const SRC = join(import.meta.dirname, '..', 'src');

/** Each call, the engine that has it, and the files that may make it. */
const CALLS = [
  { what: 'new AbortController (aborter in @/lib/requests)', call: /new\s+(?:window\.|self\.|globalThis\.)?AbortController\b/, only: ['lib/requests.ts'] },
  { what: 'AbortSignal.timeout or .any (Chromium 103)', call: /AbortSignal\.(timeout|any|abort)\s*\(/, only: [] },
  // Checked in its file with `typeof ResizeObserver`.
  { what: 'new ResizeObserver (Chromium 64)', call: /new\s+ResizeObserver\b/, only: ['screens/PersonScreen.tsx'] },
  { what: 'scrollIntoView (its options: Chromium 61; scrollShowing in @/lib/scrollIntoView)', call: /\.scrollIntoView\s*\(/, only: ['lib/scrollIntoView.ts'] },
  { what: 'queueMicrotask (Chromium 71)', call: /(?<![\w.])queueMicrotask\s*\(/, only: [] },
  { what: 'Object.fromEntries (Chromium 73)', call: /Object\.fromEntries\s*\(/, only: [] },
  { what: '.matchAll (Chromium 73)', call: /\.matchAll\s*\(/, only: [] },
  { what: 'Promise.allSettled or .any (Chromium 76, 85)', call: /Promise\.(allSettled|any)\s*\(/, only: [] },
  { what: '.replaceAll (Chromium 85)', call: /\.replaceAll\s*\(/, only: [] },
  { what: '.at (Chromium 92)', call: /\.at\s*\(/, only: [] },
  { what: 'Object.hasOwn (Chromium 93)', call: /Object\.hasOwn\s*\(/, only: [] },
  { what: 'structuredClone (Chromium 98)', call: /(?<![\w.])structuredClone\s*\(/, only: [] },
  { what: 'crypto.randomUUID (Chromium 92)', call: /\.randomUUID\s*\(/, only: [] },
];

/** The app's sources, its tests left out. */
function sources(dir = SRC) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** A file's lines without those that are only a comment. */
const code = (text) => text.split('\n').map((line) => (/^\s*(\/\/|\/\*|\*)/.test(line) ? '' : line));

/** Each line of `text` that makes one of the CALLS in a file that may not. */
function unchecked(file, text) {
  return code(text).flatMap((line, i) =>
    CALLS.filter((c) => c.call.test(line) && !c.only.includes(file)).map((c) => `src/${file}:${i + 1}: ${c.what}`),
  );
}

test('a call an older TV engine lacks is named with its file and line, a comment about it is not', () => {
  assert.deepEqual(unchecked('screens/X.tsx', 'a();\n  const ctrl = new AbortController();'), [
    'src/screens/X.tsx:2: new AbortController (aborter in @/lib/requests)',
  ]);
  assert.deepEqual(unchecked('tv/x.tsx', '  // rather than queueMicrotask( or new AbortController\n * el.scrollIntoView(x)'), []);
  assert.deepEqual(unchecked('lib/requests.ts', 'new AbortController()'), []);
});

test('the app makes no such call outside the place that checks for it', () => {
  const found = sources().flatMap((path) => unchecked(relative(SRC, path).replaceAll('\\', '/'), readFileSync(path, 'utf8')));
  assert.deepEqual(found, []);
});
