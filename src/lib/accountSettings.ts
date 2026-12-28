// The five playback settings kept with the account (docs/chino, settings
// 16.4.9; 16.C34): audio, subtitles, auto-skip intros, auto-play next episode
// and the countdown, by chino-api (`GET` and `PATCH /api/v1/me/settings`),
// where the server says `features.playback_settings` in /api/config. On any
// other server they are the TV's own (@/state/settings), for everyone on it.
//
// A TV holds several accounts. Of each it keeps a copy: the server's last
// answer (`known`), the changes the server has not taken yet (`waiting`), and
// a count per field (`rev`) that says whether the field changed while a
// request was out. A waiting change stands before the server's answer, is
// sent before the next read, and goes only once the server took it (200) or
// refused it (400 `<field>_invalid`). Any other answer says the server may not
// keep the settings any more, as after a rollback: what waits stays, the
// server's flag is asked again, and on a server that keeps none the waiting
// values are the TV's too, so that they show. Each account's requests go one
// at a time, with its own bearer; no account waits for another's.
//
// The choice made on the TV before is not a change a person makes: it is
// never among what waits. It is for the accounts on the TV when a server
// first keeps the settings, else for the first to sign in there, once each,
// and sent only right after a read that has none of its field. What is set on
// a server set back is part of that choice.
//
// Pure: accountSettings.test.ts runs it under node --test.

import { languageName, normalizeLanguage } from './subtitles.ts';

export const FIELDS = ['audio_language', 'subtitle_language', 'auto_skip_intro', 'auto_play_next', 'countdown_seconds'] as const;
export type Field = (typeof FIELDS)[number];

/** The five settings as chino-api has them; null while never chosen. */
export interface Values {
  audio_language: string | null;
  subtitle_language: string | null;
  auto_skip_intro: boolean | null;
  auto_play_next: boolean | null;
  countdown_seconds: number | null;
}

export type Choices = { [F in Field]?: NonNullable<Values[F]> };

/** What the server said of itself last, for the API base it was asked at. */
export const SERVER_KEY = 'chino.playbackSettings.server';
/** Who may still take over the choice made on the TV before. */
export const BEFORE_KEY = 'chino.playbackSettings.before';
/** An account's copy, by its subject after this. */
export const COPY_PREFIX = 'chino.playbackSettings.account.';

/** The countdown the app had before this change, where nothing was chosen. */
const COUNTDOWN_BEFORE = 10;

/** What the app writes beside the values it keeps in `chino.settings`, as
 *  `version`: it keeps only what was set. The builds before wrote every
 *  setting when one changed, and no version. */
export const KEPT_VERSION = 2;

/** The countdown of `chino.settings` as somebody set it: undefined where none
 *  is kept, and for the 10 seconds an older build wrote by itself. */
export function keptCountdown(kept: { version?: unknown; skipCountdownSec?: unknown }): number | undefined {
  const seconds = kept.skipCountdownSec;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return undefined;
  return kept.version !== KEPT_VERSION && seconds === COUNTDOWN_BEFORE ? undefined : seconds;
}

/** A language setting's value as chino-api takes it: its own word
 *  ("original" for the audio, "off" for the subtitles), else the shortest tag
 *  ("eng" is "en", "zh-hans" is "zh-Hans"); null where it names no language. */
export function wireLanguage(value: unknown, field: 'audio_language' | 'subtitle_language'): string | null {
  if (typeof value !== 'string') return null;
  const word = value.trim().toLowerCase();
  if (field === 'audio_language' && (word === 'orig' || word === 'original')) return 'original';
  if (field === 'subtitle_language' && word === 'off') return 'off';
  if (word === 'off' || word === 'orig' || word === 'original') return null;
  const lang = normalizeLanguage(value);
  if (!/^[a-z]{2,3}$/.test(lang)) return null;
  const rest = value
    .trim()
    .split(/[-_]/)
    .slice(1)
    .map((s) => (s.length === 4 ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s.length === 2 ? s.toUpperCase() : s.toLowerCase()));
  const tag = [lang, ...rest].join('-');
  return tag.length <= 35 ? tag : null;
}

