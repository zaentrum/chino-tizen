// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  PROGRESS_LIMITS,
  READ_AGAIN_MOVING_MS,
  READ_AGAIN_WAITING_MS,
  drawsSomething,
  factSpoken,
  focusOnRead,
  leftText,
  moreFact,
  progressFacts,
  progressLook,
  progressOf,
  readAgainIn,
  readsAgain,
  spokenProgress,
  spokenValue,
  bytesText,
  speedText,
  type Ago,
  thingsOf,
  toldOnRead,
  valueLine,
  type Progress,
  type Timers,
  type WithProgress,
} from './contributionProgress.ts';
import { ContentPlace, agoText, contentOf, followRows, type Content, type ContentRead, type ListItem } from './contributionContent.ts';
import { contributionListOf, findContribution, type Contribution } from './contributions.ts';

// A progress in what an addon adds (docs/chino, addons in the apps, 19.C21:
// 19.6, 19.8, 19.12, 19.13), against what portal-api answered with the
// sample addon of zaentrum/sample-addon#11 installed (tests/fixtures/recorded/,
// kept-progress*.json and title-progress-*.json), on a clock moved by hand.

function recorded(name: string): { body: unknown } {
  return JSON.parse(readFileSync(new URL(`../../tests/fixtures/recorded/${name}.json`, import.meta.url), 'utf8'));
}
const LIST = contributionListOf(recorded('list').body)!;
const contribution = (key: string): Contribution => findContribution(LIST.contributions, 'sample', key)!;
const KEPT = contribution('kept');
const TITLE = contribution('title');

function rows(name: string): ListItem[] {
  const c = contentOf(recorded(name).body, KEPT);
  assert.ok(c && c.template === 'list', name);
  return c.template === 'list' ? c.items : [];
}
function page(name: string): Content {
  const c = contentOf(recorded(name).body, TITLE);
  assert.ok(c && c.template === 'detail', name);
  return c!;
}
const row = (items: ListItem[], title: string) => items.find((i) => i.title === title)!;
const keysOf = (items: readonly WithProgress[]) => followRows(null, items as unknown as ListItem[]).keys.slice();
const things = (c: Content) => thingsOf(c, keysOf);

const EN = 'en';
const base: Progress = { state: 'active', share: null, done: null, total: null, episodes: null, speed: null, left: null, text: '', failed: null, lastReport: '' };
const p = (over: Partial<Progress>): Progress => ({ ...base, ...over });

/** A clock moved by hand: timers run when it passes their time, never by waiting. */
function handClock() {
  let now = 0;
  let next = 1;
  const due = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    setTimeout(run, ms) {
      const id = next++;
      due.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout(id) {
      due.delete(id as number);
    },
  };
  const move = (ms: number) => {
    const until = now + ms;
    for (;;) {
      const first = [...due.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!first) break;
      due.delete(first[0]);
      now = first[1].at;
      first[1].run();
    }
    now = until;
  };
  return { timers, move, pending: () => due.size };
}

// ─── what portal-api gives ───────────────────────────────────────────────────

test("19.C21: every progress the sample plays is read whole from portal-api's answers, on the list's rows and on the page", () => {
  const items = rows('kept-progress');
  const sintel = row(items, 'Sintel').progress!;
  assert.equal(sintel.state, 'active');
  assert.equal(sintel.total, 2_200_000_000);
  assert.equal(sintel.speed, 12_000_000);
  assert.ok(sintel.share !== null && sintel.done !== null && sintel.left !== null);
  assert.deepEqual(row(items, 'Big Buck Bunny').progress && [row(items, 'Big Buck Bunny').progress!.share, row(items, 'Big Buck Bunny').progress!.total], [null, null]);
  assert.deepEqual(row(items, 'Elephants Dream').progress, p({ state: 'waiting', share: 62, done: 992_000_000, total: 1_600_000_000, text: 'waiting for a source' }));
  assert.deepEqual(row(items, 'Tears of Steel').progress, p({ state: 'failed', share: 38, done: 798_000_000, total: 2_100_000_000, text: 'the copy broke off' }));
  assert.deepEqual(row(items, 'Pioneer One').progress, p({ share: 50, episodes: { done: 3, of: 6 } }));
  // Nothing on its way: no progress, and the status says so.
  assert.equal(row(items, 'Spring').progress, null);
  assert.deepEqual(row(items, 'Spring').status, { text: 'kept', state: 'success' });

  const d = page('title-progress-dream');
  assert.ok(d.template === 'detail');
  if (d.template === 'detail') assert.equal(d.detail.progress?.state, 'waiting');
  const ready = page('title-progress-sintel-ready');
  if (ready.template === 'detail') assert.equal(ready.detail.progress, null);
  // A card, a row of cards, a fact: no progress anywhere else.
  assert.equal(things(contentOf(recorded('discover').body, contribution('discover'))!).length, 0);
});

