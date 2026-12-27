// Settings — the rows surface for the Tizen TV client. Integrated into the same
// shell as every other non-player screen (SideRail with Settings active + the
// TopBar) rather than a standalone page, mirroring chino-androidtv's
// ui/settings/SettingsScreen.kt.
//
// Sections (top to bottom, matching androidtv):
//   - Binge watching: auto-skip intro/credits + auto-play-next toggles and a
//     countdown stepper. All read/write through useSettings(): the account's on
//     a server that keeps them (@/state/playbackSettings), else the TV's.
//   - Audio / Subtitles: preferred-language pickers. Audio's sentinel is
//     "Original" (keep the source default → preferredAudioLang undefined);
//     subtitles' sentinel is "Off" (preferredSubtitleLang undefined). The
//     stored value is the ISO code; the sentinel maps to undefined so the
//     player treats "no preference" and "off/original" the same way the web
//     and androidtv clients do.
//   - Account: the active account name, Switch account (opens an in-screen
//     account-picker overlay), Sign out, and Delete Account (a screen of its
//     own, DeleteAccountScreen, that asks first).
//   - Server: the connected host + Change server (clears the saved server +
//     all accounts, then drops back to onboarding).
//   - Feedback: "Report a problem" → a canned-category picker overlay that
//     files through the shared bug reporter (no free text on TV).
//
// Every interactive element is a @/tv/focus focusable; BACK is wired through
// useRemoteKey (closing an open overlay first, else routing back). The whole
// page is one vertical scroll region so the focus engine's scrollIntoView keeps
// the focused row on screen as the user walks down it.

import { useEffect, useRef, useState } from 'react';
import { LogOut, Users, Server, Plus, Minus, MessageSquareWarning, Trash2, ShieldCheck } from 'lucide-react';
import { PRIVACY, PRIVACY_FROM_SETTINGS, PRIVACY_POLICY } from '@/lib/privacyWords';
import { Frame } from '@/components/Frame';
import { RAIL_SETTINGS_KEY } from '@/components/SideRail';
import { focusKey, focusedElement, useFocusable, useRemoteKey } from '@/tv/focus';
import { heldFocus } from '@/tv/heldFocus';
import { TVKey } from '@/tv/keys';
import { keepHere, leftHere, openFrom } from '@/tv/returning';
import { back, navigate } from '@/router';
import { useCoversTopBar } from '@/state/network';
import { readPlaybackSettings, useSettings } from '@/state/playbackSettings';
import { languageChoiceName } from '@/lib/accountSettings';
import { authStore, useAuth } from '@/auth/session';
import { serverConfigStore } from '@/state/serverConfig';
import {
  bugReporter,
  REPORT_CATEGORIES,
  describeReportError,
} from '@/feedback/bugReporter';
import type { FeedbackResult } from '@/api/types';
import { DIALOG_SCRIM, MENU_CARD, MENU_HEADING, MENU_LABEL, MENU_ROW, MENU_ROW_FOCUSED } from '@/components/dialogFaces';
import { ADDONS, ADDONS_SENTENCE, addonsGroup, addsText } from '@/lib/serverAdds';
import { useContributions } from '@/state/contributions';
import { HOME_ROWS, HOME_ROWS_LINE, SAVE_FAILED, rowShown } from '@/lib/homeRows';
import { homeRows, useHomeRows } from '@/state/homeRows';
import { WATCHLIST_GROUP, WATCHLIST_LINE, WATCHLIST_SAVE_FAILED, WATCHLIST_SWITCH } from '@/lib/watchlistKind';
import { watchlistKind, useWatchlistKind } from '@/state/watchlistKind';