/**
 * The choices a person made on the TV, from what the app kept there
 * (`chino.settings`, as stored). The builds before wrote every setting when one
 * changed, so a value is a choice only where it differs from the first value
 * then - no language, both switches on, 10 seconds. What carries a version was
 * written only where set: there a countdown of 10 seconds is a choice too.
 */
export function choicesBefore(stored: string | null): Choices {
  let kept: {
    version?: unknown;
    preferredAudioLang?: unknown;
    preferredSubtitleLang?: unknown;
    autoSkipIntro?: unknown;
    autoPlayNext?: unknown;
    skipCountdownSec?: unknown;
  };
  try {
    kept = JSON.parse(stored ?? 'null') || {};
  } catch {
    return {};
  }
  const out: Choices = {};
  const audio = wireLanguage(kept.preferredAudioLang, 'audio_language');
  if (audio && audio !== 'original') out.audio_language = audio;
  const subtitles = wireLanguage(kept.preferredSubtitleLang, 'subtitle_language');
  if (subtitles && subtitles !== 'off') out.subtitle_language = subtitles;
  if (kept.autoSkipIntro === false) out.auto_skip_intro = false;
  if (kept.autoPlayNext === false) out.auto_play_next = false;
  const seconds = keptCountdown(kept);
  if (seconds !== undefined) out.countdown_seconds = Math.min(15, Math.max(1, Math.round(seconds)));
  return out;
}

// Names for where the engine has no Intl.DisplayNames (Chromium before 81):
// scripts, regions, and the languages the track names' table lacks.
const SCRIPT_NAMES: Record<string, string> = { Hans: 'Simplified', Hant: 'Traditional', Latn: 'Latin', Cyrl: 'Cyrillic', Arab: 'Arabic' };
const REGION_NAMES: Record<string, string> = {
  AR: 'Argentina', AT: 'Austria', AU: 'Australia', BE: 'Belgium', BR: 'Brazil', CA: 'Canada', CH: 'Switzerland', CN: 'China',
  DE: 'Germany', ES: 'Spain', FR: 'France', GB: 'United Kingdom', HK: 'Hong Kong', IN: 'India', IT: 'Italy', JP: 'Japan',
  MX: 'Mexico', NL: 'Netherlands', PT: 'Portugal', TW: 'Taiwan', US: 'United States', '419': 'Latin America',
};
const MORE_LANGUAGE_NAMES: Record<string, string> = {
  am: 'Amharic', az: 'Azerbaijani', be: 'Belarusian', bo: 'Tibetan', gu: 'Gujarati', hy: 'Armenian', ka: 'Georgian',
  kk: 'Kazakh', km: 'Khmer', kn: 'Kannada', lb: 'Luxembourgish', lo: 'Lao', mi: 'Maori', ml: 'Malayalam',
  mn: 'Mongolian', mr: 'Marathi', mt: 'Maltese', my: 'Burmese', ne: 'Nepali', pa: 'Punjabi', ps: 'Pashto',
  si: 'Sinhala', so: 'Somali', uz: 'Uzbek', yi: 'Yiddish', yue: 'Cantonese', zu: 'Zulu',
};

/** What a script or a region is called in English; "" where neither the engine
 *  nor the table knows. */
function partName(type: 'script' | 'region', code: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type, fallback: 'none' }).of(code);
    if (name) return name;
  } catch {
    /* no Intl.DisplayNames on this engine */
  }
  return (type === 'script' ? SCRIPT_NAMES : REGION_NAMES)[code] ?? '';
}

/** A button's name for a language the buttons lack, in English and in the
 *  words of the web app: "Chinese (Simplified)", "Portuguese (Brazil)". */
export function languageChoiceName(tag: string): string {
  const [primary, ...rest] = tag.split('-');
  let name = languageName(primary) || primary;
  if (name.toLowerCase() === primary.toLowerCase()) name = MORE_LANGUAGE_NAMES[primary.toLowerCase()] ?? name;
  const parts = rest
    .map((part) => (part.length === 4 ? partName('script', part) : partName('region', part.toUpperCase())))
    .filter(Boolean);
  return parts.length ? `${name} (${parts.join(', ')})` : name;
}