test('19.C21: a value out of its range, of the wrong kind or missing is left out, never guessed', () => {
  assert.equal(progressOf(null), null);
  assert.equal(progressOf({ state: 'active' }), null, 'nothing to draw');
  assert.equal(progressOf({ state: 'active', share: '62' }), null, 'a text is no number');
  for (const share of [-1, 100.5, Infinity, Number.NaN, true]) assert.equal(progressOf({ share, speed: 1 })!.share, null, String(share));
  assert.equal(progressOf({ share: 100 })!.share, 100);
  assert.equal(progressOf({ share: 0 })!.share, 0);
  assert.equal(progressOf({ left: PROGRESS_LIMITS.left + 1, share: 1 })!.left, null);
  assert.equal(progressOf({ left: PROGRESS_LIMITS.left, share: 1 })!.left, PROGRESS_LIMITS.left);
  // Bytes done more than in all leave out the size.
  assert.deepEqual([progressOf({ share: 5, done: 3, total: 2 })!.done, progressOf({ share: 5, done: 3, total: 2 })!.total], [null, null]);
  // Episodes take the size's place where both of theirs are given; past 9,999 or half given, none.
  assert.deepEqual(progressOf({ done: 1, total: 2, episodes: { done: 3, of: 8 } }), p({ episodes: { done: 3, of: 8 } }));
  assert.deepEqual(progressOf({ done: 1, total: 2, episodes: { done: 3 } }), p({ done: 1, total: 2 }));
  assert.equal(progressOf({ share: 1, episodes: { done: 3, of: 10_000 } })!.episodes, null);
  // More episodes done than in all are passed on as given.
  assert.deepEqual(progressOf({ episodes: { done: 9, of: 8 } })!.episodes, { done: 9, of: 8 });
  // A state it doesn't know is active; the text is plain and cut at 40.
  assert.equal(progressOf({ state: 'paused', share: 3 })!.state, 'active');
  assert.equal(Array.from(progressOf({ share: 3, text: 'x'.repeat(60) })!.text).length, 40);
});

// ─── the value line ──────────────────────────────────────────────────────────

test("19.C21: the value line is written by the app in the person's language, its parts in their order, joined by ' · '", () => {
  const moving = p({ share: 62, done: 1_400_000_000, total: 2_200_000_000, speed: 12_000_000, left: 240 });
  assert.equal(valueLine(moving, EN), '62% · 1.4 of 2.2 GB · 12 MB/s · about 4 minutes left');
  // German writes a (no-break) space before the sign and the unit, and a comma for the point.
  assert.equal(valueLine(moving, 'de').replace(new RegExp('[' + String.fromCharCode(0xa0, 0x202f) + ']', 'g'), ' '), '62 % · 1,4 of 2,2 GB · 12 MB/s · about 4 minutes left');
  assert.equal(valueLine(p({ share: 67, episodes: { done: 2, of: 3 }, speed: 9_000_000, left: 120 }), EN), '67% · 2 of 3 episodes · 9 MB/s · about 2 minutes left');
  assert.equal(valueLine(p({ share: 37.5, episodes: { done: 3, of: 8 } }), EN), '38% · 3 of 8 episodes');
  // The bytes done with as many digits as the whole.
  assert.equal(valueLine(p({ done: 992_000_000, total: 1_600_000_000 }), EN), '1.0 of 1.6 GB');
  assert.equal(valueLine(p({ done: 3_400_000_000, total: 15_000_000_000 }), EN), '3 of 15 GB');
  assert.equal(valueLine(p({ done: 0, total: 2_200_000_000 }), EN), '0.0 of 2.2 GB');
  // Its share isn't known: the bytes done alone.
  assert.equal(valueLine(p({ done: 1_400_000_000, speed: 12_000_000 }), EN), '1.4 GB · 12 MB/s');
  // Never 100% before it is done.
  assert.equal(valueLine(p({ share: 99.7 }), EN), '99%');
  assert.equal(valueLine(p({ share: 100 }), EN), '100%');
});

