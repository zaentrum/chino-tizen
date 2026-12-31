# chino-tizen

chino's app for Samsung TVs with Tizen 4.0 and later: a React and TypeScript
web app, built with Vite and packaged as a Tizen `.wgt`. It follows
chino-web's screens and rules, ported rather than shared, and adds what a TV
needs: Samsung's AVPlay player (hls.js where AVPlay is missing), a focus engine
for the remote's D-pad (`src/tv/`) and sign-in by a device code (RFC 8628). The
app carries no server address: the person adds one on the TV, and the app
talks to that server's chino-api under `/api/` and signs in with the OpenID
Connect issuer the server names.
How a change is proposed and what a pull request has to pass is in the
[guide to contributing](https://github.com/zaentrum/.github/blob/main/CONTRIBUTING.md);
what may be built is in [building from the specification](https://github.com/zaentrum/zaentrum/blob/main/AGENTS.md).

## Build

```sh
npm ci
npm run build    # tsc --noEmit, then vite build into dist/
```

The workflow's `build` job builds with Node 24, and `package-wgt` runs `npm ci`
and the build on Node 20; `package.json` names no engine. The bundle is
built twice by `@vitejs/plugin-legacy`: a module script for today's engines,
and a classic script for those that can't run it, down to Chromium 56, the
engine of the oldest TVs the app supports (Tizen 4.0, 2018;
`tools/oldest-engine.js`), written in that engine's syntax and filled in with
what it lacks of what the app uses. What it doesn't fill in, such as
`AbortController` and `ResizeObserver`, the app has to check for where it
uses it. The `.wgt` needs the
Tizen Studio CLI (`tizen`) on the PATH and a security profile with an author
and a distributor certificate:

```sh
TIZEN_PROFILE=<profile> bash tools/package-wgt.sh   # npm run build, then .buildResult/Chino.wgt
```

The workflow's `package-wgt` job runs it through `tools/ci-package-wgt.sh`,
which installs the CLI and writes the profile, on a push to `main` and only
with an author certificate and its password held as repository secrets.

The app's two typefaces are in its bundle (`src/fonts/`, declared in
`src/index.css`), and the app asks no other host for anything: Inter for
text, JetBrains Mono for headings, the faces and versions Android TV bundles.
Inter 4.001 is Android TV's variable file, cut into static faces at the four
weights it draws (400, 500, 600 and 700, optical size 14) with fontTools'
instancer; JetBrains Mono 2.305 is Android TV's four static faces (400, 500,
700 and 800) as they are. All eight are WOFF2, which TVs read since Chromium
36. Their licences, the SIL Open Font License, are in `public/licenses/` and
go into the package with the build. A weight the app uses that no face has
is drawn in the nearest heavier one: a semibold heading in JetBrains Mono's
700, as on Android TV.

## Test

```sh
npm test         # node --test src/lib/*.test.ts tools/*.test.js
```

`.github/workflows/ci.yml` runs `npm ci`, `npm test` and `npm run build` on
every pull request and on `main` (job `build`), beside its `neutrality-shared`
job.

The screen tests run the built app in Chromium at a TV's 1920 × 1080, driven
by the remote's keys:

```sh
npx playwright install chromium   # once
npm run build && npm run build:harness && npm run test:screens
```

`tests/fixtures/serve.mjs` serves `dist/`, and under `/harness/` the
templates' harness (`tests/harness/`, built into `dist-harness/`): one
contribution of the server's addons in its place, drawn by the app's own
components and wiring. `tests/fixtures/fakeServer.ts` answers chino-api and
portal-api from what each test sets, refuses every request elsewhere, and
starts the app with a server and one account signed in;
`tests/fixtures/addons.ts` answers what portal-api answered with the sample
addon installed (`tests/fixtures/recorded/`, recorded for chino-web), and
`tests/fixtures/library.ts` a library of made-up titles and people;
`tests/fixtures/remote.ts` sends the remote's keys as real key events (BACK as
a raw key event with its code, a held key as repeated keydowns);
`tests/fixtures/oldEngine.ts` hands the page the app's stylesheets without
what the engines of older TVs don't know, or takes it out of the page's own;
`tests/fixtures/screens.ts` opens each screen with something on it. The workflow's `screens` job
type-checks them (`npm run typecheck:tests`) and runs them on Linux, where the
goldens are made: one may differ from what is drawn by 20 pixels, fewer than
the shortest label takes, and a missing one fails. A pixel differs from a
colour threshold of 0.005 on, under every step between two of the theme's
surfaces and borders, so that one drawn for another fails. What was drawn is in
the run's artifact, to be looked at and committed: one that differs in
`test-results/` (`...-actual.png`), a missing one under its own name in
`tests/screens/__screenshots__/`. The goldens committed are those CI's Linux
made; a run on another system makes and compares only its own, which are not
committed.
Node runs the TypeScript itself, which takes Node 22.18 or later. The tests
cover the modules in `src/lib/` and need no TV and no server: those that ask
chino-api or portal-api are handed a fake `fetch`, and `caps.test.ts` fakes
what the TV reports about itself.