// Shared ISO-639-1 choices offered by both language pickers. The leading
// sentinel differs: subtitles offer "Off" (disable), audio offers "Original"
// (keep the source's default track). Mirrors androidtv LANG_CHOICES.
const LANG_CHOICES: { code: string; name: string }[] = [
  { code: 'en', name: 'English' },
  { code: 'de', name: 'Deutsch' },
  { code: 'fr', name: 'Français' },
  { code: 'es', name: 'Español' },
  { code: 'it', name: 'Italiano' },
  { code: 'ja', name: '日本語' },
  { code: 'pt', name: 'Português' },
  { code: 'nl', name: 'Nederlands' },
];
/** Switch account, by the key the focus is given back by. */
const SWITCH_ACCOUNT_KEY = 'settings-switch-account';
/** The first setting, where settings open, and home's first switch. */
const FIRST_SETTING_KEY = 'settings-first-setting';
const HOME_FIRST_KEY = 'settings-home-first';
/** Report a problem, by the key the focus is given back by. */
const REPORT_KEY = 'settings-report';
/** Delete Account, by the key the focus is given back by. */
const DELETE_ACCOUNT_KEY = 'settings-delete-account';
/** From when a category of a report takes an OK, counted from the overlay's
 *  opening: a double OK on Report a problem would otherwise file a report
 *  nobody read. */
const CATEGORY_AFTER_MS = 400;

// Sentinel code maps to `undefined` in the store (no preference). 'off' for
// subtitles, 'orig' for audio — the value never persists, it's just the
// selected pill when the stored preference is empty.
const SUB_LANGS = [{ code: 'off', name: 'Off' }, ...LANG_CHOICES];
const AUDIO_LANGS = [{ code: 'orig', name: 'Original' }, ...LANG_CHOICES];

