// The picks kept with a resume point (11.C56). Excluded from the app's tsc
// program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioPickOf, findAudio, findSubtitle, readPicks, subtitlePickOf } from './resumePicks.ts';
import { buildSubtitleTracks } from './subtitles.ts';

const TRACKS = [
  { id: '1', lang: 'eng', channels: 2 },
  { id: '2', lang: 'ger', channels: 2 },
  { id: '3', lang: 'ger', channels: 6 },
  { id: '4', lang: 'ger', channels: 2 },
  { id: '5', lang: 'eng', channels: 2 },
];
const ROWS = [
  { language: 'eng' },
  { language: 'ger' },
  { language: 'ger' },
  { language: 'ger', commentary: true },
  { language: 'eng', described: true },
];
const pick = (language: string, commentary = false, described = false) => ({ language, commentary, described });

test('11.C56: a server without tracks holds no pick, and unreadable members are none', () => {
  assert.deepEqual(readPicks(undefined), {});
  assert.deepEqual(readPicks({ audio: null, subtitle: {} }), {});
  assert.deepEqual(readPicks({ audio: { language: 'de' }, subtitle: { language: 'off' } }), {
    audio: pick('de'),
    subtitle: { language: 'off' },
  });
});

test('11.C56: an audio pick is written by language and kind, in the short form', () => {
  assert.deepEqual(audioPickOf(TRACKS, '2', ROWS), pick('de'));
  assert.deepEqual(audioPickOf(TRACKS, '4', ROWS), pick('de', true));
  assert.deepEqual(audioPickOf(TRACKS, '5', ROWS), pick('en', false, true));
  assert.deepEqual(audioPickOf([{ id: '9' }], '9', []), pick('und'));
});

test('11.C56: audio is found by language and kind, never by place; of 5.1 and stereo the 5.1', () => {
  assert.equal(findAudio(TRACKS, pick('de'), ROWS), 2);
  assert.equal(findAudio(TRACKS, pick('de', true), ROWS), 3);
  assert.equal(findAudio(TRACKS, pick('en', false, true), ROWS), 4);
  assert.equal(findAudio(TRACKS, pick('fr'), ROWS), -1);
  assert.equal(findAudio(TRACKS, pick('en', true), ROWS), -1);
  // A server without the kinds: none is a commentary.
  assert.equal(findAudio(TRACKS, pick('de', true), []), -1);
});

test('11.C56: a row is matched by its name where the lists do not line up', () => {
  const tracks = [{ id: '1', lang: 'en', name: 'English' }, { id: '2', lang: 'en', name: 'English · Commentary' }];
  const rows = [{ language: 'eng', name: 'English · Commentary', commentary: true }];
  assert.equal(findAudio(tracks, pick('en', true), rows), 1);
  assert.equal(findAudio(tracks, pick('en'), rows), 0);
});

const SUBTITLES = buildSubtitleTracks({
  itemId: 'a',
  sidecars: [
    { id: 'en', lang: 'eng', label: 'English' },
    { id: 'en-sdh', lang: 'eng', label: 'English (SDH)' },
    { id: 'en-com', lang: 'eng', label: 'Commentary' },
    { id: 'de-parts', lang: 'ger', forced: true },
  ],
  embedded: [],
  resolve: (p) => p,
  pgs: false,
});

test('11.C56: a subtitle is written and found by language, SDH, forced and commentary', () => {
  assert.deepEqual(subtitlePickOf(SUBTITLES, 'en-sdh'), { language: 'en', sdh: true, forced: false, commentary: false });
  assert.deepEqual(subtitlePickOf(SUBTITLES, null), { language: 'off' });
  for (const id of ['en', 'en-sdh', 'en-com']) assert.equal(findSubtitle(SUBTITLES, subtitlePickOf(SUBTITLES, id)!), id);
  assert.equal(findSubtitle(SUBTITLES, { language: 'off' }), null);
  assert.equal(findSubtitle(SUBTITLES, { language: 'fr', sdh: false, forced: false, commentary: false }), undefined);
  assert.equal(findSubtitle(SUBTITLES, { language: 'de', sdh: false, forced: true, commentary: false }), undefined);
});

test('11.C56: a language keeps the script or region its tag names', () => {
  assert.deepEqual(audioPickOf([{ id: '1', lang: 'por-BR' }], '1', []), pick('pt-BR'));
  assert.deepEqual(audioPickOf([{ id: '1', lang: 'chi' }], '1', [{ language: 'zh-Hant' }]), pick('zh-Hant'));
  const subs = buildSubtitleTracks({
    itemId: 'a',
    sidecars: [{ id: 'hant', lang: 'zh-hant' }],
    embedded: [],
    resolve: (p) => p,
    pgs: false,
  });
  assert.equal(subtitlePickOf(subs, 'hant')?.language, 'zh-Hant');
});

test('11.C56: the exact tag first, then a plain one of the language; never another region', () => {
  const tracks = [{ id: '1', lang: 'pt-PT' }, { id: '2', lang: 'por' }, { id: '3', lang: 'pt-BR' }];
  assert.equal(findAudio(tracks, pick('pt-BR'), []), 2);
  assert.equal(findAudio(tracks.slice(0, 2), pick('pt-BR'), []), 1);
  assert.equal(findAudio(tracks.slice(0, 1), pick('pt-BR'), []), -1);
  assert.equal(findAudio(tracks.slice(0, 1), pick('pt'), []), 0);
  const want = (language: string) => ({ language, sdh: false, forced: false, commentary: false });
  const subs = [{ id: 's', lang: 'zh', tag: 'zh-Hans' }, { id: 't', lang: 'zh', tag: 'zh-Hant' }];
  assert.equal(findSubtitle(subs, want('zh-Hant')), 't');
  assert.equal(findSubtitle(subs.slice(0, 1), want('zh-Hant')), undefined);
  assert.equal(findSubtitle(subs, want('zh')), 's');
});
