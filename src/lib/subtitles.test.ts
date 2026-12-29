// node --test (type stripping, Node >= 22.18): subtitle labels, the default
// track, the track list and the cue parser behind the player's overlay.
// Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSubtitleTracks,
  cueTextAt,
  languageName,
  listedOn,
  listedTracks,
  normalizeLanguage,
  parseSubtitleCues,
  pickDefaultSubtitle,
  pickForcedSubtitle,
  playingAudioLanguage,
  saysForced,
  subtitleForAudio,
  subtitleLabels,
  subtitleLanguageNames,
  subtitleOn,
  type SubtitleChoice,
} from './subtitles.ts';

test('a language tag in any of its forms is one code', () => {
  assert.equal(normalizeLanguage('eng'), 'en');
  assert.equal(normalizeLanguage('EN'), 'en');
  assert.equal(normalizeLanguage('en-US'), 'en');
  assert.equal(normalizeLanguage('ger'), 'de');
  assert.equal(normalizeLanguage('deu'), 'de');
  assert.equal(normalizeLanguage('fre'), 'fr');
  assert.equal(normalizeLanguage('pt_BR'), 'pt');
  assert.equal(normalizeLanguage('English'), 'en');
  assert.equal(normalizeLanguage('und'), '');
  assert.equal(normalizeLanguage(''), '');
  assert.equal(normalizeLanguage(undefined), '');
});

test('tracks are labelled by language name', () => {
  assert.deepEqual(
    subtitleLabels([{ lang: 'en' }, { lang: 'ger' }, { lang: 'fra' }, { lang: 'ja' }, { lang: 'pt-BR' }]),
    ['English', 'German', 'French', 'Japanese', 'Portuguese'],
  );
  assert.equal(languageName('nob'), 'Norwegian Bokmål');
  assert.equal(languageName('und'), '');
});

test('a server label that only repeats the language, or says "Subtitles", adds nothing', () => {
  assert.deepEqual(
    subtitleLabels([
      { lang: 'en', title: 'English' },
      { lang: 'de', title: 'Subtitles' },
      { lang: 'fr', title: 'fre' },
      { lang: 'es', title: '(Spanish)' },
      { lang: 'it', title: 'it-IT' },
    ]),
    ['English', 'German', 'French', 'Spanish', 'Italian'],
  );
});

test('what a server label adds is kept beside the language', () => {
  assert.deepEqual(
    subtitleLabels([
      { lang: 'en', title: 'English (SDH)' },
      { lang: 'en', title: 'English - Commentary' },
      { lang: 'de', title: 'Kommentar (Regie)' },
    ]),
    ['English (SDH)', 'English (Commentary)', 'German (Kommentar (Regie))'],
  );
});

test('a track without a language goes by its own name, else Unknown', () => {
  assert.deepEqual(
    subtitleLabels([{ title: 'Signs & Songs' }, {}, { lang: 'und', title: 'Subtitles' }, { lang: 'und', title: 'und' }]),
    ['Signs & Songs', 'Unknown', 'Unknown 2', 'Unknown 3'],
  );
});

test('mul is "Multiple languages", mis "Other language" - and neither a language to follow', () => {
  assert.equal(languageName('mul'), 'Multiple languages');
  assert.equal(languageName('MUL'), 'Multiple languages');
  assert.equal(languageName('mis'), 'Other language');
  assert.equal(normalizeLanguage('mul'), '');
  assert.equal(normalizeLanguage('mis'), '');
  assert.deepEqual(
    subtitleLabels([{ lang: 'mul' }, { lang: 'mis', title: 'Signs' }, { lang: 'mul', title: 'mul' }]),
    ['Multiple languages', 'Other language (Signs)', 'Multiple languages 2'],
  );
});

test('zxx, no linguistic content, is "No dialogue" - and still no language to follow', () => {
  for (const tag of ['zxx', 'ZXX', ' zxx ', 'zxx-Latn']) assert.equal(languageName(tag), 'No dialogue', tag);
  assert.equal(normalizeLanguage('zxx'), '');
  assert.deepEqual(
    subtitleLabels([{ lang: 'zxx' }, { lang: 'zxx', title: 'Signs' }, { lang: 'zxx', title: 'zxx' }]),
    ['No dialogue', 'No dialogue (Signs)', 'No dialogue 2'],
  );
});

