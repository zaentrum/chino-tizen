// Device-flow sign-in screen. Reads the connected server's config, starts an
// RFC 8628 device authorization, displays the user_code + verification_uri
// (the user opens it on their phone), and polls until approval. On success it
// fetches userinfo to populate the Account (real `sub` so re-signing the same
// user updates in place, not duplicates) and makes it active. Mirrors
// chino-androidtv ui/auth/DeviceCodeScreen.kt + AuthViewModel.kt.

import { useEffect, useRef, useState } from 'react';
import { startDeviceFlow, fetchUserInfo, bestDisplayName, DeviceAuthError } from '@/auth/deviceFlow';
import { accountFromTokens, authStore } from '@/auth/session';
import type { Account, ServerConfig, Tokens } from '@/auth/types';
import { FocusButton, OnboardingSpinner, PrivacyButton } from './shared';
import { focusKey, useRemoteKey } from '@/tv/focus';
import { Stop } from '@/lib/requests';
import { TVKey } from '@/tv/keys';
import { backOrHome, navigate, replace } from '@/router';
import { leaveApp } from '@/tv/tizen';
import { serverConfigStore } from '@/state/serverConfig';
import { forgetServer } from '@/state/forgetServer';
import { learnLock } from '@/state/accountLock';
import { qrModules } from '@/lib/qr';

/** The control that stays on the screen whatever the code does. */
const AWAY_KEY = 'sign-in-away';

type State =
  | { phase: 'starting' }
  | { phase: 'waiting'; userCode: string; verificationUri: string; verificationUriComplete?: string }
  | { phase: 'done' }
  | { phase: 'error'; message: string };

/** Human-readable copy for a terminal device-flow error. Mirrors
 *  AuthViewModel's error mapping. */
function deviceErrorMessage(e: unknown): string {
  if (e instanceof DeviceAuthError) {
    switch (e.errorCode) {
      case 'expired_token':
        return 'The code expired. Please try again.';
      case 'access_denied':
        return 'Sign-in was cancelled.';
      default:
        return `Sign-in failed: ${e.errorCode}`;
    }
  }
  return e instanceof Error ? e.message : 'Sign-in failed.';
}

/** Turns a completed device-flow token bundle + the server config into a
 *  persisted, active Account. Hits userinfo for the stable `sub`/name/email;
 *  if that round-trip fails, the `sub` is the one the token claims, so that an
 *  account signed in again stays one account, and a new one is called as the
 *  token claims. Mirrors AuthViewModel's account assembly. */
async function completeSignIn(cfg: ServerConfig, tokens: Tokens, stop: Stop): Promise<void> {
  const info = cfg.userinfoEndpoint
    ? await fetchUserInfo(cfg.userinfoEndpoint, tokens.access_token)
    : null;
  if (stop.stopped) return;
  const claimed = accountFromTokens(tokens);
  // What the TV holds of this account stays where userinfo says nothing.
  const held = authStore.getAccounts().find((a) => a.sub === claimed.sub);
  const account: Account = {
    ...claimed,
    sub: info?.sub ?? claimed.sub,
    name: info ? bestDisplayName(info) : (held?.name ?? claimed.name),
    email: info ? info.email : held?.email,
  };
  authStore.addOrUpdate(account, true);
  // With two accounts or more the TV has to know which have a code before the
  // app is ever left, not first when who's watching is next shown (3.5.5). Not
  // waited for: home opens at once.
  const onTv = authStore.getAccounts();
  if (onTv.length < 2) return;
  for (const { sub, ended } of onTv) if (!ended) void learnLock(sub);
}

/** `adding`: opened from Add account, with an account open. That account stays
 *  as it is until another is signed in, and there is no change server: the
 *  accounts on the TV are this server's. */
