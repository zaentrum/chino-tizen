// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
//
// The words of change 17.C16, to the letter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { couldntStop, elsewhereSentence, PLAY_SESSION_WORDS, sinceWords, stoppedSentence, stopLabel } from './playSessionWords.ts';

test('the screen and the dialog', () => {
  assert.equal(PLAY_SESSION_WORDS.stopped, 'this stream was stopped');
  assert.equal(PLAY_SESSION_WORDS.back, 'back');
  assert.equal(PLAY_SESSION_WORDS.gone, "this title isn't in the library anymore");
  assert.equal(PLAY_SESSION_WORDS.elsewhere, 'playing elsewhere');
  assert.equal(PLAY_SESSION_WORDS.stop, 'stop');
  assert.equal(PLAY_SESSION_WORDS.cancel, 'cancel');
  assert.equal(elsewhereSentence(1), 'This account plays on 1 device at a time, and it is playing.');
  assert.equal(elsewhereSentence(2), 'This account plays on 2 devices at once, and both are playing.');
  assert.equal(elsewhereSentence(3), 'This account plays on 3 devices at once, and all 3 are playing.');
});

test('who stopped it', () => {
  assert.equal(stoppedSentence({ by: 'admin', name: 'Alex Urban' }), 'Alex Urban, an admin of this server, stopped it.');
  assert.equal(stoppedSentence({ by: 'admin' }), 'An admin of this server stopped it.');
  assert.equal(stoppedSentence({ by: 'self' }), 'It was stopped from another device of this account.');
});

test('since when a stream plays, on the TV’s own clock', () => {
  const at = new Date(2026, 11, 22, 8, 5).toISOString();
  assert.equal(sinceWords(at, 'playing'), 'since 08:05');
  assert.equal(sinceWords(at, 'paused'), 'paused since 08:05');
  assert.equal(sinceWords('x', 'playing'), '');
  assert.equal(sinceWords(undefined, undefined), '');
});

test('a stop that failed says what and why; a stop button is called by its row', () => {
  assert.equal(couldntStop(null), "Couldn't stop that stream. Can't reach the server.");
  assert.equal(couldntStop(500), "Couldn't stop that stream. The server ran into a problem.");
  assert.equal(couldntStop(429), "Couldn't stop that stream. The server is busy.");
  assert.equal(couldntStop(403), "Couldn't stop that stream. The server didn't accept the request. Check for an app update.");
  assert.equal(couldntStop(401), "Couldn't stop that stream. The server didn't accept your sign-in.");
  assert.equal(stopLabel('Kitchen', 'A title'), 'stop, Kitchen, A title');
  assert.equal(stopLabel('Kitchen', ''), 'stop, Kitchen');
});
