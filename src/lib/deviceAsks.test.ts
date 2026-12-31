// node --test (type stripping, Node >= 22.18): what the TV's player does of
// another device's asks, the names of its tracks and what its beat says of it
// (spec/portal/people.md, A person's own devices). Excluded from the app's
// tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  audioNames,
  DEVICE_CAN,
  fittingName,
  fullReport,
  obeyAsk,
  partOf,
  renditionFolder,
  subtitleName,
  type AskedControls,
  type BeatFacts,
  type Part,
  type PlayerStateName,
} from './deviceAsks.ts';
import type { Ask } from './deviceStream.ts';

/** A player that writes down what is done to it. */
function player(over: Partial<AskedControls> = {}) {
  const done: string[] = [];
  const at = {
    state: 'playing' as PlayerStateName,
    position: 100.6,
    duration: 600,
    part: null as Part | null,
    ended: false,
    stuck: null as string | null,
    known: true,
  };
  const controls: AskedControls = {
    stuck: () => at.stuck,
    state: () => at.state,
    ended: () => at.ended,
    position: () => at.position,
    duration: () => at.duration,
    play: () => {
      done.push('play');
      at.state = 'playing';
    },
    pause: () => {
      done.push('pause');
      at.state = 'paused';
    },
    seek: (s) => {
      done.push(`seek ${s}`);
      at.position = s;
    },
    step: (s) => {
      done.push(`step ${s}`);
      at.position += s;
    },
    part: () => at.part,
    skip: () => done.push('skip'),
    next: async (sender) => {
      done.push(`look for next, ${sender}`);
      return () => done.push('open next');
    },
    tracksKnown: () => at.known,
    audio: (t) => t === 'a1' && !!done.push('audio a1'),
    subtitles: (t) => (t === null || t === 'sub-de') && !!done.push(`subtitles ${t}`),
    leave: () => done.push('leave'),
    ...over,
  };
  return { controls, done, at };
}

const ask = (what: string, more: Partial<Ask> = {}): Ask => ({ id: 'a', from: 'Alex\'s phone', until: 0, do: what, ...more });
const yes = () => true;

test('what it says it can: what this player does, and no volume, previous, start or handover', () => {
  assert.deepEqual(DEVICE_CAN, ['play', 'pause', 'seek', 'back', 'forward', 'skip', 'next', 'audio', 'subtitles', 'stop']);
});

test('each ask is done as the key does it, and answered with the state after it', async () => {
  const p = player();
  const obey = async (a: Ask) => (await obeyAsk(a, p.controls, yes))!.answer;
  assert.deepEqual(await obey(ask('pause')), { done: true, state: 'paused', positionSec: 100 });
  assert.deepEqual(await obey(ask('play')), { done: true, state: 'playing', positionSec: 100 });
  assert.deepEqual(await obey(ask('forward')), { done: true, state: 'playing', positionSec: 110 });
  assert.deepEqual(await obey(ask('back')), { done: true, state: 'playing', positionSec: 100 });
  assert.deepEqual(await obey(ask('seek', { positionSec: 250 })), { done: true, state: 'playing', positionSec: 250 });
  p.at.part = 'intro';
  assert.equal((await obey(ask('skip', { part: 'intro' }))).done, true);
  assert.equal((await obey(ask('audio', { track: 'a1' }))).done, true);
  assert.equal((await obey(ask('subtitles', { track: 'sub-de' }))).done, true);
  assert.equal((await obey(ask('subtitles', { track: null }))).done, true);
  assert.deepEqual(p.done, ['pause', 'play', 'step 10', 'step -10', 'seek 250', 'skip', 'audio a1', 'subtitles sub-de', 'subtitles null']);
});

