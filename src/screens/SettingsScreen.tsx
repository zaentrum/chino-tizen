// Settings: one page, the same groups in the same order as every chino app
// (docs/chino, chapter 16, figures 16.7 to 16.11), drawn as chino-androidtv
// draws it: in the frame, a section for each group under its heading, a row
// for each setting with its name and its value, and no text explaining them
// (change 16.C36).
//
//   account        the account's row (its page: screens/AccountScreen.tsx) and
//                  watch history (screens/HistoryScreen.tsx)
//   language       Audio and Subtitles, a select each
//   binge watching Auto-skip intros, Auto-play next episode, the countdown
//   watchlist      Separate movies and shows, where the server offers it
//   home rows      a switch for each row of home, where the server keeps them
//   devices        Show on my other devices, where the server tells a
//                  person's devices of each other
//   server         the server connected, and change server
//   feedback       report a bug, where the server takes reports
//   addons         what the server's addons add, where the list names any
//   about          the version and the privacy policy
//
// The playback settings read and write through useSettings(): the account's on
// a server that keeps them (16.C34, @/state/playbackSettings), else the TV's.
// A group with nothing to draw is left out.
//
// Every control is a @/tv/focus focusable. A list lies over the page and keeps
// the focus; BACK closes it and gives the focus back to what opened it, else
// leaves the page. LEFT and RIGHT walk the controls in reading order, LEFT
// from the first to the rail.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Bug } from 'lucide-react';
import { api } from '@/api/instance';
import { AccountAvatar } from '@/components/AccountAvatar';
import { ReportDialog } from '@/components/settings/ReportDialog';
import { ChoiceList, Toast } from '@/components/settings/lists';
import { Banner, Button, Buttons, Group, LinkRow, SelectRow, SettingsPage, SwitchRow, ValueRow, useReadingOrder } from '@/components/settings/parts';
import { focusKey, useRemoteKey } from '@/tv/focus';
import { heldFocus } from '@/tv/heldFocus';
import { TVKey } from '@/tv/keys';
import { keepHere, leftHere, openFrom } from '@/tv/returning';
import { back, navigate } from '@/router';
import { readPlaybackSettings, useSettings } from '@/state/playbackSettings';
import { authStore, useAuth } from '@/auth/session';
import { serverConfigStore } from '@/state/serverConfig';
import { bugReporter } from '@/feedback/bugReporter';
import { ADDONS, addonsGroup, addsText } from '@/lib/serverAdds';
import { serverFeatures, useContributions } from '@/state/contributions';
import { deviceSetting } from '@/state/deviceSetting';
import { HOME_ROWS, SAVE_FAILED, rowShown } from '@/lib/homeRows';
import { homeRows, homeRowsFailure, useHomeRows } from '@/state/homeRows';
import { WATCHLIST_GROUP, WATCHLIST_SAVE_FAILED, WATCHLIST_SWITCH } from '@/lib/watchlistKind';
import { watchlistKind, watchlistKindCause, useWatchlistKind } from '@/state/watchlistKind';
import { causeOf } from '@/lib/watchlistStates';
import { audioChoices, chosenIndex, setName, subtitleChoices, type Choice } from '@/lib/languageChoices';
import { PRIVACY_FROM_SETTINGS, PRIVACY_POLICY } from '@/lib/privacyWords';
import { versionOf } from '@/lib/appVersion';
import * as words from '@/lib/settingsWords';
import widget from '../../config.xml?raw';

/** The rows that lead away, by the key the focus is given back by. */
const ACCOUNT_KEY = 'settings-account';
const HISTORY_KEY = 'settings-history';
/** The controls that open a list, by the same. */
const AUDIO_KEY = 'settings-audio';
const SUBTITLES_KEY = 'settings-subtitles';
const COUNTDOWN_KEY = 'settings-countdown';
const REPORT_KEY = 'settings-report';
/** Home's first switch, where "manage home" leads. */
const HOME_FIRST_KEY = 'settings-home-first';