test('19.C21: a speed of 0, and a speed and a time left while nothing moves, are left out', () => {
  const stalled = p({ state: 'waiting', share: 62, done: 1_400_000_000, total: 2_200_000_000, speed: 1, left: 60, text: 'waiting for a source' });
  assert.equal(valueLine(stalled, EN), '62% · 1.4 of 2.2 GB · waiting for a source');
  assert.equal(valueLine({ ...stalled, state: 'failed', text: 'the copy broke off' }, EN), '62% · 1.4 of 2.2 GB · the copy broke off');
  assert.equal(valueLine(p({ share: 10, speed: 0, left: 600 }), EN), '10%');
  assert.equal(valueLine(p({ share: 10, left: 600 }), EN), '10% · about 10 minutes left', 'a time left without a speed');
});

test('19.C21: the time left, as people say it', () => {
  assert.equal(leftText(0, EN), 'less than a minute left');
  assert.equal(leftText(59, EN), 'less than a minute left');
  assert.equal(leftText(60, EN), 'about 1 minute left');
  assert.equal(leftText(240, EN), 'about 4 minutes left');
  assert.equal(leftText(3570, EN), 'about 1 hour left');
  assert.equal(leftText(3 * 3600, EN), 'about 3 hours left');
  assert.equal(leftText(PROGRESS_LIMITS.left, EN), 'about 30 days left');
});

test('19.C21: the bar at its share in its state, else the small loader while on its way, else the value line alone', () => {
  assert.deepEqual(progressLook(p({ share: 62 })), { bar: true, state: 'active', share: 62 });
  assert.deepEqual(progressLook(p({ state: 'waiting', share: 62 })), { bar: true, state: 'waiting', share: 62 });
  assert.deepEqual(progressLook(p({ state: 'failed', share: 38 })), { bar: true, state: 'failed', share: 38 });
  assert.deepEqual(progressLook(p({ done: 5 })), { bar: false, loader: true });
  assert.deepEqual(progressLook(p({ state: 'waiting', done: 5 })), { bar: false, loader: false });
  assert.deepEqual(progressLook(p({ state: 'failed', done: 5 })), { bar: false, loader: false });
});

test('19.C21: a screen reader hears the title, then the value: not the speed nor the time left', () => {
  const moving = p({ share: 62, done: 1_400_000_000, total: 2_200_000_000, speed: 12_000_000, left: 240 });
  assert.equal(spokenProgress('Sintel', moving, EN), 'Sintel, 62%, 1.4 of 2.2 GB');
  assert.equal(spokenProgress('Elephants Dream', p({ state: 'waiting', share: 62, text: 'waiting for a source' }), EN), 'Elephants Dream, 62%, waiting for a source');
});

// ─── reading again ───────────────────────────────────────────────────────────

test('19.C21: the pace: 5 seconds while one moves, 30 while all wait, never once none is on its way or all failed', () => {
  const at = (name: string) => readAgainIn(things(contentOf(recorded(name).body, name.startsWith('kept') ? KEPT : TITLE)!));
  assert.equal(at('kept-progress'), READ_AGAIN_MOVING_MS);
  assert.equal(at('kept-progress-sintel-ready'), READ_AGAIN_MOVING_MS);
  assert.equal(at('kept-progress-waiting'), READ_AGAIN_WAITING_MS, 'only Elephants Dream waits, Tears of Steel failed');
  assert.equal(at('title-progress-sintel'), READ_AGAIN_MOVING_MS);
  assert.equal(at('title-progress-dream'), READ_AGAIN_WAITING_MS);
  assert.equal(at('title-progress-tears'), null, 'failed: read no more for it');
  assert.equal(at('title-progress-sintel-ready'), null);
  assert.equal(at('kept'), null);
  assert.equal(at('title-sintel'), null);
});