test('two tracks that would read the same are numbered', () => {
  assert.deepEqual(
    subtitleLabels([{ lang: 'en' }, { lang: 'eng' }, { lang: 'de' }, { lang: 'en', title: 'English' }]),
    ['English', 'English 2', 'German', 'English 3'],
  );
});

const track = (id: string, lang: string, extra: Record<string, unknown> = {}) => ({
  id,
  lang,
  label: id,
  url: `https://h/api/v1/play/subs/${id}.vtt`,
  ...extra,
});

test('subtitles are off by default when the audio is in the preferred language', () => {
  const tracks = [track('en', 'en'), track('de', 'de')];
  assert.equal(pickDefaultSubtitle(tracks, { audioLang: 'eng', preferredLang: 'en' }), null);
});

test('subtitles in the preferred language come on when the audio is in another', () => {
  const tracks = [track('de', 'de'), track('en-forced', 'en', { forced: true }), track('en', 'en')];
  assert.equal(pickDefaultSubtitle(tracks, { audioLang: 'jpn', preferredLang: 'en' }), 'en');
});

test('no preference, unknown audio, or no full track in the language: off', () => {
  const tracks = [track('en', 'en', { default: true }), track('en-forced', 'en', { forced: true })];
  assert.equal(pickDefaultSubtitle(tracks, { audioLang: 'jpn' }), null);
  assert.equal(pickDefaultSubtitle(tracks, { audioLang: '', preferredLang: 'en' }), null);
  assert.equal(pickDefaultSubtitle(tracks, { audioLang: 'und', preferredLang: 'en' }), null);
  assert.equal(pickDefaultSubtitle([tracks[1]], { audioLang: 'jpn', preferredLang: 'en' }), null);
  // A track the server marks default is not switched on by that alone.
  assert.equal(pickDefaultSubtitle(tracks, { audioLang: 'jpn', preferredLang: 'fr' }), null);
});

// A title's tracks: full and forced ones in English and German, a forced
// PGS one in English first.
const titleTracks = [
  track('en-forced-pgs', 'en', { forced: true, format: 'pgs' }),
  track('en', 'en', { format: 'webvtt' }),
  track('en-forced', 'en', { forced: true, format: 'webvtt' }),
  track('de-forced', 'de', { forced: true, format: 'srt' }),
  track('de', 'de', { format: 'webvtt' }),
];

/** What a title starts with: the rules' listed subtitle, else the parts. */
const plays = (tracks: typeof titleTracks, o: { audioLang?: string; preferredLang?: string }) =>
  subtitleOn(tracks, pickDefaultSubtitle(tracks, o), o.audioLang);

test("the audio in the viewer's language: the parts in it are on", () => {
  assert.equal(plays(titleTracks, { audioLang: 'eng', preferredLang: 'en' }), 'en-forced');
  assert.equal(plays(titleTracks, { audioLang: 'ger', preferredLang: 'de' }), 'de-forced');
  // No full track in the viewer's language either: the parts in the audio's.
  assert.equal(plays(titleTracks, { audioLang: 'de', preferredLang: 'fr' }), 'de-forced');
});

test('no subtitle language set (Off in Settings): the parts are still on', () => {
  assert.equal(plays(titleTracks, { audioLang: 'de' }), 'de-forced');
  assert.equal(plays(titleTracks, { audioLang: 'en-US', preferredLang: '' }), 'en-forced');
});

test("audio in another language than the viewer's: the full track, not the parts", () => {
  assert.equal(plays(titleTracks, { audioLang: 'de', preferredLang: 'en' }), 'en');
  assert.equal(plays(titleTracks, { audioLang: 'eng', preferredLang: 'de' }), 'de');
});

