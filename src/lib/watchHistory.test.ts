// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dateOfViewing,
  dayOfViewing,
  episodeCode,
  monthHeading,
  monthNow,
  monthsOf,
  openingMonth,
  yearHeading,
  yearsOf,
} from './watchHistory.ts';

// The watch history's years, months and rows (change 16.C29).

const MONTHS = [
  { month: '2026-12', count: 3 },
  { month: '2026-11', count: 9 },
  { month: '2025-02', count: 1 },
];

test('16.C29: the months as years, newest first, each year with its total', () => {
  const years = yearsOf(MONTHS);
  assert.deepEqual(years.map(yearHeading), ['2026 (12)', '2025 (1)']);
  assert.deepEqual(years[0].months.map((m) => monthHeading(m.month)), ['December 2026', 'November 2026']);
});

test('16.C29: the page opens on the current month, else the newest; an empty history on none', () => {
  assert.equal(openingMonth(MONTHS, '2026-11'), '2026-11');
  assert.equal(openingMonth(MONTHS, '2027-01'), '2026-12');
  assert.equal(openingMonth([], '2026-12'), null);
  assert.equal(monthNow(new Date(2026, 0, 31)), '2026-01');
});

test('16.C29: a viewing\'s day is the day of the zone the server wrote it in', () => {
  assert.equal(dayOfViewing('2026-11-02T00:30:00+01:00'), '2');
  assert.equal(dayOfViewing(''), '');
  assert.equal(dayOfViewing(undefined), '');
  assert.equal(dateOfViewing('2026-11-05T21:00:00+01:00'), '5 Nov 2026');
  assert.equal(dateOfViewing('never'), '');
});

test('16.C29: an episode\'s code, a file of two episodes named for both', () => {
  assert.equal(episodeCode(1, 2), 'S01E02');
  assert.equal(episodeCode(1, 2, 3), 'S01E02–03');
  assert.equal(episodeCode(1, 2, 2), 'S01E02');
  assert.equal(episodeCode(undefined, undefined), '');
});

test('16.C29: an answer without months, or with a wrong one, shows none of it', () => {
  assert.deepEqual(monthsOf({ months: MONTHS }), MONTHS);
  assert.deepEqual(monthsOf({ months: [{ month: '2026-13', count: 1 }, { month: '2026-01' }, null] }), []);
  assert.deepEqual(monthsOf({}), []);
  assert.deepEqual(monthsOf(null), []);
});
