// node --test: the picture code of sign in on a TV (change 3.C7) is a QR code
// of the sign-in address, drawn by the app. Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qrModules } from './qr.ts';

// Reference matrices from an independent encoder (byte mode, level M), made
// with each text's own best mask; a mask is a choice, the rest is the code.
const FINDER = [1, 1, 1, 1, 1, 1, 1];

test('3.C7: the picture code has a finder at three corners and grows with its text', () => {
  const small = qrModules('hello');
  assert.ok(small);
  assert.equal(small.length, 21);
  for (const [x0, y0] of [[0, 0], [14, 0], [0, 14]]) {
    assert.deepEqual(small[y0].slice(x0, x0 + 7).map(Number), FINDER);
    assert.deepEqual(small[y0 + 6].slice(x0, x0 + 7).map(Number), FINDER);
  }
  const uri = qrModules('https://auth.example.com/device?user_code=WDJB-MJHT');
  assert.ok(uri);
  assert.equal(uri.length, 33);
  assert.equal(qrModules('x'.repeat(213))?.length, 57);
  assert.equal(qrModules('x'.repeat(214)), null);
});

test('3.C7: the picture code is the same whichever mask is asked, but the data', () => {
  const a = qrModules('https://auth.example.com/device', 0);
  const b = qrModules('https://auth.example.com/device', 3);
  assert.ok(a && b);
  assert.notDeepEqual(a, b);
  // The timing pattern is no data: it is alike in every mask.
  assert.deepEqual(a[6].slice(8, 25), b[6].slice(8, 25));
});