test('12.C4: the menu lists no foreign-language parts, whatever says they are', () => {
  const tracks = buildSubtitleTracks({
    itemId: 'm1',
    sidecars: [
      { id: 'full', lang: 'en' },
      { id: 'flag', lang: 'en', forced: true },
      { id: 'said', lang: 'en', label: 'English (Foreign parts only)' },
      { id: 'sdh', lang: 'en', label: 'SDH Forced' },
    ],
    embedded: [
      { index: 0, codec: 'subrip', language: 'eng', forced: true },
      { index: 1, codec: 'subrip', language: 'eng', title: 'Forced' },
      { index: 2, codec: 'subrip', language: 'eng', name: 'eng.forced' },
      { index: 3, codec: 'subrip', language: 'eng' },
    ],
    resolve: (path) => path,
    pgs: false,
  });
  // The numbers count the listed tracks alone.
  assert.deepEqual(
    listedTracks(tracks).map((t) => [t.id, t.label]),
    [['full', 'English'], ['emb-3', 'English 2']],
  );
});

test('12.C4: a listed subtitle replaces the parts, and Off brings them back', () => {
  assert.equal(subtitleOn(titleTracks, 'de', 'en'), 'de');
  assert.equal(subtitleOn(titleTracks, null, 'en'), 'en-forced');
  assert.equal(subtitleOn(titleTracks, null, 'de'), 'de-forced', 'they follow the audio');
  assert.equal(subtitleOn(titleTracks, null, 'fr'), null, 'none in French');
});

test('12.C4: a chosen subtitle the title no longer has is none, and the parts are on', () => {
  assert.equal(listedOn(titleTracks, 'gone'), null);
  assert.equal(subtitleOn(titleTracks, 'gone', 'en'), 'en-forced');
  // Parts are no listed subtitle, so the menu marks Off.
  assert.equal(listedOn(titleTracks, 'en-forced'), null);
  assert.equal(listedOn(titleTracks, 'en'), 'en');
});

test('12.C4: a track for the hard of hearing that says forced is one for the parts', () => {
  const tracks = [track('en-sdh', 'en', { forced: true, label: 'English (SDH)' })];
  assert.deepEqual(listedTracks(tracks), []);
  assert.equal(plays(tracks, { audioLang: 'ja', preferredLang: 'en' }), null);
  assert.equal(plays(tracks, { audioLang: 'en' }), 'en-sdh');
});

test("12.C4: the setting's language with parts only and audio in another: the audio's parts, else none", () => {
  const germanParts = track('de-forced', 'de', { forced: true });
  const japaneseParts = track('ja-forced', 'ja', { forced: true });
  assert.equal(plays([germanParts], { audioLang: 'ja', preferredLang: 'de' }), null);
  assert.equal(plays([germanParts, japaneseParts], { audioLang: 'ja', preferredLang: 'de' }), 'ja-forced');
});

test('12.C4: of two parts in the language, text before a picture, then the order; the region is ignored', () => {
  const pgs = track('a', 'en', { forced: true, format: 'pgs' });
  const first = track('b', 'en-GB', { forced: true, format: 'webvtt' });
  const second = track('c', 'en', { forced: true, format: 'srt' });
  assert.equal(subtitleOn([pgs, first, second], null, 'en-US'), 'b');
  assert.equal(subtitleOn([pgs, second, first], null, 'eng'), 'c');
});

test('12.C4: a title screen names no language it has the parts alone in', () => {
  assert.deepEqual(
    subtitleLanguageNames([
      { lang: 'eng' },
      { lang: 'en' },
      { lang: 'de', forced: true },
      { lang: 'fr', label: 'Forced' },
      { lang: 'es', label: 'Non-forced' },
    ]),
    ['English', 'Spanish'],
  );
});

test('text before an image: a forced PGS track only where no forced text one is', () => {
  assert.equal(pickForcedSubtitle(titleTracks, 'en'), 'en-forced');
  assert.equal(pickForcedSubtitle([titleTracks[0]], 'en'), 'en-forced-pgs');
  assert.equal(pickForcedSubtitle([titleTracks[3]], 'de'), 'de-forced', 'SRT is text');
});

test("none: no forced track in the audio's language, or the audio's language not known", () => {
  assert.equal(pickForcedSubtitle(titleTracks, 'fr'), null);
  for (const lang of ['und', 'zxx', '', undefined]) assert.equal(pickForcedSubtitle(titleTracks, lang), null, String(lang));
  // The parts are the audio's language's, not the viewer's.
  const englishForced = [track('en-forced', 'en', { forced: true })];
  assert.equal(plays(englishForced, { audioLang: 'ja', preferredLang: 'en' }), null);
  assert.equal(plays([track('en', 'en'), track('de', 'de')], { audioLang: 'en', preferredLang: 'en' }), null);
});

