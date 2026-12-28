// The TV's own playback preferences, persisted to localStorage and shared by
// everyone on the TV. Field set mirrors chino-androidtv's SettingsViewModel
// (autoSkipIntro / autoPlayNext / preferredAudioLang) plus the two the
// contract adds for the Tizen player: skipCountdownSec (how long the
// countdown before a skip or the next episode runs) and
// preferredSubtitleLang. On a server that keeps the settings with the account
// (16.C34) the screens and the player go by useSettings() of
// @/state/playbackSettings.
//
// Only what was set is kept: a value nobody chose is not written down, so a
// first value of the app stays one. A field an older build kept and this one
// has no setting for (autoSkipCredits, 16.C4) is left where it is, unread.

export interface Settings {
  /** Auto-skip a detected intro segment when the playhead enters it. */
  autoSkipIntro: boolean;
  /** Auto-roll the next episode after one finishes. */
  autoPlayNext: boolean;
  /** Seconds the countdown before a skip or the next episode shows. */
  skipCountdownSec: number;
  /** Preferred audio track language (BCP-47 / ISO code), if any. */
  preferredAudioLang?: string;
  /** Preferred subtitle track language (BCP-47 / ISO code), if any. */
  preferredSubtitleLang?: string;
}

const KEY = 'chino.settings';

const DEFAULTS: Settings = {
  autoSkipIntro: true,
  autoPlayNext: true,
  skipCountdownSec: 3,
};

/** What the TV keeps: the settings that were set. */
function load(): Partial<Settings> {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Settings> | null) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// Single in-memory copy + a subscriber set: a setter writes through, persists
// and notifies.
let kept: Partial<Settings> = load();
// Merged over the first values, so what an older build kept (a field added
// later missing) still yields a complete Settings.
let current: Settings = { ...DEFAULTS, ...kept };
const listeners = new Set<() => void>();

function persist(): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(kept));
  } catch {
    /* storage disabled — keep the in-memory value for this session */
  }
}

/** Patch one or more fields and notify subscribers. */
function update(patch: Partial<Settings>): void {
  kept = { ...kept, ...patch };
  current = { ...DEFAULTS, ...kept };
  persist();
  for (const l of listeners) l();
}

export const settingsStore = {
  get(): Settings {
    return current;
  },
  set: update,
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};