/** The region of a language tag says which script of Chinese a TV reads. */
function chineseScript(tag: string): string {
  const parts = tag.split(/[-_]/).slice(1);
  const named = parts.filter((p) => /^han[st]$/i.test(p))[0];
  if (named) return named.toLowerCase();
  return parts.some((p) => /^(tw|hk|mo)$/i.test(p)) ? 'hant' : 'hans';
}

/**
 * The subtitle language of an account that chose none (16.C18): the TV's,
 * where the server offers it, else "off". A list that is empty, failed to
 * load or is not known yet offers none: never the TV's language on a guess.
 */
export function firstSubtitleLanguage(tv: string | null | undefined, offered: readonly string[] | null): string {
  const lang = normalizeLanguage(tv);
  if (!tv || !lang || !offered) return 'off';
  const script = (tag: string) => (tag.split('-').filter((p) => p.length === 4)[0] ?? '').toLowerCase();
  for (const code of offered) {
    const tag = wireLanguage(code, 'subtitle_language');
    if (!tag || tag === 'off' || normalizeLanguage(tag) !== lang) continue;
    if (lang === 'zh' && script(tag) && script(tag) !== chineseScript(tv)) continue;
    return tag;
  }
  return 'off';
}

function valid(field: Field, v: unknown): boolean {
  if (v === null) return true;
  if (field === 'countdown_seconds') return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 15;
  if (field === 'auto_skip_intro' || field === 'auto_play_next') return typeof v === 'boolean';
  return typeof v === 'string' && v !== '';
}

/** The five fields of an answer of GET or PATCH, each language in the one
 *  spelling the app compares ("ger" is "de"); null for an answer without one
 *  of them. */
export function settingsAnswer(body: unknown): Values | null {
  const o = (body || {}) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const field of FIELDS) {
    const value = o[field];
    if (!valid(field, value)) return null;
    out[field] =
      typeof value === 'string' && (field === 'audio_language' || field === 'subtitle_language')
        ? wireLanguage(value, field) ?? value
        : value;
  }
  return out as unknown as Values;
}

/** Whether /api/config's answer says `features.playback_settings: true`. */
export function playbackSettingsOffered(raw: unknown): boolean {
  const features = raw && typeof raw === 'object' ? (raw as { features?: unknown }).features : null;
  return !!features && typeof features === 'object' && (features as { playback_settings?: unknown }).playback_settings === true;
}

interface Copy {
  /** Which keeping this is: an answer is kept only in the copy it was asked
   *  for, never in one made anew after the account left. */
  born: string;
  /** The API base it was read from. */
  server: string;
  known: Partial<Values>;
  waiting: Choices;
  rev: Partial<Record<Field, number>>;
}

interface Server {
  base: string;
  on: boolean;
  /** The server's subtitle languages, once it named them. */
  languages?: string[];
}

interface Before {
  /** The accounts that may take the choice over; 'first' for the first to
   *  sign in; absent until a server keeps the settings. */
  open?: string[] | 'first';
  /** The accounts that have, or never will. */
  done: string[];
  /** Per account, the fields there is nothing more to send for. */
  settled: Record<string, Field[]>;
  /** The choice as it was before account values were put on the TV, with
   *  what was set on the TV since. */
  choice?: Choices;
  /** An account has taken some of the choice over. */
  taken?: boolean;
}

export interface Request {
  method: 'GET' | 'PATCH';
  /** Under the API base: "/v1/me/settings". */
  path: string;
  body?: Choices;
}

export interface Answer {
  status: number;
  body: unknown;
}