test("the rules' subtitle follows the audio from one language to the next, the parts under it", () => {
  const follow = (c: SubtitleChoice, audioLang: string) =>
    subtitleForAudio(c, titleTracks, { audioLang, preferredLang: 'en' });
  const on = (c: SubtitleChoice, audioLang: string) => subtitleOn(titleTracks, c.id, audioLang);
  let c: SubtitleChoice = { id: pickDefaultSubtitle(titleTracks, { audioLang: 'en', preferredLang: 'en' }), picked: false };
  assert.equal(on(c, 'en'), 'en-forced');
  assert.equal(follow(c, 'en'), c, 'the same language: the same choice');
  // The full track while the audio is another's.
  c = follow(c, 'de');
  assert.deepEqual(c, { id: 'en', picked: false });
  assert.equal(on(c, 'de'), 'en');
  c = follow(c, 'en');
  assert.deepEqual(c, { id: null, picked: false });
  assert.equal(on(c, 'en'), 'en-forced');
});

test("the viewer's pick stays for the session, Off as well, whatever the audio", () => {
  const off: SubtitleChoice = { id: null, picked: true };
  assert.equal(subtitleForAudio(off, titleTracks, { audioLang: 'de' }), off);
  assert.equal(subtitleForAudio(off, titleTracks, { audioLang: 'en', preferredLang: 'en' }), off);
  const german: SubtitleChoice = { id: 'de', picked: true };
  assert.equal(subtitleForAudio(german, titleTracks, { audioLang: 'en', preferredLang: 'en' }), german);
});

test('audio whose language is not known changes nothing', () => {
  const c: SubtitleChoice = { id: 'en', picked: false };
  for (const lang of ['und', 'mul', '']) assert.equal(subtitleForAudio(c, titleTracks, { audioLang: lang }), c, lang);
});

test('a sidecar the server calls forced is forced, by its flag or its label', () => {
  const tracks = buildSubtitleTracks({
    itemId: 'm1',
    sidecars: [
      { id: 'a', lang: 'en', label: 'Forced' },
      { id: 'b', lang: 'en', label: 'English (Forced)' },
      { id: 'c', lang: 'en', label: 'eng.forced' },
      { id: 'd', lang: 'en', label: 'Non-forced' },
      { id: 'e', lang: 'en', label: 'English' },
      { id: 'f', lang: 'de', label: 'Deutsch', forced: true },
    ],
    embedded: [],
    resolve: (path) => path,
    pgs: false,
  });
  assert.deepEqual(
    tracks.map((t) => [t.id, t.forced]),
    [['a', true], ['b', true], ['c', true], ['d', false], ['e', false], ['f', true]],
  );
  // A sidecar labelled Forced is no full subtitle for a foreign soundtrack.
  assert.equal(pickDefaultSubtitle(tracks, { audioLang: 'ja', preferredLang: 'en' }), 'd');
  assert.equal(subtitleOn(tracks, null, 'de'), 'f');
  for (const label of [
    'SDH Forced', 'forced narrative', 'EnglishForced', 'foreign parts only', 'Foreign-language parts', 'foreign only',
    'Forced: yes',
  ]) {
    assert.equal(saysForced(label), true, label);
  }
  for (const label of [
    'not forced', 'no forced', 'Non-forced', 'Unforced', 'Reinforced', 'Enforced', 'Forced: No', 'Forced=false',
    'incl. foreign parts', 'with foreign parts', 'English', '', undefined,
  ]) {
    assert.equal(saysForced(label), false, String(label));
  }
});

test('the playing audio is the default track, else the first', () => {
  assert.equal(playingAudioLanguage([{ language: 'eng' }, { language: 'jpn', default: true }]), 'ja');
  assert.equal(playingAudioLanguage([{ language: 'deu' }, { language: 'eng' }]), 'de');
  assert.equal(playingAudioLanguage([]), '');
  assert.equal(playingAudioLanguage(undefined), '');
});

