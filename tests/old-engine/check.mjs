// The built app (dist/) in the browser engine of an older TV: a desktop
// Chromium of the version a Samsung TV of that year carries, or the content
// shell of that revision (tests/old-engine/engines.json, fetched by
// tools/old-engine/fetch.sh). It
// is driven over the DevTools protocol of that version itself, which
// Playwright no longer speaks, and with nothing but Node: the remote's keys go
// in as key events, the server is answered here from a made-up library, and
// nothing leaves the machine.
//
// What it checks, as a person would see it:
//   1. the app starts: Home is drawn, with its rail;
//   2. the arrows move the focus: into the rail and down it, and what has
//      the focus wears its outline;
//   3. search opens from its field in the bar above, its keyboard opens on
//      OK, a letter typed on it finds the library's titles, and the focus
//      stays on the keyboard;
//   4. a title's screen opens, at its head, its Play focused, and moving down
//      it pulls nothing to the top edge;
//   5. the player's screen opens that title: the stream is opened and the
//      scrub bar's pictures are asked for. The page is then a TV with a
//      stand-in for AVPlay, which these builds, without a TV's codecs, stand
//      in for;
//   6. on a server that keeps the settings with the account, settings show
//      the account's values, and a switch pressed is sent with its field
//      alone;
//   7. the account page opens with sign out focused, and the watch history
//      lists a month the arrows walk down into;
//   8. on a server that tells a person's devices of each other, the player
//      keeps the connection - a fetch read as a stream, ended here without an
//      AbortController where the engine has none -, pauses as another device
//      asks and says who did; a cut one comes back, a put-away app's is
//      closed, 12 MB read from it leave the memory as it was, and connect
//      requests without an answer leave room for other requests. The server's
//      two routes are tests/fixtures/deviceServer.ts;
//   9. on a server that takes a viewer's word on a title, RIGHT reaches the
//      menu button at the title row's end, OK opens its menu on **wrong
//      movie** under it, OK again reports, and BACK closes the menu with the
//      focus on its button;
//  10. no error reached the page on the way.
// A picture of each step is written into the folder given with --out.
//
// Usage: node tests/old-engine/check.mjs <chrome or content_shell> --expect <what it reports> [--out <dir>]
// Under Linux without a display, run it with xvfb-run.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';
import { deviceServer, framed } from '../fixtures/deviceServer.ts';

const devices = deviceServer();