export default function SettingsScreen(): JSX.Element {
  const { settings, set, refused } = useSettings();
  const { account, accounts, signOut } = useAuth();
  // The account's playback settings (16.C34), read as settings open; a change
  // the server refused is said under its group.
  useEffect(() => {
    readPlaybackSettings();
  }, []);
  const notSaved = (...fields: string[]) =>
    fields.some((field) => refused.indexOf(field) >= 0) ? <NotSaved /> : null;

  // At most one overlay is open at a time. BACK closes the open overlay first,
  // then (when none is open) routes back to the previous screen.
  const [overlay, setOverlay] = useState<'report' | 'accounts' | null>(null);

  // Back from where one of the account's buttons led — Add account, Delete
  // Account — with nothing done there: the focus is on that button again
  // (@/tv/returning).
  const [ledFrom] = useState(() => {
    const left = leftHere().focus;
    return left === SWITCH_ACCOUNT_KEY || left === DELETE_ACCOUNT_KEY ? left : null;
  });
  useEffect(() => {
    if (ledFrom) keepHere({ focus: undefined });
  }, [ledFrom]);

  // The account's choice of home's rows (16.C28), kept by the server: read as
  // settings open; a switch is busy while it is read or a change is saved.
  const choice = useHomeRows();
  useEffect(() => {
    void homeRows.read();
  }, []);
  // The account's Separate movies and shows (16.C25), kept by the server too.
  const kind = useWatchlistKind();
  useEffect(() => {
    void watchlistKind.read();
  }, []);
  // Opened from home's "manage home": the focus goes to the group (4.C26).
  const atHome = window.location.search.indexOf('group=home') >= 0;

  // Settings open with the focus on their first setting, or on the button
  // that led away. Opened from "manage home", the group home shows once the
  // server has said it offers the choice: the focus goes there then, unless
  // it was moved meanwhile.
  const held = useRef(heldFocus());
  useEffect(() => {
    held.current.hold(ledFrom ? [ledFrom, FIRST_SETTING_KEY] : [FIRST_SETTING_KEY]);
  }, [ledFrom]);
  useEffect(() => {
    if (atHome && !ledFrom && choice.offered === true) held.current.put(() => focusKey(HOME_FIRST_KEY));
  }, [atHome, ledFrom, choice.offered]);

  // An overlay that closes gives the focus back to the button that opened it.
  const openedBy = useRef('');
  useEffect(() => {
    if (overlay) {
      openedBy.current = overlay === 'report' ? REPORT_KEY : SWITCH_ACCOUNT_KEY;
      return;
    }
    if (openedBy.current) {
      focusKey(openedBy.current);
      openedBy.current = '';
    }
  }, [overlay]);

  useRemoteKey(TVKey.BACK, () => {
    if (overlay) {
      setOverlay(null);
      return;
    }
    back();
  });

  // On a row of what the server's addons add, LEFT goes to the rail, as from
  // settings' other rows, and RIGHT stays: nothing is beside a row, and the
  // engine's nearest item to either side lies far up the page.
  useRemoteKey([TVKey.LEFT, TVKey.RIGHT], (e) => {
    if (!focusedElement()?.closest('[data-addons-group]')) return;
    e.preventDefault();
    if ((e.keyCode || e.which) === TVKey.LEFT) focusKey(RAIL_SETTINGS_KEY);
  });

  // Connected-server host (no scheme/path) for the Server row subtitle.
  const host = serverConfigStore.get()?.apiBase
    ?.replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');

  // Change server: the saved server's OIDC issuer no longer matches the next
  // one, so the existing accounts' tokens are useless — clear both, then drop
  // back to onboarding (App.tsx renders Add-Server when no server is
  // configured). Mirrors androidtv's onChangeServer contract.
  const changeServer = (): void => {
    serverConfigStore.clear();
    for (const a of accounts) authStore.remove(a.sub);
    navigate('/');
  };

  return (
    <Frame
      current="settings"
      grows
      layer={
        <>
          {overlay === 'report' ? <ReportProblemDialog onClose={() => setOverlay(null)} /> : null}
          {overlay === 'accounts' ? <SwitchAccountDialog onClose={() => setOverlay(null)} /> : null}
        </>
      }
    >
      <div className="flex-1 overflow-y-auto px-12 py-8">
        <h1 className="mb-8 text-4xl font-bold">Settings</h1>

        {/* Settings are read line by line: UP and DOWN go to the next line
            of controls, so that a row as wide as the page is never reached
            past a shorter line of chips. */}
        <div className="flex max-w-3xl flex-col space-y-8" data-focus-lines="">
          <Section
            title="Binge watching"
            subtitle="Skip recurring parts back-to-back without leaving the player. A short countdown gives you a chance to cancel before each skip fires."
          >
            <ToggleRow
              focusKey={FIRST_SETTING_KEY}
              label="Auto-skip intros & recaps"
              help={'Skips the title sequence and any "Previously on…" recap at the top of an episode.'}
              value={settings.autoSkipIntro}
              onChange={(v) => set({ autoSkipIntro: v })}
            />
            <ToggleRow
              label="Auto-skip credits"
              help="Skips the closing credits at the end of an episode."
              value={settings.autoSkipCredits}
              onChange={(v) => set({ autoSkipCredits: v })}
            />
            <ToggleRow
              label="Auto-play next episode"
              help="Starts the next episode automatically when credits roll."
              value={settings.autoPlayNext}
              onChange={(v) => set({ autoPlayNext: v })}
            />
            <StepperRow
              label="Countdown before auto-skip"
              help="Seconds the countdown stays on screen before the player skips. Shorter feels snappier; longer gives more time to cancel."
              value={settings.skipCountdownSec}
              suffix="s"
              min={1}
              max={15}
              onChange={(v) => set({ skipCountdownSec: v })}
            />
            {notSaved('auto_skip_intro', 'auto_play_next', 'countdown_seconds')}
          </Section>

          <Section
            title="Audio"
            subtitle="Default audio language. Picks the closest matching track on each item. Original keeps whatever the source marks as the default track."
          >
            <LangPickerRow
              key={account?.sub}
              options={AUDIO_LANGS}
              sentinel="orig"
              value={settings.preferredAudioLang}
              onChange={(code) => set({ preferredAudioLang: code })}
            />
            {notSaved('audio_language')}
          </Section>

          <Section
            title="Subtitles"
            subtitle="Your subtitle language. Subtitles in it come on by default when a title's audio is in another language. Off keeps them off by default. Forced subtitles, for the lines a title's audio has in another language, come on either way."
          >
            <LangPickerRow
              key={account?.sub}
              options={SUB_LANGS}
              sentinel="off"
              value={settings.preferredSubtitleLang}
              onChange={(code) => set({ preferredSubtitleLang: code })}
            />
            {notSaved('subtitle_language')}
          </Section>

          {kind.offered === true ? (
            <Section title={WATCHLIST_GROUP}>
              <ToggleRow
                label={WATCHLIST_SWITCH}
                help={WATCHLIST_LINE}
                value={kind.on}
                busy={kind.reading || kind.saving}
                onChange={(on) => void watchlistKind.set(on)}
              />
              {kind.failed ? (
                <p role="alert" data-banner="" className="mx-5 mb-2 border border-signal-amber bg-signal-amber/10 px-4 py-3 text-lg text-text">
                  {WATCHLIST_SAVE_FAILED}
                </p>
              ) : null}
            </Section>
          ) : null}

          {choice.offered === true ? (
            <Section title="Home" subtitle={HOME_ROWS_LINE}>
              {choice.failed ? (
                <p role="alert" data-banner="" className="mx-5 mt-2 border border-signal-amber bg-signal-amber/10 px-4 py-3 text-lg text-text">
                  {SAVE_FAILED}
                </p>
              ) : null}
              {HOME_ROWS.map((row, i) => (
                <ToggleRow
                  key={row.id}
                  label={row.name}
                  value={rowShown(choice.hidden, row.id)}
                  busy={choice.reading}
                  focusKey={i === 0 ? HOME_FIRST_KEY : undefined}
                  onChange={(on) => homeRows.set(row.id, on)}
                />
              ))}
            </Section>
          ) : null}

          <Section
            title="Account"
            subtitle="Sign in as a different user on this TV, sign out of the current one, or delete your account."
          >
            <RowShell>
              <div className="flex flex-1 flex-col">
                <span className="font-medium">{account?.name ?? 'Not signed in'}</span>
                {account?.email ? (
                  <span className="text-base text-muted">{account.email}</span>
                ) : null}
              </div>
              <div className="flex items-center space-x-3">
                <ActionButton
                  label="Switch account"
                  icon={<Users className="h-5 w-5" />}
                  onEnter={() => setOverlay('accounts')}
                  focusKey={SWITCH_ACCOUNT_KEY}
                  once
                />
                {/* The next account takes the place of the one signed out,
                    and the focus stays here: once a press, or a held OK signs
                    out one account after another. */}
                <ActionButton
                  label="Sign out"
                  icon={<LogOut className="h-5 w-5" />}
                  onEnter={signOut}
                  once
                />
                {account ? (
                  <ActionButton
                    label="Delete Account"
                    icon={<Trash2 className="h-5 w-5" />}
                    onEnter={() => openFrom('/settings/delete-account')}
                    focusKey={DELETE_ACCOUNT_KEY}
                  />
                ) : null}
              </div>
            </RowShell>
          </Section>

          <Section title={PRIVACY}>
            <RowShell>
              <PolicyRow />
            </RowShell>
          </Section>

          <Section
            title="Server"
            subtitle={host ? `Connected to ${host}.` : 'Connect to a different Chino server.'}
          >
            <RowShell>
              <span className="flex-1 text-muted">
                Connecting to a different server signs out the accounts on this one.
              </span>
              <ActionButton
                label="Change server"
                icon={<Server className="h-5 w-5" />}
                onEnter={changeServer}
              />
            </RowShell>
          </Section>

          {/* The last controls, and what the server's addons add after
              them: it comes into view with them; DOWN walks its rows, and on
              the last stays there and shows the page's end. */}
          <div data-view-whole="">
            <Section
              title="Feedback"
              subtitle="Something not working? File a bug straight to the dev backlog — no typing needed, device and app details ride along automatically."
            >
              <RowShell>
                <span className="flex-1 text-muted">
                  Pick the closest match to what's going wrong.
                </span>
                <ActionButton
                  label="Report a problem"
                  icon={<MessageSquareWarning className="h-5 w-5" />}
                  onEnter={() => setOverlay('report')}
                  focusKey={REPORT_KEY}
                  once
                />
              </RowShell>
            </Section>
            <AddonsGroup />
          </div>
        </div>
      </div>
    </Frame>
  );
}