test('the track list: sidecars, then embedded text streams, each loadable', () => {
  const tracks = buildSubtitleTracks({
    itemId: 'm1',
    sidecars: [
      { id: 's1', lang: 'en', label: 'English', format: 'webvtt', url: '/api/v1/play/subs/s1.vtt' },
      { id: 's2', lang: 'de', label: 'German', format: 'srt', url: '/api/v1/play/subs/s2.vtt' },
      { id: 's3', lang: 'fr', label: 'French', format: 'pgs', url: '/api/v1/play/subs/s3.vtt' },
      { id: 's4', lang: 'it', label: 'Italian', format: 'vobsub' },
      { id: 's5', lang: 'es' },
    ],
    embedded: [
      { index: 0, codec: 'subrip', language: 'jpn', title: 'Japanese', forced: true },
      { index: 1, codec: 'hdmv_pgs_subtitle', language: 'eng' },
      { codec: 'webvtt', language: 'eng' }, // a packaged row: no stream index
    ],
    resolve: (path) => `https://h/api${path.slice(4)}?stream=t`,
    pgs: false,
  });
  assert.deepEqual(
    tracks.map((t) => [t.id, t.label, t.format, t.url]),
    [
      ['s1', 'English', 'webvtt', 'https://h/api/v1/play/subs/s1.vtt?stream=t'],
      ['s2', 'German', 'srt', 'https://h/api/v1/play/subs/s2.vtt?stream=t'],
      ['s5', 'Spanish', 'webvtt', 'https://h/api/v1/play/subs/s5.vtt?stream=t'],
      ['emb-0', 'Japanese', 'webvtt','https://h/api/v1/items/m1/play/subtitles/0.vtt?stream=t'],
    ],
  );
  assert.equal(tracks[3].forced, true);
});

test('PGS is offered only where the engine can draw it', () => {
  const tracks = buildSubtitleTracks({
    itemId: 'm1',
    sidecars: [{ id: 's3', lang: 'fr', format: 'pgs', url: '/api/v1/play/subs/s3.vtt' }],
    embedded: [],
    resolve: (path) => path,
    pgs: true,
  });
  assert.deepEqual(tracks.map((t) => [t.id, t.label, t.format]), [['s3', 'French', 'pgs']]);
});

test('WebVTT: header, ids, cue settings, markup and entities', () => {
  const vtt = [
    '﻿WEBVTT',
    'X-TIMESTAMP-MAP=MPEGTS:900000,LOCAL:00:00:00.000',
    '',
    'NOTE a comment',
    '',
    'intro-1',
    '00:00:01.000 --> 00:00:03.500 line:85% align:center',
    '<v Joe><i>Hello</i> &amp; welcome</v>',
    '',
    '01:02.250 --> 01:04.000',
    '<c.yellow>Two</c>',
    'lines &lt;3',
    '',
  ].join('\n');
  assert.deepEqual(parseSubtitleCues(vtt), [
    { start: 1, end: 3.5, text: 'Hello & welcome' },
    { start: 62.25, end: 64, text: 'Two\nlines <3' },
  ]);
});

test('SRT: counters, comma decimals, CRLF, override tags, a missing blank line', () => {
  const srt = [
    '1',
    '00:00:05,000 --> 00:00:07,250',
    '{\\an8}<font color="#ffff00">Top</font>',
    '2',
    '00:00:08,000 --> 00:00:09,000',
    'Next',
    '',
    '3',
    '00:00:10,000 --> 00:00:10,000',
    'Zero length',
    '',
  ].join('\r\n');
  assert.deepEqual(parseSubtitleCues(srt), [
    { start: 5, end: 7.25, text: 'Top' },
    { start: 8, end: 9, text: 'Next' },
  ]);
});

test('the text on screen: covering cues in order, end exclusive', () => {
  const cues = parseSubtitleCues(
    ['WEBVTT', '', '00:00:01.000 --> 00:00:05.000', 'A', '', '00:00:02.000 --> 00:00:03.000', 'B', ''].join('\n'),
  );
  assert.equal(cueTextAt(cues, 0.5), '');
  assert.equal(cueTextAt(cues, 1), 'A');
  assert.equal(cueTextAt(cues, 2.5), 'A\nB');
  assert.equal(cueTextAt(cues, 3), 'A');
  assert.equal(cueTextAt(cues, 5), '');
});