export interface AccountSettingsParts {
  /** The accounts on the TV, by subject, and the open one. */
  accounts(): string[];
  active(): string | null;
  /** The connected server's API base. */
  base(): string | null;
  /** A request with the bearer of the account `sub`; rejects where no answer
   *  came, or the TV holds no such account. */
  send(sub: string, request: Request): Promise<Answer>;
  /** GET /api/config. */
  config(): Promise<unknown>;
  local: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  /** The TV's own settings (`chino.settings`), as stored. */
  deviceKept(): string | null;
  /** Puts values on the TV's own settings. */
  keepOnDevice(values: Choices): void;
}

/** The open account's settings, where the server keeps them. */
export interface AccountView {
  /** A waiting change, else the server's answer, else the TV's earlier choice
   *  where it is still to be sent; null for never. */
  chosen: Values;
  /** The fields the server refused to change, until changed again. */
  refused: Field[];
  /** The server's subtitle languages, null while not known. */
  languages: readonly string[] | null;
}

export class AccountSettings {
  private readonly parts: AccountSettingsParts;
  // Where the TV's storage is off or full, the app keeps the values itself.
  private readonly memory = new Map<string, string>();
  private readonly refused = new Map<string, Field[]>();
  // One request at a time per account, in the order asked.
  private readonly queues = new Map<string, Promise<void>>();
  private readonly reads = new Map<string, Promise<void>>();
  private readonly listeners = new Set<() => void>();
  // The server whose subtitle languages were read in this run.
  private languagesRead: string | null = null;
  private seen: string[];
  private open: string | null;

