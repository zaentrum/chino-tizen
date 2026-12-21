// node --test (type stripping, Node >= 22.18): config.xml declares a privilege
// only when the code makes a call that needs it. Each privilege here is
// listed with the call that needs it and the file that makes the call; a
// privilege in config.xml that is not in this table fails, and so does a
// call that is gone from its file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), 'utf8');

/** privilege → the call that needs it, and where the app makes it. */
const NEEDED: Record<string, { call: string; file: string }> = {
  'http://tizen.org/privilege/internet': { call: 'boundedFetch(', file: 'src/api/client.ts' },
  'http://tizen.org/privilege/tv.inputdevice': { call: 'tizen?.tvinputdevice', file: 'src/tv/keys.ts' },
  'http://developer.samsung.com/privilege/productinfo': { call: 'webapis?.productinfo', file: 'src/player/caps.ts' },
  'http://developer.samsung.com/privilege/network.public': { call: 'webapis?.network', file: 'src/state/network.ts' },
};

test('config.xml declares only the privileges the code needs', () => {
  const declared = [...read('config.xml').matchAll(/<tizen:privilege name="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...declared].sort(), Object.keys(NEEDED).sort());
});

test('each privilege has its call in its file', () => {
  for (const [privilege, { call, file }] of Object.entries(NEEDED)) {
    assert.ok(read(file).includes(call), `${privilege}: ${call} in ${file}`);
  }
});

test('config.xml grants network access to every host, once', () => {
  // The TV denies every request without an access element (W3C WARP); the
  // viewer types the server's address, so the origin is every host.
  const elements = [...read('config.xml').matchAll(/<access\b[^>]*>/g)].map((m) => m[0]);
  assert.equal(elements.length, 1, 'exactly one access element');
  assert.match(elements[0], /\borigin="\*"/);
});

test('the app starts no other application', () => {
  // application.launch is for starting one; the app only ends itself.
  assert.ok(!read('config.xml').includes('application.launch'));
});