/* ─────────────────────────────  Addons  ─────────────────────────────────── */

/**
 * What the server's addons add to the app (docs/chino, addons in the apps,
 * 19.10, figure 19.25): the group **addons**, with 19.13's sentence, last in
 * settings - where **about** follows once the TV has one (chapter 16) -
 * there while the person's list names a contribution. Each addon by its name,
 * what it adds under it ("search · a title's page · pages"), in the order the
 * list first names them, in settings' own group and rows. It holds nothing
 * to press; a row is heard as its name, then what it adds.
 *
 * Each row takes the focus, and OK on it does nothing: so that DOWN walks
 * the rows and the TV brings each into view, however many addons a server
 * has, and what has the focus never leaves the screen. The chapter is
 * silent on a group taller than the screen; this is the lead's ruling.
 */
function AddonsGroup(): JSX.Element | null {
  const rows = addonsGroup(useContributions().contributions);
  if (!rows) return null;
  return (
    <div className="mt-8" data-addons-group="">
      <Section title={ADDONS} subtitle={ADDONS_SENTENCE}>
        {rows.map((row) => (
          <AddonRow key={row.addon} name={row.name} adds={addsText(row.adds)} />
        ))}
      </Section>
    </div>
  );
}

/** An addon's row: a row of settings' (ROW), with nothing for OK. What takes
 *  the focus is its words, padded as settings' toggle is and ringed as it is
 *  when focused; the margins keep the row's layout as it is unfocused, and
 *  the box no wider than the words keeps LEFT and RIGHT from the controls
 *  above as they were. */