test('19.C21: a page reads again at its pace, from the end of each read, never while hidden, at once when seen again', () => {
  const clock = handClock();
  let reads = 0;
  let open: (() => void) | null = null;
  const page = readsAgain(clock.timers, (settled) => {
    reads++;
    open = settled;
  }, true);
  const moving = things(page_('title-progress-sintel'));
  page.shown(moving);
  clock.move(4_999);
  assert.equal(reads, 0);
  clock.move(1);
  assert.equal(reads, 1);
  // The next is timed from the end of the one before, and one goes at a time.
  clock.move(20_000);
  assert.equal(reads, 1);
  open!();
  clock.move(5_000);
  assert.equal(reads, 2);
  open!();
  // Hidden: nothing is read, however long.
  page.seen(false);
  clock.move(600_000);
  assert.equal(reads, 2);
  assert.equal(clock.pending(), 0);
  // Seen again: at once.
  page.seen(true);
  assert.equal(reads, 3);
  open!();
  // All of them wait: every 30 seconds.
  page.shown(things(page_('title-progress-dream')));
  clock.move(29_999);
  assert.equal(reads, 3);
  clock.move(1);
  assert.equal(reads, 4);
  open!();
  // Nothing on its way any more: no more reads, and none when seen again.
  page.shown(things(page_('title-progress-sintel-ready')));
  clock.move(600_000);
  page.seen(false);
  page.seen(true);
  assert.equal(reads, 4);
  assert.equal(clock.pending(), 0);
  // The page went: nothing more.
  page.shown(moving);
  page.stop();
  clock.move(60_000);
  assert.equal(reads, 4);
});

function page_(name: string): Content {
  return page(name);
}

test('19.C21: a page hidden when it opens reads nothing until it is seen', () => {
  const clock = handClock();
  let reads = 0;
  const page = readsAgain(clock.timers, () => reads++, false);
  page.shown(things(page_('title-progress-sintel')));
  clock.move(60_000);
  assert.equal(reads, 0);
  page.seen(true);
  assert.equal(reads, 1);
});

// ─── told, and the focus ─────────────────────────────────────────────────────

test('19.C21: a screen reader is told a changed step and the end of a progress, once - never a number that moved', () => {
  const list = (name: string) => things(contentOf(recorded(name).body, KEPT)!);
  assert.deepEqual(toldOnRead(list('kept-progress'), list('kept-progress-moving'), EN), [], 'numbers moved');
  assert.deepEqual(toldOnRead(list('kept-progress-moving'), list('kept-progress-sintel-ready'), EN), ['Sintel, kept']);
  assert.deepEqual(toldOnRead(list('kept-progress-sintel-ready'), list('kept-progress-sintel-ready'), EN), [], 'once');
  // The end, failed, told with the status.
  const before = [{ key: 'a', title: 'Sintel', status: { text: 'on its way' }, progress: p({ share: 40 }) }];
  const failed = [{ key: 'a', title: 'Sintel', status: { text: 'failed' }, progress: p({ state: 'failed', share: 40, text: 'the source went away' }) }];
  assert.deepEqual(toldOnRead(before, failed, EN), ['Sintel, failed']);
  // Without a status, a failure is told with its value.
  assert.deepEqual(toldOnRead([{ ...before[0], status: null }], [{ ...failed[0], status: null }], EN), ['Sintel, 40%, the source went away']);
  // A row that came or left is told nothing.
  assert.deepEqual(toldOnRead([], failed, EN), []);
});

test('19.C21: a read keeps the focus on its row; where the row left, on the row now in its place', () => {
  assert.deepEqual(focusOnRead(null, 0, ['a', 'b']), { to: 'stay' });
  assert.deepEqual(focusOnRead('b', 1, ['a', 'b', 'c']), { to: 'stay' });
  assert.deepEqual(focusOnRead('b', 1, ['a', 'c']), { to: 'row', index: 1 });
  assert.deepEqual(focusOnRead('c', 2, ['a', 'b']), { to: 'row', index: 1 });
  assert.deepEqual(focusOnRead('a', 0, []), { to: 'heading' });
  // The rows keep their keys from one read to the next, so their focus, menus and place stay.
  const a = things(contentOf(recorded('kept-progress').body, KEPT)!).map((t) => t.key);
  const b = things(contentOf(recorded('kept-progress-waiting').body, KEPT)!).map((t) => t.key);
  assert.deepEqual(new Set(a), new Set(b));
});

// ─── the failed count, the last report and a row's "more" ────────────────────

const NOW = Date.parse('2026-12-15T14:00:00Z');
const ago: Ago = (time) => agoText(time, NOW);

test('19.C21: a progress with neither value reads as it did, and neither makes a progress by itself', () => {
  assert.deepEqual(progressOf({ share: 62, text: 'x' }), {
    state: 'active', share: 62, done: null, total: null, episodes: null, speed: null, left: null, text: 'x', failed: null, lastReport: '',
  });
  assert.equal(progressOf({ failed: 2, lastReport: '2026-12-15T13:38:52Z' }), null);
});