/** The version the TV installs (config.xml). */
const VERSION = versionOf(widget);

type ListName = 'audio' | 'subtitles' | 'countdown';

/** A list that is open: its entries as they were when it opened, so that the
 *  value just picked moves nothing until the list was left. */
interface OpenList {
  name: ListName;
  heading: string;
  choices: { key: string; name: string; chosen: boolean; value: string | undefined }[];
}

const OPENER: Record<ListName, string> = { audio: AUDIO_KEY, subtitles: SUBTITLES_KEY, countdown: COUNTDOWN_KEY };

/** The TV's own language. */
const tvLanguage = (): string | undefined => (navigator.languages && navigator.languages[0]) || navigator.language;

export default function SettingsScreen(): JSX.Element {
  const { settings, set, refused, languages } = useSettings();
  const { account, accounts } = useAuth();
  // The account's playback settings (16.C34), read as settings open.
  useEffect(() => {
    readPlaybackSettings();
  }, []);
  // A change the server refused is said under its control (16.8).
  const notSaved = (field: string) =>
    refused.indexOf(field) >= 0 ? <Banner text={`${SAVE_FAILED} ${causeOf(new Error('chino-api 400')).sentence}`} /> : null;

  // The server's subtitle languages, where the account's settings don't
  // bring them.
  const [asked, setAsked] = useState<readonly string[] | null>(null);
  useEffect(() => {
    let here = true;
    api.subtitleLanguages().then(
      (list) => {
        if (here) setAsked(list);
      },
      () => undefined, // Not known: every language is offered.
    );
    return () => {
      here = false;
    };
  }, []);
  const serverLanguages = languages ?? asked;

  // Whether the server takes reports (16.C7), and whether it tells a person's
  // devices of each other (14.7).
  const [reports, setReports] = useState(() => serverFeatures.feedback());
  const [devices, setDevices] = useState(() => serverFeatures.devices());
  useEffect(() => {
    let here = true;
    void serverFeatures.learn().then(() => {
      if (!here) return;
      setReports(serverFeatures.feedback());
      setDevices(serverFeatures.devices());
    });
    return () => {
      here = false;
    };
  }, []);
  const shownToDevices = useSyncExternalStore(deviceSetting.subscribe, deviceSetting.shown);

  // The account's choice of home's rows (16.C28) and its Separate movies and
  // shows (16.C25), kept by the server: read as settings open.
  const choice = useHomeRows();
  useEffect(() => {
    void homeRows.read();
  }, []);
  const kind = useWatchlistKind();
  useEffect(() => {
    void watchlistKind.read();
  }, []);
  const addons = addonsGroup(useContributions().contributions);

  // Opened from home's "manage home": the focus goes to the group (4.C26).
  const atHome = window.location.search.indexOf('group=home') >= 0;

  // Back from where a row led, the focus is on that row again (@/tv/returning).
  const [ledFrom] = useState(() => {
    const left = leftHere().focus;
    return left === ACCOUNT_KEY || left === HISTORY_KEY ? left : null;
  });
  useEffect(() => {
    if (ledFrom) keepHere({ focus: undefined });
  }, [ledFrom]);

  // Settings open with the focus on their first row, or on the row that led
  // away. Opened from "manage home", the group home rows shows once the server
  // has said it offers the choice: the focus goes there then, unless it was
  // moved meanwhile.
  const held = useRef(heldFocus());
  useEffect(() => {
    held.current.hold(ledFrom ? [ledFrom, ACCOUNT_KEY] : [ACCOUNT_KEY]);
  }, [ledFrom]);
  useEffect(() => {
    if (atHome && !ledFrom && choice.offered === true) held.current.put(() => focusKey(HOME_FIRST_KEY));
  }, [atHome, ledFrom, choice.offered]);

  const [list, setList] = useState<OpenList | null>(null);
  const [reporting, setReporting] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // What lies over the page gives the focus back, as it closes, to the
  // control that opened it.
  const openedBy = useRef('');
  useEffect(() => {
    if (list || reporting) {
      openedBy.current = list ? OPENER[list.name] : REPORT_KEY;
      return;
    }
    if (openedBy.current) {
      focusKey(openedBy.current);
      openedBy.current = '';
    }
  }, [list, reporting]);

  useRemoteKey(TVKey.BACK, () => {
    if (list) {
      setList(null);
      return;
    }
    if (reporting) {
      setReporting(false);
      return;
    }
    back();
  });

  // LEFT and RIGHT in reading order.
  useReadingOrder();

  // Connected-server host (no scheme or path).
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

  const openLanguages = (name: 'audio' | 'subtitles'): void => {
    const now = name === 'audio' ? settings.preferredAudioLang : settings.preferredSubtitleLang;
    const entries: Choice[] =
      name === 'audio' ? audioChoices(now, tvLanguage()) : subtitleChoices(now, serverLanguages, tvLanguage());
    const at = chosenIndex(entries, now);
    setList({
      name,
      heading: (name === 'audio' ? words.AUDIO : words.SUBTITLES).toLowerCase(),
      choices: entries.map((c, i) => ({ key: c.value ?? '', name: c.name, chosen: i === at, value: c.value })),
    });
  };

  const openCountdown = (): void => {
    const choices = [];
    for (let n = 1; n <= 15; n++) {
      choices.push({ key: String(n), name: words.seconds(n), chosen: n === settings.skipCountdownSec, value: String(n) });
    }
    setList({ name: 'countdown', heading: words.COUNTDOWN.toLowerCase(), choices });
  };

  const pick = (name: ListName, value: string | undefined): void => {
    if (name === 'audio') set({ preferredAudioLang: value });
    else if (name === 'subtitles') set({ preferredSubtitleLang: value });
    else set({ skipCountdownSec: Number(value) });
    setList(null);
  };

  const failedRow = homeRowsFailure();

  return (
    <SettingsPage
      over={
        <>
          {list ? (
            <ChoiceList
              heading={list.heading}
              entries={list.choices.map((c) => ({
                key: c.key,
                name: c.name,
                chosen: c.chosen,
                onPick: () => pick(list.name, c.value),
              }))}
            />
          ) : null}
          {reporting ? (
            <ReportDialog
              onSent={(result) => {
                setReporting(false);
                setToast(words.reportSentText(result.id, result.duplicate));
              }}
            />
          ) : null}
          {toast ? <Toast text={toast} onDone={() => setToast(null)} /> : null}
        </>
      }
    >
      <h1 data-view-with-next="" className="tv-settings-title">
        {words.SETTINGS}
      </h1>

      <Group title={words.ACCOUNT_GROUP}>
        <LinkRow
          name={[account?.name, account?.email].filter(Boolean).join(', ')}
          focusKey={ACCOUNT_KEY}
          account
          onOpen={() => openFrom('/settings/account')}
        >
          <span className="tv-account">
            {account ? <AccountAvatar name={account.name} email={account.email} size={60} unit="px" /> : null}
            <span className="tv-account-words">
              <span className="tv-account-name">{account?.name}</span>
              {account?.email ? <span className="tv-account-mail">{account.email}</span> : null}
            </span>
          </span>
        </LinkRow>
        <LinkRow name={words.WATCH_HISTORY} focusKey={HISTORY_KEY} onOpen={() => openFrom('/settings/history')} />
      </Group>

      <Group title={words.LANGUAGE_GROUP}>
        <SelectRow
          name={words.AUDIO}
          value={setName(settings.preferredAudioLang, words.ORIGINAL)}
          focusKey={AUDIO_KEY}
          onOpen={() => openLanguages('audio')}
        />
        {notSaved('audio_language')}
        <SelectRow
          name={words.SUBTITLES}
          value={setName(settings.preferredSubtitleLang, words.OFF)}
          focusKey={SUBTITLES_KEY}
          onOpen={() => openLanguages('subtitles')}
        />
        {notSaved('subtitle_language')}
      </Group>

      <Group title={words.BINGE_GROUP}>
        <SwitchRow name={words.SKIP_INTROS} on={settings.autoSkipIntro} onChange={(v) => set({ autoSkipIntro: v })} />
        {notSaved('auto_skip_intro')}
        <SwitchRow name={words.AUTO_PLAY} on={settings.autoPlayNext} onChange={(v) => set({ autoPlayNext: v })} />
        {notSaved('auto_play_next')}
        <SelectRow
          name={words.COUNTDOWN}
          value={words.seconds(settings.skipCountdownSec)}
          focusKey={COUNTDOWN_KEY}
          short
          onOpen={openCountdown}
        />
        {notSaved('countdown_seconds')}
      </Group>

      {kind.offered === true ? (
        <Group title={WATCHLIST_GROUP}>
          <SwitchRow
            name={WATCHLIST_SWITCH}
            on={kind.on}
            busy={kind.reading || kind.saving}
            onChange={(on) => void watchlistKind.set(on)}
          />
          {kind.failed ? <Banner text={[WATCHLIST_SAVE_FAILED, watchlistKindCause()].filter(Boolean).join(' ')} /> : null}
        </Group>
      ) : null}

      {choice.offered === true ? (
        <Group title={words.HOME_GROUP}>
          {HOME_ROWS.map((row, i) => (
            <div key={row.id} className="tv-home-row">
              <SwitchRow
                name={row.name}
                on={rowShown(choice.hidden, row.id)}
                busy={choice.reading}
                focusKey={i === 0 ? HOME_FIRST_KEY : undefined}
                onChange={(on) => homeRows.set(row.id, on)}
              />
              {choice.failed && failedRow.row === row.id ? (
                <Banner text={[SAVE_FAILED, failedRow.cause].filter(Boolean).join(' ')} />
              ) : null}
            </div>
          ))}
        </Group>
      ) : null}

      {devices === true ? (
        <Group title={words.DEVICES_GROUP}>
          <SwitchRow name={words.SHOW_ON_DEVICES} on={shownToDevices} onChange={(on) => deviceSetting.set(on)} />
        </Group>
      ) : null}

      <Group title={words.SERVER_GROUP}>
        <ValueRow name={words.CONNECTED_TO} value={host ?? ''} />
        <p className="tv-note">{words.SERVER_SIGNS_OUT}</p>
        <Buttons>
          <Button label={words.CHANGE_SERVER} onPress={changeServer} />
        </Buttons>
      </Group>

      {reports === true ? (
        <Group title={words.FEEDBACK_GROUP}>
          <Buttons>
            <Button
              label={words.REPORT_A_BUG}
              icon={<Bug />}
              focusKey={REPORT_KEY}
              onPress={() => {
                setToast(null);
                setReporting(true);
              }}
            />
          </Buttons>
        </Group>
      ) : null}

      {/* Each addon by its name, and what it adds (19.13). Its row takes the
          focus, and OK on it does nothing: a server's addons can make the
          group taller than the screen. */}
      {addons ? (
        <Group title={ADDONS}>
          {addons.map((row) => (
            <ValueRow key={row.addon} name={row.name} value={addsText(row.adds)} focusable />
          ))}
        </Group>
      ) : null}

      <Group title={words.ABOUT_GROUP}>
        <ValueRow name={words.VERSION} value={VERSION} />
        <LinkRow name={PRIVACY_POLICY} focusKey={PRIVACY_FROM_SETTINGS} onOpen={() => navigate('/privacy')} />
      </Group>
    </SettingsPage>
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