function AddonRow({ name, adds }: { name: string; adds: string }): JSX.Element {
  const { ref, focused } = useFocusable({});
  return (
    <div className={ROW}>
      <div
        ref={ref}
        data-focused={focused}
        role="group"
        aria-label={`${name}, ${adds}`}
        className={`-mx-4 -my-2.5 inline-flex flex-col px-4 py-2.5 ${focused ? 'ring-2 ring-accent' : ''}`}
      >
        {/* The addon's name is the list's plain text, shown as text. */}
        <span className="font-medium">{name}</span>
        <span className="text-base text-muted">{adds}</span>
      </div>
    </div>
  );
}

/** The privacy policy's row: the whole row takes the focus, ringed as an
 *  addon's row is, with the icon and the label at its left. The box spans
 *  the row, so that DOWN from any control above it, and UP from the one
 *  below, lands on it whatever side of the row they lie on. OK opens the
 *  policy. */
function PolicyRow(): JSX.Element {
  const { ref, focused } = useFocusable({
    onEnter: () => navigate('/privacy'),
    focusKey: PRIVACY_FROM_SETTINGS,
  });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`-mx-4 -my-2.5 flex flex-1 scroll-my-1 cursor-default select-none items-center px-4 py-2.5 text-lg font-medium ${
        focused ? 'ring-2 ring-accent' : ''
      }`}
    >
      <span className="mr-2 inline-flex shrink-0">
        <ShieldCheck className="h-5 w-5" />
      </span>
      {PRIVACY_POLICY}
    </div>
  );
}

/* ─────────────────────────────  Layout pieces  ──────────────────────────── */

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <section className="flex flex-col space-y-3">
      <h2 className="text-2xl font-semibold">{title}</h2>
      {subtitle ? <p className="text-base text-muted">{subtitle}</p> : null}
      <div className="flex flex-col rounded-xl bg-surface py-2">{children}</div>
    </section>
  );
}

/** A row's classes: a flex row with the label block on the left and the
 *  control(s) on the right. */
const ROW = 'flex items-center space-x-6 px-5 py-4';

/** The common row chrome — a flex row with the label block on the left and the
 *  control(s) on the right. */
function RowShell({ children }: { children: React.ReactNode }): JSX.Element {
  return <div className={ROW}>{children}</div>;
}

/* ───────────────────────────────  Controls  ─────────────────────────────── */

/** A focusable pill button used across the rows (Switch account, Change
 *  server, Report a problem, …). Focus ring via data-focused; the focused fill
 *  matches the shell's secondary-button treatment. */