test("19.C21: a row's more: a whole number from 0 on is read, 0 kept; absent or anything else is left out", () => {
  const more = (v: unknown) => {
    const c = contentOf({ addon: 'sample', key: 'kept', template: 'list', items: [{ title: 'Example', more: v }] }, KEPT);
    return c && c.template === 'list' ? c.items[0].more : 'no content';
  };
  assert.equal(more(3), 3);
  assert.equal(more(0), 0);
  assert.equal(more(undefined), null);
  assert.equal(more(null), null);
  assert.equal(more('3'), null);
  assert.equal(more(2.5), null);
  assert.equal(more(-1), null);
});

test("19.C21: the recorded rows: an admin's have more (3, 0, 2, 0); a person's have none", () => {
  const admin = rows('facts-admin-list');
  assert.deepEqual(admin.map((i) => [i.title, i.more]), [
    ['Example Series', 3],
    ['Example Film', 0],
    ['Another Example Series', 2],
    ['Example Short', 0],
  ]);
  assert.equal(row(admin, 'Example Series').note, 'Ada Example, Bo Sample');
  const person = rows('facts-person-list');
  assert.deepEqual(person.map((i) => i.more), [null, null, null, null]);
  assert.deepEqual(person.map((i) => i.note), ['', '', '', '']);
});

test('19.C21: the recorded rows: failed and last report where the answer has them, nowhere else', () => {
  const admin = rows('facts-admin-list');
  assert.equal(row(admin, 'Example Series').progress!.failed, 1);
  assert.equal(row(admin, 'Example Series').progress!.lastReport, '');
  assert.equal(row(admin, 'Example Film').progress!.failed, null);
  assert.equal(row(admin, 'Example Film').progress!.lastReport, '2026-12-15T13:38:52Z');
  assert.equal(row(admin, 'Another Example Series').progress!.failed, 0);
  assert.equal(row(admin, 'Example Short').progress, null);
  for (const name of ['facts-all-title-no-report', 'facts-all-title-some-failed']) {
    const c = contentOf(recorded(name).body, TITLE);
    assert.ok(c && c.template === 'detail', name);
  }
});

// ─── the facts, per term ─────────────────────────────────────────────────────

const LAST = '2026-12-15T13:38:52Z';
const TERMS = ['stalled', 'queued', 'no report', 'some failed', 'retrying', 'not retried'] as const;

for (const term of TERMS) {
  test(`19.C21: the term "${term}": shown as before without the facts; with them, each a fact of its own`, () => {
    const without = progressOf({ share: 37, state: 'waiting', text: term })!;
    assert.equal(valueLine(without, EN), `37% · ${term}`);
    assert.deepEqual(progressFacts(without, EN, ago), []);
    assert.equal(spokenValue(without, EN, ago), `37%, ${term}`);

    const withBoth = progressOf({ share: 37, state: 'waiting', text: term, failed: 1, lastReport: LAST })!;
    // The value line is the same: the facts are not joined into it.
    assert.equal(valueLine(withBoth, EN), `37% · ${term}`);
    assert.deepEqual(progressFacts(withBoth, EN, ago), [
      { label: 'failed', value: '1' },
      { label: 'last report', value: '21m', time: LAST },
    ]);
    assert.equal(spokenValue(withBoth, EN, ago), `37%, ${term}, failed: 1, last report: 21m`);
    assert.equal(spokenProgress('Example', withBoth, EN, ago), `Example, 37%, ${term}, failed: 1, last report: 21m`);
  });
}

test('19.C21: failed 0 shows as 0, a last report alone and a failed count alone each stand by themselves', () => {
  const zero = progressOf({ episodes: { done: 5, of: 12 }, share: 42, state: 'active', failed: 0 })!;
  assert.deepEqual(progressFacts(zero, EN, ago), [{ label: 'failed', value: '0' }]);
  assert.equal(valueLine(zero, EN), '42% · 5 of 12 episodes');
  assert.equal(spokenValue(zero, EN, ago), '42%, 5 of 12 episodes, failed: 0');
  const last = progressOf({ share: 62, state: 'waiting', text: 'no report', lastReport: LAST })!;
  assert.deepEqual(progressFacts(last, EN, ago), [{ label: 'last report', value: '21m', time: LAST }]);
});