const args = process.argv.slice(2);
const chrome = args[0];
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args[outAt + 1] : join(tmpdir(), 'old-engine');
// What the engine has to report itself as (engines.json's "reports"):
// anything else is not the engine named, and the check fails.
const expectAt = args.indexOf('--expect');
const expected = expectAt >= 0 ? args[expectAt + 1] : '';
if (!chrome) {
  console.error('usage: node tests/old-engine/check.mjs <chrome> --expect <what it reports> [--out <dir>]');
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const DIST = join(import.meta.dirname, '..', '..', 'dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

// A library of made-up titles, as chino-api answers it: search finds them,
// Home shows none (where the focus starts is then the search field above).
const films = Array.from({ length: 6 }, (_, i) => ({ id: `film-${i + 1}`, type: 'movie', title: `Film ${i + 1}`, year: 2001 + i }));
const API = {
  '/api/healthz': { status: 'ok' },
  '/api/config': { features: {} },
  '/api/v1/items': { items: [] },
  '/api/v1/genres': { genres: [] },
  '/api/v1/me/continue-watching': { items: [] },
  '/api/v1/me/watchlists': { lists: [] },
  '/api/v1/notices': { available: true, notices: [], unread: 0 },
  '/api/v1/search': { items: films.slice(0, 4), people: [] },
  // One title with enough on its screen to scroll, and what plays it.
  '/api/v1/items/film-1': {
    ...films[0],
    duration_ms: 888000,
    description: 'A made-up film, made up for this check.',
    genres: ['Drama'],
    cast: Array.from({ length: 12 }, (_, i) => ({ person_id: `actor-${i + 1}`, name: `Actor ${i + 1}`, role: 'actor' })),
  },
  '/api/v1/items/film-1/similar': { items: films.slice(1) },
  '/api/v1/items/film-1/progress': { position_sec: 0 },
  '/api/v1/items/film-1/play/info': { duration_ms: 888000, mode: 'packaged', default_quality: 'auto' },
  '/api/v1/items/film-1/subtitles': { subtitles: [] },
  '/api/v1/items/film-1/segments': { segments: [] },
  '/api/v1/me/stream-token': { stream_token: 'stream-1' },
};

// A Tizen TV's player, in the engine's oldest syntax: the page says it is a
// TV, and AVPlay opens, prepares and plays without a stream. What it was asked
// to open is in window.__opened.
const AVPLAY = `(function () {
  Object.defineProperty(navigator, 'userAgent', { configurable: true, get: function () {
    return 'Mozilla/5.0 (SMART-TV; Linux; Tizen 4.0) AppleWebKit/537.36 (KHTML, like Gecko) TV Safari/537.36';
  } });
  var state = 'NONE';
  var listener = null;
  window.__opened = [];
  window.__played = 0;
  window.__ready = function () { if (listener && listener.onbufferingcomplete) listener.onbufferingcomplete(); };
  window.webapis = { avplay: {
    open: function (url) { window.__opened.push(url); state = 'IDLE'; },
    close: function () { state = 'NONE'; },
    stop: function () { state = 'IDLE'; },
    prepare: function () { state = 'READY'; },
    prepareAsync: function (ok) { state = 'READY'; ok(); },
    play: function () { window.__played += 1; state = 'PLAYING'; },
    pause: function () { state = 'PAUSED'; },
    seekTo: function () {},
    getDuration: function () { return 888000; },
    getCurrentTime: function () { return 0; },
    getState: function () { return state; },
    setDisplayRect: function () {},
    setListener: function (l) { listener = l; },
    getTotalTrackInfo: function () { return []; },
    getCurrentStreamInfo: function () { return []; },
    setSelectTrack: function () {}
  } };
})();`;

/** Whether the app's page is handed out as a TV's, with the player above. */
let tv = false;
/** Every path of chino-api the app asked for. */
const asked = [];
/** The account's settings, on a server that keeps them, and each change sent. */
const settings = { audio_language: null, subtitle_language: null, auto_skip_intro: null, auto_play_next: null, countdown_seconds: 9 };
const patched = [];

async function answer(req, res) {
  if (devices.handle(req, res)) return;
  const url = new URL(req.url ?? '/', 'http://app');
  if (url.pathname.startsWith('/api/')) {
    asked.push(url.pathname);
    if (req.method === 'PATCH' && url.pathname === '/api/v1/me/settings') {
      let sent = '';
      for await (const chunk of req) sent += chunk;
      patched.push(sent);
      Object.assign(settings, JSON.parse(sent));
    }
    const body = API[url.pathname];
    res.writeHead(body ? 200 : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body ?? { error: 'not_found' }));
    return;
  }
  // The app's files as a TV holds them: every path that isn't one is the app.
  const path = decodeURIComponent(url.pathname);
  const asset = path.lastIndexOf('/assets/');
  const name = asset >= 0 ? path.slice(asset + 1) : 'index.html';
  try {
    let body = await readFile(join(DIST, normalize(name).replace(/^(\.\.[/\\])+/, '')));
    if (tv && name === 'index.html') body = String(body).replace('<head>', () => `<head><script>${AVPLAY}</script>`);
    res.writeHead(200, { 'Content-Type': TYPES[extname(name)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  }
}

const listen = (server) => new Promise((done) => server.listen(0, '127.0.0.1', () => done(server.address().port)));
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** A port nobody listens on now. */
async function freePort() {
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((done) => probe.close(done));
  return port;
}

/** The DevTools protocol of one page: send() and what the page reported. */
async function connect(port) {
  let target;
  let last = 'nothing';
  // An old engine in a container takes its time the first time it starts.
  for (let end = Date.now() + 90000; !target && Date.now() < end; ) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      last = JSON.stringify(list).slice(0, 300);
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch (err) {
      last = err instanceof Error ? `${err.message} ${err.cause ?? ''}` : String(err);
    }
    if (!target) await pause(250);
  }
  if (!target) throw new Error(`the browser opened no page to drive (it answered: ${last})`);
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = () => fail(new Error('the page refused the DevTools connection'));
  });
  let id = 0;
  const waiting = new Map();
  const errors = [];
  socket.onmessage = (message) => {
    const m = JSON.parse(String(message.data));
    if (m.id && waiting.has(m.id)) {
      const { done, fail } = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) fail(new Error(`${m.error.message}`));
      else done(m.result);
    } else if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      const text = `${d.exception?.description ?? d.text}`;
      errors.push({ text: `uncaught: ${text} (${d.url ?? ''}:${d.lineNumber})`, syntax: /SyntaxError/.test(text), url: d.url ?? '' });
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      errors.push({ text: `console.error: ${m.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`, syntax: false, url: '' });
    }
  };
  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      id += 1;
      const at = id;
      const late = setTimeout(() => {
        waiting.delete(at);
        fail(new Error(`${method} had no answer within 15 s`));
      }, 15000);
      waiting.set(at, { done: (r) => (clearTimeout(late), done(r)), fail: (e) => (clearTimeout(late), fail(e)) });
      socket.send(JSON.stringify({ id: at, method, params }));
    });
  return { send, errors, close: () => socket.close() };
}