function ActionButton({
  label,
  icon,
  onEnter,
  focusKey: key,
  once,
}: {
  label: string;
  icon?: React.ReactNode;
  onEnter: () => void;
  /** The key the focus is given back by. */
  focusKey?: string;
  /** Acts on a fresh press of OK only (useFocusable). */
  once?: boolean;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, focusKey: key, once });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`inline-flex cursor-default select-none items-center rounded-lg px-5 py-2.5 text-lg font-medium transition-colors ${
        focused ? 'bg-accent text-bg' : 'bg-surface-2 text-text'
      }`}
    >
      {icon ? <span className="mr-2 inline-flex shrink-0">{icon}</span> : null}
      {label}
    </div>
  );
}

/** A change the server refused: the setting went back. */
function NotSaved(): JSX.Element {
  return (
    <p role="alert" data-banner="" className="mx-5 my-2 border border-signal-amber bg-signal-amber/10 px-4 py-3 text-lg text-text">
      {SAVE_FAILED}
    </p>
  );
}

/** Two-state ON/OFF toggle. ENTER flips the value in place. The whole row
 *  takes the focus and is the switch, ringed as the privacy row is: its box
 *  spans the row, so that UP and DOWN from any control above or below land
 *  on it, whatever side of the row they lie on. */
function ToggleRow({
  label,
  help,
  value,
  busy,
  focusKey: key,
  onChange,
}: {
  label: string;
  help?: string;
  /** The key the focus is put there by. */
  focusKey?: string;
  value: boolean;
  /** The value is being read or saved: the switch shows what is known and takes no OK. */
  busy?: boolean;
  onChange: (v: boolean) => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: () => (busy ? undefined : onChange(!value)), focusKey: key });
  return (
    <div className={ROW}>
      <div
        ref={ref}
        data-focused={focused}
        role="switch"
        aria-label={label}
        aria-checked={value}
        aria-busy={busy ? true : undefined}
        className={`-mx-4 -my-2.5 flex flex-1 scroll-my-1 cursor-default select-none items-center space-x-6 px-4 py-2.5 ${
          focused ? 'ring-2 ring-accent' : ''
        }`}
      >
        <div className="flex flex-1 flex-col">
          <span className="font-medium">{label}</span>
          {help ? <span className="text-base text-muted">{help}</span> : null}
        </div>
        <div
          className={`inline-flex w-20 items-center justify-center rounded-lg px-4 py-2.5 text-lg font-semibold transition-colors ${
            value ? 'bg-accent text-bg' : 'bg-surface-2 text-text'
          } ${busy ? 'opacity-60' : ''}`}
        >
          {value ? 'ON' : 'OFF'}
        </div>
      </div>
    </div>
  );
}

/** A − / value / + stepper, clamped to [min,max]. Each of the −/+ chips is its
 *  own focusable so LEFT/RIGHT walks across them and ENTER nudges the value. */
function StepperRow({
  label,
  help,
  value,
  suffix,
  min,
  max,
  onChange,
}: {
  label: string;
  help: string;
  value: number;
  suffix: string;
  min: number;
  max: number;
  onChange: (v: number) => void;
}): JSX.Element {
  // A press at an end changes nothing, and saves nothing.
  const step = (to: number) => {
    if (to >= min && to <= max) onChange(to);
  };
  const dec = useFocusable({ onEnter: () => step(value - 1) });
  const inc = useFocusable({ onEnter: () => step(value + 1) });
  return (
    <div className="flex items-center space-x-6 px-5 py-4">
      <div className="flex flex-1 flex-col">
        <span className="font-medium">{label}</span>
        <span className="text-base text-muted">{help}</span>
      </div>
      <div className="flex items-center space-x-3">
        <StepChip refFn={dec.ref} focused={dec.focused} disabled={value <= min}>
          <Minus className="h-5 w-5" />
        </StepChip>
        <div className="w-20 rounded-lg border border-border-2 bg-surface-2 py-2 text-center text-lg font-semibold">
          {value}
          {suffix}
        </div>
        <StepChip refFn={inc.ref} focused={inc.focused} disabled={value >= max}>
          <Plus className="h-5 w-5" />
        </StepChip>
      </div>
    </div>
  );
}