test('19.C21: a movie has no failed count and a title that reports has no last report: none is made up', () => {
  const movie = progressOf({ done: 1_364_000_000, total: 2_200_000_000, share: 62, state: 'active' })!;
  assert.deepEqual(progressFacts(movie, EN, ago), []);
});

test('19.C21: the time since is written as the app writes one: minutes, hours, days, then the day', () => {
  const at = (t: string) => progressFacts(progressOf({ share: 1, lastReport: t })!, EN, ago)[0]?.value;
  assert.equal(at('2026-12-15T13:59:40Z'), 'now');
  assert.equal(at('2026-12-15T13:38:52Z'), '21m');
  assert.equal(at('2026-12-15T09:00:00Z'), '5h');
  assert.equal(at('2026-12-13T09:00:00Z'), '2d');
  assert.equal(at('2026-12-01T09:00:00Z'), agoText('2026-12-01T09:00:00Z', NOW));
  // Without a way to say it, the last report is left out.
  assert.deepEqual(progressFacts(progressOf({ share: 1, lastReport: LAST })!, EN), []);
});

test('19.C21: each fact is spoken once: the value line says none of them', () => {
  const p = progressOf({ share: 37, state: 'active', text: 'some failed', failed: 1, lastReport: LAST })!;
  const line = valueLine(p, EN);
  assert.ok(!line.includes('failed 1') && !line.includes('last report') && !line.includes('21m'));
  assert.equal(spokenValue(p, EN, ago).split('failed: 1').length, 2);
  assert.equal(spokenValue(p, EN, ago).split('last report: 21m').length, 2);
});

test('19.C21: the same recorded answers without the values read as they did (E)', () => {
  const kept = rows('kept-progress');
  for (const item of kept) {
    if (!item.progress) continue;
    assert.equal(item.progress.failed, null, item.title);
    assert.equal(item.progress.lastReport, '', item.title);
    assert.equal(item.more, null, item.title);
    assert.deepEqual(progressFacts(item.progress, EN, ago), [], item.title);
  }
});

test('19.C21: a progress that draws nothing says none of its facts: what is not shown is not read out', () => {
  const silent = progressOf({ state: 'waiting', left: 120, failed: 4, lastReport: LAST })!;
  assert.equal(drawsSomething(silent, EN), false);
  assert.equal(spokenValue(silent, EN, ago), '');
  assert.equal(spokenProgress('Example', silent, EN, ago), 'Example');
  // With a text, a share, or on its way, it draws and its facts are spoken.
  assert.equal(spokenValue(progressOf({ state: 'waiting', text: 'queued', failed: 4 })!, EN, ago), 'queued, failed: 4');
  assert.equal(spokenValue(progressOf({ state: 'waiting', share: 5, failed: 4 })!, EN, ago), '5%, failed: 4');
  assert.equal(spokenValue(progressOf({ state: 'active', left: 120, failed: 4 })!, EN, ago), 'failed: 4');
});

test("19.C21: a row's more as a fact: label and value text; 0 kept; absent gives none; spoken as \"more: 3\"", () => {
  assert.deepEqual(moreFact(3, EN), { label: 'more', value: '3' });
  assert.deepEqual(moreFact(0, EN), { label: 'more', value: '0' });
  assert.deepEqual(moreFact(9_999, EN), { label: 'more', value: '9,999' });
  assert.equal(moreFact(null, EN), null);
  assert.deepEqual(moreFact(3, 'not a locale!'), { label: 'more', value: '3' });
  assert.equal(factSpoken(moreFact(3, EN)!), 'more: 3');
  assert.equal(factSpoken({ label: 'failed', value: '1' }), 'failed: 1');
});

test('19.C21: lastReport: a zone is needed and the day must exist', () => {
  const last = (v: unknown) => progressOf({ share: 10, lastReport: v })!.lastReport;
  assert.equal(last('2026-12-15T13:38'), '');
  assert.equal(last('2026-12-15T13:38:52'), '');
  assert.equal(last('2026-02-30T10:00:00Z'), '');
  assert.equal(last('2026-12-01T10:00:00Z'), '2026-12-01T10:00:00Z');
  assert.equal(last('2026-12-01T10:00:00+01:00'), '2026-12-01T10:00:00+01:00');
  assert.equal(last('2026-12-01T10:00:00.250Z'), '2026-12-01T10:00:00.250Z');
});

// ─── the limit of a count ────────────────────────────────────────────────────