test('what cannot be done says why, and nothing changes', async () => {
  const p = player();
  const reason = async (a: Ask) => (await obeyAsk(a, p.controls, yes))!.answer;
  for (const what of ['previous', 'volume', 'start', 'handover', 'rewind']) {
    assert.deepEqual(await reason(ask(what)), { done: false, reason: 'cannot_play' }, what);
  }
  assert.equal((await reason(ask('seek'))).reason, 'not_now');
  // A skip names its part: another part, or none on the screen, skips nothing.
  assert.equal((await reason(ask('skip', { part: 'credits' }))).reason, 'not_now');
  p.at.part = 'recap';
  assert.equal((await reason(ask('skip', { part: 'intro' }))).reason, 'not_now');
  assert.equal((await reason(ask('skip'))).reason, 'not_now');
  // A track the player hasn't got, once it knows its tracks.
  assert.equal((await reason(ask('audio', { track: 'a9' }))).reason, 'cannot_play');
  assert.equal((await reason(ask('audio', { track: null }))).reason, 'cannot_play');
  assert.equal((await reason(ask('subtitles'))).reason, 'cannot_play');
  assert.equal((await reason(ask('subtitles', { track: 'sub-fr' }))).reason, 'cannot_play');
  p.at.known = false;
  assert.equal((await reason(ask('audio', { track: 'a9' }))).reason, 'not_now');
  // No jump while the length isn't known.
  p.at.duration = 0;
  for (const what of ['back', 'forward']) assert.equal((await reason(ask(what))).reason, 'not_now');
  assert.equal((await reason(ask('seek', { positionSec: 5 }))).reason, 'not_now');
  // An ended title is paused, and play does not start it again.
  p.at.ended = true;
  assert.equal((await reason(ask('play'))).reason, 'not_now');
  assert.deepEqual(p.done, []);
});

test('a player that did not take the pause is not answered as paused', async () => {
  const p = player({ pause: () => undefined });
  assert.deepEqual((await obeyAsk(ask('pause'), p.controls, yes))!.answer, { done: false, reason: 'not_now' });
});

test('no picture yet, or a player that gave up: its reason, and only stop is done', async () => {
  for (const why of ['not_now', 'title_not_found']) {
    const p = player();
    p.at.stuck = why;
    for (const what of ['play', 'pause', 'seek', 'next', 'audio']) {
      assert.deepEqual((await obeyAsk(ask(what), p.controls, yes))!.answer, { done: false, reason: why });
    }
    const stop = (await obeyAsk(ask('stop'), p.controls, yes))!;
    assert.deepEqual(stop.answer, { done: true, positionSec: 100 });
    // Left only once the answer is on its way.
    assert.deepEqual(p.done, []);
    stop.after!();
    assert.deepEqual(p.done, ['leave']);
  }
});

test('next: answered as loading, opened after the answer; none is not_now', async () => {
  const p = player();
  const obeyed = (await obeyAsk(ask('next'), p.controls, yes))!;
  assert.deepEqual(obeyed.answer, { done: true, state: 'loading', positionSec: 0 });
  assert.deepEqual(p.done, ["look for next, Alex's phone"]);
  obeyed.after!();
  assert.deepEqual(p.done.slice(1), ['open next']);
  const none = player({ next: async () => null });
  assert.deepEqual((await obeyAsk(ask('next'), none.controls, yes))!.answer, { done: false, reason: 'not_now' });
});

test('an ask that stops holding is neither done nor answered', async () => {
  const p = player();
  assert.equal(await obeyAsk(ask('pause'), p.controls, () => false), null);
  assert.equal(await obeyAsk(ask('stop'), p.controls, () => false), null);
  assert.deepEqual(p.done, []);
  // It ran out while the next episode was looked for: not opened.
  let holds = true;
  const slow = player({
    next: async () => {
      holds = false;
      return () => assert.fail('opened late');
    },
  });
  assert.equal(await obeyAsk(ask('next'), slow.controls, () => holds), null);
});

test('the parts a press skips', () => {
  assert.deepEqual(['intro', 'Recap', 'CREDITS', 'preview', '', null].map(partOf), ['intro', 'recap', 'credits', null, null, null]);
});

