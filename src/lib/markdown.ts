// A small reader for the part of Markdown the privacy page uses: headings,
// paragraphs, bullet lists, bold, one kind of table, and plain addresses.
// Anything else is kept as plain text, as it was written: a line or a mark
// this reader does not know is shown, never dropped. It turns a text into
// blocks; what draws them is the screen's (@/screens/PrivacyScreen).

/** A piece of a line: plain text, bold text, or an address. */
export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'bold'; text: string }
  | { kind: 'address'; text: string };

/** A part of the page. */
export type Block =
  | { kind: 'heading'; level: number; inlines: Inline[] }
  | { kind: 'paragraph'; inlines: Inline[] }
  | { kind: 'list'; items: Inline[][] }
  | { kind: 'table'; head: Inline[][]; rows: Inline[][][] };

// Bold between two pairs of asterisks, or an address up to the last
// character that can end one (a full stop after it is the sentence's).
const INLINE = /\*\*([^*\n]+?)\*\*|(https?:\/\/[^\s<>]*[^\s<>.,;:!?)])/g;

/** A line's pieces. */
export function inlines(line: string): Inline[] {
  const out: Inline[] = [];
  let at = 0;
  const plain = (to: number): void => {
    if (to > at) out.push({ kind: 'text', text: line.slice(at, to) });
  };
  INLINE.lastIndex = 0;
  for (let m = INLINE.exec(line); m !== null; m = INLINE.exec(line)) {
    plain(m.index);
    if (m[1] !== undefined) out.push({ kind: 'bold', text: m[1] });
    else out.push({ kind: 'address', text: m[2] });
    at = m.index + m[0].length;
  }
  plain(line.length);
  return out;
}

const HEADING = /^(#{1,6})[ \t]+(.+?)[ \t]*$/;
const BULLET = /^[-*][ \t]+(.*)$/;
const SEPARATOR = /^\|?[ \t]*:?-+:?[ \t]*(\|[ \t]*:?-+:?[ \t]*)*\|?$/;

/** The cells of a table line. */
function cells(line: string): string[] {
  let body = line.trim();
  if (body.startsWith('|')) body = body.slice(1);
  if (body.endsWith('|')) body = body.slice(0, -1);
  return body.split('|').map((c) => c.trim());
}

const isRow = (line: string | undefined): line is string => line !== undefined && line.trim().startsWith('|');

/** The blocks of `text`, in its order. */
export function blocks(text: string): Block[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: Block[] = [];
  let paragraph: string[] = [];
  let list: Inline[][] | null = null;

  const flush = (): void => {
    if (paragraph.length > 0) out.push({ kind: 'paragraph', inlines: inlines(paragraph.join(' ')) });
    paragraph = [];
    if (list) out.push({ kind: 'list', items: list });
    list = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      out.push({ kind: 'heading', level: heading[1].length, inlines: inlines(heading[2]) });
      continue;
    }
    if (isRow(line) && isRow(lines[i + 1]) && SEPARATOR.test(lines[i + 1].trim())) {
      flush();
      const head = cells(line).map(inlines);
      const rows: Inline[][][] = [];
      i += 2;
      for (; isRow(lines[i]); i++) rows.push(cells(lines[i]).map(inlines));
      i--;
      out.push({ kind: 'table', head, rows });
      continue;
    }
    const bullet = BULLET.exec(line);
    if (bullet) {
      if (paragraph.length > 0) flush();
      if (!list) list = [];
      list.push(inlines(bullet[1]));
      continue;
    }
    // Any other line: a paragraph's, as written.
    if (list) flush();
    paragraph.push(line.trim());
  }
  flush();
  return out;
}

/** The words of pieces, joined: what a reader of the line would read. */
export function plainText(of: Inline[]): string {
  return of.map((p) => p.text).join('');
}