test('19.C21: failed: 9,999 is kept, 10,000 is left out', () => {
  const failed = (v: unknown) => progressOf({ share: 10, failed: v })!.failed;
  assert.equal(failed(9_999), 9_999);
  assert.equal(failed(10_000), null);
});

test("19.C21: a row's more: 9,999 is kept, 10,000 is left out", () => {
  const more = (v: unknown) => {
    const c = contentOf({ addon: 'sample', key: 'kept', template: 'list', items: [{ title: 'Example', more: v }] }, KEPT);
    return c && c.template === 'list' ? c.items[0].more : 'no content';
  };
  assert.equal(more(9_999), 9_999);
  assert.equal(more(10_000), null);
});

// ─── the engines of older TVs ────────────────────────────────────────────────

test('19.C21: sizes and speeds are written without the unit style of Intl, which engines before Chromium 77 refuse', () => {
  const Real = Intl.NumberFormat;
  // As Chromium 56 to 76 answer a unit style: a RangeError.
  Intl.NumberFormat = function (locale?: string, options?: Intl.NumberFormatOptions) {
    if (options && options.style === 'unit') throw new RangeError('Value unit out of range for Intl.NumberFormat options property style');
    return new Real(locale, options);
  } as typeof Intl.NumberFormat;
  try {
    assert.equal(valueLine(p({ share: 62, done: 1_400_000_000, total: 2_200_000_000, speed: 12_000_000 }), EN), '62% · 1.4 of 2.2 GB · 12 MB/s');
    assert.deepEqual([bytesText(512, EN), bytesText(512_000, EN), bytesText(3_000_000_000_000, EN), speedText(5, EN)], ['512 B', '512 kB', '3 TB', '5 B/s']);
  } finally {
    Intl.NumberFormat = Real;
  }
});

// ─── a page's place reads again ──────────────────────────────────────────────

const answered = (name: string): ContentRead => ({ phase: 'answered', content: contentOf(recorded(name).body, KEPT)! });
const tick = () => new Promise((done) => setImmediate(done));

function pagePlace(place: 'page' | 'group' = 'page') {
  const clock = handClock();
  const reads: ((read: ContentRead) => void)[] = [];
  const at = new ContentPlace({
    place,
    addonTitle: 'Sample addon',
    timers: clock.timers,
    account: () => 'viewer',
    locale: EN,
    read: () => new Promise<ContentRead>((resolve) => reads.push(resolve)),
  });
  const answer = async (name: string) => {
    reads[reads.length - 1](answered(name));
    await tick();
  };
  return { at, clock, reads, answer };
}

test('19.C21: a page reads again 5 seconds after each read while something is on its way, 30 once all wait, and no more once none is', async () => {
  const { at, clock, reads, answer } = pagePlace();
  at.open();
  await answer('kept-progress');
  clock.move(4_999);
  assert.equal(reads.length, 1);
  clock.move(1);
  assert.equal(reads.length, 2);
  await answer('kept-progress-waiting');
  clock.move(29_999);
  assert.equal(reads.length, 2);
  clock.move(1);
  assert.equal(reads.length, 3);
  await answer('kept');
  clock.move(600_000);
  assert.equal(reads.length, 3);
});

test('19.C21: a page reads nothing while the app is hidden and at once when it is seen again; closed, nothing more', async () => {
  const { at, clock, reads, answer } = pagePlace();
  at.open();
  await answer('kept-progress');
  at.seen(false);
  clock.move(600_000);
  assert.equal(reads.length, 1);
  at.seen(true);
  assert.equal(reads.length, 2);
  await answer('kept-progress-moving');
  at.close();
  clock.move(600_000);
  assert.equal(reads.length, 2);
});

test("19.C21: an action's read again takes the place of the page's own, which goes on after it", async () => {
  const { at, clock, reads, answer } = pagePlace();
  at.open();
  await answer('kept-progress');
  clock.move(5_000);
  at.readAgain();
  assert.equal(reads.length, 3);
  // The pace's own read comes too late: what it says shows nowhere.
  const before = at.shown();
  reads[1](answered('kept'));
  await tick();
  assert.equal(at.shown(), before);
  clock.move(60_000);
  assert.equal(reads.length, 3, 'none goes while the action\'s read is under way');
  await answer('kept-progress-moving');
  clock.move(5_000);
  assert.equal(reads.length, 4);
});