test("a track's name: what the server takes, the playlist's folder, emb: for a stream of the file", () => {
  for (const name of ['a0', 'audio/1', 'audiocopy1', 'emb:4', 'sub-de.forced_2', 'x'.repeat(64)]) assert.equal(fittingName(name), name);
  for (const name of ['', 'a b', 'ü', 'x'.repeat(65), null, undefined]) assert.equal(fittingName(name), undefined);
  assert.equal(subtitleName('emb-4'), 'emb:4');
  assert.equal(subtitleName('emb-4a'), 'emb-4a');
  assert.equal(subtitleName('9f2c'), '9f2c');
  const master = 'https://media.example.org/api/v1/items/i/play/master.m3u8?stream=x';
  assert.equal(renditionFolder('a0/index.m3u8?stream=x', master), 'a0');
  assert.equal(renditionFolder('https://media.example.org/api/v1/items/i/play/audio/1/index.m3u8', master), 'audio/1');
  assert.equal(renditionFolder('index.m3u8', master), undefined);
  assert.equal(renditionFolder('https://media.example.org/api/v1/items/other/a0/index.m3u8', master), undefined);
  assert.equal(renditionFolder(undefined, master), undefined);
});

test('audio names: by the playlist, else by /play/info where the two lists line up', () => {
  const master = 'https://media.example.org/play/master.m3u8';
  const names = (...args: Parameters<typeof audioNames>) => Object.fromEntries(audioNames(...args));
  // The browser's player knows each playlist.
  assert.deepEqual(names([{ id: '0', url: 'https://media.example.org/play/a0/i.m3u8' }, { id: '1', url: 'https://media.example.org/play/a1/i.m3u8' }], [], master), {
    '0': 'a0',
    '1': 'a1',
  });
  // AVPlay names none: the order of /play/info is the master's.
  const tracks = [{ id: '1', lang: 'eng', channels: 6 }, { id: '2', lang: 'ger', channels: 2 }];
  const info = [
    { rendition: 'a0', language: 'en', channels: 6, group: 'surround' },
    { rendition: 'a1', language: 'de', channels: 2, group: 'stereo' },
  ];
  assert.deepEqual(names(tracks, info, master), { '1': 'a0', '2': 'a1' });
  // One name is never guessed: not as many, a row without its folder, another
  // language, or another channel count within a group.
  assert.deepEqual(names(tracks, info.slice(1), master), {});
  assert.deepEqual(names(tracks, [info[0], { language: 'de' }], master), {});
  assert.deepEqual(names(tracks, [info[1], info[0]], master), {});
  assert.deepEqual(names(tracks, [info[0], { ...info[1], channels: 6 }], master), {});
  assert.deepEqual(names(tracks, null, master), {});
  // A list that is not an audio group says nothing of the channels sent.
  assert.deepEqual(names([{ id: '1', lang: 'eng', channels: 2 }], [{ rendition: 'audio/1', language: 'en', channels: 6 }], master), { '1': 'audio/1' });
});

test('the beat says what the others are shown', () => {
  const base = { state: 'playing' as const, positionSec: undefined, height: 1080 };
  const facts: BeatFacts = {
    loading: false,
    known: true,
    positionSec: 41.9,
    durationSec: 599.6,
    rate: 1,
    audio: 'a0',
    subtitle: null,
    part: 'intro',
  };
  assert.deepEqual(fullReport(base, facts), {
    state: 'playing',
    height: 1080,
    positionSec: 41,
    durationSec: 600,
    rate: 1,
    audio: 'a0',
    subtitle: null,
    part: 'intro',
  });
  assert.equal(fullReport(base, { ...facts, loading: true }).state, 'loading');
  assert.equal(fullReport({ ...base, state: 'paused' }, { ...facts, loading: true }).state, 'paused');
  // What can't be told is left out, never made up: a name that doesn't fit
  // would have the whole beat refused.
  const bare = fullReport(base, { ...facts, known: false, durationSec: 0, audio: 'two words', subtitle: undefined, part: null });
  assert.deepEqual(bare, { state: 'playing', positionSec: undefined, height: 1080, rate: 1, part: null });
  assert.equal('subtitle' in fullReport(base, { ...facts, subtitle: 'two words' }), false);
});
