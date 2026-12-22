import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HeldKeys } from './heldKeys.ts';

test('3.C16: a key down again with no keyup since is a repeat, marked or not', () => {
  const keys = new HeldKeys();
  assert.equal(keys.keydown(53, false), false);
  assert.equal(keys.keydown(53, false), true, 'unmarked, but no keyup came');
  assert.equal(keys.keydown(54, false), false, 'another key is a press of its own');
  keys.keyup(53);
  assert.equal(keys.keydown(53, false), false);
});

test('3.C16: a keydown marked a repeat before any keyup is one: the key was held before', () => {
  const keys = new HeldKeys();
  assert.equal(keys.keydown(53, true), true);
});

test('3.C16: once a keyup has come, a keydown after it is a new press however it is marked', () => {
  const keys = new HeldKeys();
  keys.keydown(13, true);
  keys.keyup(13);
  assert.equal(keys.keydown(53, true), false);
  assert.equal(keys.keydown(53, true), true, 'held');
  keys.keyup(53);
  assert.equal(keys.keydown(53, true), false);
});

test('3.C16: keys gone elsewhere end every press, and the marks count again', () => {
  const keys = new HeldKeys();
  keys.keydown(53, false);
  keys.keyup(53);
  keys.keydown(54, false);
  keys.lost();
  assert.equal(keys.keydown(54, true), true, 'still held as the window has the keys again');
  keys.lost();
  assert.equal(keys.keydown(54, false), false);
});
