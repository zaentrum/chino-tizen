// node --test (type stripping, Node >= 22.18). Excluded from the app's tsc program.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reportVersion, versionOf } from './appVersion.ts';

// Settings' about names the version the TV installs (16.C8).

test('16.C8: the version is the widget\'s in config.xml, never the XML declaration\'s', () => {
  const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<widget xmlns="x"\n  id="y" version="3.2.1" viewmodes="maximized"></widget>';
  assert.equal(versionOf(xml), '3.2.1');
  assert.equal(versionOf('<?xml version="1.0"?><widget id="y"></widget>'), '');
});

test('16.C8: the app\'s own config.xml names the version package.json does', () => {
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
  assert.equal(versionOf(read('config.xml')), (JSON.parse(read('package.json')) as { version: string }).version);
});

test('a report names the version settings show, and "dev" for a build without one', () => {
  assert.equal(reportVersion('<widget id="y" version="3.2.1"></widget>'), '3.2.1');
  assert.equal(reportVersion('<?xml version="1.0"?><widget id="y"></widget>'), 'dev');
});