test('19.C21: what a read changed is told once, a group or a section reads nothing again', async () => {
  const { at, clock, reads, answer } = pagePlace();
  at.open();
  await answer('kept-progress-moving');
  assert.equal(at.told().text, '');
  clock.move(5_000);
  await answer('kept-progress-sintel-ready');
  assert.deepEqual(at.told(), { text: 'Sintel, kept', at: 1 });
  clock.move(5_000);
  await answer('kept-progress-sintel-ready');
  assert.deepEqual(at.told(), { text: 'Sintel, kept', at: 1 });
  assert.equal(reads.length, 3);

  const group = pagePlace('group');
  group.at.open();
  await group.answer('kept-progress');
  group.clock.move(600_000);
  assert.equal(group.reads.length, 1);
});

// ─── a row, followed from read to read ───────────────────────────────────────

const followed = (title: string, open: unknown, ...values: Record<string, string | number>[]) => ({ title, open, actions: values.map((v) => ({ with: v })) });
const PAGE = { item: 'one-page' };

test('19.C21: two rows opening one page are told apart by the values of their actions, whichever leaves', () => {
  const one = followRows(null, [followed('A', PAGE, { id: 'ep-1' }), followed('A', PAGE, { id: 'ep-2' })]);
  assert.deepEqual(followRows(one, [followed('A', PAGE, { id: 'ep-2' })]).keys, [one.keys[1]]);
  assert.deepEqual(followRows(one, [followed('B', PAGE, { id: 'ep-1' })]).keys, [one.keys[0]]);
});

test('19.C21: a row whose actions change stays the same row, one that opens nothing too', () => {
  const a = followRows(null, [followed('A', null, { id: 1 }), followed('B', null)]);
  const next = followRows(a, [followed('B', null), followed('A', null, { id: 2 })]);
  assert.deepEqual(next.keys, [a.keys[1], a.keys[0]]);
  assert.deepEqual(next.closes, [0, 0]);
});

test('19.C21: rows known by the same are told apart by their titles; one of them leaving closes the menus of the others', () => {
  const a = followRows(null, [followed('A', PAGE), followed('B', PAGE)]);
  const gone = followRows(a, [followed('B', PAGE)]);
  assert.deepEqual(gone.keys, [a.keys[1]]);
  assert.deepEqual(gone.closes, [1]);
  // Alike in title too: which one is left can't be told, so it is a new row.
  const same = followRows(null, [followed('A', PAGE), followed('A', PAGE)]);
  assert.equal(new Set(same.keys).size, 2);
  assert.deepEqual(followRows(same, same.items).keys, same.keys);
  assert.ok(!same.keys.includes(followRows(same, [followed('A', PAGE)]).keys[0]));
});

// ─── small and round values ──────────────────────────────────────────────────

test('19.C21: below a kilobyte, bytes are written with their symbol, as the units above them are', () => {
  assert.equal(valueLine(p({ done: 0, total: 0 }), EN), '0 of 0 B');
  assert.equal(valueLine(p({ done: 256, total: 512 }), EN), '256 of 512 B');
  assert.equal(valueLine(p({ done: 1, speed: 1 }), EN), '1 B · 1 B/s');
});

test('19.C21: a number that rounds to a thousand is written in the next unit, and the part keeps its digit', () => {
  assert.equal(valueLine(p({ done: 500_000_000, total: 999_999_999 }), EN), '0.5 of 1.0 GB');
  assert.equal(valueLine(p({ done: 999_600_000 }), EN), '1 GB');
  assert.equal(valueLine(p({ done: 999_400_000 }), EN), '999 MB');
  assert.equal(valueLine(p({ done: 1, speed: 999_999 }), EN), '1 B · 1 MB/s');
  assert.equal(valueLine(p({ done: 999.6 }), EN), '1 kB');
  assert.equal(valueLine(p({ done: 1_400_000_000, total: 2_000_000_000 }), EN), '1.4 of 2.0 GB');
  assert.equal(valueLine(p({ done: 1_000_000_000, total: 2_000_000_000 }), EN), '1 of 2 GB');
});

test('19.C21: episodes of none are none, so the size shows where the answer has one', () => {
  assert.equal(progressOf({ episodes: { done: 0, of: 0 } }), null);
  assert.deepEqual(progressOf({ done: 1, total: 2, episodes: { done: 0, of: 0 } }), p({ done: 1, total: 2 }));
  assert.deepEqual(progressOf({ episodes: { done: 0, of: 1 } })!.episodes, { done: 0, of: 1 });
});
