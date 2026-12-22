// What the engines of older TVs lack, and the build does not fill in, is not
// used in the app without a check. The build's classic script (Chromium 56
// and 63) fills in the language's own additions, but no AbortController; its
// module script, which Chromium 69 and 76 run, fills in nothing
// (vite.config.ts). A simple rule over the text: a name reached by another
// way (a computed member, a Blob under another name) gets past it. A line that
// checks for what it uses is exempt by itself, never its file.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';

const SRC = join(import.meta.dirname, '..', 'src');

/** A global as it is named: bare, or as a member of the window. */
const global = (name) => String.raw`(?<![\w.])(?:(?:window|self|globalThis)\??\.)?${name}`;
/** A method called on something, also with `?.(`. */
const method = (names) => String.raw`\.(?:${names})\s*(?:\?\.)?\s*\(`;

/** Each use, the engine that has it, and the lines that may make it. */
const USES = [
  {
    what: 'AbortController (Chromium 66; aborter in @/lib/requests)',
    // Any mention as a value, an alias too; not `typeof` and not a type.
    use: /(?<!typeof |: |<|\| )\bAbortController\b/,
    exempt: { 'lib/requests.ts': ["const ctrl = typeof AbortController === 'function' ? new AbortController() : null;"] },
  },
  { what: 'AbortSignal.timeout, .any or .abort (Chromium 93 to 116)', use: /AbortSignal\.(timeout|any|abort)\s*\(/ },
  {
    what: 'ResizeObserver (Chromium 64)',
    use: new RegExp(String.raw`new\s+${global('ResizeObserver')}\b`),
    // After its `typeof ResizeObserver` check, in the line above.
    exempt: { 'screens/PersonScreen.tsx': ['const observer = new ResizeObserver(measure);'] },
  },
  {
    what: 'scrollIntoView (its options: Chromium 61; scrollShowing in @/lib/scrollIntoView)',
    use: new RegExp(method('scrollIntoView')),
    exempt: { 'lib/scrollIntoView.ts': ['probe.scrollIntoView({', "if (options) el.scrollIntoView({ block, inline: 'nearest' });"] },
  },
  // A function of the app's own called scrollTo is not a member; the window's
  // with two numbers is old.
  { what: 'scrollTo or scrollBy of an element, or with options (Chromium 61)', use: new RegExp(String.raw`(?<!\bwindow)${method('scrollTo|scrollBy')}|window${method('scrollTo|scrollBy')}\s*\{`) },
  { what: 'focus({ preventScroll }) (Chromium 64)', use: /\bpreventScroll\b/ },
  { what: 'queueMicrotask (Chromium 71)', use: new RegExp(String.raw`${global('queueMicrotask')}\s*(?:\?\.)?\s*\(`) },
  { what: 'globalThis (Chromium 71)', use: /(?<!typeof )\bglobalThis\b/ },
  { what: 'Object.fromEntries (Chromium 73)', use: /Object\.fromEntries\s*\(/ },
  { what: '.matchAll (Chromium 73)', use: new RegExp(method('matchAll')) },
  // A Response's arrayBuffer() is old: told apart by the name only.
  { what: 'Blob.arrayBuffer (Chromium 76)', use: /(?:[bB]lob|[fF]ile)\w*(?:\(\))?\)*\??\.arrayBuffer\s*\(/ },
  { what: 'Promise.allSettled or .any (Chromium 76, 85)', use: /Promise\.(allSettled|any)\s*\(/ },
  { what: '.replaceAll (Chromium 85)', use: new RegExp(method('replaceAll')) },
  { what: '.replaceChildren (Chromium 86)', use: new RegExp(method('replaceChildren')) },
  { what: '.at (Chromium 92)', use: new RegExp(method('at')) },
  { what: 'crypto.randomUUID (Chromium 92)', use: new RegExp(method('randomUUID')) },
  { what: 'Object.hasOwn (Chromium 93)', use: /Object\.hasOwn\s*\(/ },
  { what: 'structuredClone (Chromium 98)', use: new RegExp(String.raw`${global('structuredClone')}\s*(?:\?\.)?\s*\(`) },
];

/** The app's sources, its tests left out. */
function sources(dir = SRC) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** A file's lines, trimmed, without those that are only a comment. */
const code = (text) => text.split('\n').map((line) => (/^\s*(\/\/|\/\*|\*|\{\/\*)/.test(line) ? '' : line.trim()));

/** Each line of `text` with one of the USES that the line may not make. */
function unchecked(file, text) {
  return code(text).flatMap((line, i) =>
    USES.filter((u) => u.use.test(line) && !u.exempt?.[file]?.includes(line)).map((u) => `src/${file}:${i + 1}: ${u.what}`),
  );
}

test('each way an older TV engine would be called on is named with its file and line', () => {
  for (const line of [
    'const ctrl = new AbortController();',
    'const Make = window.AbortController;',
    'const { AbortController: Make } = window;',
    'el.scrollIntoView?.({ block });',
    'window.queueMicrotask(run);',
    'const copy = window.structuredClone(value);',
    'new window.ResizeObserver(measure);',
    'list.scrollTo({ top: 0 });',
    'list?.scrollBy(0, 40);',
    'window.scrollTo({ top: 0 });',
    'el.focus({ preventScroll: true });',
    'el.replaceChildren();',
    'globalThis.foo = 1;',
    'await blob.arrayBuffer();',
    'await (await r.blob()).arrayBuffer();',
  ]) {
    assert.equal(unchecked('screens/X.tsx', `a();\n  ${line}`).length > 0, true, line);
    assert.match(unchecked('screens/X.tsx', `a();\n  ${line}`)[0], /^src\/screens\/X\.tsx:2: /);
  }
});

test('a comment, a check, a type, a function of its own and what is old are not', () => {
  for (const line of [
    '// rather than queueMicrotask( or new AbortController',
    ' * el.scrollIntoView(x)',
    "if (typeof AbortController === 'function') run();",
    'let ctrl: AbortController | null = null;',
    'scrollTo(el);',
    'window.scrollTo(0, 0);',
    "typeof globalThis !== 'undefined'",
    'await response.arrayBuffer();',
    'arrayBuffer: () => bytes().then((b) => b.buffer),',
  ]) {
    assert.deepEqual(unchecked('screens/X.tsx', line), [], line);
  }
});

test('an exempt line is exempt where it stands and nowhere else, and stands there once', () => {
  for (const u of USES) {
    for (const [file, lines] of Object.entries(u.exempt ?? {})) {
      const text = code(readFileSync(join(SRC, file), 'utf8'));
      for (const line of lines) {
        assert.equal(text.filter((l) => l === line).length, 1, `src/${file}: ${line}`);
        assert.equal(unchecked(file, line).length, 0, line);
        assert.equal(unchecked('screens/X.tsx', line).length > 0, true, line);
      }
    }
  }
  assert.equal(unchecked('lib/requests.ts', 'const other = new AbortController();').length, 1);
});

test('the app makes no such use outside a line that checks for it', () => {
  const found = sources().flatMap((path) => unchecked(relative(SRC, path).split('\\').join('/'), readFileSync(path, 'utf8')));
  assert.deepEqual(found, []);
});
