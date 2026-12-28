// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioChoices, chosenIndex, nameOf, setName, subtitleChoices } from './languageChoices.ts';

// The languages of settings' two selects (docs/chino, 16.4.1, change 16.C3).

const names = (list: { name: string }[]) => list.map((c) => c.name);

test('16.C3: audio is Original, then the person\'s own (set, then the TV\'s), then every other language in alphabetical order, each once', () => {
  const list = audioChoices('ja', 'de-CH');
  assert.deepEqual(names(list).slice(0, 3), ['Original', 'Japanese', 'German']);
  assert.deepEqual(list.slice(0, 3).map((c) => c.value), [undefined, 'ja', 'de']);
  const rest = names(list).slice(3);
  assert.deepEqual(rest, [...rest].sort((a, b) => a.localeCompare(b, 'en')));
  for (const name of ['English', 'French', 'Japanese', 'German', 'Abkhazian', 'Zulu']) {
    assert.equal(names(list).filter((n) => n === name).length, 1, name);
  }
  assert.ok(list.length > 180, String(list.length));
  assert.deepEqual(names(list).filter((n, i) => names(list).indexOf(n) !== i), [], 'no name twice');
});

test('16.C3: a language no table of the player has is named, never shown as its code', () => {
  for (const c of audioChoices(undefined, 'en').slice(1)) {
    assert.ok(c.name.length > 2 && c.name.charAt(0) === c.name.charAt(0).toUpperCase(), `${c.value}: ${c.name}`);
  }
  assert.equal(nameOf('ab'), 'Abkhazian');
  assert.equal(nameOf('de'), 'German');
  assert.equal(nameOf('ee'), 'Ewe');
  assert.equal(nameOf('zh-Hans'), 'Chinese (Simplified)');
  assert.equal(nameOf('pt-BR'), 'Portuguese (Brazil)');
});

test('16.C3: subtitles are off, then the server\'s languages in its order, a language set and not among them after them', () => {
  assert.deepEqual(names(subtitleChoices(undefined, ['de', 'en', 'zh-Hans'], 'fr')), ['off', 'German', 'English', 'Chinese (Simplified)']);
  assert.deepEqual(names(subtitleChoices('ja', ['de', 'ger', 'en'], 'fr')), ['off', 'German', 'English', 'Japanese']);
  assert.deepEqual(subtitleChoices('ja', ['de'], 'fr').map((c) => c.value), [undefined, 'de', 'ja']);
});

test('16.C3: where the server names no subtitle language, every language, the person\'s own first', () => {
  for (const server of [null, []]) {
    const list = subtitleChoices('ja', server, 'de-DE');
    assert.deepEqual(names(list).slice(0, 3), ['off', 'Japanese', 'German'], String(server));
    assert.ok(list.length > 180);
  }
});

test('16.C3: what a select shows, and the entry its list opens on, whatever the spelling kept', () => {
  assert.equal(setName(undefined, 'Original'), 'Original');
  assert.equal(setName('orig', 'Original'), 'Original');
  assert.equal(setName('off', 'off'), 'off');
  assert.equal(setName('ger', 'off'), 'German');
  assert.equal(setName('zh-hans', 'off'), 'Chinese (Simplified)');
  const list = subtitleChoices('ger', ['en', 'de'], 'en');
  assert.equal(list[chosenIndex(list, 'ger')].name, 'German');
  assert.equal(chosenIndex(list, undefined), 0);
  assert.equal(chosenIndex(list, 'off'), 0);
  assert.equal(chosenIndex(list, 'xx'), 0);
});