const KEYS = {
  left: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  up: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  right: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  down: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ok: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
};

async function main() {
  const server = createServer((req, res) => void answer(req, res));
  const appPort = await listen(server);
  const origin = `http://127.0.0.1:${appPort}`;
  const debugPort = await freePort();
  const profile = mkdtempSync(join(tmpdir(), 'old-engine-'));
  const browser = spawn(
    chrome,
    [
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${profile}`,
      // The content shell's own words for the profile and the window.
      `--data-path=${profile}`,
      '--content-shell-host-window-size=1920x1080',
      '--no-sandbox',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-translate',
      '--disable-dev-shm-usage',
      // The heap as it is, and collected when the check asks, for step 8.
      '--enable-precise-memory-info',
      '--js-flags=--expose-gc',
      '--lang=en-GB',
      '--window-size=1920,1080',
      // More for a browser of today, such as --headless when it runs beside
      // the old engines: OLD_ENGINE_ARGS, split at spaces.
      ...(process.env.OLD_ENGINE_ARGS ?? '').split(' ').filter(Boolean),
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let browserLog = '';
  browser.stderr.on('data', (d) => (browserLog = (browserLog + d).slice(-8000)));

  const steps = [];
  let failed = false;
  let page;
  const step = (what, ok, more = '') => {
    if (process.env.OLD_ENGINE_DEBUG) console.error(`${ok ? 'ok' : 'FAIL'} ${what} ${more}`);
    steps.push(`${ok ? 'ok  ' : 'FAIL'} ${what}${more ? `: ${more}` : ''}`);
    if (!ok) failed = true;
    return ok;
  };

  try {
    page = await connect(debugPort);
    const { send } = page;
    const version = await (await fetch(`http://127.0.0.1:${debugPort}/json/version`)).json();
    // The content shell names no browser, only its Blink's commit.
    const engine = version.Browser || `content shell, Blink ${version['WebKit-Version']}`;
    if (!step('the engine is the one named', !!expected && engine.includes(expected), `${engine}${expected ? '' : ' (no --expect given)'}`)) return;
    await send('Runtime.enable');
    await send('Page.enable');
    // A TV's screen: 1920 × 1080 at one device pixel per CSS pixel.
    await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false, fitWindow: false });

    const evaluate = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    /** Polls `expression` until it gives something truthy, at most `ms`. */
    const until = async (expression, ms = 20000) => {
      const end = Date.now() + ms;
      for (;;) {
        const value = await evaluate(expression).catch(() => undefined);
        if (value) return value;
        if (Date.now() > end) return value;
        await pause(100);
      }
    };
    const FOCUSED = `(function () {
      var el = document.querySelector('[data-focused="true"]');
      return el ? (el.getAttribute('aria-label') || el.textContent || '').trim() : '';
    })()`;
    const focusedIs = (name, ms) => until(`${FOCUSED} === ${JSON.stringify(name)}`, ms);
    const press = async (key) => {
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...KEYS[key], nativeVirtualKeyCode: KEYS[key].windowsVirtualKeyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...KEYS[key], nativeVirtualKeyCode: KEYS[key].windowsVirtualKeyCode });
    };
    const picture = async (name) => {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(out, `${name}.png`), Buffer.from(data, 'base64'));
    };

    // A TV with this server added and one account signed in.
    await send('Page.navigate', { url: `${origin}/` });
    // Loaded from the app's origin, not the blank page it starts on.
    await until(`location.origin === ${JSON.stringify(origin)} && document.readyState === "complete"`);
    await evaluate(`(function () {
      localStorage.clear();
      var api = ${JSON.stringify(`${origin}/api`)};
      localStorage.setItem('chino.serverConfig', JSON.stringify({ apiBase: api, issuer: api + '/issuer', clientId: 'chino',
        deviceAuthEndpoint: api + '/issuer/device', tokenEndpoint: api + '/issuer/token' }));
      localStorage.setItem('chino.auth.accounts.v1', JSON.stringify({ activeSub: 'viewer', accounts: [{ sub: 'viewer', name: 'Viewer',
        accessToken: 'token-viewer', refreshToken: 'refresh-viewer', expiresAt: Date.now() + 365 * 24 * 3600 * 1000 }] }));
      return true;
    })()`);
    await send('Page.navigate', { url: `${origin}/` });

    // 1. It starts: Home and its rail are drawn.
    const started = await until(`!!document.querySelector('nav [aria-label="Settings"]')`);
    await picture('1-home');
    if (!step('Home is drawn with its rail', !!started, started ? '' : 'the screen stays blank')) return;
    // In the app's colours: the rail's background and border, its mark.
    const colours = await evaluate(`(function () {
      var nav = getComputedStyle(document.querySelector('nav'));
      var mark = getComputedStyle(document.querySelector('nav span'));
      return nav.backgroundColor + ' ' + nav.borderRightColor + ' ' + mark.color;
    })()`);
    step('the rail is drawn in the app\'s colours', colours === 'rgb(11, 15, 25) rgb(42, 49, 66) rgb(88, 166, 255)', colours);

    // 2. The arrows move the focus: into the rail, and down it; and what has
    // the focus wears the outline.
    await press('left');
    await press('down');
    step("LEFT then DOWN: the focus is on the rail's Home", !!(await focusedIs('Home')), await evaluate(FOCUSED));
    const ring = await evaluate(`(function () {
      var el = document.querySelector('[data-focused="true"]');
      if (!el) return 'nothing focused';
      var s = getComputedStyle(el);
      return s.outlineStyle + ' ' + s.outlineWidth + ' ' + s.outlineColor;
    })()`);
    step('what has the focus wears the outline', /^solid 3px rgb\(88, 166, 255\)$/.test(ring), ring);
    await press('down');
    step('DOWN: the focus moves on to Movies', !!(await focusedIs('Movies')), await evaluate(FOCUSED));
    await picture('2-rail');

    // 3. Search: its field in the bar above, OK opens it.
    await press('up');
    await press('up');
    // The focus is polled, as every other step reads it: a single read that
    // lagged a key would press Right once more than needed and pass the field.
    let onField = !!(await focusedIs('Search movies, shows…', 2000));
    for (let i = 0; i < 4 && !onField; i++) {
      await press('right');
      onField = !!(await focusedIs('Search movies, shows…', 2000));
    }
    if (!step('UP and RIGHT reach the search field', onField, await evaluate(FOCUSED))) return;
    await press('ok');
    step('OK opens search', !!(await until('location.pathname === "/search"')), await evaluate('location.pathname'));
    await focusedIs('Search movies, shows…');
    await press('ok');
    const keyboard = await until(`!!document.querySelector('[data-focus-layer]') && ${FOCUSED} === '1'`);
    if (!step('OK on the field opens the keyboard on its first key', !!keyboard, await evaluate(FOCUSED))) return;
    // From "1" to "f": two rows down, three keys right.
    for (const key of ['down', 'down', 'right', 'right', 'right']) await press(key);
    step('the arrows walk the keyboard to "f"', !!(await focusedIs('f')), await evaluate(FOCUSED));
    await press('ok');
    const results = await until(`(function () {
      var h = Array.prototype.slice.call(document.querySelectorAll('h1, h2, h3'));
      return h.some(function (el) { return /4 results for/.test(el.textContent || ''); });
    })()`);
    await picture('3-search');
    step('the letter typed finds the library\'s four titles', !!results);
    step('the focus stays on the key typed', (await evaluate(FOCUSED)) === 'f', await evaluate(FOCUSED));

    // 4. A title's screen. Its heading is where the screen opened, and what
    // the focus moves to below is brought in without being pulled to the top.
    const heading = `(function () {
      var h = document.querySelector('h1');
      return h && h.textContent === 'Film 1' ? Math.round(h.getBoundingClientRect().top) : null;
    })()`;
    await send('Page.navigate', { url: `${origin}/detail/film-1` });
    const onPlay = !!(await focusedIs('Play'));
    await picture('4-title');
    if (!step("a title's screen is drawn with Play focused", onPlay, await evaluate(FOCUSED))) return;
    await pause(500);
    const head = await evaluate(heading);
    step('it opens at its head, its title in view', head !== null && head >= 0, `heading at ${head}`);
    await press('down');
    await pause(500);
    const below = await evaluate(`(function () {
      var el = document.querySelector('[data-focused="true"]');
      if (!el) return null;
      var r = el.getBoundingClientRect();
      return { name: (el.getAttribute('aria-label') || el.textContent || '').trim(), top: Math.round(r.top), bottom: Math.round(r.bottom), screen: window.innerHeight };
    })()`);
    await picture('5-title-down');
    const at = below ? `"${below.name}" from ${below.top} to ${below.bottom} of ${below.screen}` : 'nothing focused';
    step('DOWN leaves Play', !!below && below.name !== 'Play', at);
    // What has the focus grows a little once it is there: a few pixels.
    step('it is brought in whole, not to the top edge', !!below && below.top > 100 && below.bottom <= below.screen + 4, at);

    // 5. The player.
    tv = true;
    await send('Page.navigate', { url: `${origin}/player/film-1` });
    const opened = await until('!!window.__opened && window.__opened.length > 0 && window.__opened[0]');
    step("the player opens the title's master with the stream token", /film-1\/play\/master\.m3u8\?.*stream=stream-1/.test(String(opened)), String(opened));
    step('the player is told to play', !!(await until('window.__played > 0')));
    await evaluate('window.__ready && window.__ready()');
    const drawn = !!(await until(`(function () {
      var h = document.querySelector('h1');
      return !!h && h.textContent === 'Film 1';
    })()`));
    await picture('6-player');
    step("the player's screen is drawn with the title", drawn);
    const pictures = '/api/v1/items/film-1/play/trickplay/thumbnails.vtt';
    for (let i = 0; i < 100 && asked.indexOf(pictures) < 0; i++) await pause(100);
    step("the scrub bar's pictures are asked for", asked.indexOf(pictures) >= 0);

    // 6. A server that keeps the settings with the account.
    API['/api/config'] = { features: { playback_settings: true } };
    API['/api/v1/me/settings'] = settings;
    API['/api/v1/subtitles/languages'] = { languages: ['en'] };
    await send('Page.navigate', { url: `${origin}/settings` });
    const shown = !!(await until(`Array.prototype.slice.call(document.querySelectorAll('div')).some(function (el) { return el.textContent === '9 s'; })`));
    await picture('7-settings');
    step("settings show the account's countdown", shown);
    // Watch history, Audio, Subtitles, then the first switch.
    for (let i = 0; i < 8 && (await evaluate(FOCUSED)) !== 'Auto-skip intros'; i++) {
      const at = await evaluate(FOCUSED);
      await press('down');
      await until(`${FOCUSED} !== ${JSON.stringify(at)}`);
    }
    step('DOWN reaches the first switch', !!(await focusedIs('Auto-skip intros')), await evaluate(FOCUSED));
    await press('ok');
    for (let i = 0; i < 100 && patched.length === 0; i++) await pause(100);
    step('a switch pressed is sent with its field alone', patched.join(' ') === '{"auto_skip_intro":false}', patched.join(' '));

    // 7. The pages behind settings' rows.
    const title = `(function () {
      var h = document.querySelector('h1');
      return h ? h.textContent : '';
    })()`;
    await send('Page.navigate', { url: `${origin}/settings/account` });
    const account = !!(await focusedIs('sign out'));
    await picture('8-account');
    step('the account page is drawn with sign out focused', account && (await evaluate(title)) === 'account', await evaluate(FOCUSED));
    API['/api/v1/me/viewings/months'] = { months: [{ month: '2026-11', count: 1 }] };
    API['/api/v1/me/viewings'] = { count: 1, items: [{ ...films[0], watched_at: '2026-11-05T12:00:00Z' }] };
    await send('Page.navigate', { url: `${origin}/settings/history` });
    step('the watch history opens with its first chip focused', !!(await focusedIs('all')), await evaluate(FOCUSED));
    // Its year, its month, then the month's one row.
    const row = '5, Film 1, 2001';
    for (let i = 0; i < 4 && (await evaluate(FOCUSED)) !== row; i++) {
      const at = await evaluate(FOCUSED);
      await press('down');
      await until(`${FOCUSED} !== ${JSON.stringify(at)}`, 5000);
    }
    const listed = !!(await focusedIs(row, 5000));
    await picture('9-history');
    step("DOWN reaches the month's row", listed, await evaluate(FOCUSED));

    // 8. Another of the person's devices.
    API['/api/config'] = { features: { devices: true } };
    /** Waits for what the stand-in has seen, at most `ms`. */
    const seen = async (what, ms = 20000) => {
      for (const end = Date.now() + ms; Date.now() < end; await pause(100)) {
        const value = what();
        if (value) return value;
      }
      return what();
    };
    const connection = (n) => seen(() => devices.connections[n]);
    const answered = (id) => seen(() => devices.answers.find((a) => a.id === id)?.body);
    const says = (text) => `document.body.textContent.indexOf(${JSON.stringify(text)}) >= 0`;

    await send('Page.navigate', { url: `${origin}/player/film-1` });
    await until('!!window.__opened && window.__played > 0');
    await evaluate('window.__ready && window.__ready()');
    const first = await connection(0);
    const signal = await evaluate('typeof AbortController');
    step('the app connects, as this TV', first?.authorization === 'Bearer token-viewer' && first.body.device.kind === 'tv', `AbortController: ${signal}`);
    // The player takes asks once its picture is there.
    await until(`!!document.querySelector('[aria-label="Pause"]')`);
    const paused = await answered(first.ask({ do: 'pause' }));
    step('an ask read from the open answer pauses the player', paused?.done === true && paused.state === 'paused', JSON.stringify(paused));
    step('the player says who asked', !!(await until(says("from Alex's phone"), 5000)));
    step('the focus is on Play', !!(await focusedIs('Play', 5000)), await evaluate(FOCUSED));
    await picture('10-asked');

    first.cut();
    const second = await connection(1);
    step('a connection that was cut is opened again', !!second);
    const played = second && (await answered(second.ask({ do: 'play' })));
    step('and asked over', played?.done === true && played.state === 'playing', JSON.stringify(played));

    const visibility = (state) =>
      evaluate(`(function () {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return ${JSON.stringify(state)}; } });
        document.dispatchEvent(new Event('visibilitychange'));
        return true;
      })()`);
    await visibility('hidden');
    step('put away, the app lets its stream go', !!(await seen(() => second?.closed, 5000)));
    await visibility('visible');
    const third = await connection(2);
    step('back, it connects anew', !!third);

    await send('Page.navigate', { url: `${origin}/settings` });
    const fourth = await connection(3);
    await until(says('Show on my other devices'));
    const said = framed('device', { ref: 'd_other', name: 'Another device', playing: { title: 'x'.repeat(900) } });
    const sendAll = async (mb) => {
      for (let i = 0; i < mb; i++) {
        fourth.write(said.repeat(Math.ceil(1000000 / said.length)));
        await answered(fourth.ask({ do: 'pause', until: devices.now() + 60000 }));
      }
    };
    const heap = () => evaluate('(gc(), gc(), performance.memory.usedJSHeapSize)');
    await sendAll(1);
    const before = await heap();
    await sendAll(12);
    const grown = (await heap()) - before;
    step('12 MB read from the connection leave the memory as it was', grown < 4000000, `${Math.round(grown / 1024)} kB more`);

    // A connect request without an answer. Put away and back, eight times over:
    // an engine that can't end it has six requests to a server, so it must not
    // open one more each time, and everything else still gets through.
    devices.mute = true;
    const had = devices.connections.length;
    for (let i = 0; i < 8; i++) {
      await visibility('hidden');
      await visibility('visible');
      await pause(200);
    }
    await evaluate(`(function () {
      window.__through = 0;
      fetch(${JSON.stringify(`${origin}/api/healthz`)}, { cache: 'no-store' }).then(function (res) { window.__through = res.status; });
      return true;
    })()`);
    const through = await until('window.__through', 5000);
    const open = devices.connections.slice(had).filter((c) => !c.closed);
    step('unanswered connect requests leave room for other requests', through === 200 && open.length === 1, `${through || 'no answer'}, ${open.length} open`);
    devices.mute = false;
    // Only there is the one that is open one the app has given up.
    if (signal === 'undefined' && open[0]) {
      const before = devices.connections.length;
      open[0].answer();
      const gone = !!(await seen(() => open[0].closed, 5000));
      step('the late answer is let go, and the next try follows', gone && !!(await connection(before)));
    }

    // 9. A server that takes a viewer's word on a title (6.C31).
    API['/api/config'] = { features: { wrongTitle: true } };
    API['/api/v1/items/film-1/wrong'] = { state: 'reported' };
    await send('Page.navigate', { url: `${origin}/detail/film-1` });
    await focusedIs('Play');
    const more = 'more for Film 1';
    await until(`!!document.querySelector('[aria-label="${more}"]')`);
    for (let i = 0; i < 6 && (await evaluate(FOCUSED)) !== more; i++) {
      const at = await evaluate(FOCUSED);
      await press('right');
      await until(`${FOCUSED} !== ${JSON.stringify(at)}`, 5000);
    }
    step("RIGHT reaches the menu button at the title row's end", !!(await focusedIs(more, 5000)), await evaluate(FOCUSED));
    await press('ok');
    step('OK opens its menu on wrong movie', !!(await focusedIs('wrong movie', 5000)), await evaluate(FOCUSED));
    const hangs = await evaluate(`(function () {
      var card = document.querySelector('[data-wrong-menu]').getBoundingClientRect();
      var button = document.querySelector('[aria-label="${more}"]').getBoundingClientRect();
      return { under: Math.round(card.top - button.bottom), right: Math.round(card.right - button.right), width: Math.round(card.width) };
    })()`);
    step('the menu hangs under its button', hangs.under >= 0 && hangs.under < 16 && Math.abs(hangs.right) <= 2 && hangs.width < 700, JSON.stringify(hangs));
    await press('ok');
    const reported = !!(await focusedIs('wrong movie · reported', 5000));
    step('OK on it reports, the menu open', reported && asked.indexOf('/api/v1/items/film-1/wrong') >= 0, await evaluate(FOCUSED));
    await picture('11-wrong-movie');
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, key: 'XF86Back', windowsVirtualKeyCode: 10009, nativeVirtualKeyCode: 10009 });
    }
    const closed = !!(await focusedIs(more, 5000));
    step('BACK closes the menu, the focus on its button', closed && !(await evaluate(`!!document.querySelector('[data-wrong-menu]')`)), await evaluate(FOCUSED));
  } catch (err) {
    step('the check ran', false, err instanceof Error ? err.message : String(err));
  } finally {
    if (page) {
      // An engine that runs module scripts but can't read today's (Chromium
      // 61 to 63: no import.meta) stops at their syntax, in the page and in
      // the module entry; the build then loads the classic script. Those
      // errors, and only those, are set aside where the classic script ran.
      const classic = await page
        .send('Runtime.evaluate', { expression: 'typeof System === "object"', returnByValue: true })
        .then((r) => r.result.value === true, () => false);
      const moduleScript = (e) =>
        classic && e.syntax &&
        ((e.url.startsWith(`${origin}/`) && !e.url.includes('/assets/')) || (/\/assets\/index-[^/]*\.js$/.test(e.url) && !e.url.includes('-legacy')));
      const setAside = page.errors.filter(moduleScript);
      const errors = page.errors.filter((e) => !moduleScript(e));
      if (setAside.length > 0) steps.push(`     set aside: ${setAside.length} syntax errors of the module script, which this engine can't read; it runs the classic one`);
      step('no error reached the page', errors.length === 0, errors.slice(0, 5).map((e) => e.text).join(' | '));
      page.close();
    }
    browser.kill('SIGTERM');
    server.close();
    await pause(300);
    rmSync(profile, { recursive: true, force: true });
    console.log(steps.join('\n'));
    if (failed && browserLog) console.log(`--- the browser's last words:\n${browserLog}`);
    process.exit(failed ? 1 : 0);
  }
}

void main();
