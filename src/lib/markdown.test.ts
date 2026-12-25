// node --test (type stripping, Node >= 22.18): the reader of the privacy
// page's Markdown, and the copy of the page the app carries. Excluded from
// the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { blocks, inlines, plainText } from './markdown.ts';

const text = (s: string) => ({ kind: 'text', text: s });
const bold = (s: string) => ({ kind: 'bold', text: s });
const address = (s: string) => ({ kind: 'address', text: s });

test('a heading keeps its level and its words', () => {
  assert.deepEqual(blocks('# One\n\n## Two\n\n###### Six'), [
    { kind: 'heading', level: 1, inlines: [text('One')] },
    { kind: 'heading', level: 2, inlines: [text('Two')] },
    { kind: 'heading', level: 6, inlines: [text('Six')] },
  ]);
});

test('lines up to a blank line are one paragraph', () => {
  assert.deepEqual(blocks('First line\nsecond line.\n\nNext one.'), [
    { kind: 'paragraph', inlines: [text('First line second line.')] },
    { kind: 'paragraph', inlines: [text('Next one.')] },
  ]);
});

test('bullets, with - or *, are one list; a paragraph after it is its own block', () => {
  assert.deepEqual(blocks('- one\n- two\n* three\nafter'), [
    { kind: 'list', items: [[text('one')], [text('two')], [text('three')]] },
    { kind: 'paragraph', inlines: [text('after')] },
  ]);
});

test('a paragraph before a list ends where the list begins', () => {
  assert.deepEqual(blocks('Before\n- one'), [
    { kind: 'paragraph', inlines: [text('Before')] },
    { kind: 'list', items: [[text('one')]] },
  ]);
});

test('bold marks a stretch of a line, in a paragraph, a bullet and a heading', () => {
  assert.deepEqual(inlines('a **b c** d'), [text('a '), bold('b c'), text(' d')]);
  assert.deepEqual(blocks('- **Lead.** Rest'), [{ kind: 'list', items: [[bold('Lead.'), text(' Rest')]] }]);
  assert.deepEqual(blocks('## A **B**'), [{ kind: 'heading', level: 2, inlines: [text('A '), bold('B')] }]);
});

test('an address is its own piece, without the full stop that ends the sentence', () => {
  assert.deepEqual(inlines('see https://example.org/a/b. Then'), [text('see '), address('https://example.org/a/b'), text('. Then')]);
  assert.deepEqual(inlines('(http://example.org/x)'), [text('('), address('http://example.org/x'), text(')')]);
});

test('a table has its head and its rows, each cell read for bold and addresses', () => {
  const t = '| To | What |\n|---|---|\n| A | **b** |\n| C | https://example.org |\n\nAfter';
  assert.deepEqual(blocks(t), [
    {
      kind: 'table',
      head: [[text('To')], [text('What')]],
      rows: [
        [[text('A')], [bold('b')]],
        [[text('C')], [address('https://example.org')]],
      ],
    },
    { kind: 'paragraph', inlines: [text('After')] },
  ]);
});

test('what the reader does not know is shown as written, not dropped', () => {
  const lines = ['1. numbered', '> quoted', '```', 'code', '```', '![picture](a.png)', '[link](https://x.example)', '*one star*', '**open bold', '####### seven', '| a | b |'];
  const shown = blocks(lines.join('\n\n')).map((b) => (b.kind === 'paragraph' ? plainText(b.inlines) : `(${b.kind})`));
  assert.deepEqual(shown, lines);
});

test('an unfinished bold mark and a link in brackets keep every character', () => {
  assert.equal(plainText(inlines('**open bold')), '**open bold');
  assert.equal(plainText(inlines('[link](https://x.example)')), '[link](https://x.example)');
  assert.equal(plainText(inlines('*one star*')), '*one star*');
});

test('a table head with no separator under it is plain lines', () => {
  const b = blocks('| a | b |\n| c | d |');
  assert.equal(b.length, 1);
  assert.equal(b[0].kind, 'paragraph');
  assert.equal(plainText((b[0] as { inlines: never[] }).inlines), '| a | b | | c | d |');
});

test('windows line endings read as the same text', () => {
  assert.deepEqual(blocks('# A\r\n\r\n- b\r\n- c\r\n'), blocks('# A\n\n- b\n- c\n'));
});

test('nothing is lost between the page and what is drawn: every word of the copy is in a block', () => {
  const page = readFileSync(join(import.meta.dirname, '..', 'content', 'privacy.md'), 'utf8');
  const words = (s: string) => s.replace(/[#|*-]+/g, ' ').split(/\s+/).filter((w) => w !== '');
  const drawn: string[] = [];
  for (const b of blocks(page)) {
    if (b.kind === 'heading' || b.kind === 'paragraph') drawn.push(plainText(b.inlines));
    if (b.kind === 'list') for (const item of b.items) drawn.push(plainText(item));
    if (b.kind === 'table') for (const row of [b.head, ...b.rows]) for (const cell of row) drawn.push(plainText(cell));
  }
  assert.deepEqual(words(drawn.join(' ')), words(page).filter((w) => !/^:?-+:?$/.test(w)));
});

test('the copy of the page: its first heading and its date are pinned, so that a new copy is a chosen change', () => {
  const page = readFileSync(join(import.meta.dirname, '..', 'content', 'privacy.md'), 'utf8');
  const all = blocks(page);
  const first = all[0];
  assert.equal(first.kind, 'heading');
  assert.equal(first.kind === 'heading' && first.level, 1);
  assert.equal(first.kind === 'heading' && plainText(first.inlines), 'Privacy policy for the chino apps');
  assert.match(page, /Last changed: 25 December 2026\./);
  // The copy's last section is the contact.
  const last = all.filter((b) => b.kind === 'heading').pop();
  assert.equal(last?.kind === 'heading' && plainText(last.inlines), 'Contact');
  // The one table is read as a table, of three columns.
  const tables = all.filter((b) => b.kind === 'table');
  assert.equal(tables.length, 1);
  assert.equal(tables[0].kind === 'table' && tables[0].head.length, 3);
});

// Change this constant together with the copy, on purpose: any other change
// of the copy fails here.
const COPY_SHA256 = 'd5d1ef27df134e553e098a93295c9df62f1a48c59838185020fac2c17a01bdcc';

test('T.C5: the copy of the page names no font service: the apps carry their typefaces', () => {
  const page = readFileSync(join(import.meta.dirname, '..', 'content', 'privacy.md'), 'utf8');
  assert.doesNotMatch(page, /google fonts|font service/i);
});

test('the copy of the page is pinned whole: a digest of its bytes', () => {
  const bytes = readFileSync(join(import.meta.dirname, '..', 'content', 'privacy.md'));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), COPY_SHA256);
});
