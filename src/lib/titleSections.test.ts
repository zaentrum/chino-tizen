// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contributionListOf, findContribution, type Contribution } from './contributions.ts';
import { answerWithin, contentPath } from './contributionContent.ts';
import { sectionTitleId, sectionValues, titleSectionsOf } from './titleSections.ts';

// An addon's sections on a title's screen (docs/chino, addons in the apps,
// 19.5.2 and 19.3.2, change 19.C17), against the list portal-api answered
// with the sample addon installed (tests/fixtures/recorded/).

function recorded(name: string): { request: { path: string }; body: unknown } {
  return JSON.parse(readFileSync(new URL(`../../tests/fixtures/recorded/${name}.json`, import.meta.url), 'utf8'));
}

const LIST = contributionListOf(recorded('list').body)!;

test('19.C17: a section for each contribution to title.section, three at the most, in the order of the list', () => {
  assert.deepEqual(titleSectionsOf(LIST.contributions).map((c) => `${c.key} ${c.template}`), ['about facts', 'more cards']);
  assert.deepEqual(titleSectionsOf([]), []);
  const c = (key: string, slot: Contribution['slot'], template: Contribution['template']): Contribution => ({
    addon: 'one', addonTitle: 'one', key, slot, template, title: key, icon: 'puzzle',
  });
  const four = [c('a', 'title.section', 'facts'), c('g', 'search.group', 'cards'), c('b', 'title.section', 'cards'), c('d', 'title.section', 'facts'), c('e', 'title.section', 'cards')];
  assert.deepEqual(titleSectionsOf(four).map((s) => s.key), ['a', 'b', 'd']);
});

test("19.C17: a section is handed the title's catalog id alone: a film's or a series' own, an episode's show's", () => {
  assert.equal(sectionTitleId({ id: 'demo-sintel', type: 'movie' }), 'demo-sintel');
  assert.equal(sectionTitleId({ id: 'demo-pioneer-one', type: 'series' }), 'demo-pioneer-one');
  assert.equal(sectionTitleId({ id: 'demo-pioneer-one-e1', type: 'episode', parent_id: 'demo-pioneer-one' }), 'demo-pioneer-one');
  assert.equal(sectionTitleId({ id: 'an-episode', type: 'episode' }), null, 'an episode without its show asks nothing');
  assert.equal(sectionTitleId({ id: 'someone', type: 'person', parent_id: 'x' }), null);
  assert.equal(sectionTitleId({ id: 'something' }), null);
  assert.equal(sectionTitleId({ id: '', type: 'movie' }), null);

  // At portal-api's route for the section, as `title`, and nothing else.
  const about = findContribution(LIST.contributions, 'sample', 'about')!;
  assert.equal(contentPath(about, sectionValues('demo-sintel')), recorded('about-sintel').request.path);
  // It waits as long as portal-api lets a read take: no 3 seconds of a group's.
  assert.equal(answerWithin('section'), null);
});
