// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INSTALLATION_ID_KEY, installationId, tvName, UNNAMED_TV } from './device.ts';

function store(seed?: string) {
  const map = new Map<string, string>(seed === undefined ? [] : [[INSTALLATION_ID_KEY, seed]]);
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
  };
}

test("the installation id is 16 random bytes in hex, made once and kept with the app's data", () => {
  const kept = store();
  const id = installationId(kept);
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(installationId(kept), id);
  assert.equal(kept.map.get(INSTALLATION_ID_KEY), id);
  assert.equal(installationId(store('0123456789abcdef0123456789abcdef')), '0123456789abcdef0123456789abcdef');
  // What is not an id is made anew.
  assert.match(installationId(store('chino')), /^[0-9a-f]{32}$/);
  // Another installation has another.
  assert.notEqual(installationId(store()), id);
});

test('where nothing can be kept, one id lasts as long as the app', () => {
  const full = {
    getItem: () => null,
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  const id = installationId(full);
  assert.match(id, /^[0-9a-f]{32}$/);
  assert.equal(installationId(full), id);
  assert.equal(installationId(null), id);
});

test('the TV is called by the name its owner gave it, else by its model', () => {
  const model = () => 'UE55';
  assert.equal(tvName({ webapis: { network: { getTVName: () => ' Living room ' }, productinfo: { getRealModel: model } } }), 'Living room');
  const unnamed = {
    getTVName: () => {
      throw new Error('InvalidStateError');
    },
  };
  assert.equal(tvName({ webapis: { network: unnamed, productinfo: { getRealModel: model } } }), 'UE55');
  assert.equal(tvName({ webapis: { network: { getTVName: () => '' }, productinfo: { getModel: () => '24_M80' } } }), '24_M80');
  assert.equal(tvName({ tizen: { systeminfo: { getCapability: () => 'QE65' } } }), 'QE65');
  assert.equal(tvName({}), UNNAMED_TV);
});