The built app also runs in the browser engines of older TVs, the versions of
desktop Chromium that Samsung's TVs of 2018 to 2021 carry (56, 63, 69 and
76, `tests/old-engine/engines.json`): one opens `dist/`, the remote's keys
move the focus into the rail and down it, and open search, whose keyboard
types a letter that finds titles; then a title's screen is opened and moved
down, and the player on that title, with a stand-in for AVPlay; last, settings
on a server that keeps them with the account show a value of the account's,
and a switch pressed is sent. On a server that tells a person's devices of
each other, the app then keeps that connection open, pauses as another device
asks and lets go of the stream when it is put away, and what has been read of
it is not kept. On a server that takes a viewer's word on a title, it opens
the menu at the end of a title's row, reports and closes it again.
`tests/old-engine/check.mjs` drives it over
the engine's own DevTools protocol with Node alone. The connection's two
routes, for this check, the screen tests and the unit tests, are a stand-in
that keeps its answer open (`tests/fixtures/deviceServer.ts`). The engines are Linux
x86-64 builds, fetched by revision; Chromium 56's browser stops on start on
today's Linux, so that revision runs in its content shell, the same Blink and
V8. The workflow's `old-engine` job runs one per engine on Ubuntu 22.04, the
last with the libraries the oldest link; on such a machine:

```sh
bash tools/old-engine/deps.sh     # once, as root
npm run build && bash tools/old-engine/run.sh 56
```

## Run it

In a desktop browser, `npm run dev` serves the app on `http://localhost:5173`.
The TV's APIs are missing there: the player is hls.js, and the arrow keys and
Enter stand in for the remote; its Back key has no counterpart on the keyboard.
Add Server goes no further than its first request: chino-api answers
`/api/healthz` without a CORS header, so the browser withholds the answer and
the app says it couldn't reach the server. Sign-in and playback take the
emulator or a TV.

Install the package on the Tizen Studio TV emulator, or on a Samsung TV in
developer mode (in Apps, 1 2 3 4 5 on the remote, with the development
machine's address) connected with `sdb connect <tv-address>`. A TV takes a
package signed with a Samsung author and distributor certificate.

```sh
cd .buildResult && tizen install -n Chino.wgt -t <target>
```

On first launch the TV asks for the server's address, typed on its on-screen
keyboard: the reference demo
([how it is deployed](https://github.com/zaentrum/zaentrum/blob/main/docs/reference-demo.md))
or your own instance, such as `https://media.example.org`; without a scheme it
tries https, then http. The app reads `/api/healthz` and `/api/config`,
discovers the issuer that `/api/config` names, and needs its device
authorization endpoint. It signs in as the client that `/api/config` gives as
`oidcClientId.tv` (`chino` where it gives none): the TV shows a code and a
link, and the person confirms on a phone or a computer. There is no harness of
recorded answers to run the app against; the templates' harness runs only
under the screen tests, whose fake server answers it.

## What the tests leave unchecked

- Everything outside `src/lib/` that the screen tests don't drive: the
  screens, the focus engine (`src/tv/`) beyond the paths `tests/screens`
  takes, the players (`src/player/`), the address probe and the device-code sign-in
  (`src/auth/`; only its requests' time limits and what a renewal's answer
  says are tested, from `src/lib/requests.test.ts` and
  `src/lib/renewal.test.ts`), the API client (`src/api/`), the stores
  (`src/state/`) and the bug reporter (`src/feedback/`) beyond the paths
  `tests/screens` takes.
- Nothing runs on a TV or the emulator: AVPlay, the TV's decoders and its
  `webapis` are never asked.
- The unit tests' files are not type-checked: `tsconfig.json` leaves them
  out of `npm run build`, and Node only strips their types. The screen tests
  are (`tsconfig.tests.json`).
- The screen tests run in a current Chromium, not in a TV's browser engine.
  What an older engine makes of a stylesheet is tested for the addons'
  templates and the parts of their actions, and for each screen of
  `tests/fixtures/screens.ts` (`oldEngineScreens.spec.ts`: laid out the same
  without flex `gap`, `aspect-ratio`, a grid and the selectors Chromium 56
  doesn't know). The older engines run Home, the rail, search, a title's
  screen and the player's (`tests/old-engine`, the player with a stand-in for
  AVPlay: nothing plays), not the other screens, and only as desktop builds
  of the same version, not a TV's own.
- A held OK: the screen tests send a held key as keydowns, the repeats
  marked as such, and one keyup at its end. That a TV's remote hands the app
  a held OK so, and its keyup at all, is taken from the platform and not
  checked on a TV; an engine that doesn't mark repeats is covered, as the
  focus engine counts a keydown without a keyup before it as one.
- Of what the server's addons add, search has its groups, a title's screen
  its sections, the frame an addon's pages behind **more** with their
  actions, the notices a page a notice opens, and settings the group
  **addons**: each is driven by the screen tests against recorded answers,
  and once against the real portal-api and its sample addon by hand.
  A read of a contribution that its place stopped is ignored, not aborted,
  and an older TV engine that knows no cache mode may keep an addon's picture
  in its HTTP cache.
- The `.wgt` and its signing: only on a push to `main` with the certificate
  secrets.

## Before a pull request

The organisation's shared check, the workflow's `neutrality-shared` job, is the
one neutrality check.
