// `npm run dev`: the arrow keys and Enter stand in for the remote (AGENTS.md).
// The development build runs under React's StrictMode, which unmounts every
// component once and mounts it again; the built app, which the other screen
// tests run, does not. So this one serves the app as `npm run dev` does.
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createServer, type ViteDevServer } from 'vite';
import { serve } from '../fixtures/fakeServer';
import { SCREENS } from '../fixtures/screens';
import { focused, press } from '../fixtures/remote';

const root = resolve(import.meta.dirname, '..', '..');
let dev: ViteDevServer;
let devURL: string;

test.beforeAll(async () => {
  dev = await createServer({
    root,
    configFile: resolve(root, 'vite.config.ts'),
    logLevel: 'error',
    // A port of its own, whatever else listens on this machine.
    server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false },
  });
  await dev.listen();
  const address = dev.httpServer?.address();
  if (!address || typeof address === 'string') throw new Error('the dev server has no port');
  devURL = `http://127.0.0.1:${address.port}`;
});

test.afterAll(async () => {
  await dev?.close();
});

test('in the dev server a screen focuses its first item and the arrows move on', async ({ context, page }) => {
  // The first load has the dev server compile the app.
  test.slow();
  const home = SCREENS.find((s) => s.name === 'home')!;
  await serve(context, page, devURL, home.answers);
  await page.goto(`${devURL}${home.path}`);
  await home.drawn(page);

  await expect.poll(() => focused(page), { message: 'the screen focuses something' }).not.toBe('');
  const first = await focused(page);
  await press(page, 'down');
  await expect.poll(() => focused(page), { message: 'down moves the focus' }).not.toBe(first);
  await press(page, 'up');
  await expect.poll(() => focused(page), { message: 'up moves it back' }).toBe(first);
});