function StepChip({
  refFn,
  focused,
  disabled,
  children,
}: {
  refFn: (el: HTMLElement | null) => void;
  focused: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <div
      ref={refFn}
      data-focused={focused}
      className={`flex h-11 w-11 cursor-default select-none items-center justify-center rounded-lg transition-colors ${
        focused ? 'bg-accent text-bg' : 'bg-surface-2 text-text'
      } ${disabled ? 'opacity-40' : ''}`}
    >
      {children}
    </div>
  );
}

/** A horizontal row of language pills. The selected pill is the stored code, or
 *  the sentinel when no preference is stored. Selecting the sentinel clears the
 *  preference (stores undefined); selecting any real code stores it. */
function LangPickerRow({
  options,
  sentinel,
  value,
  onChange,
}: {
  options: { code: string; name: string }[];
  sentinel: string;
  value: string | undefined;
  onChange: (code: string | undefined) => void;
}): JSX.Element {
  const selected = value ?? sentinel;
  // A language the account has and the buttons lack is shown as set. It stays
  // while settings are open: a button that goes would take the focus along.
  const others = useRef<string[]>([]);
  if (options.every((o) => o.code !== selected) && others.current.indexOf(selected) < 0) {
    others.current = [...others.current, selected];
  }
  const shown = [...options, ...others.current.map((code) => ({ code, name: languageChoiceName(code) }))];
  return (
    <div className="flex flex-wrap !-mb-3 !-mr-3 [&>*]:mb-3 [&>*]:mr-3 px-5 py-4">
      {shown.map((opt) => {
        const on = selected === opt.code;
        return (
          <LangPill
            key={opt.code}
            label={opt.name}
            selected={on}
            onEnter={() => onChange(opt.code === sentinel ? undefined : opt.code)}
          />
        );
      })}
    </div>
  );
}

function LangPill({
  label,
  selected,
  onEnter,
}: {
  label: string;
  selected: boolean;
  onEnter: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`cursor-default select-none rounded-lg px-4 py-2 text-lg transition-colors ${
        selected ? 'bg-accent text-bg' : 'bg-surface-2 text-text'
      } ${focused ? 'ring-2 ring-accent' : ''}`}
    >
      {label}
    </div>
  );
}

/* ─────────────────────────────  Overlays  ───────────────────────────────── */

/** Generic scrim + #161B22 card shell for the two Settings overlays (the
 *  player MenuPopover idiom). The first focusable inside gets autoFocus; BACK
 *  is handled by the parent (which closes the open overlay first). */
function DialogCard({ children }: { children: React.ReactNode }): JSX.Element {
  useCoversTopBar();
  return (
    <div data-focus-layer="" className={`fixed inset-0 flex items-center justify-center ${DIALOG_SCRIM}`}>
      <div className={`flex flex-col space-y-1 ${MENU_CARD}`}>
        {children}
      </div>
    </div>
  );
}

/** One focusable row inside a dialog card — ENTER selects, blue focus tint.
 *  Structural clone of the player menu rows so the picker inherits the same
 *  D-pad model as every other panel. */
function DialogRow({
  label,
  sublabel,
  onEnter,
  autoFocus,
  disabled,
  once,
}: {
  label: string;
  sublabel?: string;
  onEnter: () => void;
  autoFocus?: boolean;
  /** Shown as resting. It keeps the focus: the overlay holds nothing else to
   *  give it to. */
  disabled?: boolean;
  once?: boolean;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus, once });
  return (
    <div
      ref={ref}
      data-focused={focused}
      aria-disabled={disabled}
      className={`${MENU_ROW} ${focused ? MENU_ROW_FOCUSED : ''} ${disabled ? 'pointer-events-none opacity-50' : ''}`}
    >
      <span className={MENU_LABEL}>{label}</span>
      {sublabel ? <span className="text-base text-muted">{sublabel}</span> : null}
    </div>
  );
}