export default function DeviceCodeScreen({ adding = false }: { adding?: boolean }): JSX.Element {
  const [state, setState] = useState<State>({ phase: 'starting' });
  // Bumping this re-runs the start effect (retry button).
  const [attempt, setAttempt] = useState(0);
  // Stopped when the screen is left, the server is changed or a newer attempt
  // begins: then nothing more is asked and no answer signs anybody in.
  const running = useRef<Stop | null>(null);

  // cancel, and RETURN while adding an account. The sign-in under way stops
  // first: the step back takes the screen away only a moment later, and an
  // answer in that moment would sign the person in. Until it has, a second
  // press would take a second step: it does nothing.
  const left = useRef(false);
  const leave = (): void => {
    if (left.current) return;
    left.current = true;
    running.current?.stop();
    backOrHome();
  };

  // Before sign-in the app shows this screen whatever the history holds: a
  // step back would be one nobody can see, so RETURN leaves the app. Adding an
  // account, it goes back, as cancel does.
  useRemoteKey(TVKey.BACK, () => (adding ? leave() : leaveApp()));

  useEffect(() => {
    const cfg = serverConfigStore.get();
    if (!cfg) {
      // No server connected — bounce back to onboarding.
      navigate('/');
      return;
    }
    const stop = new Stop();
    running.current = stop;

    void (async () => {
      setState({ phase: 'starting' });
      try {
        const handle = await startDeviceFlow(cfg);
        if (stop.stopped) return;
        setState({
          phase: 'waiting',
          userCode: handle.user_code,
          verificationUri: handle.verification_uri,
          verificationUriComplete: handle.verification_uri_complete,
        });
        const tokens = await handle.poll(stop);
        if (stop.stopped) return;
        await completeSignIn(cfg, tokens, stop);
        if (stop.stopped) return;
        setState({ phase: 'done' });
        // Home, as the account signed in.
        if (adding) replace('/');
        else navigate('/');
      } catch (e) {
        if (stop.stopped) return;
        setState({ phase: 'error', message: deviceErrorMessage(e) });
      }
    })();

    return () => stop.stop();
  }, [attempt]);

  const cfg = serverConfigStore.get();
  const host = cfg?.apiBase?.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') ?? '';

  // change server: back to connect to a server, as settings' does. The code
  // asked for is this server's, so no more asking after it; an account kept
  // with an ended sign-in goes with the server.
  const changeServer = (): void => {
    running.current?.stop();
    forgetServer();
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-16">
      <div className="flex flex-col items-center space-y-6">
        <h1 className="font-mono text-3xl font-semibold text-text">{`sign in to ${host}`}</h1>

        {state.phase === 'starting' || state.phase === 'done' ? <OnboardingSpinner /> : null}

        {state.phase === 'waiting' ? (
          <div className="flex flex-col items-center space-y-5">
            <div className="flex items-center space-x-12">
              <PictureCode text={state.verificationUriComplete ?? state.verificationUri} />
              <div className="flex flex-col items-start space-y-4">
                <p className="text-muted">Scan this with your phone's camera, or open</p>
                <p className="font-mono text-2xl text-accent">{addressToType(state.verificationUri)}</p>
                <p className="text-muted">on a phone or a computer and enter</p>
                <CodeChips code={state.userCode} />
              </div>
            </div>
            <div className="!mt-7 flex items-center space-x-3 text-muted">
              <div className="tv-waiting-ring" aria-hidden="true" />
              <p>Waiting for you to sign in…</p>
            </div>
          </div>
        ) : null}

        {state.phase === 'error' ? (
          <div className="flex flex-col items-center space-y-4">
            <p className="max-w-xl text-center text-red">{state.message}</p>
            <FocusButton
              onEnter={() => {
                // This button goes: the focus moves on before it does.
                focusKey(AWAY_KEY);
                setAttempt((n) => n + 1);
              }}
              autoFocus
            >
              Try again
            </FocusButton>
          </div>
        ) : null}

        <FocusButton
          focusKey={AWAY_KEY}
          onEnter={adding ? leave : changeServer}
          autoFocus={state.phase !== 'error'}
          className="tv-focus-lift"
        >
          {adding ? 'cancel' : 'change server'}
        </FocusButton>

        {adding ? null : <PrivacyButton />}
      </div>
    </div>
  );
}

/** The address of the sign-in's page that takes codes, as it is shown to be
 *  typed on another device: without its https:// (figure 3.7). */
export function addressToType(uri: string): string {
  return uri.trim().replace(/^https:\/\//i, '');
}

/** The picture code: dark on white with a white margin, as cameras read it
 *  best. */
function PictureCode({ text }: { text: string }): JSX.Element | null {
  const modules = qrModules(text);
  if (!modules) return null;
  const n = modules.length;
  const cells: string[] = [];
  modules.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) cells.push(`M${x} ${y}h1v1h-1z`);
    }),
  );
  return (
    <div className="shrink-0 bg-white p-4" data-picture-code>
      <svg
        width="256"
        height="256"
        viewBox={`0 0 ${n} ${n}`}
        shapeRendering="crispEdges"
        aria-hidden="true"
      >
        <path d={cells.join('')} fill="#000" />
      </svg>
    </div>
  );
}

/** Renders each code letter in a box of its own, large enough to read from
 *  across the room; the dash between the halves stands between the boxes. */
function CodeChips({ code }: { code: string }): JSX.Element {
  return (
    <div className="flex items-center space-x-2">
      {code.trim().split('').map((c, i) =>
        c === '-' ? (
          <span key={`${c}-${i}`} className="text-4xl font-bold text-muted">
            -
          </span>
        ) : (
          <div
            key={`${c}-${i}`}
            data-code-box
            className="flex h-[4.5rem] w-14 items-center justify-center border border-border-2 bg-surface-2 font-mono text-4xl font-bold text-text"
          >
            {c}
          </div>
        ),
      )}
    </div>
  );
}
