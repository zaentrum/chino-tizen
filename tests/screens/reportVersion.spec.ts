// The version a bug report names is the one settings' about shows, the
// widget's in config.xml, as the built app has it; a report the TV kept is
// sent with the version it was made with.
import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Route } from '@playwright/test';
import { versionOf } from '../../src/lib/appVersion';
import { serve, type Answers } from '../fixtures/fakeServer';
import { expectFocused } from '../fixtures/remote';

const VERSION = versionOf(readFileSync(new URL('../../config.xml', import.meta.url), 'utf8'));
const PENDING = 'chino.feedback.pending.v1';

/** A server that takes reports, answering each with `status`; `versions`
 *  gets the app_version of each one posted. */
function reports(status: number) {
  const versions: string[] = [];
  const answers: Answers = {
    '/api/config': { body: { features: { feedback: true } } },
    '/api/v1/feedback': (route: Route) => {
      versions.push(/"app_version":"([^"]*)"/.exec(route.request().postData() ?? '')?.[1] ?? '');
      return { status, body: { id: 482, duplicate: false } };
    },
  };
  return { answers, versions };
}

/** The app_version of each report the TV keeps. */
const keptVersions = (page: Page) =>
  page.evaluate(
    (key) => (JSON.parse(localStorage.getItem(key) ?? '[]') as { context: { app_version?: string } }[]).map((r) => r.context.app_version),
    PENDING,
  );

test('a crash report names the version of config.xml, as it is sent and as it is kept', async ({ context, page, baseURL }) => {
  const s = reports(500);
  await serve(context, page, baseURL!, s.answers);
  await page.goto('/settings');
  await expectFocused(page, 'Viewer');
  expect(VERSION).not.toBe('');
  await page.evaluate(() => window.dispatchEvent(new ErrorEvent('error', { error: new TypeError('made up'), message: 'made up' })));
  await expect.poll(() => s.versions).toEqual([VERSION]);
  expect(await keptVersions(page)).toEqual([VERSION]);
});

test('a crash report kept before an update is sent with the version it was made with', async ({ context, page, baseURL }) => {
  const s = reports(200);
  await serve(context, page, baseURL!, s.answers);
  await page.addInitScript((key) => {
    const report = { kind: 'crash', title: 'made up', description: 'x', context: { app_version: '0.0.9' }, account: 'viewer' };
    localStorage.setItem(key, JSON.stringify([report]));
  }, PENDING);
  await page.goto('/settings');
  await expect.poll(() => s.versions).toEqual(['0.0.9']);
  await expect.poll(() => keptVersions(page)).toEqual([]);
});
