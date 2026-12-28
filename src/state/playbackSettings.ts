// The playback settings the app goes by: the open account's where the server
// keeps them (16.C34, @/lib/accountSettings), else the TV's own
// (@/state/settings). Wired here to the accounts, the server and the screen:
// what a person changes, and what a title plays by.
import { useEffect, useState } from 'react';
import { authStore } from '@/auth/session';
import { AccountSettings, firstSubtitleLanguage, wireLanguage, type Answer, type Choices, type Request } from '@/lib/accountSettings';
import { boundedFetch } from '@/lib/requests';
import { appNetwork } from '@/state/network';
import { serverConfigStore } from '@/state/serverConfig';
import { serverFeatures } from '@/state/contributions';
import { settingsStore, type Settings } from '@/state/settings';

/** How often a waiting change is tried again while the app stays open. */
const RETRY_MS = 30_000;

/** The TV's own settings, where the app keeps them (@/state/settings). */
const DEVICE_KEY = 'chino.settings';

function localStore(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function base(): string | null {
  const api = serverConfigStore.get()?.apiBase;
  return api ? api.replace(/\/+$/, '') : null;
}

/** A request of the account `sub`, with its own bearer, whichever account is
 *  open by the time it goes; renewed once after a 401. */
async function send(sub: string, request: Request): Promise<Answer> {
  const url = base();
  const go = async (token: string | null): Promise<Response> => {
    if (url === null || !token) throw new Error('no account');
    const headers = new Headers();
    headers.set('Authorization', `Bearer ${token}`);
    if (request.body) headers.set('Content-Type', 'application/json');
    return boundedFetch(`${url}${request.path}`, {
      method: request.method,
      headers,
      ...(request.body ? { body: JSON.stringify(request.body) } : {}),
    });
  };
  let response = await go(authStore.tokenOf(sub));
  if (response.status === 401) response = await go(await authStore.renew(sub));
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    /* no JSON: the status alone says it */
  }
  return { status: response.status, body };
}

/** Values as the TV's own settings hold them: "Original" and "Off" are no
 *  language. */
function onDevice(values: Choices): Partial<Settings> {
  const out: Partial<Settings> = {};
  const audio = values.audio_language;
  if (audio !== undefined) out.preferredAudioLang = audio === 'original' ? undefined : audio;
  const subtitles = values.subtitle_language;
  if (subtitles !== undefined) out.preferredSubtitleLang = subtitles === 'off' ? undefined : subtitles;
  if (values.auto_skip_intro !== undefined) out.autoSkipIntro = values.auto_skip_intro;
  if (values.auto_play_next !== undefined) out.autoPlayNext = values.auto_play_next;
  if (values.countdown_seconds !== undefined) out.skipCountdownSec = values.countdown_seconds;
  return out;
}

const account = new AccountSettings({
  accounts: () => authStore.getAccounts().map((a) => a.sub),
  active: () => authStore.getActiveAccount()?.sub ?? null,
  base,
  send,
  // Asked anew each time, and one ask with whoever else is asking.
  config: () => serverFeatures.config(),
  local: typeof window === 'undefined' ? null : localStore(),
  deviceKept: () => localStore()?.getItem(DEVICE_KEY) ?? null,
  keepOnDevice: (values) => settingsStore.set(onDevice(values)),
});

/** The settings as they are now. Audio and subtitles undefined: the original
 *  audio, no subtitles. */
function current(): Settings {
  const device = settingsStore.get();
  const view = account.view();
  if (!view) return device;
  const chosen = view.chosen;
  const tv = typeof navigator === 'undefined' ? null : (navigator.languages && navigator.languages[0]) || navigator.language;
  const audio = chosen.audio_language ?? 'original';
  const subtitles = chosen.subtitle_language ?? firstSubtitleLanguage(tv, view.languages);
  return {
    autoSkipIntro: chosen.auto_skip_intro ?? true,
    autoPlayNext: chosen.auto_play_next ?? true,
    skipCountdownSec: chosen.countdown_seconds ?? 3,
    preferredAudioLang: audio === 'original' ? undefined : audio,
    preferredSubtitleLang: subtitles === 'off' ? undefined : subtitles,
  };
}

/** A person's change, one setting at a time: the account's, else the TV's. */
function change(patch: Partial<Settings>): void {
  let taken = false;
  if ('preferredAudioLang' in patch) {
    const value = wireLanguage(patch.preferredAudioLang ?? 'original', 'audio_language');
    taken = value !== null && account.change('audio_language', value);
  } else if ('preferredSubtitleLang' in patch) {
    const value = wireLanguage(patch.preferredSubtitleLang ?? 'off', 'subtitle_language');
    taken = value !== null && account.change('subtitle_language', value);
  } else if (patch.autoSkipIntro !== undefined) {
    taken = account.change('auto_skip_intro', patch.autoSkipIntro);
  } else if (patch.autoPlayNext !== undefined) {
    taken = account.change('auto_play_next', patch.autoPlayNext);
  } else if (patch.skipCountdownSec !== undefined) {
    taken = account.change('countdown_seconds', patch.skipCountdownSec);
  }
  if (!taken) settingsStore.set(patch);
}

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((listener) => listener());
account.subscribe(changed);
settingsStore.subscribe(changed);

// An account that leaves the TV takes its copy along; another one opened is
// read.
authStore.subscribe(() => account.accountsChanged());

/**
 * Keeps the settings of the account `sub` read: now, when the app comes back to
 * the front and as the network returns; what waits is tried again every
 * RETRY_MS. Mounted with the signed-in app; settings read them as they open.
 */
export function usePlaybackSettingsReading(sub: string | null): void {
  useEffect(() => {
    if (!sub) return;
    void account.read();
    const onShow = (): void => {
      if (document.visibilityState !== 'hidden') void account.read();
    };
    document.addEventListener('visibilitychange', onShow);
    const offNetwork = appNetwork().subscribe(() => {
      if (appNetwork().connected()) void account.read();
    });
    const timer = window.setInterval(() => {
      if (account.waiting()) void account.read();
    }, RETRY_MS);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      offNetwork();
      window.clearInterval(timer);
    };
  }, [sub]);
}

/** The account `sub` is deleted: nothing of it, nor its claim on the TV's
 *  earlier choice, stays. */
export function accountDeleted(sub: string): void {
  account.forget(sub, true);
}

/** Reads the open account's settings again, as settings open. */
export function readPlaybackSettings(): void {
  void account.read();
}

export function useSettings(): {
  settings: Settings;
  set: (patch: Partial<Settings>) => void;
  /** The fields the server refused to change. */
  refused: readonly string[];
  /** The server's subtitle languages; null where the account's settings
   *  don't bring them. */
  languages: readonly string[] | null;
} {
  const read = () => ({
    settings: current(),
    refused: account.view()?.refused ?? [],
    languages: account.view()?.languages ?? null,
  });
  const [snapshot, setSnapshot] = useState(read);
  useEffect(() => {
    const sub = () => setSnapshot(read());
    listeners.add(sub);
    // In case it changed between drawing and this.
    sub();
    return () => {
      listeners.delete(sub);
    };
  }, []);
  return { ...snapshot, set: change };
}
