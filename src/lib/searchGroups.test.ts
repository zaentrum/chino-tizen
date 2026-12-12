// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contributionListOf, findContribution, type Contribution } from './contributions.ts';
import { contentPath, type Timers } from './contributionContent.ts';
import {
  GROUP_AFTER_KEY_MS,
  counted,
  groupKey,
  groupSaid,
  groupWords,
  libraryDoneFor,
  saidFor,
  searchGroupsOf,
  wordsPause,
  type GroupCounts,
} from './searchGroups.ts';

// An addon's group in search (docs/chino, addons in the apps, 19.5.1 and
// 19.13, change 19.C17), against the list portal-api answered with the sample
// addon installed (tests/fixtures/recorded/).

function recorded(name: string): { request: { path: string }; body: unknown } {
  return JSON.parse(readFileSync(new URL(`../../tests/fixtures/recorded/${name}.json`, import.meta.url), 'utf8'));
}

const LIST = contributionListOf(recorded('list').body)!;
const FIND = findContribution(LIST.contributions, 'sample', 'find')!;

function contribution(addon: string, key: string, slot: Contribution['slot'], title: string): Contribution {
  return { addon, addonTitle: addon, key, slot, template: slot === 'search.group' ? 'cards' : 'facts', title, icon: 'puzzle' };
}

/** Timers a test moves by hand. */
function clock() {
  let now = 0;
  let next = 1;
  const pending = new Map<number, { at: number; run: () => void }>();
  const timers: Timers = {
    setTimeout(run, ms) {
      const id = next++;
      pending.set(id, { at: now + ms, run });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id as number);
    },
  };
  return {
    timers,
    tick(ms: number) {
      now += ms;
      for (const [id, t] of [...pending].sort((a, b) => a[1].at - b[1].at)) {
        if (t.at > now) continue;
        pending.delete(id);
        t.run();
      }
    },
    get pending() {
      return pending.size;
    },
  };
}

test('19.C17: a group for each contribution to search.group, two at the most, in the order of the list', () => {
  assert.deepEqual(searchGroupsOf(LIST.contributions).map((c) => c.key), ['find']);
  assert.deepEqual(searchGroupsOf([]), []);
  const three = [
    contribution('one', 'a', 'search.group', 'first'),
    contribution('one', 'b', 'title.section', 'a section'),
    contribution('two', 'c', 'search.group', 'second'),
    contribution('three', 'd', 'search.group', 'third'),
  ];
  assert.deepEqual(searchGroupsOf(three).map((c) => c.title), ['first', 'second']);
});

test("19.C17: a group is asked with the words of the library's search, from the second character on, 200 at the most", () => {
  assert.equal(groupWords(''), null);
  assert.equal(groupWords('e'), null);
  assert.equal(groupWords('  e  '), null, 'the spaces around the words are no characters of them');
  assert.equal(groupWords('ee'), 'ee');
  assert.equal(groupWords(' tears of '), 'tears of', 'the words as typed');
  // Characters, not UTF-16 units: one sign is one character.
  const sign = String.fromCodePoint(0x1f3ac);
  assert.equal(groupWords(sign), null);
  assert.equal(groupWords(sign + sign), sign + sign);
  assert.equal(groupWords('a'.repeat(150) + sign.repeat(100)), 'a'.repeat(150) + sign.repeat(50));
  // At portal-api's route for the group, as `words`, and nothing else.
  assert.equal(contentPath(FIND, { words: groupWords(' el ')! }), recorded('find-el').request.path);
});

test('19.C17: asked a quarter of a second after the last key; new words drop the groups of the words before at once', () => {
  assert.equal(GROUP_AFTER_KEY_MS, 250);
  const t = clock();
  const handed: (string | null)[] = [];
  const pause = wordsPause((w) => handed.push(w), t.timers);

  pause.typed('e');
  t.tick(1000);
  assert.deepEqual(handed, [], 'one character asks nothing');

  pause.typed('el');
  t.tick(249);
  assert.deepEqual(handed, []);
  t.tick(1);
  assert.deepEqual(handed, ['el']);

  // Typing on: the groups of "el" go at once, and the words are handed over
  // a quarter of a second after the last key only.
  pause.typed('ele');
  assert.deepEqual(handed, ['el', null]);
  t.tick(200);
  pause.typed('elep');
  t.tick(249);
  assert.deepEqual(handed, ['el', null]);
  t.tick(1);
  assert.deepEqual(handed, ['el', null, 'elep']);

  // The same words again keep what shows.
  pause.typed('elep ');
  t.tick(1000);
  assert.deepEqual(handed, ['el', null, 'elep']);

  // Back to one character: the groups go, nothing is asked.
  pause.typed('e');
  t.tick(1000);
  assert.deepEqual(handed, ['el', null, 'elep', null]);

  // Search left: nothing is handed over after it.
  pause.typed('si');
  pause.stop();
  t.tick(1000);
  assert.deepEqual(handed, ['el', null, 'elep', null]);
  assert.equal(t.pending, 0);
});

test("19.C17: a screen reader hears each group that shows, its heading and how many it holds, once the library's search is done", () => {
  const requests = { ...contribution('requests', 'find', 'search.group', 'not in the library') };
  const other = { ...contribution('other', 'find', 'search.group', 'elsewhere') };
  // 19.13's words.
  assert.equal(groupSaid(requests, 1), 'requests · not in the library, 1 result');
  assert.equal(groupSaid(requests, 3), 'requests · not in the library, 3 results');

  let counts: GroupCounts = {};
  counts = counted(counts, groupKey(requests, 'el'), 1);
  counts = counted(counts, groupKey(other, 'el'), 2);
  const both = [requests, other];
  assert.equal(saidFor(both, 'el', counts, false), '', "not while the library's search is under way");
  assert.equal(saidFor(both, 'el', counts, true), 'requests · not in the library, 1 result. other · elsewhere, 2 results');
  assert.equal(saidFor(both, 'ele', counts, true), '', 'a count given for other words is never said for these');
  assert.equal(saidFor(both, null, counts, true), '');

  // One left out says nothing, and its count goes with it.
  assert.equal(counted(counts, groupKey(other, 'el'), 2), counts, 'the same count keeps the counts as they are');
  counts = counted(counts, groupKey(requests, 'el'), 0);
  assert.deepEqual(Object.keys(counts), [groupKey(other, 'el')]);
  assert.equal(counted(counts, groupKey(requests, 'el'), 0), counts);
  assert.equal(saidFor(both, 'el', counts, true), 'other · elsewhere, 2 results');
});

test('19.C17: the groups are said once for their words: not again as the library searches again for the same ones', () => {
  assert.equal(libraryDoneFor(null, 'el', false), null, 'while the library searches, nothing yet');
  assert.equal(libraryDoneFor(null, 'el', true), 'el');
  assert.equal(libraryDoneFor('el', 'el', false), 'el', 'searching again for the same words keeps what is said');
  assert.equal(libraryDoneFor('el', 'ele', false), null, 'new words: nothing until the library is done for them');
  assert.equal(libraryDoneFor('el', null, true), null);
});
