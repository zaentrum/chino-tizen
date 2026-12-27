// The TV's own playback preferences, persisted to localStorage and shared by
// everyone on the TV. Field set mirrors chino-androidtv's SettingsViewModel
// (autoSkipIntro / autoSkipCredits / autoPlayNext / preferredAudioLang) plus
// the two the contract adds for the Tizen player: skipCountdownSec (how long
// the auto-skip-credits "Next episode in N…" countdown runs) and
// preferredSubtitleLang. On a server that keeps the settings with the account
// (16.C34) only auto-skip credits is still read from here; the screens and the
// player go by useSettings() of @/state/playbackSettings.

export interface Settings {
  /** Auto-skip a detected intro segment when the playhead enters it. */
  autoSkipIntro: boolean;
  /** Auto-skip the closing-credits segment (and offer the next episode). */
  autoSkipCredits: boolean;
  /** Auto-roll the next episode after one finishes. */
  autoPlayNext: boolean;
  /** Seconds the "Next episode in N…" / "Skip credits" countdown shows. */
  skipCountdownSec: number;
  /** Preferred audio track language (BCP-47 / ISO code), if any. */
  preferredAudioLang?: string;
  /** Preferred subtitle track language (BCP-47 / ISO code), if any. */
  preferredSubtitleLang?: string;
}

const KEY = 'chino.settings';

const DEFAULTS: Settings = {
  autoSkipIntro: true,
  autoSkipCredits: true,
  autoPlayNext: true,
  skipCountdownSec: 10,
};

function load(): Settings {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    // Merge over defaults so a stored blob written by an older build (missing
    // a field added later) still yields a complete, well-typed Settings.
    return { ...DEFAULTS, ...parsed };
  } catch {
    return { ...DEFAULTS };
  }
}

// Single in-memory copy + a subscriber set: a setter writes through, persists
// and notifies.
let current: Settings = load();
const listeners = new Set<() => void>();

function persist(): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    /* storage disabled — keep the in-memory value for this session */
  }
}

/** Patch one or more fields and notify subscribers. */
function update(patch: Partial<Settings>): void {
  current = { ...current, ...patch };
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
