// First-run "connect to your server" screen for the neutral self-host client.
// The user types their server address (on-screen QWERTY), or one-taps a recent.
// On submit we probe the server (bootstrapServer: healthz → /api/config → OIDC
// discovery) and, on success, persist the resolved config + record the URL in
// recents, then advance to device-flow sign-in. Mirrors chino-androidtv
// ui/onboarding/ServerSetupScreen.kt + ServerSetupViewModel.kt.

import { useState } from 'react';
import { bootstrapServer, normalize } from '@/auth/bootstrap';
import { BootstrapError, type BootstrapErrorKind } from '@/auth/types';
import KeyboardOverlay from '@/components/KeyboardOverlay';
import { FocusButton, OnboardingSpinner, PrivacyButton } from './shared';
import { focusKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { navigate } from '@/router';
import { leaveApp } from '@/tv/tizen';
import { serverConfigStore } from '@/state/serverConfig';

/** The words of connect to a server (docs/chino, getting started, 3.9). */
const SERVER_WORDS = {
  heading: 'connect to a server',
  changeHeading: 'change server',
  field: 'Server address',
  hint: 'The app adds https:// when you leave it out.',
  placeholder: 'media.example.com',
  connect: 'connect',
  recent: 'recent',
} as const;

/** The address field, to give it the focus back. */
const FIELD_KEY = 'server-address';

/** Human-readable copy per failure kind. Mirrors ServerSetupViewModel.messageFor. */
function messageFor(kind: BootstrapErrorKind): string {
  switch (kind) {
    case 'UNREACHABLE':
      return "Couldn't reach that server. Check the address and that it's online.";
    case 'NOT_CHINO':
      return "That address responded, but it doesn't look like a Chino server.";
    case 'NO_CONFIG':
      return 'Server reachable, but it didn’t return its configuration (/api/config).';
    case 'DEVICE_GRANT_UNSUPPORTED':
      return "This server’s login provider doesn’t support TV sign-in (device flow).";
    default:
      return 'Something went wrong connecting to that server.';
  }
}

interface AddServerScreenProps {
  /** Settings "Change server" entry — shows a Cancel affordance back-out. On
   *  the first-run path there's nowhere to cancel to, so leave undefined. */
  onCancel?: () => void;
  /** Whether this is the change-server variant (affects heading copy). */
  changeServer?: boolean;
}

export default function AddServerScreen({ onCancel, changeServer }: AddServerScreenProps): JSX.Element {
  const [url, setUrl] = useState('');
  const [editing, setEditing] = useState(false);
  const [probing, setProbing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The servers connected to before, as they were when the screen opened.
  const [recents] = useState(serverConfigStore.recents);

  // BACK: closes the keyboard, cancels the change-server flow where it can be
  // cancelled, else leaves the app: the app shows this screen whatever the
  // history holds, so a step back would be one nobody can see.
  useRemoteKey(TVKey.BACK, () => {
    if (editing) {
      setEditing(false);
      return;
    }
    if (onCancel) onCancel();
    else leaveApp();
  });

  const connect = async (raw: string, fromRecent = false): Promise<void> => {
    if (probing || raw.trim() === '') return;
    setProbing(true);
    setError(null);
    try {
      const config = await bootstrapServer(raw);
      serverConfigStore.set(config);
      serverConfigStore.addRecent(normalize(raw));
      // Advance to device-flow sign-in.
      navigate('/');
    } catch (e) {
      const kind = e instanceof BootstrapError ? e.kind : 'UNREACHABLE';
      setError(messageFor(kind));
      // The row lost its focus while it waited: back to the field (3.3.4).
      if (fromRecent) focusKey(FIELD_KEY);
    } finally {
      setProbing(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-16">
      <div className="flex w-[40rem] flex-col items-center space-y-5">
        <h1 className="text-3xl font-semibold text-text">
          {changeServer ? SERVER_WORDS.changeHeading : SERVER_WORDS.heading}
        </h1>

        {/* URL field — has the focus as the screen opens; OK opens the keyboard. */}
        <UrlField value={url} onEnter={() => setEditing(true)} />

        <FocusButton onEnter={() => void connect(url)} disabled={probing || url.trim() === ''} variant="primary" full>
          {probing ? 'Connecting…' : SERVER_WORDS.connect}
        </FocusButton>

        {probing ? <OnboardingSpinner /> : null}

        {error ? <p className="text-center text-red">{error}</p> : null}

        {recents.length > 0 ? (
          <div className="flex w-full flex-col items-start space-y-2">
            <span className="text-sm text-muted">{SERVER_WORDS.recent}</span>
            {recents.map((r) => (
              <FocusButton
                key={r}
                onEnter={() => {
                  setUrl(r);
                  void connect(r, true);
                }}
                disabled={probing}
                full
              >
                <span className="min-w-0 truncate">{r.replace(/^https:\/\//, '')}</span>
              </FocusButton>
            ))}
          </div>
        ) : null}

        {onCancel ? (
          <FocusButton onEnter={onCancel} disabled={probing} full>
            Cancel
          </FocusButton>
        ) : null}

        <PrivacyButton />
      </div>

      {editing ? (
        <KeyboardOverlay
          value={url}
          onChange={setUrl}
          onSubmit={() => {
            setEditing(false);
            void connect(url);
          }}
          onClose={() => setEditing(false)}
          title={SERVER_WORDS.field}
          placeholder={SERVER_WORDS.placeholder}
        />
      ) : null}
    </div>
  );
}

/** Read-only display of the typed URL, in the design system's field: its
 *  label above, its hint under. It has the focus as the screen opens; OK opens
 *  the keyboard. */
function UrlField({ value, onEnter }: { value: string; onEnter: () => void }): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus: true, focusKey: FIELD_KEY });
  return (
    <div className="w-full">
      <span id="server-field-label" className="mb-1 block text-base font-medium text-text">
        {SERVER_WORDS.field}
      </span>
      <button
        ref={ref}
        type="button"
        data-focused={focused}
        aria-labelledby="server-field-label server-field-value"
        aria-describedby="server-field-hint"
        className="tv-field flex w-full items-center rounded-lg border-2 border-border-2 bg-surface px-4 text-left text-xl outline-none"
      >
        <span id="server-field-value" className={value ? 'break-all text-text' : 'text-dim'}>
          {value || SERVER_WORDS.placeholder}
        </span>
      </button>
      <p id="server-field-hint" className="mt-1 text-sm text-muted">
        {SERVER_WORDS.hint}
      </p>
    </div>
  );
}