  constructor(parts: AccountSettingsParts) {
    this.parts = parts;
    this.seen = parts.accounts();
    this.open = parts.active();
    if (this.offered()) this.note();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private changed(): void {
    this.listeners.forEach((listener) => listener());
  }

  /* ── storage ── */

  private getItem(key: string): string | null {
    const own = this.memory.get(key);
    if (own !== undefined) return own;
    try {
      return this.parts.local ? this.parts.local.getItem(key) : null;
    } catch {
      return null;
    }
  }

  private setJson(key: string, value: unknown): void {
    const raw = JSON.stringify(value);
    try {
      if (!this.parts.local) throw new Error('no storage');
      this.parts.local.setItem(key, raw);
      this.memory.delete(key);
    } catch {
      this.memory.set(key, raw);
    }
  }

  private removeItem(key: string): void {
    this.memory.delete(key);
    try {
      if (this.parts.local) this.parts.local.removeItem(key);
    } catch {
      /* storage off */
    }
  }

  private json<T>(key: string): T | null {
    try {
      return JSON.parse(this.getItem(key) ?? 'null') as T | null;
    } catch {
      return null;
    }
  }

  /* ── the server's word ── */

  private server(): Server | null {
    const kept = this.json<Server>(SERVER_KEY);
    return kept && kept.base === this.parts.base() ? kept : null;
  }

  /** Whether the connected server keeps the settings, as far as it has said. */
  offered(): boolean {
    const server = this.server();
    return !!server && server.on;
  }

  /** Asks the server anew whether it keeps the settings. */
  private async learn(): Promise<void> {
    const base = this.parts.base();
    if (base === null) return;
    let raw: unknown;
    try {
      raw = await this.parts.config();
    } catch {
      return; // No answer: as it said before.
    }
    if (this.parts.base() !== base) return;
    const was = this.offered();
    const on = playbackSettingsOffered(raw);
    this.setJson(SERVER_KEY, { base, on, languages: this.server()?.languages });
    if (on) this.note();
    else if (was) this.toDevice();
    this.changed();
  }

  /** The server stopped keeping the settings: what waits for the open account
   *  is the TV's too, so that it shows. It still waits. */
  private toDevice(): void {
    const sub = this.parts.active();
    const copy = sub === null ? null : this.load(sub);
    if (!copy || Object.keys(copy.waiting).length === 0) return;
    const before = this.before();
    if (before.open !== undefined && !before.choice) {
      before.choice = choicesBefore(this.parts.deviceKept());
      this.setJson(BEFORE_KEY, before);
    }
    this.parts.keepOnDevice(copy.waiting);
  }

  /** The server's subtitle languages, once a run; without the route (404) it
   *  names none. */
  private readLanguages(sub: string): void {
    const base = this.parts.base();
    if (base === null || this.languagesRead === base) return;
    this.languagesRead = base;
    const failed = () => {
      this.languagesRead = null;
    };
    this.parts.send(sub, { method: 'GET', path: '/v1/subtitles/languages' }).then((answer) => {
      const list = answer.status === 404 ? [] : (answer.body as { languages?: unknown } | null)?.languages;
      const server = this.server();
      if ((answer.status !== 200 && answer.status !== 404) || !Array.isArray(list) || !server) {
        failed();
        return;
      }
      server.languages = list.filter((l): l is string => typeof l === 'string');
      this.setJson(SERVER_KEY, server);
      this.changed();
    }, failed);
  }

  /* ── the TV's earlier choice ── */

  private before(): Before {
    return this.json<Before>(BEFORE_KEY) ?? { done: [], settled: {} };
  }

  /** The accounts on the TV while the server keeps the settings: the first
   *  time they are the ones that may take the earlier choice over; where
   *  there is none then, the first to sign in is. */
  private note(): void {
    const before = this.before();
    const open = this.parts.accounts().filter((sub) => before.done.indexOf(sub) < 0);
    if (before.open === undefined) {
      before.open = open.length > 0 ? open : 'first';
    } else if (before.open === 'first' && open.length > 0) {
      const active = this.parts.active();
      before.open = [active !== null && open.indexOf(active) >= 0 ? active : open[0]];
    } else {
      return;
    }
    this.setJson(BEFORE_KEY, before);
  }

  /** What `sub` may still take over. */
  private earlier(sub: string): Choices {
    const before = this.before();
    if (!Array.isArray(before.open) || before.open.indexOf(sub) < 0) return {};
    const choices = { ...(before.choice ?? choicesBefore(this.parts.deviceKept())) };
    for (const field of before.settled[sub] ?? []) delete choices[field];
    return choices;
  }

  /** Nothing more to send of the earlier choice for `sub`'s `field`; with
   *  nothing left of it the account is done. */
  private settle(sub: string, field: Field | null): void {
    const before = this.before();
    if (!Array.isArray(before.open) || before.open.indexOf(sub) < 0) return;
    if (field) {
      if (this.earlier(sub)[field] !== undefined) before.taken = true;
      before.settled[sub] = [...(before.settled[sub] ?? []), field];
    }
    this.setJson(BEFORE_KEY, before);
    if (Object.keys(this.earlier(sub)).length === 0) this.end(sub);
  }

  /** `sub` has taken over, or never will. */
  private end(sub: string): void {
    const before = this.before();
    if (before.done.indexOf(sub) < 0) before.done.push(sub);
    if (Array.isArray(before.open)) before.open = before.open.filter((s) => s !== sub);
    delete before.settled[sub];
    this.setJson(BEFORE_KEY, before);
  }

  /* ── the accounts ── */

  private load(sub: string): Copy | null {
    const copy = this.json<Copy>(COPY_PREFIX + sub);
    return copy && copy.born && copy.known && copy.waiting && copy.rev && copy.server === this.parts.base() ? copy : null;
  }

  private ensure(sub: string): Copy {
    const kept = this.load(sub);
    if (kept) return kept;
    const born = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    const copy: Copy = { born, server: this.parts.base() ?? '', known: {}, waiting: {}, rev: {} };
    this.setJson(COPY_PREFIX + sub, copy);
    return copy;
  }

  private has(sub: string): boolean {
    return this.parts.accounts().indexOf(sub) >= 0;
  }

  /** `sub` leaves the TV, signed out or `deleted`: its values and what waits
   *  go. A sign-out from a server that keeps no settings uses nothing of the
   *  earlier choice up. */
  forget(sub: string, deleted = false): void {
    this.refused.delete(sub);
    this.removeItem(COPY_PREFIX + sub);
    const server = this.json<Server>(SERVER_KEY);
    const before = this.before();
    if (deleted || (server && server.on)) {
      this.end(sub);
    } else if (Array.isArray(before.open) && before.open.indexOf(sub) >= 0) {
      before.open = before.open.filter((s) => s !== sub);
      delete before.settled[sub];
      // While nobody has taken the choice over it is open again: for the
      // accounts signed in when a server next keeps the settings.
      if (!before.taken) delete before.open;
      this.setJson(BEFORE_KEY, before);
    }
    this.changed();
  }

  /** The accounts, or the open one, may have changed: what left is forgotten,
   *  and another account opened is read. */
  accountsChanged(): void {
    const now = this.parts.accounts();
    const left = this.seen.filter((sub) => now.indexOf(sub) < 0);
    this.seen = now;
    const active = this.parts.active();
    const other = active !== this.open;
    this.open = active;
    for (const sub of left) this.forget(sub);
    if (this.offered()) this.note();
    if (other) {
      this.changed();
      void this.read();
    }
  }

  /** The open account's settings; null where the TV's own apply. */
  view(): AccountView | null {
    const sub = this.parts.active();
    if (sub === null || !this.offered()) return null;
    const copy = this.load(sub);
    const earlier = this.earlier(sub);
    const chosen: Record<string, unknown> = {};
    for (const field of FIELDS) {
      chosen[field] = copy?.waiting[field] ?? copy?.known[field] ?? earlier[field] ?? null;
    }
    return { chosen: chosen as unknown as Values, refused: this.refused.get(sub) ?? [], languages: this.server()?.languages ?? null };
  }

  /* ── requests ── */

  private queued(sub: string, job: () => Promise<void>): Promise<void> {
    const next = (this.queues.get(sub) ?? Promise.resolve()).then(job).catch(() => undefined);
    this.queues.set(sub, next);
    return next;
  }

  /** Sends what waits for the open account, then reads its settings again;
   *  a server that keeps none is asked whether it does by now. */
  read(): Promise<void> {
    const sub = this.parts.active();
    if (sub === null) return Promise.resolve();
    // A read not yet begun serves this one too.
    const pending = this.reads.get(sub);
    if (pending) return pending;
    const read = this.queued(sub, () => {
      this.reads.delete(sub);
      return this.ask(sub);
    });
    this.reads.set(sub, read);
    return read;
  }

  /**
   * A person's change: applied at once, then sent, that field alone. False
   * where the account does not take it - nobody signed in, or a server that
   * keeps none: then it is the TV's to keep.
   */
  change<F extends Field>(field: F, value: NonNullable<Values[F]>): boolean {
    const sub = this.parts.active();
    if (sub === null || !this.has(sub)) return false;
    if (!this.offered()) {
      // A change that still waits from before a rollback gives way to this
      // later one, which the TV keeps too.
      const waits = this.load(sub);
      if (waits && waits.waiting[field] !== undefined) this.wait(sub, waits, field, value);
      this.chooseOnTv(field, value);
      return false;
    }
    this.wait(sub, this.ensure(sub), field, value);
    this.settle(sub, field);
    this.refused.set(sub, (this.refused.get(sub) ?? []).filter((f) => f !== field));
    this.changed();
    void this.queued(sub, async () => {
      await this.send(sub);
    });
    return true;
  }

  /** A choice made on the TV while the server keeps none: part of the choice
   *  made before, where that is no longer read off the TV's settings. A first
   *  value is none, as in what the app kept before; a countdown set is a
   *  choice whatever it is, as in what the app keeps now. */
  private chooseOnTv(field: Field, value: unknown): void {
    const before = this.before();
    if (!before.choice) return;
    const first: Choices = { audio_language: 'original', subtitle_language: 'off', auto_skip_intro: true, auto_play_next: true };
    if (value === first[field]) delete before.choice[field];
    else (before.choice as Record<string, unknown>)[field] = value;
    this.setJson(BEFORE_KEY, before);
  }

  private wait(sub: string, copy: Copy, field: Field, value: unknown): void {
    (copy.waiting as Record<string, unknown>)[field] = value;
    copy.rev[field] = (copy.rev[field] ?? 0) + 1;
    this.setJson(COPY_PREFIX + sub, copy);
  }

  /** Something waits for the server, for the open account. */
  waiting(): boolean {
    const sub = this.parts.active();
    if (sub === null) return false;
    const copy = this.load(sub);
    if (copy && Object.keys(copy.waiting).length > 0) return true;
    return this.offered() && Object.keys(this.earlier(sub)).length > 0;
  }

  /**
   * Sends `value` for `sub`'s `field`: a change that waits, or (`earlier`) the
   * TV's earlier choice. False where the server did not decide on it: not
   * reached, or not keeping the settings; then nothing more is sent now.
   */
  private async deliver(sub: string, copy: Copy, field: Field, value: unknown, earlier: boolean): Promise<boolean> {
    const rev = copy.rev[field];
    let answer: Answer;
    try {
      answer = await this.parts.send(sub, { method: 'PATCH', path: '/v1/me/settings', body: { [field]: value } as Choices });
    } catch {
      return false;
    }
    const kept = answer.status === 200 ? settingsAnswer(answer.body) : null;
    const refused = answer.status === 400 && (answer.body as { error?: unknown } | null)?.error === `${field}_invalid`;
    if (!kept && !refused) {
      await this.learn();
      return false;
    }
    const now = this.load(sub);
    if (!now || now.born !== copy.born) return false;
    // Changed again while this was out: the later value still waits.
    const since = now.rev[field] !== rev;
    if (kept) (now.known as Record<string, unknown>)[field] = kept[field];
    if (!since && !earlier) {
      delete now.waiting[field];
      now.rev[field] = (rev ?? 0) + 1;
      // Refused: the setting goes back, and says so. A refused earlier choice
      // is nobody's press, and is dropped without a word.
      if (refused) this.refused.set(sub, [...(this.refused.get(sub) ?? []), field]);
    }
    this.setJson(COPY_PREFIX + sub, now);
    if (earlier) this.settle(sub, field);
    this.changed();
    return true;
  }

  /** Sends what waits for `sub`, a field at a time. */
  private async send(sub: string): Promise<void> {
    // Bounded: a field changed while it is sent goes again, but not forever.
    for (let i = 0; i < 4 * FIELDS.length; i++) {
      if (!this.offered()) return;
      const copy = this.load(sub);
      const field = copy ? FIELDS.filter((f) => copy.waiting[f] !== undefined)[0] : undefined;
      if (!copy || !field) return;
      if (!(await this.deliver(sub, copy, field, copy.waiting[field], false))) return;
    }
  }

  private async ask(sub: string): Promise<void> {
    if (!this.has(sub)) return;
    if (!this.offered()) await this.learn();
    if (!this.offered() || !this.has(sub)) return;
    this.note();
    this.readLanguages(sub);
    await this.send(sub);
    if (!this.offered() || !this.has(sub)) return;
    const copy = this.ensure(sub);
    let answer: Answer;
    try {
      answer = await this.parts.send(sub, { method: 'GET', path: '/v1/me/settings' });
    } catch {
      return; // Not reached: the last known values stay.
    }
    const values = answer.status === 200 ? settingsAnswer(answer.body) : null;
    if (!values) {
      await this.learn();
      return;
    }
    const now = this.load(sub);
    if (!now || now.born !== copy.born) return;
    for (const field of FIELDS) {
      // Changed or saved while this read was out: its answer is older.
      if (now.rev[field] !== copy.rev[field]) continue;
      (now.known as Record<string, unknown>)[field] = values[field];
    }
    this.setJson(COPY_PREFIX + sub, now);
    this.changed();
    // The earlier choice, field by field, where this read says never chosen.
    const earlier = this.earlier(sub);
    this.settle(sub, null);
    for (const field of FIELDS) {
      if (earlier[field] === undefined) continue;
      const latest = this.load(sub);
      if (!latest || latest.born !== copy.born) return;
      if (values[field] !== null) this.settle(sub, field);
      else if (latest.rev[field] === copy.rev[field] && latest.waiting[field] === undefined) {
        if (!(await this.deliver(sub, latest, field, earlier[field], true))) return;
      }
    }
  }
}