/**
 * Manual bug-report picker. OK on a category files the report through
 * bugReporter.reportManual; on success the card swaps to a "Filed bug #id" /
 * "Added to existing bug #id" confirmation (Close auto-focuses), on failure it
 * shows an inline plain-language line above the rows so the user can retry.
 * Mirrors androidtv's ReportProblemDialog.
 */
type ReportStatus =
  | { phase: 'idle' }
  | { phase: 'sending' }
  | { phase: 'filed'; result: FeedbackResult }
  | { phase: 'failed'; message: string };

function ReportProblemDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const [status, setStatus] = useState<ReportStatus>({ phase: 'idle' });
  // The categories take no OK yet as the overlay opens (CATEGORY_AFTER_MS).
  // Each acts once a press, so a press begun before is spent.
  const armed = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      armed.current = true;
    }, CATEGORY_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, []);

  const file = (category: string): void => {
    if (status.phase === 'sending') return; // swallow repeats while in flight
    setStatus({ phase: 'sending' });
    bugReporter
      .reportManual({ category })
      .then((result) => setStatus({ phase: 'filed', result }))
      .catch((err) => setStatus({ phase: 'failed', message: describeReportError(err) }));
  };

  if (status.phase === 'filed') {
    const { result } = status;
    return (
      <DialogCard>
        <p className="px-5 pb-1 text-lg font-semibold text-text">
          {result.duplicate ? `Added to existing bug #${result.id}` : `Filed bug #${result.id}`}
        </p>
        <p className="px-5 pb-2 text-base text-muted">
          Thanks — the report landed on the dev backlog.
        </p>
        <DialogRow label="Close" onEnter={onClose} autoFocus />
      </DialogCard>
    );
  }

  return (
    <DialogCard>
      <p className={`${MENU_HEADING} pb-1 uppercase tracking-wide`}>
        Report a problem
      </p>
      <p
        className={`px-5 pb-2 text-base ${
          status.phase === 'failed' ? 'text-red' : 'text-muted'
        }`}
      >
        {status.phase === 'failed'
          ? status.message
          : status.phase === 'sending'
            ? 'Sending the report…'
            : "What's going wrong? Pick the closest match."}
      </p>
      {REPORT_CATEGORIES.map((category, i) => (
        <DialogRow
          key={category}
          label={category}
          autoFocus={i === 0}
          disabled={status.phase === 'sending'}
          onEnter={() => {
            if (armed.current) file(category);
          }}
          once
        />
      ))}
    </DialogCard>
  );
}

/**
 * Switch-account picker. Lists the signed-in accounts (ENTER makes one active
 * and closes) plus an "Add account" row that opens the sign-in code for the
 * same server. Mirrors the account-switch affordance the androidtv Settings
 * exposes via onSwitchAccount.
 */
function SwitchAccountDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const { accounts, account } = useAuth();
  return (
    <DialogCard>
      <p className={`${MENU_HEADING} pb-2 uppercase tracking-wide`}>
        Switch account
      </p>
      {accounts.map((a, i) => (
        <DialogRow
          key={a.sub}
          label={a.name + (a.sub === account?.sub ? '  ·  current' : '')}
          sublabel={a.email}
          autoFocus={i === 0}
          onEnter={() => {
            authStore.setActive(a.sub);
            onClose();
          }}
        />
      ))}
      <DialogRow
        label="Add account"
        autoFocus={accounts.length === 0}
        onEnter={() => {
          keepHere({ focus: SWITCH_ACCOUNT_KEY });
          navigate('/settings/add-account');
        }}
      />
    </DialogCard>
  );
}

/* ───────────────────────────  Crash-drain bootstrap  ─────────────────────── */

/**
 * Hook the global crash drain (window error / unhandledrejection → persisted +
 * best-effort live report) and flush any reports a previous process left
 * behind. Installs once; flushPending runs once per process. Safe to call from
 * any mounted screen — the Settings screen does it on mount so the drain is
 * live by the time the user can reach the manual reporter, but the integrator
 * may also call it earlier from the app root.
 */
export function useCrashDrain(): void {
  useEffect(() => {
    bugReporter.install();
    void bugReporter.flushPending();
  }, []);
}
