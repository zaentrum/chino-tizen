// node --test (type stripping, Node >= 22.18): what comes down the connection
// of a person's own devices - the stream read in whatever pieces it comes, an
// ask, and until when it holds. Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askOf, clockSet, eventStream, holdsUntil, parsed, type Said } from './deviceStream.ts';

/** What is said of `pieces`, read one after the other. */
function read(...pieces: string[]): Said[] {
  const said: Said[] = [];
  const stream = eventStream((s) => said.push(s));
  pieces.forEach(stream);
  return said;
}

test('the stream is read in whatever pieces it comes: comments and events', () => {
  const whole = ': connected\n\nevent: hello\ndata: {"ref":"d_1"}\n\n: hb\n\n: replaced\n\n';
  const expected: Said[] = [
    { comment: 'connected' },
    { event: 'hello', data: '{"ref":"d_1"}' },
    { comment: 'hb' },
    { comment: 'replaced' },
  ];
  assert.deepEqual(read(whole), expected);
  assert.deepEqual(read(...whole.split('')), expected);
  assert.deepEqual(read(whole.slice(0, 27), whole.slice(27)), expected);
  // A proxy's line ends.
  assert.deepEqual(read(whole.replace(/\n/g, '\r\n')), expected);
});

test('an event is said at the blank line that ends it, and not before', () => {
  assert.deepEqual(read('event: ask\ndata: {"id":"a"}\n'), []);
  assert.deepEqual(read('event: ask\ndata: {"id":"a"'), []);
  assert.deepEqual(read('data: one\ndata: two\n\n'), [{ event: 'message', data: 'one\ntwo' }]);
  // A name without data is no event, and names nothing after it.
  assert.deepEqual(read('event: gone\n\ndata: x\n\n'), [{ event: 'message', data: 'x' }]);
});

test('an ask: what has no id or nothing to do is none', () => {
  assert.deepEqual(askOf(parsed('{"id":"a","from":"Alex\'s phone","until":9,"do":"seek","positionSec":12}')), {
    id: 'a',
    from: "Alex's phone",
    until: 9,
    do: 'seek',
    positionSec: 12,
  });
  assert.deepEqual(askOf(parsed('{"id":"b","from":null,"do":"subtitles","track":null}')), {
    id: 'b',
    from: null,
    until: null,
    do: 'subtitles',
    track: null,
  });
  // A field of another kind is not there.
  assert.deepEqual(askOf(parsed('{"id":"c","until":"9","do":"skip","part":3,"positionSec":"1","track":4}')), {
    id: 'c',
    from: null,
    until: null,
    do: 'skip',
  });
  for (const none of ['{"do":"play"}', '{"id":"","do":"play"}', '{"id":"d"}', '[1]', 'x', 'null']) {
    assert.equal(askOf(parsed(none)), null, none);
  }
});

test('the wall clock was set: it moved by more than a second apart from the steady one', () => {
  const then = { wall: 1_000_000, steady: 50 };
  assert.equal(clockSet(then, { wall: 1_030_000, steady: 30_050 }), false);
  assert.equal(clockSet(then, { wall: 1_031_000, steady: 30_050 }), false);
  assert.equal(clockSet(then, { wall: 1_031_001, steady: 30_050 }), true);
  assert.equal(clockSet(then, { wall: 1_028_999, steady: 30_050 }), true);
});

test("until when an ask holds, by this TV's clock", () => {
  // The server is 100 ms ahead by its own note of the request's arrival.
  assert.equal(holdsUntil(5_100, 2_100, { wall: 2_000, steady: 0 }), 5_000);
  // A TV an hour behind holds it as long.
  assert.equal(holdsUntil(5_100, 2_100, { wall: 2_000 - 3_600_000, steady: 0 }), 5_000 - 3_600_000);
  assert.equal(holdsUntil(null, 2_100, { wall: 2_000, steady: 0 }), null);
  assert.equal(holdsUntil(5_100, null, { wall: 2_000, steady: 0 }), null);
});
