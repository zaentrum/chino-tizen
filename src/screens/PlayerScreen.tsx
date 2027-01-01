// Full-screen playback for the Tizen TV shell.
//
// Behaviour authority: chino-web's PlayerPage (the canonical playback flow —
// auto-resume, ~10s progress posting, skip-intro/credits with a countdown,
// quality / audio / subtitle menus, trickplay scrub preview, mark-watched on
// credits/95%, auto-play-next) and chino-androidtv's PlayerScreen +
// PlayerViewModel + Trickplay (the 10-foot UX — controls auto-hide while
// playing, UP and DOWN show them, any remote key re-shows them, DPAD seeks ±10s
// while hidden, media keys ±30s, no resume dialog, countdown auto-skip the DPAD can
// cancel).
//
// One player for everything: a title's extras (a trailer, a teaser, …) play
// here too, in the extra mode (/trailer/:itemId/:extraId; @/lib/playMode says
// what each mode asks for). The same controls, track menus and remote keys;
// none of a title's own — no play info, progress, watched, subtitles,
// segments, trickplay or next episode. An extra starts at the head, with
// sound, and its end goes back to the title; one that is not there says
// "Trailer not available", with the title's trailer online where it has one.
//
// A play's links carry its pass (@/lib/playPass). A play that fails asks for
// its master once more, as AVPlay says no status: on 401 the pass was refused,
// and the play starts again with a new one, where it stood.
//
// Before it asks for a stream the screen opens a play session
// (@/lib/playSession), whose pass the links then carry; a server without
// sessions, and the pass is the stream token. A new session is a new pass, and
// AVPlay's links cannot be rewritten: the play starts again where it stood.
// Where the account may not play, or its stream was stopped, the player gives
// way to what says so (@/components/PlayStates).
//
// The screen drives the engine through the @/player ChinoPlayer surface only —
// the AVPlay (on-device hardware decode of the catalogue's 4K HEVC packages) ↔
// hls.js (desktop dev / on-device fallback) choice is invisible above this
// line. Everything interactive in the control overlay is a @/tv/focus
// focusable so the D-pad walks the chrome; transport + BACK are owned via
// useRemoteKey so they fire before the focus engine's arrow navigation.

import {
  cloneElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';
import {
  ArrowLeft,
  AudioLines,
  Captions,
  Check,
  ChevronRight,
  FastForward,
  Gauge,
  Loader2,
  Pause,
  Play,
  Rewind,
  RotateCw,
  SkipForward,
  Smartphone,
  Youtube,
} from 'lucide-react';
import type { ExtraRef, Item, PlayInfo, Segment, Trailer } from '@/api/types';
import { api } from '@/api/instance';
import { authStore } from '@/auth/session';
import {
  createPlayer,
  detectCaps,
  type ChinoPlayer,
  type PlayerAudioTrack,
  type PlayerSubtitle,
  type SubtitleCapableEngine,
} from '@/player';
import {
  createProgressGuard,
  mayWriteProgress,
  resumeStartSec,
  type ProgressGuard,
} from '@/lib/progress';
import { audioTrackFor, originalAudio, trackLanguage, withPlayInfo, type AudioWant } from '@/lib/audio';
import { extraHeading, playPlan } from '@/lib/playMode';
import { chosenQuality, qualityMenu } from '@/lib/qualities';
import { holdOffScreenSaver, type AppCommon } from '@/lib/screenSaver';
import { createSeekAccumulator, type SeekAccumulator } from '@/lib/seek';
import {
  buildSubtitleTracks,
  listedOn,
  listedTracks,
  pickDefaultSubtitle,
  subtitleOn,
  playingAudioLanguage,
  subtitleForAudio,
  subtitleKind,
  type SubtitleChoice,
} from '@/lib/subtitles';
import {
  extraMasterUrl,
  findExtra,
  isNotFoundError,
  pickTrailer,
  trailerFailure,
} from '@/lib/trailers';
import {
  finalStatus,
  isFinalError,
  mayRenewPass,
  playPass,
  SignInRefusedError,
  type PassSource,
} from '@/lib/playPass';
import { fromDevice, PLAYER_WORDS } from '@/lib/playerWords';
import {
  audioPickOf,
  findAudio,
  findSubtitle,
  subtitlePickOf,
  type AudioPick,
  type SubtitlePick,
  type TrackPicks,
} from '@/lib/resumePicks';
import { audioNames, fullReport, obeyAsk, partOf, subtitleName, type AskedControls } from '@/lib/deviceAsks';
import { holdAskedFrom, noPlayer, takeAskedFrom, takeAsks } from '@/lib/devicePlayers';
import { serverFeatures } from '@/state/contributions';
import { answerWithin, boundedFetch, RequestNotAcceptedError, ServerUnreachableError } from '@/lib/requests';
import { masterAnswer, uncheckedPause, type MasterAnswer } from '@/lib/masterAnswer';
import { askAgain, endedOf, type PlayReport, type PlaySession } from '@/lib/playSession';
import { PLAY_SESSION_WORDS, stoppedSentence } from '@/lib/playSessionWords';
import { usePlaySession } from '@/state/playSession';
import { PlayEnded, PlayingElsewhere } from '@/components/PlayStates';
import { focusKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { back, replace } from '@/router';
import { useSettings } from '@/state/playbackSettings';
import { appNetwork, useNetworkConnected, useNetworkSaidHere } from '@/state/network';
import { aborter } from '@/lib/requests';
import { NETWORK_WORDS } from '@/lib/networkWords';
import { Spinner } from '@/components/Spinner';
import { SubtitleOverlay } from '@/components/SubtitleOverlay';

/* ──────────────────────────────  Tunables  ─────────────────────────────── */

/** Auto-hide the control overlay after this long without input while playing.
 *  Matches chino-androidtv's 4s grace; the web equivalent is ~3s. The contract
 *  asks for "~3s of no input while playing" so we land in the middle. */
const CHROME_HIDE_MS = 3_500;

/** DPAD LEFT/RIGHT seek step (controls hidden) — web parity. */
const SEEK_STEP_SEC = 10;

/** MEDIA_FAST_FORWARD / MEDIA_REWIND seek step — matches chino-androidtv's
 *  transport-key contract (±30s on the dedicated FF/REW remote buttons). */
const FF_STEP_SEC = 30;

/** Post the resume position this often while playing — chino-web + androidtv
 *  both upsert progress every ~10s plus once on teardown. */
const PROGRESS_INTERVAL_MS = 10_000;

/** Mark watched at this fraction of the runtime when there's no credits
 *  segment to trigger it first (web parity, p95). */
const WATCHED_THRESHOLD = 0.95;

/** focusKeys of the menu buttons, by menu, and of Play/Pause: a menu that
 *  closes hands focus back to the button that opened it, or to Play/Pause
 *  should that button be gone. */
const MENU_BUTTON_KEY = {
  audio: 'player:audio',
  subtitles: 'player:subtitles',
  quality: 'player:quality',
} as const;
const PLAY_BUTTON_KEY = 'player:play';

/** A play that loads or buffers this long with the network lost is over. */
const NETWORK_STALL_MS = 6_000;

/** How long the next episode is looked for where another device asks for it:
 *  the ask holds no longer. */
const NEXT_LOOKUP_MS = 3_000;

/* ─────────────────────────  Trickplay (scrub preview)  ───────────────────
 * Faithful port of chino-web's lib/trickplay (parseTrickplayVTT /
 * findTrickplayCue) and androidtv's Trickplay.kt. The analyzer writes a WebVTT
 * cue file + sprite-sheet JPGs for every packaged item; each cue maps a time
 * range to one tile inside one sheet (`sprite-0001.jpg#xywh=x,y,w,h`). On
 * scrub-bar hover we translate the cursor → timestamp, find the cue, and crop
 * the sprite tile in. A 404 (item not packaged) degrades to a plain scrub bar:
 * the cue list stays empty and the preview never renders. */

interface TrickplayCue {
  /** Inclusive start, in seconds. */
  startSec: number;
  /** Exclusive end, in seconds. */
  endSec: number;
  /** Sprite-sheet filename, relative to the trickplay/ directory. */
  sprite: string;
  /** Pixel offsets of the tile inside its sprite sheet. */
  x: number;
  y: number;
  w: number;
  h: number;
}

const CUE_TIMING_RE =
  /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)\s+-->\s+(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/;
const PAYLOAD_RE = /^(.+?)#xywh=(\d+),(\d+),(\d+),(\d+)\s*$/;

/** Parse a WebVTT thumbnails file into a list of cues. Tolerant of a missing
 *  WEBVTT header + leading BOM; ignores cues whose payload isn't the expected
 *  `sprite.jpg#xywh=x,y,w,h` shape. */
function parseTrickplayVTT(text: string): TrickplayCue[] {
  const cues: TrickplayCue[] = [];
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = CUE_TIMING_RE.exec(lines[i]);
    if (!m) continue;
    const startSec = +m[1] * 3600 + +m[2] * 60 + parseFloat(m[3]);
    const endSec = +m[4] * 3600 + +m[5] * 60 + parseFloat(m[6]);
    // The payload sits on the next non-empty line.
    let payload = '';
    for (let j = i + 1; j < lines.length; j++) {
      const t = lines[j].trim();
      if (t) {
        payload = t;
        break;
      }
    }
    const p = PAYLOAD_RE.exec(payload);
    if (!p) continue;
    cues.push({
      startSec,
      endSec,
      sprite: p[1],
      x: +p[2],
      y: +p[3],
      w: +p[4],
      h: +p[5],
    });
  }
  return cues;
}

/** Find the cue covering `tSec`. Binary search — the scrub handler fires on
 *  every seek nudge, so the lookup has to stay cheap on long cue lists. */
function findTrickplayCue(cues: TrickplayCue[], tSec: number): TrickplayCue | null {
  if (cues.length === 0) return null;
  let lo = 0;
  let hi = cues.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const c = cues[mid];
    if (tSec < c.startSec) hi = mid - 1;
    else if (tSec >= c.endSec) lo = mid + 1;
    else return c;
  }
  return null;
}

/* ──────────────────────────────  helpers  ──────────────────────────────── */

/** "1:23:45" (h:mm:ss over an hour) / "4:05" (m:ss otherwise). */
function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  return `${m}:${String(ss).padStart(2, '0')}`;
}

/** Title-case a segment kind for the skip button ("intro" → "Intro"). */
function kindLabel(kind: string): string {
  const k = kind.toLowerCase();
  if (k === 'intro') return 'Intro';
  if (k === 'credits') return 'Credits';
  if (k === 'recap') return 'Recap';
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** API root ending at `/api`, trailing slash stripped — same derivation the
 *  shared client uses, for the trickplay sprite URLs. */
function apiBase(): string {
  return (authStore.getApiBase() ?? '').replace(/\/+$/, '');
}

/**
 * The episode to auto-roll after this one: GET /v1/series/{parentId}/
 * next-episode?after={itemId} → { next: Item | null }. Best-effort — any
 * failure resolves to null and the caller falls back to BACK.
 */
async function fetchNextEpisodeId(parentId: string, afterItemId: string): Promise<string | null> {
  return api
    .nextEpisode(parentId, afterItemId)
    .then((r) => r.next?.id ?? null)
    .catch(() => null);
}

/** Open the next episode in this one's place in history, as chino-web and
 *  chino-androidtv do: BACK from it leaves the player, for the screen it was
 *  opened from, instead of playing the episode just finished again. */
function playNextEpisode(nextId: string): void {
  replace(`/player/${encodeURIComponent(nextId)}`);
}

/** Why nothing plays, as the error screen says it; `retry` where Try again
 *  can help. */
interface Failure {
  title: string;
  message: string;
  retry?: boolean;
  /** The network is lost: the play starts again, once, when it is back. */
  network?: boolean;
  /** The title, or its extra, is not there: what another device's ask is told
   *  (else `not_now`). */
  gone?: boolean;
}

/** A play that stopped with the network lost: the fact, not the engine's words. */
function networkFailure(): Failure {
  return { title: NETWORK_WORDS.name, message: NETWORK_WORDS.lost, retry: true, network: true };
}

/** A title that did not play: the engine's or the server's reason. */
function titleFailure(message: string, retry = false): Failure {
  return { title: 'Playback failed', message, retry };
}

/** An extra that is not there — no such title, an extra it does not list, a
 *  master that answers 400, 404 or 410 — or that failed otherwise. */
function extraFailure(kind: ReturnType<typeof trailerFailure>): Failure {
  if (kind === 'not-found') {
    return { title: 'Trailer not available', message: "The server doesn't have this trailer. It may have been removed.", gone: true };
  }
  const title = "Couldn't play the trailer";
  return kind === 'refused'
    ? { title, message: 'This trailer could not be played.' }
    : { title, message: 'Check the connection, or try again in a moment.', retry: true };
}

/** A sign-in the server does not take, not even renewed: the pass stays refused. */
function signInFailure(): Failure {
  return { title: PLAYER_WORDS.unplayable, message: PLAYER_WORDS.signInRefused, retry: true };
}

/** A stream the engine gave up on, by what its master answers (null: nothing). */
function streamFailure(extra: boolean, status: number | null): Failure {
  if (extra) return extraFailure(status != null && status >= 400 ? trailerFailure(status) : 'failed');
  return titleFailure('Playback failed. This title could not be played.', !finalStatus(status));
}

/** Where a play's pass comes from. */
const PASS_SOURCE: PassSource = {
  mint: () => api.streamToken(false),
  renewSignIn: async () => !!(await authStore.forceRefresh()),
  token: () => authStore.getToken(),
};

/* ──────────────────────────────  screen  ───────────────────────────────── */

interface PlayerScreenProps {
  /** The title: the one that plays, or the one whose extra does. */
  itemId: string;
  /** One of the title's extras (@/lib/trailers' findExtra), played in the
   *  extra mode; absent, the title plays. */
  extraId?: string;
}

/**
 * Full-screen player for the title `itemId`, or for its extra `extraId`. A
 * title also reads the `?resume=<sec>` / `?startover=1` query flags off
 * window.location.search (the router strips the query before matching, so we
 * read it raw — same as the search screen). On mount it fetches the item, the
 * play info and a pass in parallel, builds the HLS master URL and loads it
 * into a full-screen <ChinoPlayer> with the resolved resume point. The rest is
 * chrome. A play that goes on — after the network, a refused pass, or Try
 * again — starts afresh where it stood: a new mount, with a new engine, refs
 * and guards. So does one whose play session is a new one.
 */
export default function PlayerScreen(props: PlayerScreenProps): JSX.Element {
  const [attempt, setAttempt] = useState(0);
  // A play that goes on: the second it reached (0 is a second too), and what
  // the viewer chose for it.
  const [resumeAt, setResumeAt] = useState<number | null>(null);
  const [kept, setKept] = useState<KeptChoices | null>(null);
  // When a refused pass was last got anew, across the starts (performance.now).
  const renewedAtRef = useRef<number | null>(null);
  // The same for a start after a failure the master did not explain.
  const troubleRef = useRef<Trouble>({ unchecked: 0, waited: 0, restartedAt: null });
  // The player on the screen, and whether there has been one.
  const playerRef = useRef<PlayerHandle | null>(null);
  const shownRef = useRef(false);
  // The viewer pressed play on a player whose session had ended: it goes on
  // playing, not paused as it stood.
  const wakingRef = useRef(false);
  // Whether the title has shown a picture, in any of its starts.
  const pictureRef = useRef(false);
  const leftRef = useRef(false);

  /** Keeps where the player on the screen stands, for the next one. */
  const keepStand = (paused?: boolean): void => {
    const stand = playerRef.current?.stand();
    if (!stand) return;
    setResumeAt(stand.at);
    setKept({ ...stand.choices, paused: paused ?? stand.choices.paused });
  };

  const { state, session } = usePlaySession(
    'play',
    { itemId: props.itemId, extraId: props.extraId ?? null },
    {
      renew: () => {
        keepStand(wakingRef.current ? false : undefined);
        wakingRef.current = false;
        setAttempt((n) => n + 1);
      },
      // The dialog takes the player's place; once a stream is stopped, the
      // title starts where this one stood.
      changing: (next) => {
        if (next.kind === 'busy') keepStand(false);
      },
      hide: () => {
        const player = playerRef.current;
        player?.hide();
        // Before its first picture it would load and play unseen: it is taken
        // off with its session, and built anew once the app is back.
        if (player && !player.started()) shownRef.current = false;
      },
      resumeNow: () => !playerRef.current?.started(),
      shown: () => pictureRef.current,
    },
  );
  const parked = state.kind === 'parked';
  // Nothing on the screen to keep while it waits: it opens at once.
  useEffect(() => {
    if (parked && !playerRef.current && document.visibilityState !== 'hidden') session?.resume();
  }, [parked, session]);

  const leave = (): void => {
    if (leftRef.current) return;
    leftRef.current = true;
    back();
  };

  // What another device asks while no player is up is refused with why: an
  // ask is no way around the limit, a stopped stream or a title that is gone.
  const noPlayerFor =
    state.kind === 'busy'
      ? 'too_many_streams'
      : state.kind === 'stopped'
        ? 'session_ended'
        : state.kind === 'missing'
          ? 'title_not_found'
          : state.kind === 'refused' || state.kind === 'opening' || (parked && !shownRef.current)
            ? 'not_now'
            : null;
  useEffect(() => {
    if (noPlayerFor === null) return undefined;
    return takeAsks(noPlayer(noPlayerFor, leave));
    // leave holds in refs what it needs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noPlayerFor]);

  if (state.kind === 'busy') {
    return (
      <PlayingElsewhere
        maxStreams={state.maxStreams}
        sessions={state.sessions}
        onStop={(id) => session!.stopStream(id)}
        onCancel={leave}
      />
    );
  }
  if (state.kind === 'stopped') {
    return <PlayEnded error title={PLAY_SESSION_WORDS.stopped} line={stoppedSentence(state)} onBack={leave} />;
  }
  if (state.kind === 'missing') {
    return props.extraId ? (
      <ErrorScreen {...extraFailure('not-found')} onBack={leave} />
    ) : (
      <PlayEnded title={PLAY_SESSION_WORDS.gone} onBack={leave} />
    );
  }
  if (state.kind === 'refused') {
    return (
      <ErrorScreen
        title={props.extraId ? extraFailure('failed').title : PLAYER_WORDS.unplayable}
        message={state.message}
        onBack={leave}
        onRetry={() => void session!.reopen()}
      />
    );
  }
  if (state.kind === 'opening' || (state.kind === 'parked' && !shownRef.current)) {
    return <Opening label={preparing(props.extraId)} onBack={leave} />;
  }
  shownRef.current = true;
  return (
    <Player
      key={attempt}
      {...props}
      resumeAt={resumeAt}
      kept={kept}
      renewedAtRef={renewedAtRef}
      troubleRef={troubleRef}
      pictureRef={pictureRef}
      handleRef={playerRef}
      session={session}
      pass={session?.pass() ?? null}
      onWake={() => {
        if (session?.resume()) wakingRef.current = true;
      }}
      onRetry={(at, choices) => {
        setResumeAt(at ?? null);
        setKept(choices ?? null);
        // A session that ended meanwhile is opened first: the start follows it,
        // if it comes to one - a hidden app opens nothing. Until it does, the
        // play may be asked to go on again.
        if (session?.parked()) {
          if (session.resume()) wakingRef.current = true;
          return false;
        }
        setAttempt((n) => n + 1);
        return true;
      }}
    />
  );
}

/** What the screen asks of the player it shows. */
interface PlayerHandle {
  /** Where it stands: the second (null before it is known), and the viewer's
   *  choices. */
  stand(): { at: number | null; choices: KeptChoices };
  /** The app is hidden: the play stops for now, its position saved. */
  hide(): void;
  /** Whether it has shown a picture. */
  started(): boolean;
}

/** Starts after failures, across the starts. */
interface Trouble {
  /** The starts that waited for a session the server could not check, and
   *  what they waited in all, in ms. */
  unchecked: number;
  waited: number;
  restartedAt: number | null;
}

function preparing(extraId: string | undefined): string {
  return extraId ? 'Preparing the trailer…' : 'Preparing your title…';
}

/** The player's place while its session opens: the spinner it starts with, and
 *  BACK. */
function Opening({ label, onBack }: { label: string; onBack: () => void }): JSX.Element {
  useRemoteKey([TVKey.BACK, TVKey.MEDIA_STOP], (e) => {
    e.preventDefault();
    onBack();
  });
  return (
    <div className="relative h-screen w-full overflow-hidden bg-black text-text">
      <div className="absolute inset-0 z-30 flex items-center justify-center">
        <Spinner label={label} fullscreen={false} />
      </div>
    </div>
  );
}

/** What the viewer chose for a play, kept for the start that goes on with it. */
interface KeptChoices {
  /** The audio wanted, null for the file's default; absent where the play
   *  stopped before that was decided. */
  audio?: AudioWant | null;
  /** The audio and subtitle settings the title started with: it goes by them
   *  to its end, whatever an answer of the server's changes meanwhile. */
  tracks: { audio?: string; subtitle?: string };
  subtitle: SubtitleChoice;
  /** The picks saved with the position, the stored ones still to be found
   *  among the tracks, and whether the server's have been read (11.C56). */
  picks: { held: TrackPicks; audio: AudioPick | null; subtitle: SubtitlePick | null; read: boolean };
  quality: string;
  /** The new pass in place of a refused one: the start asks for none. */
  pass?: string;
  /** The viewer had paused the play: it stays paused. */
  paused?: boolean;
  /** Whether the play may write its position (@/lib/progress mayWriteProgress);
   *  absent where the play stopped before that was known. */
  writable?: boolean;
  /** The segments whose auto-skip was cancelled or done. */
  dismissed: ReadonlySet<string>;
}

function Player({
  itemId,
  extraId,
  resumeAt,
  kept,
  renewedAtRef,
  troubleRef,
  pictureRef,
  handleRef,
  session,
  pass,
  onWake,
  onRetry,
}: PlayerScreenProps & {
  resumeAt: number | null;
  kept: KeptChoices | null;
  renewedAtRef: MutableRefObject<number | null>;
  troubleRef: MutableRefObject<Trouble>;
  /** Set at the first picture anyone could see. */
  pictureRef: MutableRefObject<boolean>;
  handleRef: MutableRefObject<PlayerHandle | null>;
  session: PlaySession | null;
  /** The pass of the session open as this player starts; null without one. */
  pass: string | null;
  /** The viewer plays on, after the session ended. */
  onWake: () => void;
  /** The play goes on. Whether it starts anew now. */
  onRetry: (at?: number | null, choices?: KeptChoices | null) => boolean;
}): JSX.Element {
  const { settings } = useSettings();
  // A new pass is a new start, so this one is the player's for its whole life.
  const passRef = useRef(pass);
  // Gone from the screen: whatever it still waits for does nothing more.
  const goneRef = useRef(false);
  // Audio and subtitles as the settings were when the title started, asking
  // nothing: a playing title keeps them (settings 16.4.9).
  const tracksRef = useRef(
    kept?.tracks ?? { audio: settings.preferredAudioLang, subtitle: settings.preferredSubtitleLang },
  );
  // Whether the audio to play is decided, so that a start that goes on with
  // this play keeps it.
  const audioDecidedRef = useRef(kept?.audio !== undefined);
  // The audio a start that goes on with this play puts on; absent while that
  // is not decided.
  const keptAudio = (): AudioWant | null | undefined =>
    audioDecidedRef.current || audioWantRef.current ? audioWantRef.current : undefined;
  // What this mode asks for (@/lib/playMode). App keys the screen by the
  // title and the extra, so it is one mode for the life of a mount.
  const plan = useMemo(() => playPlan(extraId ? 'extra' : 'title'), [extraId]);

  // The full-screen surface the engine renders into (a <video> for hls, a
  // native <object> for AVPlay). The player binds to this on mount.
  const stageRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<ChinoPlayer | null>(null);

  // Load lifecycle.
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [item, setItem] = useState<Item | null>(null);
  // The extra playing, in the extra mode, once the title lists it.
  const [extra, setExtra] = useState<ExtraRef | null>(null);
  const [playInfo, setPlayInfo] = useState<PlayInfo | null>(null);
  // The same, for the engine listeners, which register once.
  const playInfoRef = useRef<PlayInfo | null>(null);
  // The audio tracks as /play/info lists them for a quality other than the
  // default, for their names to the person's other devices.
  const namedRef = useRef<{ quality: string; tracks: PlayInfo['audio_tracks'] } | null>(null);

  // The pass + caps captured once at mount; both feed every master URL
  // (re-used on a quality switch). Refs so the quality-switch closure reads
  // live values without re-binding.
  const streamTokenRef = useRef('');
  const capsRef = useRef('');
  // The master of the source loaded, and whether its failure is being looked
  // into: one look, whatever else the engine says meanwhile.
  const masterRef = useRef('');
  const failingRef = useRef(false);
  // The play goes on paused: it is paused at its first frame.
  const holdRef = useRef(kept?.paused ?? false);

  // Quality currently requested (drives the master URL's ?q=). Seeded from the
  // server's default once playInfo lands: "auto" for a packaged title (its
  // ladder), "high" on the fly.
  // A start that goes on with a play begins from the quality it had, so a
  // start that fails before its load answers hands it on again.
  const [quality, setQuality] = useState<string>(kept?.quality ?? '');
  const qualityRef = useRef(kept?.quality ?? '');
  useEffect(() => {
    qualityRef.current = quality;
  }, [quality]);

  // Playback state mirrored off engine events (the engine is the source of
  // truth; React just reflects it for the chrome).
  const [playing, setPlaying] = useState(false);
  const [buffering, setBuffering] = useState(true);
  const [firstFrame, setFirstFrame] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  // Waits for data, as the engine says at once (the spinner's `buffering` is
  // not let go by a play's time moving), and whether it played to its end.
  const [stalled, setStalled] = useState(true);
  const stalledRef = useRef(true);
  const stall = useCallback((on: boolean) => {
    stalledRef.current = on;
    setStalled(on);
  }, []);
  const endedRef = useRef(false);
  // Whether the title's subtitles are known.
  const subsKnownRef = useRef(false);
  // Who asked for what is on the screen, from another of the person's devices,
  // for as long as the controls show: "" for a sender without a name, null
  // where nobody did.
  const [askedBy, setAskedBy] = useState<string | null>(null);
  // The engine's audio tracks, read off its 'tracks' event (after every load),
  // with what /play/info says of them (@/lib/audio withPlayInfo): for caps
  // with eac3, each 5.1 companion its own entry beside its stereo twin.
  const [audioTracks, setAudioTracks] = useState<PlayerAudioTrack[]>([]);
  // The audio to play (@/lib/audio): Settings → Audio's language until a
  // track is picked in the menu, then that track. Put on in every source the
  // engine loads — a quality switch reloads a master that starts on its
  // DEFAULT audio.
  const audioWantRef = useRef<AudioWant | null>(null);
  // The picks saved with every position (11.C56): those the viewer made in
  // this play, and the server's - sent back as stored, also where the title
  // has no such track here - never what the settings or the file chose. A
  // stored one waits to be applied until the tracks it is among are known.
  // The viewer's go before anything read later.
  const picksRef = useRef<TrackPicks>(kept?.picks?.held ?? {});
  const restoreAudioRef = useRef<AudioPick | null>(kept?.picks?.audio ?? null);
  const restoreSubtitleRef = useRef<SubtitlePick | null>(kept?.picks?.subtitle ?? null);
  const picksReadRef = useRef(kept?.picks?.read ?? false);
  const keptPicks = (): KeptChoices['picks'] => ({
    held: picksRef.current,
    audio: restoreAudioRef.current,
    subtitle: restoreSubtitleRef.current,
    read: picksReadRef.current,
  });
  // Subtitles: chino-api's tracks, as chino-web offers them (@/lib/subtitles),
  // the listed one on (null = Off) and the one on screen: that one, else the
  // foreign-language parts in the audio's language. Text tracks are drawn by
  // <SubtitleOverlay>; PGS only where the engine draws it (hls.js).
  const [subtitles, setSubtitles] = useState<PlayerSubtitle[]>([]);
  const [listedSubId, setListedSubId] = useState<string | null>(null);
  const [activeSubId, setActiveSubId] = useState<string | null>(null);
  // The same for the engine listeners, which register once, with who chose
  // the listed one (@/lib/subtitles SubtitleChoice): the rules' choice
  // follows the language of the audio playing, the viewer's — Off as well —
  // stays for the session.
  const subtitlesRef = useRef<PlayerSubtitle[]>([]);
  const subtitleRef = useRef<SubtitleChoice>(kept?.subtitle ?? { id: null, picked: false });
  // Settings → Subtitles' language, which the rules' choice is made with.
  const subtitleLangRef = useRef(tracksRef.current.subtitle);
  // The language of the audio that plays, and the track on screen for it.
  const audioLangRef = useRef('');
  const onScreenRef = useRef<string | null>(null);
  const showSubtitle = useCallback((choice: SubtitleChoice) => {
    subtitleRef.current = choice;
    setListedSubId(listedOn(subtitlesRef.current, choice.id));
    const on = subtitleOn(subtitlesRef.current, choice.id, audioLangRef.current);
    setActiveSubId(on);
    // The engine draws PGS only; a text track (or off) clears it. The same
    // track again is left as it is.
    if (on === onScreenRef.current) return;
    onScreenRef.current = on;
    const p = playerRef.current;
    if (p && 'setSubtitles' in p) p.setTextTrack(on);
  }, []);
  // The audio playing now: the subtitle the rules put on goes with its
  // language, and so do the foreign-language parts.
  const followAudio = useCallback(
    (playing: PlayerAudioTrack | undefined) => {
      if (!playing) return;
      audioLangRef.current = trackLanguage(playing);
      showSubtitle(
        subtitleForAudio(subtitleRef.current, subtitlesRef.current, {
          audioLang: audioLangRef.current,
          preferredLang: subtitleLangRef.current,
        }),
      );
    },
    [showSubtitle],
  );

  // Segments (intro/credits/recap) for the skip affordance + auto-skip.
  const [segments, setSegments] = useState<Segment[]>([]);
  // Trickplay scrub-preview cues (empty when the item isn't packaged / 404).
  const [trickplayCues, setTrickplayCues] = useState<TrickplayCue[]>([]);

  // Effective duration: prefer the engine's parsed duration (the HLS playlist
  // sums each segment's EXTINF, matching the playable window); fall back to the
  // /play/info ffprobe value for fragmented modes whose duration isn't known
  // until late. Drives the scrub bar + the p95 watched threshold.
  const effectiveDuration = useMemo(() => {
    const fromEngine = isFinite(duration) && duration > 0 ? duration : 0;
    return fromEngine > 0 ? fromEngine : (playInfo?.duration_ms ?? 0) / 1000;
  }, [duration, playInfo]);

  // Control overlay visibility + which D-pad menu (if any) is open. At most one
  // menu is open at a time; while one is open the auto-hide timer is suspended
  // so it can't disappear mid-selection.
  const [chromeVisible, setChromeVisible] = useState(true);
  type MenuKey = 'audio' | 'subtitles' | 'quality';
  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null);
  // Close menu `m`, focus back on the button that opened it. Its rows unmount
  // with it, and the focus engine leaves focus nowhere when the focused
  // element goes: ENTER did nothing and the next arrow landed on the bar's
  // first button. A pick and BACK both close through here.
  const closeMenu = (m: MenuKey): void => {
    setOpenMenu(null);
    if (!focusKey(MENU_BUTTON_KEY[m])) focusKey(PLAY_BUTTON_KEY);
  };

  // Auto-skip countdown. Active while the playhead sits inside an intro/credits
  // segment AND the matching auto-skip setting is on AND the user hasn't
  // cancelled this segment. Any DPAD press cancels (sets the dismissed key).
  const [skipCountdown, setSkipCountdown] = useState<number | null>(null);
  const dismissedSegRef = useRef<Set<string>>(new Set(kept?.dismissed));
  // What a start that goes on with this play may write (see KeptChoices).
  const writableRef = useRef(kept?.writable);
  // Once-per-mount guards.
  const markedWatchedRef = useRef(false);
  const autoAdvancedRef = useRef(false);
  const leftRef = useRef(false);

  // The failure on the screen, for what reads it between renders.
  const failureRef = useRef<Failure | null>(null);
  failureRef.current = failure;

  useEffect(() => {
    goneRef.current = false;
    return () => {
      goneRef.current = true;
    };
  }, []);

  // Bump on any remote input to re-show the chrome + restart the hide timer.
  const [interactionTick, setInteractionTick] = useState(0);
  const noteInteraction = useCallback(() => setInteractionTick((n) => n + 1), []);

  // Back to the screen before — BACK, the Back button, the end, the error
  // screen — once: the end and a BACK can come together, and two would go
  // back twice (past the title, after a short trailer).
  const leave = useCallback(() => {
    if (leftRef.current) return;
    leftRef.current = true;
    back();
  }, []);

  // Refs the engine-event closures + intervals read so they aren't stale (the
  // listeners register once with []-deps).
  const durationRef = useRef(0);
  useEffect(() => {
    durationRef.current = effectiveDuration;
  }, [effectiveDuration]);

  // The resume position this session may write back (see @/lib/progress): fed
  // only from engine time updates while playing, never from the optimistic
  // `current` a seek sets. Null until the saved position has been read, so a
  // teardown before then writes nothing.
  const guardRef = useRef<ProgressGuard | null>(null);
  // The second this play was started at; null until it is resolved. A start
  // that goes on with a play has it from the start, so one that fails before
  // its load answers hands the same second on.
  const startedAtRef = useRef<number | null>(resumeAt != null ? Math.floor(resumeAt) : null);
  // The play went on once: a second ask (Try again by hand, while the start
  // that the network's return made is under way) starts nothing more.
  const wentOnRef = useRef(false);
  // Engine time updates count as "played to" from the first frame on, and
  // only once the engine reports playing — not while paused, and not before
  // playback started (hls.js reports a seek made while paused as a time
  // update).
  const firstFrameRef = useRef(false);
  const pausedRef = useRef(true);
  // The play is paused: the countdown before a skip stands. Not so while it
  // waits for its stream or hasn't started (pausedRef says paused then too).
  const stoodRef = useRef(false);
  // Where the remote's next seek starts from (@/lib/seek): the target of the
  // seek in flight, until the engine reports the playhead there. AVPlay
  // reports it on its playback tick only, never while paused, so right after
  // a seek it reports the playhead from before. Told of every seek the guard
  // is.
  const seeksRef = useRef<SeekAccumulator | null>(null);
  if (!seeksRef.current) seeksRef.current = createSeekAccumulator();
  const seeks = seeksRef.current;

  /* ── Force the document to pure black while mounted so any sliver around the
     stage shows black, not the shell's #0D1117. Mirrors chino-web. ── */
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prev = {
      htmlBg: html.style.backgroundColor,
      bodyBg: body.style.backgroundColor,
      bodyOverflow: body.style.overflow,
    };
    html.style.backgroundColor = '#000';
    body.style.backgroundColor = '#000';
    body.style.overflow = 'hidden';
    return () => {
      html.style.backgroundColor = prev.htmlBg;
      body.style.backgroundColor = prev.bodyBg;
      body.style.overflow = prev.bodyOverflow;
    };
  }, []);

  /* ── While the player is on the screen the TV's screen saver stays away
     (section 11.12); it comes back when the player closes and while the app
     is in the background (@/lib/screenSaver). ── */
  useEffect(
    () =>
      holdOffScreenSaver({
        appcommon: window.webapis?.appcommon as AppCommon | undefined,
        document,
      }),
    [],
  );

  /* ── Post the resume position. Used by the ~10s interval AND once on
     teardown / BACK. keepalive on the underlying fetch lets the unmount POST
     survive the navigation. The position is the last second this session
     PLAYED to (the guard's) — never the head of a stream whose resume seek has
     not landed, never a seek target playback has not reached, never anything
     when the saved position could not be read. chino-api keeps one position
     per user, so a wrong write here loses the viewer's place everywhere. An
     extra has no position: nothing is written for one. ── */
  const postProgressNow = useCallback(() => {
    if (!plan.progress) return;
    const pos = guardRef.current?.position() ?? null;
    if (!itemId || pos == null) return;
    const dur = Math.floor(durationRef.current);
    void api.postProgress(itemId, pos, dur > 0 ? dur : 0, picksRef.current).catch(() => undefined);
  }, [itemId, plan]);

  /* ── Mount: fetch item + play info + stream token in parallel, build the
     master URL, create the engine and load it at the resolved resume point.
     Segments + trickplay are fetched alongside (best-effort, non-gating). An
     extra asks for the title and a stream token only, and plays its own
     master from the head (@/lib/playMode). ── */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !itemId) {
      if (!itemId) {
        setFailure(titleFailure('No item to play.'));
        setLoading(false);
      }
      return undefined;
    }

    // Read the playback intent flags off the raw query — the router strips the
    // query before matching, so window.location.search is the source. Only a
    // title's progress reads them.
    const search = new URLSearchParams(window.location.search);
    const startover = search.get('startover') === '1';
    const resumeParam = Number(search.get('resume'));
    const resumeFromQuery =
      Number.isFinite(resumeParam) && resumeParam > 0 ? Math.floor(resumeParam) : 0;

    // The full player's caps: with the 5.1 companions where the TV decodes
    // them (Zap's previews ask without).
    const caps = detectCaps('player');
    capsRef.current = caps;

    let cancelled = false;
    // Nothing plays: the error screen says why.
    const fail = (f: Failure) => {
      if (cancelled) return;
      // With the network lost that is why, whatever the engine or a request said.
      setFailure(appNetwork().connected() ? f : networkFailure());
      setLoading(false);
    };
    const player = createPlayer(stage);
    playerRef.current = player;
    // "Original" in Settings names no language: the title's original one, as
    // /play/info marks it, else the source's default. A start that goes on
    // with a play puts on the audio the viewer had.
    audioWantRef.current =
      kept && kept.audio !== undefined
        ? kept.audio
        : tracksRef.current.audio
          ? { lang: tracksRef.current.audio }
          : null;

    // Engine event wiring. All registered before load() so the first frame /
    // ready / error can't be missed.
    const offReady = player.on('ready', () => {
      setDuration(player.duration());
    });
    // The audio tracks of the source loaded: the one wanted goes on — the
    // preferred language, or the track picked before a quality switch, by
    // its name — and the menu lists them.
    const listAudio = () => withPlayInfo(player.audioTracks(), playInfoRef.current?.audio_tracks);
    // The stored audio pick, once the tracks are known: where the title has
    // it, it goes on; else the settings stay. Without play info the kinds are
    // not known: a start that goes on looks again.
    const restoreAudio = () => {
      const pick = restoreAudioRef.current;
      const tracks = listAudio();
      if (!pick || tracks.length === 0) return;
      const place = findAudio(tracks, pick, playInfoRef.current?.audio_tracks);
      if (place >= 0 || playInfoRef.current) restoreAudioRef.current = null;
      if (place < 0) return;
      const { lang, name, label } = tracks[place];
      audioWantRef.current = { lang, name, label, place };
    };
    const offTracks = player.on('tracks', () => {
      restoreAudio();
      const id = audioTrackFor(listAudio(), audioWantRef.current);
      if (id) player.setAudioTrack(id);
      const tracks = listAudio();
      setAudioTracks(tracks);
      // The subtitle the rules put on, for the audio that plays: what the
      // start foresaw, or another language's.
      followAudio(tracks.find((t) => t.selected));
    });
    const offPlaying = player.on('playing', () => {
      pausedRef.current = false;
      stoodRef.current = false;
      endedRef.current = false;
      stall(false);
      // A session that ended while the viewer was paused is opened again.
      session?.resume();
      setHalted(false);
      setPlaying(true);
      setBuffering(false);
    });
    const offPaused = player.on('paused', () => {
      pausedRef.current = true;
      stoodRef.current = true;
      stall(false);
      setHalted(true);
      setPlaying(false);
    });
    // The engine waits for data only while it is to play: not a pause.
    const offBuffering = player.on('buffering', () => {
      setHalted(false);
      setBuffering(true);
      stall(true);
    });
    const offFirstFrame = player.on('firstframe', () => {
      if (holdRef.current) {
        holdRef.current = false;
        player.pause();
      }
      firstFrameRef.current = true;
      if (document.visibilityState !== 'hidden') pictureRef.current = true;
      troubleRef.current.unchecked = troubleRef.current.waited = 0;
      audioDecidedRef.current = true;
      setFirstFrame(true);
      setBuffering(false);
      stall(false);
    });
    const offTime = player.on('timeupdate', () => {
      // A beat that is due, where the TV's own timer was late.
      session?.tick();
      const t = player.currentTime();
      // The scrub bar shows where a seek in flight goes until the engine
      // reports the playhead there, not the playhead from before it.
      seeks.reported(t);
      setCurrent(seeks.position(player.seekPending?.() ?? t));
      // The engine's own playhead while playing is the only thing the resume
      // position is taken from.
      if (firstFrameRef.current && !pausedRef.current) {
        guardRef.current?.played(t);
        stall(false);
      }
      // Duration can resolve after the first frame on fragmented streams.
      const d = player.duration();
      if (d > 0) setDuration(d);
    });
    const offEnded = player.on('ended', () => {
      // A stream that failed has not reached its end.
      if (failingRef.current) return;
      endedRef.current = true;
      stall(false);
      setPlaying(false);
      // Through the ref: this render's handleEnded has no item yet.
      void handleEndedRef.current();
    });
    // Where the play stands, and whether the viewer had paused it - also while
    // a start that is to pause has not shown its first picture.
    const stand = () => ({
      at: player.seekPending?.() ?? seeks.position(guardRef.current?.reached() ?? startedAtRef.current ?? 0),
      paused: holdRef.current || (firstFrameRef.current && pausedRef.current),
    });
    // The server refused the pass (401): a new one, and the play goes on from
    // where it stood — once; a new one refused as well is the sign-in.
    const renewPass = async () => {
      const now = performance.now();
      if (!mayRenewPass(renewedAtRef.current, now)) {
        fail(signInFailure());
        return;
      }
      setLoading(true);
      // Inside a session a new pass is a new session: the screen starts the
      // play again with it.
      if (session && passRef.current && session.pass()) {
        renewedAtRef.current = now;
        await session.reopen();
        if (!cancelled && session.parked()) waitForViewer();
        return;
      }
      let pass: string;
      try {
        pass = await playPass(PASS_SOURCE);
      } catch (e) {
        if (e instanceof SignInRefusedError) fail(signInFailure());
        // A title says a server that can't be reached, or a renewal not
        // accepted; an extra's own words do.
        else if ((e instanceof ServerUnreachableError || e instanceof RequestNotAcceptedError) && !extraId) {
          fail({ title: PLAYER_WORDS.unplayable, message: e.message, retry: true });
        } else fail(streamFailure(!!extraId, null));
        return;
      }
      if (cancelled) return;
      renewedAtRef.current = now;
      // Read now: the viewer may have paused or sought meanwhile.
      goOn({ ...stand(), pass });
    };
    // The engine gave up. It says no status (AVPlay says none), so the master
    // is asked: a refused pass is got anew, all else is the failure it was.
    const offError = player.on('error', () => {
      // A title that ended is not started again.
      if (failingRef.current || autoAdvancedRef.current) return;
      failingRef.current = true;
      // The session is not held just now: the play goes on once the viewer
      // does, with the picture it has until then.
      if (session?.parked()) {
        waitForViewer();
        return;
      }
      if (!appNetwork().connected()) {
        fail(streamFailure(!!extraId, null));
        return;
      }
      setLoading(true);
      void masterAnswer(masterRef.current).then((answer) => {
        if (cancelled || leftRef.current) return;
        if (answer.status === 401) void renewPass();
        else lookInto(answer);
      });
    });
    const waitForViewer = () => {
      setLoading(false);
      setBuffering(false);
    };
    // The same play again, from where it stands. A hidden app opens nothing:
    // the picture stays, and the viewer plays on.
    const startAgain = () => {
      goOn({ at: stand().at, paused: stand().paused });
      if (!wentOnRef.current && document.visibilityState === 'hidden') waitForViewer();
    };
    // Why the engine gave up, by what the master answers.
    function lookInto(answer: MasterAnswer): void {
      const inSession = !!session && !!passRef.current;
      // The session ended: the beat says whether the play goes on.
      if (inSession && answer.status === 410) {
        void session!.gone(answer.ended).then(() => {
          if (!cancelled && session!.parked()) waitForViewer();
        });
        return;
      }
      // The server could not check the session: nothing is over.
      const trouble = troubleRef.current;
      const pause =
        inSession && answer.status === 503 && answer.wait != null
          ? uncheckedPause(answer.wait, trouble.unchecked, trouble.waited)
          : null;
      if (pause != null) {
        trouble.unchecked++;
        trouble.waited += pause;
        window.setTimeout(() => {
          if (!cancelled && !leftRef.current) startAgain();
        }, pause);
        return;
      }
      // With the master there, a refusal the engine met on a segment may be
      // over already (AVPlay says no status): one start again.
      const now = performance.now();
      if (inSession && answer.status === 200 && mayRenewPass(trouble.restartedAt, now)) {
        trouble.restartedAt = now;
        startAgain();
        return;
      }
      fail(streamFailure(!!extraId, answer.status));
    }

    void (async () => {
      try {
        // The saved position comes from GET /items/{id}/progress — the item
        // payload carries none. null = it could not be read.
        const [loadedItem, info, token, saved, sidecars] = await Promise.all([
          api.getItem(itemId),
          plan.playInfo ? api.playInfo(itemId, caps, passRef.current ?? undefined).catch(() => null) : null,
          passRef.current ?? kept?.pass ?? playPass(PASS_SOURCE),
          plan.progress ? api.getResume(itemId).catch(() => null) : null,
          plan.subtitles ? api.subtitles(itemId).catch(() => null) : null,
        ]);
        if (cancelled) return;
        setItem(loadedItem);
        setPlayInfo(info);
        playInfoRef.current = info;
        if (kept?.audio === undefined && !tracksRef.current.audio) {
          audioWantRef.current = originalAudio(info?.audio_tracks);
        }
        streamTokenRef.current = token;

        // An extra plays from its own master; one the title does not list is
        // not there.
        const found = extraId ? findExtra(loadedItem.extras, extraId) : null;
        if (extraId && !found) {
          fail(extraFailure('not-found'));
          return;
        }
        setExtra(found);
        const savedSec = saved ? saved.positionSec : null;

        // The pick stored with the resume point goes over the settings where
        // the title starts at its saved place, or over (11.C56). Not where
        // Zap hands it on: that is the preview's second, no resume.
        if (saved && !picksReadRef.current) {
          picksReadRef.current = true;
          const at =
            resumeAt ??
            resumeStartSec({
              savedSec,
              durationSec: (info?.duration_ms || loadedItem.duration_ms || 0) / 1000,
            });
          if (!resumeFromQuery && (startover || at > 0)) {
            const mine = picksRef.current;
            restoreAudioRef.current = mine.audio ? null : (saved.picks.audio ?? null);
            restoreSubtitleRef.current = mine.subtitle ? null : (saved.picks.subtitle ?? null);
            picksRef.current = { ...saved.picks, ...mine };
          }
        }

        // Subtitles: the sidecars + the embedded text streams, labelled by
        // language. Off by default unless the audio is not in the preferred
        // subtitle language — then that language's track comes on. Where no
        // listed one is on, the foreign-language parts in the audio's
        // language are (@/lib/subtitles subtitleOn). The audio is the
        // preferred audio language where the title has it (the engine
        // switches to it), else the default track's; once the engine plays,
        // its own track says (followAudio). Should /subtitles
        // fail, the item's own rows still name the sidecars (their url is
        // the documented /api/v1/play/subs/{id}.vtt). An extra has none: the
        // item's rows are the title's.
        if (plan.subtitles) {
          const drawsPgs = 'setSubtitles' in player;
          const tracks = buildSubtitleTracks({
            itemId,
            sidecars: sidecars ?? loadedItem.subtitles ?? [],
            embedded: info?.subtitle_tracks ?? [],
            resolve: (path) => api.assetUrl(path, token) ?? path,
            pgs: drawsPgs,
          });
          subtitlesRef.current = tracks;
          subsKnownRef.current = true;
          setSubtitles(tracks);
          if (drawsPgs) (player as ChinoPlayer & SubtitleCapableEngine).setSubtitles(tracks);
          // The subtitle the viewer picked (Off as well) stays; the rules'
          // choice is made again, for the audio.
          audioLangRef.current = playingAudioLanguage(
            info?.audio_tracks,
            restoreAudioRef.current?.language ?? audioWantRef.current?.lang,
          );
          const stored = restoreSubtitleRef.current;
          const restored = stored ? findSubtitle(tracks, stored) : undefined;
          // Not among them, and a list is missing: a start that goes on looks
          // again.
          if (restored !== undefined || (sidecars && info)) restoreSubtitleRef.current = null;
          // A new list on this engine: the track is handed to it again.
          onScreenRef.current = null;
          showSubtitle(
            restored !== undefined
              ? { id: restored, picked: true }
              : kept?.subtitle.picked
                ? kept.subtitle
                : {
                  id: pickDefaultSubtitle(tracks, {
                    audioLang: audioLangRef.current,
                    preferredLang: tracksRef.current.subtitle,
                  }),
                  picked: false,
                },
          );
        }

        const resolvedQuality = kept?.quality || (info?.default_quality ?? '');
        setQuality(resolvedQuality);
        qualityRef.current = resolvedQuality;

        // Resolve the resume point (web/androidtv: auto-resume, no dialog):
        // ?startover=1 → the head; ?resume=<sec> (Zap hand-off) → exactly
        // there; else the saved position unless barely started or finished.
        // The finished test wants the real runtime: /play/info's, else the
        // catalogue's. An extra starts at the head, and its guard never
        // writes: it writes nothing.
        // A start that goes on with a play the network stopped is at the second
        // that play reached (0 and 1 as any other): not where a start over, a
        // hand-off or the saved position would put it.
        let startSec = resumeAt != null ? Math.floor(resumeAt) : 0;
        let writable = false;
        if (plan.progress) {
          const resume = {
            savedSec,
            durationSec: (info?.duration_ms || loadedItem.duration_ms || 0) / 1000,
            startover,
            handoffSec: resumeFromQuery,
          };
          if (resumeAt == null) startSec = resumeStartSec(resume);
          // A start that goes on with a play writes what that play might: it
          // has a second to go on at whether or not the saved one was read.
          writable = kept?.writable ?? (resumeAt != null || mayWriteProgress(resume));
          writableRef.current = writable;
          // A seek before the resume seek lands starts from where it goes.
          if (startSec > 0) seeks.seekTo(startSec, resume.durationSec);
        }
        // Arm the guard before the stream starts: the head of the stream,
        // reported before the resume seek lands, must never be saved. It also
        // says the second this play reaches, for a start that goes on with it.
        const guard = createProgressGuard({ writable });
        guard.expectSeek(startSec);
        guardRef.current = guard;
        startedAtRef.current = startSec;

        // An extra's master is its play_path with the stream token and this
        // TV's caps, as a title's master is asked for.
        const url = found
          ? extraMasterUrl(api.assetUrl(found.play_path, token) ?? found.play_path, caps)
          : api.masterUrl(itemId, {
              streamToken: token,
              quality: resolvedQuality || undefined,
              caps,
            });
        masterRef.current = url;
        if (plan.checkMaster) {
          // AVPlay does not say why a master did not open: it is asked for
          // once first, so one that is not there says so. No answer at all
          // leaves it to the engine.
          const answer = await masterAnswer(url);
          const status = answer.status;
          if (cancelled) return;
          if (status === 401) {
            await renewPass();
            return;
          }
          if (passRef.current && (status === 410 || status === 503)) {
            lookInto(answer);
            return;
          }
          if (status != null && status >= 400) {
            fail(extraFailure(trailerFailure(status)));
            return;
          }
        }
        setLoading(false);
        await player.load(url, { startSec: startSec > 0 ? startSec : undefined });
        // From the head, with sound: AVPlay plays once it is prepared, the
        // hls.js engine when told. So for a play that goes on with a new pass.
        const goesOn = kept?.paused === false;
        if ((plan.playOnLoad || goesOn) && !cancelled) player.play();
      } catch (e) {
        if (e instanceof SignInRefusedError) {
          fail(signInFailure());
          return;
        }
        fail(
          extraId
            ? extraFailure(isNotFoundError(e) ? 'not-found' : 'failed')
            : titleFailure(e instanceof Error ? e.message : 'Could not start playback.', !isFinalError(e)),
        );
      }
    })();

    // Segments + trickplay — best-effort, never gate playback. An extra has
    // neither.
    if (plan.segments) {
      void api
        .segments(itemId)
        .then((s) => {
          if (!cancelled) setSegments(s);
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
      // Final progress post before the engine goes away (matches androidtv's
      // onDispose + chino-web's pagehide flush).
      postProgressNow();
      offReady();
      offTracks();
      offPlaying();
      offPaused();
      offBuffering();
      offFirstFrame();
      offTime();
      offEnded();
      offError();
      player.destroy();
      playerRef.current = null;
    };
    // Mount-once: the player + listeners are reused across the play session.
    // itemId and extraId (so the plan) are stable for one mount (App keys the
    // screen by them, so a new one is a fresh mount with fresh refs).
    // The audio and subtitle settings are those the title started with
    // (tracksRef); showSubtitle and followAudio are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId, extraId]);

  /* ── The network: a play that loads or buffers with it lost is a play the
     network stopped (the engine's own error may be long in coming); when it is
     back while that is on the screen, the play starts again once, from where
     it got to. ── */
  const connected = useNetworkConnected();
  // The viewer paused the play: it waits for them, and does not stall.
  const [halted, setHalted] = useState(false);
  useEffect(() => {
    if (connected || failure || halted || !(loading || buffering)) return undefined;
    const id = window.setTimeout(() => {
      // A play whose screen was left is not a play that failed.
      if (leftRef.current) return;
      playerRef.current?.pause();
      setFailure(networkFailure());
      setLoading(false);
    }, NETWORK_STALL_MS);
    return () => window.clearTimeout(id);
  }, [connected, failure, halted, loading, buffering]);
  const networkStopped = !!failure?.network;
  useNetworkSaidHere(networkStopped);
  /** The play goes on: from where a jump the player has not made yet goes,
   *  else from the second it reached (else where it started), as the viewer
   *  had set it — after a refused pass, at `at`, with the new one. */
  function goOn(renewed?: { at: number; pass?: string; paused: boolean }): void {
    if (leftRef.current || goneRef.current || wentOnRef.current) return;
    // Held only by a start that happens: one that waits for the app to be
    // back leaves Try again working.
    const jumpedTo = playerRef.current?.seekPending?.();
    wentOnRef.current = onRetry(renewed ? renewed.at : jumpedTo ?? guardRef.current?.reached() ?? startedAtRef.current, {
      audio: keptAudio(),
      tracks: tracksRef.current,
      subtitle: subtitleRef.current,
      picks: keptPicks(),
      quality: qualityRef.current,
      pass: renewed?.pass,
      paused: renewed?.paused,
      writable: writableRef.current,
      dismissed: dismissedSegRef.current,
    });
  }
  /** Try again is the viewer's: a refused pass may be got anew once more, and
   *  a server that could not check is waited for again. */
  const tryAgain = (): void => {
    renewedAtRef.current = null;
    troubleRef.current.unchecked = troubleRef.current.waited = 0;
    goOn();
  };
  useEffect(() => {
    if (networkStopped && connected) goOn();
    // Once per failure: a new attempt is a new mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [networkStopped, connected]);

  /* ── Trickplay VTT — fetch once the stream token + play info land, and only
     for packaged items (others 404 → degrade to a plain scrub bar). An extra
     has none. ── */
  useEffect(() => {
    if (!plan.trickplay) return undefined;
    const token = streamTokenRef.current;
    if (!token || !itemId) return undefined;
    // Wait for play info; skip non-packaged modes entirely so we don't log a
    // 404 on every play of an on-demand transcode item.
    if (playInfo && playInfo.mode && playInfo.mode !== 'packaged') {
      setTrickplayCues([]);
      return undefined;
    }
    if (!playInfo) return undefined;
    const ctrl = aborter();
    const ask = () => fetch(api.trickplayVttUrl(itemId, token), { signal: ctrl.sent });
    (passRef.current ? askAgain(ask) : ask())
      .then(async (r) => {
        if (ctrl.signal.aborted) return '';
        if (r.status === 410 && passRef.current) void session?.gone(await endedOf(r));
        return r.ok ? r.text() : '';
      })
      .then((text) => {
        if (ctrl.signal.aborted) return;
        if (text) setTrickplayCues(parseTrickplayVTT(text));
        else setTrickplayCues([]);
      })
      .catch(() => setTrickplayCues([]));
    return () => ctrl.abort();
  }, [itemId, playInfo, plan, session]);

  /* ── What the person's other devices are told of this player, read off the
     engine as it is now. ── */
  // Where it stands: where a jump the engine has not made yet goes, else its
  // playhead, and before its first picture where it was started.
  const positionNow = (): number => {
    const p = playerRef.current;
    const jump = p?.seekPending?.();
    if (jump != null) return jump;
    return seeks.position(firstFrameRef.current ? (p?.currentTime() ?? 0) : (startedAtRef.current ?? 0));
  };
  // The names of the engine's audio tracks, by their ids.
  const trackNames = (): Map<string, string> => {
    const info = playInfoRef.current;
    const q = qualityRef.current;
    const rows =
      !q || q === (info?.default_quality ?? '') || !info?.mode || info.mode === 'packaged'
        ? info?.audio_tracks
        : namedRef.current?.quality === q
          ? namedRef.current.tracks
          : undefined;
    return audioNames(playerRef.current?.audioTracks() ?? [], rows, masterRef.current);
  };
  const partAt = (seconds: number) =>
    segments.find((s) => seconds * 1000 >= s.start_ms && seconds * 1000 < s.end_ms) ?? null;
  const report = (): PlayReport => {
    const second = Math.floor(seeks.position(playerRef.current?.currentTime() ?? 0));
    const height = playerRef.current?.videoHeight() ?? 0;
    const still =
      !!failureRef.current || endedRef.current || holdRef.current || (firstFrameRef.current && pausedRef.current);
    const base: PlayReport = {
      state: still ? 'paused' : 'playing',
      ...(second > 0 ? { positionSec: second } : {}),
      ...(height > 0 ? { height } : {}),
    };
    // A server from before refuses what says more.
    if (serverFeatures.devices() !== true) return base;
    const playingAudio = playerRef.current?.audioTracks().find((t) => t.selected);
    const listed = listedOn(subtitlesRef.current, subtitleRef.current.id);
    return fullReport(base, {
      loading: !firstFrameRef.current || stalledRef.current,
      known: startedAtRef.current != null,
      positionSec: positionNow(),
      durationSec: durationRef.current,
      // The player has no speed control.
      rate: 1,
      audio: playingAudio ? trackNames().get(playingAudio.id) : undefined,
      subtitle: plan.subtitles && !subsKnownRef.current ? undefined : listed === null ? null : subtitleName(listed),
      part: partOf(partAt(positionNow())?.kind),
    });
  };
  const reportRef = useRef(report);
  reportRef.current = report;

  /* ── What the session's beat says of this player, and what the screen asks
     of it. ── */
  useLayoutEffect(() => {
    const at = () => {
      const reached = guardRef.current?.reached() ?? startedAtRef.current;
      return reached == null ? null : seeks.position(reached);
    };
    const held = () => holdRef.current || (firstFrameRef.current && pausedRef.current);
    handleRef.current = {
      stand: () => ({
        at: at(),
        choices: {
          audio: keptAudio(),
          tracks: tracksRef.current,
          subtitle: subtitleRef.current,
          picks: keptPicks(),
          quality: qualityRef.current,
          // A play that stopped on a failure is not one the viewer paused.
          paused: !failureRef.current && held(),
          writable: writableRef.current,
          dismissed: dismissedSegRef.current,
        },
      }),
      hide: () => {
        // Not yet at its first picture: it pauses there.
        if (!firstFrameRef.current) holdRef.current = true;
        playerRef.current?.pause();
        postProgressNow();
      },
      started: () => firstFrameRef.current,
    };
    if (session) session.report = () => reportRef.current();
    return () => {
      handleRef.current = null;
    };
  }, [session, handleRef, seeks, postProgressNow]);

  /* ── Progress: post every ~10s while playing (a title's only). ── */
  useEffect(() => {
    if (!playing || !plan.progress) return undefined;
    const id = window.setInterval(postProgressNow, PROGRESS_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [playing, plan, postProgressNow]);

  /* ── Auto-hide the chrome ~3.5s after the last input while playing; stay up
     while paused or while a menu is open. Any input bumps interactionTick,
     which restarts this timer. ── */
  useEffect(() => {
    setChromeVisible(true);
    if (!playing || openMenu) return undefined;
    const id = window.setTimeout(() => setChromeVisible(false), CHROME_HIDE_MS);
    return () => window.clearTimeout(id);
  }, [interactionTick, playing, openMenu]);

  /* ── Active segment under the playhead + the skip/auto-skip state. ── */
  const activeSegment = useMemo(() => {
    if (segments.length === 0) return null;
    const ms = current * 1000;
    return segments.find((s) => ms >= s.start_ms && ms < s.end_ms) ?? null;
  }, [segments, current]);

  const segKey = (s: Segment): string => `${s.kind}:${s.start_ms}`;

  // A beat soon, for the person's other devices: something they are shown
  // changed.
  const saySoon = useCallback(() => {
    if (serverFeatures.devices() === true) session?.changed();
  }, [session]);

  // To a second of the title, from a skip or another device.
  const jumpTo = useCallback((seconds: number) => {
    const p = playerRef.current;
    if (!p) return;
    const target = seeks.seekTo(seconds, durationRef.current);
    guardRef.current?.expectSeek(target);
    p.seek(target);
    setCurrent(target);
    saySoon();
  }, [seeks, saySoon]);

  // Seek past a segment (+0.25s so we land clear of the final segment frame —
  // web parity).
  const skipSegment = useCallback((seg: Segment) => jumpTo(seg.end_ms / 1000 + 0.25), [jumpTo]);
  // As the Skip button does it: the countdown before it goes too.
  const skipNow = (seg: Segment): void => {
    dismissedSegRef.current.add(segKey(seg));
    setSkipCountdown(null);
    skipSegment(seg);
  };
  // The part whose auto-skip counts down, if one does.
  const countingRef = useRef<Segment | null>(null);
  countingRef.current = skipCountdown != null ? activeSegment : null;
  // Ends that countdown: the viewer goes on watching. For a key of the
  // remote, and for what another device asked and got.
  const endCountdown = useCallback((seg: Segment | null): void => {
    if (!seg) return;
    dismissedSegRef.current.add(segKey(seg));
    setSkipCountdown(null);
  }, []);

  /* ── Auto-skip countdown. Arms when the playhead enters an intro or recap
     with auto-skip intros on, or the credits of an episode with a next one to
     go on to (auto-play next: the TV has no up next card, so the countdown
     takes the credits' place; else they play, 16.C4), and that the user
     hasn't cancelled this session. Ticks down skipCountdownSec, then seeks
     past the segment. Any DPAD press cancels via dismissedSegRef (see the key
     handler). ── */
  const nextFollows = !!plan.nextEpisode && item?.type === 'episode' && settings.autoPlayNext;
  useEffect(() => {
    const seg = activeSegment;
    if (!seg) {
      setSkipCountdown(null);
      return undefined;
    }
    const kind = seg.kind.toLowerCase();
    const wantAuto =
      (kind === 'intro' && settings.autoSkipIntro) ||
      (kind === 'recap' && settings.autoSkipIntro) ||
      (kind === 'credits' && nextFollows);
    if (!wantAuto || dismissedSegRef.current.has(segKey(seg))) {
      setSkipCountdown(null);
      return undefined;
    }
    setSkipCountdown(Math.max(1, settings.skipCountdownSec));
    const id = window.setInterval(() => {
      // Paused, it stands at the second it is at.
      if (stoodRef.current) return;
      setSkipCountdown((n) => {
        if (n == null) return n;
        if (n <= 1) {
          window.clearInterval(id);
          // Claim the segment so re-entry (seek-back) doesn't re-arm it.
          dismissedSegRef.current.add(segKey(seg));
          skipSegment(seg);
          return null;
        }
        return n - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
    // Re-arm only when the segment instance changes — not on every tick (the
    // skipCountdown setState would otherwise cancel-and-restart the interval).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeSegment ? segKey(activeSegment) : null,
    settings.autoSkipIntro,
    nextFollows,
    settings.skipCountdownSec,
  ]);

  /* ── Mark watched on credits entry OR at >=95% of the runtime, once per
     mount (web parity). A title's only: an extra is never marked. ── */
  useEffect(() => {
    if (!plan.watched || markedWatchedRef.current || !itemId) return;
    const inCredits = activeSegment?.kind.toLowerCase() === 'credits';
    const near95 =
      effectiveDuration > 0 && current / effectiveDuration >= WATCHED_THRESHOLD;
    if (!inCredits && !near95) return;
    markedWatchedRef.current = true;
    void api.setWatched(itemId).catch(() => undefined);
  }, [activeSegment, current, effectiveDuration, itemId, plan]);

  /* ── End-of-media: auto-play the next episode (series + setting on), else
     pop back — an extra back to its title. Guarded so it fires once. ── */
  const handleEnded = useCallback(async () => {
    if (autoAdvancedRef.current) return;
    autoAdvancedRef.current = true;
    postProgressNow();
    const parentId = item?.parent_id;
    if (plan.nextEpisode && settings.autoPlayNext && item?.type === 'episode' && parentId) {
      const nextId = await fetchNextEpisodeId(parentId, itemId);
      // BACK while the next one was asked for: the viewer has left, and the
      // next episode would take the place of the screen they went back to. So
      // for a stream stopped meanwhile: it stays stopped.
      if (leftRef.current || goneRef.current) return;
      if (nextId) {
        // The same session plays the next one.
        session?.handOver();
        playNextEpisode(nextId);
        return;
      }
    }
    leave();
  }, [item, itemId, plan, session, settings.autoPlayNext, postProgressNow, leave]);

  // The 'ended' listener registers once, at mount, before the item has
  // loaded: it calls the latest handleEnded through this ref. The first
  // render's finds no item, so no episode — it never asked for the next one
  // and always went back.
  const handleEndedRef = useRef(handleEnded);
  useEffect(() => {
    handleEndedRef.current = handleEnded;
  }, [handleEnded]);

  /* ── Quality switch: re-load the master with the new ?q= at the position
     played (chino-web rebuilds hls.js on the new URL; we do the engine-level
     equivalent via load(..., { startSec })). On a packaged title a rung's
     name serves that rung alone and "auto" the ladder, which the engine
     adapts over by itself; on the fly the name is the transcode rung. A
     title's only: an extra has no play info, so no Quality menu. ── */
  const changeQuality = useCallback((id: string) => {
    const p = playerRef.current;
    if (!p || id === qualityRef.current) return;
    setQuality(id);
    qualityRef.current = id;
    // Where the viewer is, or a seek in flight goes: it lands in the new
    // source too.
    const pos = Math.floor(seeks.position(p.currentTime()));
    const url = api.masterUrl(itemId, {
      streamToken: streamTokenRef.current,
      quality: id || undefined,
      caps: capsRef.current,
    });
    masterRef.current = url;
    setBuffering(true);
    // The reload restarts at the head and seeks back to `pos`; until it gets
    // there the last played position stands, and a seek starts from `pos`.
    guardRef.current?.expectSeek(pos);
    seeks.seekTo(pos, durationRef.current);
    void p.load(url, { startSec: pos > 0 ? pos : undefined });
  }, [itemId, seeks]);

  // Play on a player whose session has ended: it opens one first, and the
  // play starts again with its pass.
  const wake = useCallback((): boolean => {
    if (!session?.parked()) return false;
    onWake();
    return true;
  }, [session, onWake]);

  const togglePlay = useCallback(() => {
    if (!wake()) playerRef.current?.togglePlay();
    noteInteraction();
  }, [noteInteraction, wake]);

  const seekBy = useCallback((delta: number) => {
    const p = playerRef.current;
    if (!p) return;
    // From where a seek still in flight goes, else from the playhead; between
    // the head and the end (@/lib/seek).
    const target = seeks.seekBy(delta, p.seekPending?.() ?? p.currentTime(), durationRef.current);
    // `current` moves at once so the scrub bar follows the remote; the resume
    // position waits until playback reports it got there.
    guardRef.current?.expectSeek(target);
    p.seek(target);
    setCurrent(target);
    saySoon();
  }, [seeks, saySoon]);

  /* ── What the remote's keys, the buttons, the menus and another device's
     asks all do the same way. ── */
  const play = (): void => {
    if (!wake()) playerRef.current?.play();
  };
  const pause = (): void => {
    playerRef.current?.pause();
  };
  // Ends the play: the position saved, back to the screen before.
  const stopPlaying = (): void => {
    pause();
    postProgressNow();
    leave();
  };
  // The episode after this one, in the same play session.
  const openNext = (nextId: string): void => {
    postProgressNow();
    session?.handOver();
    playNextEpisode(nextId);
  };
  const pickAudio = (id: string): void => {
    const p = playerRef.current;
    const place = audioTracks.findIndex((t) => t.id === id);
    const picked = audioTracks[place];
    if (!p || !picked) return;
    // The pick, not the setting, from now on: found again in the source a
    // quality switch loads (its language, then its name, label or place:
    // "English 5.1" or "English").
    audioWantRef.current = { lang: picked.lang, name: picked.name, label: picked.label, place };
    p.setAudioTrack(id);
    setAudioTracks(withPlayInfo(p.audioTracks(), playInfo?.audio_tracks));
    // Another language: the subtitle the rules put on goes with it.
    followAudio(picked);
    restoreAudioRef.current = null;
    picksRef.current = { ...picksRef.current, audio: audioPickOf(audioTracks, id, playInfo?.audio_tracks) };
    postProgressNow();
  };
  // The viewer's: it stays for the session, Off as well, whatever audio plays.
  const pickSubtitle = (id: string | null): void => {
    showSubtitle({ id, picked: true });
    restoreSubtitleRef.current = null;
    picksRef.current = { ...picksRef.current, subtitle: subtitlePickOf(subtitlesRef.current, id) };
    postProgressNow();
  };

  /* ── What another of the person's devices asks (@/lib/deviceAsks): done as
     the keys above do it. ── */
  const asked: AskedControls = {
    stuck: () => {
      if (leftRef.current || goneRef.current || autoAdvancedRef.current) return 'not_now';
      if (failureRef.current) return failureRef.current.gone ? 'title_not_found' : 'not_now';
      return firstFrameRef.current ? null : 'not_now';
    },
    state: () => {
      if (playerRef.current?.paused() || endedRef.current || holdRef.current) return 'paused';
      return stalledRef.current ? 'loading' : 'playing';
    },
    ended: () => endedRef.current,
    position: positionNow,
    duration: () => durationRef.current,
    play,
    pause,
    seek: jumpTo,
    step: seekBy,
    part: () => partOf(partAt(positionNow())?.kind),
    skip: () => {
      const seg = partAt(positionNow());
      if (seg) skipNow(seg);
    },
    next: async (sender) => {
      const parentId = item?.parent_id;
      if (!plan.nextEpisode || item?.type !== 'episode' || !parentId) return null;
      const nextId = await answerWithin(NEXT_LOOKUP_MS, () => fetchNextEpisodeId(parentId, itemId));
      if (!nextId || leftRef.current || goneRef.current) return null;
      return () => {
        holdAskedFrom(sender, nextId, authStore.getActiveAccount()?.sub ?? null);
        openNext(nextId);
      };
    },
    tracksKnown: (kind) =>
      kind === 'audio' ? (playerRef.current?.audioTracks().length ?? 0) > 0 : !plan.subtitles || subsKnownRef.current,
    audio: (name) => {
      const found = Array.from(trackNames()).find(([, n]) => n === name);
      if (!found || !audioTracks.some((t) => t.id === found[0])) return false;
      pickAudio(found[0]);
      return true;
    },
    subtitles: (name) => {
      if (name === null) {
        if (plan.subtitles) pickSubtitle(null);
        return true;
      }
      const found = listedTracks(subtitlesRef.current).find((t) => subtitleName(t.id) === name);
      if (found) pickSubtitle(found.id);
      return !!found;
    },
    leave: stopPlaying,
  };
  const askedRef = useRef(asked);
  askedRef.current = asked;
  const openMenuRef = useRef(openMenu);
  openMenuRef.current = openMenu;
  useEffect(
    () =>
      takeAsks({
        obey: async (ask, holds) => {
          const counting = countingRef.current;
          const obeyed = await obeyAsk(ask, askedRef.current, holds);
          // As after a key: a refused ask changes nothing.
          if (obeyed?.answer.done) endCountdown(counting);
          if (obeyed?.answer.done && !obeyed.after) {
            // Shown as after a key of the TV's own, with who asked; paused,
            // the remote goes on from Play.
            setAskedBy(ask.from ?? '');
            noteInteraction();
            if (playerRef.current?.paused() && !openMenuRef.current) focusKey(PLAY_BUTTON_KEY);
          }
          return obeyed;
        },
      }),
    [noteInteraction, endCountdown],
  );
  // Who asked for this episode, where another device did (next).
  useEffect(() => {
    if (extraId) return;
    const from = takeAskedFrom(itemId, authStore.getActiveAccount()?.sub ?? null);
    if (from !== null) setAskedBy(from);
  }, [itemId, extraId]);
  // A key of the TV's own remote, a click or a touch: from then on it is the
  // person in front of the TV who steers. The controls stay.
  useEffect(() => {
    const own = () => setAskedBy(null);
    const events = ['keydown', 'mousedown', 'touchstart'];
    events.forEach((e) => window.addEventListener(e, own, true));
    return () => events.forEach((e) => window.removeEventListener(e, own, true));
  }, []);
  // The line shows as long as the controls do.
  useEffect(() => {
    if (!chromeVisible) setAskedBy(null);
  }, [chromeVisible]);
  // A beat at every change of what the others are shown.
  const audioOn = audioTracks.find((t) => t.selected)?.id;
  const partOn = partOf(activeSegment?.kind);
  useEffect(() => {
    saySoon();
  }, [saySoon, playing, halted, stalled, firstFrame, duration, listedSubId, audioOn, partOn]);
  // The tracks' names for a quality other than the default, on the fly: the
  // folders are those of the master asked with it.
  useEffect(() => {
    const info = playInfo;
    if (serverFeatures.devices() !== true || !info?.mode || info.mode === 'packaged') return undefined;
    if (!quality || quality === (info.default_quality ?? '')) return undefined;
    let over = false;
    void api
      .playInfo(itemId, capsRef.current, passRef.current ?? undefined, quality)
      .then((named) => {
        if (over) return;
        namedRef.current = { quality, tracks: named.audio_tracks };
        saySoon();
      })
      .catch(() => undefined);
    return () => {
      over = true;
    };
  }, [quality, playInfo, itemId, saySoon]);

  /* ── Remote keys. Registered via useRemoteKey so they fire before the focus
     engine's arrow navigation; preventDefault() stops the engine also acting on
     the key (e.g. so LEFT/RIGHT seek instead of moving focus when the chrome is
     hidden). Any registered key cancels a pending auto-skip and re-shows the
     chrome — matching both references' "any input wakes the controls". ── */
  useRemoteKey(
    [
      TVKey.ENTER,
      TVKey.MEDIA_PLAY_PAUSE,
      TVKey.MEDIA_PLAY,
      TVKey.MEDIA_PAUSE,
      TVKey.LEFT,
      TVKey.RIGHT,
      TVKey.UP,
      TVKey.DOWN,
      TVKey.MEDIA_FAST_FORWARD,
      TVKey.MEDIA_REWIND,
    ],
    (e) => {
      // Over the error screen the keys are its buttons', not the transport's.
      if (failure) return;
      const code = e.keyCode || e.which;

      // Any remote press wakes the chrome (web + androidtv parity).
      noteInteraction();
      // Any DPAD press cancels a running auto-skip for the active segment (the
      // user opted to keep watching). Mirrors androidtv's BACK-cancels-skip /
      // chino-web's "Watch intro" dismiss, generalised to any nav key.
      endCountdown(countingRef.current);

      // While a menu is open, let the focus engine drive UP/DOWN/LEFT/RIGHT
      // within it and ENTER to select — don't hijack those here. Media keys
      // still act globally.
      const mediaKey =
        code === TVKey.MEDIA_FAST_FORWARD ||
        code === TVKey.MEDIA_REWIND ||
        code === TVKey.MEDIA_PLAY_PAUSE ||
        code === TVKey.MEDIA_PLAY ||
        code === TVKey.MEDIA_PAUSE;
      if (openMenu && !mediaKey) return;

      switch (code) {
        case TVKey.MEDIA_FAST_FORWARD:
          seekBy(FF_STEP_SEC);
          e.preventDefault();
          break;
        case TVKey.MEDIA_REWIND:
          seekBy(-FF_STEP_SEC);
          e.preventDefault();
          break;
        case TVKey.MEDIA_PLAY:
          play();
          e.preventDefault();
          break;
        case TVKey.MEDIA_PAUSE:
          pause();
          e.preventDefault();
          break;
        case TVKey.MEDIA_PLAY_PAUSE:
          togglePlay();
          e.preventDefault();
          break;
        case TVKey.UP:
        case TVKey.DOWN:
          // Just reveal the chrome; let the focus engine handle focus moves
          // among the now-visible buttons on subsequent presses.
          if (!chromeVisible) e.preventDefault();
          break;
        case TVKey.ENTER:
          // ENTER toggles play ONLY when the chrome is hidden (web "click on
          // video"). With the chrome up, let the focused control consume it.
          if (!chromeVisible) {
            togglePlay();
            e.preventDefault();
          }
          break;
        case TVKey.LEFT:
          // Seek back when the chrome is hidden; otherwise the focus engine
          // navigates between control buttons.
          if (!chromeVisible) {
            seekBy(-SEEK_STEP_SEC);
            e.preventDefault();
          }
          break;
        case TVKey.RIGHT:
          if (!chromeVisible) {
            seekBy(SEEK_STEP_SEC);
            e.preventDefault();
          }
          break;
        default:
          break;
      }
    },
  );

  // BACK: close an open menu first; else stop, post final progress, and pop the
  // route. Consume so the focus engine / history pop don't also fire.
  useRemoteKey(TVKey.BACK, (e) => {
    e.preventDefault();
    if (openMenu) {
      closeMenu(openMenu);
      noteInteraction();
      return;
    }
    stopPlaying();
  });

  // STOP: ends the play at once, from playing, paused or waiting for data,
  // and goes back to the screen before, as BACK does: the position is saved,
  // and nothing waits for the stream. A menu does not hold it back. Over the
  // error screen there is no play to end.
  useRemoteKey(TVKey.MEDIA_STOP, (e) => {
    if (failure) return;
    e.preventDefault();
    stopPlaying();
  });

  /* ──────────────────────────────  render  ─────────────────────────────── */

  if (failure) {
    return (
      <ErrorScreen
        {...failure}
        // An extra's: the title's trailer online, where it has one.
        online={extraId ? pickTrailer(item?.trailers) : null}
        onBack={leave}
        onRetry={failure.retry ? (failure.network ? () => goOn() : tryAgain) : undefined}
      />
    );
  }

  const showSpinner = loading || (!firstFrame && buffering);
  // An extra is not an episode, whatever its title is.
  const episodeBadge =
    !extraId && item?.season_number != null && item?.episode_number != null
      ? `S${String(item.season_number).padStart(2, '0')}E${String(item.episode_number).padStart(2, '0')}`
      : null;
  // A title's name; an extra's after its title's ("Big Buck Bunny · Trailer").
  const heading = extra
    ? extraHeading(item?.title, extra.title)
    : extraId
      ? 'Loading…'
      : item?.title ?? 'Loading…';
  // A packaged title's Auto and rungs, or the on-the-fly ladder (@/lib/
  // qualities); empty when there is nothing to choose.
  const qualities = qualityMenu(playInfo);
  const currentQuality = chosenQuality(qualities, quality);
  // The text track on screen, if one is: PGS is the engine's to draw.
  const activeSub = subtitles.find((s) => s.id === activeSubId) ?? null;
  const activeTextUrl =
    activeSub && subtitleKind(activeSub.format) === 'text' ? activeSub.url : null;

  return (
    <div className="relative h-screen w-full overflow-hidden bg-black text-text">
      {/* The engine renders here (a <video> for hls, a native <object> for
          AVPlay). Fills the screen behind every overlay. */}
      <div ref={stageRef} className="absolute inset-0 h-full w-full bg-black" />

      {/* Text subtitles, drawn here on both engines (AVPlay draws none);
          raised above the control bar while it is up. */}
      <SubtitleOverlay
        url={activeTextUrl}
        time={current}
        lifted={chromeVisible}
        onEnded={(r) => {
          if (passRef.current) void endedOf(r).then((ended) => session?.gone(ended));
        }}
      />

      {/* Loading / buffering overlay — Spinner per the contract. */}
      {showSpinner ? (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-black/40">
          <Spinner
            label={loading ? (extraId ? 'Preparing the trailer…' : 'Preparing your title…') : 'Buffering…'}
            fullscreen={false}
          />
        </div>
      ) : null}

      {/* Auto-skip countdown card — replaces the plain skip button while the
          countdown runs (web replaces the button with the countdown the same
          way). Any DPAD press cancels it (see the key handler). */}
      {activeSegment && skipCountdown != null ? (
        <div className="absolute bottom-40 right-14 z-30 flex items-center space-x-3 rounded-xl bg-surface/95 px-5 py-4 text-lg shadow-2xl ring-1 ring-border-2">
          <SkipForward className="h-5 w-5 text-accent" aria-hidden />
          <span className="text-white">
            Skipping {kindLabel(activeSegment.kind).toLowerCase()} in {skipCountdown}…
          </span>
          <span className="text-sm text-muted">Press any key to cancel</span>
        </div>
      ) : null}

      {/* Manual skip button — shown whenever the playhead sits in an
          intro/recap/credits segment and no auto-skip countdown is on screen.
          Focusable so the D-pad can reach it. */}
      {activeSegment && skipCountdown == null ? (
        <SkipButton
          segment={activeSegment}
          onSkip={() => {
            skipNow(activeSegment);
            noteInteraction();
          }}
        />
      ) : null}

      {/* Who asked for what is on the screen, from another of the person's
          devices (figure 14.20): at the top right, as long as the controls
          show. */}
      {askedBy !== null && chromeVisible ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex justify-end bg-gradient-to-b from-black/70 to-transparent px-14 pb-16 pt-12">
          <div className="flex min-w-0 items-center text-2xl text-white">
            <Smartphone className="mr-3.5 h-7 w-7 shrink-0" aria-hidden />
            <span className="max-w-[720px] truncate">{fromDevice(askedBy)}</span>
          </div>
        </div>
      ) : null}

      {/* Control overlay — bottom chrome (title, scrub bar, transport + menu
          buttons). Hidden by default while playing; any remote key re-shows it.
          pointer-events toggle so a hidden overlay can't trap clicks. */}
      <div
        className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black via-black/80 to-transparent px-14 pb-12 pt-28 transition-opacity duration-300"
        style={{ opacity: chromeVisible ? 1 : 0, pointerEvents: chromeVisible ? 'auto' : 'none' }}
      >
        {/* Title + episode badge. */}
        <div className="mb-5 flex items-center space-x-4">
          {episodeBadge ? (
            <span className="rounded bg-white/10 px-2 py-1 text-base font-medium tracking-wide text-accent">
              {episodeBadge}
            </span>
          ) : null}
          <h1 className="truncate text-4xl font-bold text-white">{heading}</h1>
        </div>

        {/* Scrub / progress bar with trickplay preview. */}
        <ScrubBar
          current={current}
          duration={effectiveDuration}
          segments={segments}
          trickplayCues={trickplayCues}
          trickplayBase={
            streamTokenRef.current
              ? `${apiBase()}/v1/items/${encodeURIComponent(itemId)}/play/trickplay`
              : ''
          }
          streamToken={streamTokenRef.current}
        />

        {/* Transport + menu button row. */}
        <div className="mt-5 flex items-center space-x-3">
          <ControlButton label="Back" onEnter={stopPlaying}>
            <ArrowLeft className="h-6 w-6" />
          </ControlButton>

          <ControlButton label="Rewind 10 seconds" onEnter={() => seekBy(-SEEK_STEP_SEC)}>
            <Rewind className="h-6 w-6" />
          </ControlButton>

          <ControlButton
            label={playing ? 'Pause' : 'Play'}
            autoFocus
            focusKey={PLAY_BUTTON_KEY}
            onEnter={togglePlay}
          >
            {playing ? (
              <Pause className="h-7 w-7 fill-current" />
            ) : (
              <Play className="h-7 w-7 fill-current" />
            )}
          </ControlButton>

          <ControlButton label="Forward 10 seconds" onEnter={() => seekBy(SEEK_STEP_SEC)}>
            <FastForward className="h-6 w-6" />
          </ControlButton>

          {/* Episode prev/next (series only) — best-effort resolve via the
              series next-episode endpoint; prev has no dedicated endpoint so
              we offer next only, matching what the shared API exposes. Never
              for an extra. */}
          {plan.nextEpisode && item?.type === 'episode' && item.parent_id ? (
            <ControlButton
              label="Next episode"
              onEnter={() => {
                const parentId = item.parent_id;
                if (!parentId) return;
                void fetchNextEpisodeId(parentId, itemId).then((nextId) => {
                  // Not after BACK, as at the end (handleEnded).
                  if (nextId && !leftRef.current && !goneRef.current) openNext(nextId);
                });
              }}
            >
              <ChevronRight className="h-6 w-6" />
            </ControlButton>
          ) : null}

          <div className="flex-1" />

          {/* Audio menu — only when there's a choice. */}
          {audioTracks.length > 1 ? (
            <ControlButton
              label="Audio track"
              active={openMenu === 'audio'}
              focusKey={MENU_BUTTON_KEY.audio}
              onEnter={() => setOpenMenu((m) => (m === 'audio' ? null : 'audio'))}
            >
              <AudioLines className="h-6 w-6" />
            </ControlButton>
          ) : null}

          {/* Subtitles menu — shown where it has a subtitle to list, or the
              title a second audio track: then it holds "Off" alone. An extra
              has none. */}
          {plan.subtitles && (listedTracks(subtitles).length > 0 || audioTracks.length > 1) ? (
            <ControlButton
              label="Subtitles"
              active={openMenu === 'subtitles' || listedSubId != null}
              focusKey={MENU_BUTTON_KEY.subtitles}
              onEnter={() => setOpenMenu((m) => (m === 'subtitles' ? null : 'subtitles'))}
            >
              <Captions className="h-6 w-6" />
            </ControlButton>
          ) : null}

          {/* Quality menu — only when there are two or more to choose from. */}
          {qualities.length > 1 ? (
            <ControlButton
              label="Quality"
              active={openMenu === 'quality'}
              focusKey={MENU_BUTTON_KEY.quality}
              onEnter={() => setOpenMenu((m) => (m === 'quality' ? null : 'quality'))}
            >
              <Gauge className="h-6 w-6" />
            </ControlButton>
          ) : null}
        </div>
      </div>

      {/* D-pad menus — float above the control bar; the first row auto-focuses,
          ENTER selects, BACK closes (handled in the BACK key handler), and a
          closing menu hands focus back to its button (closeMenu). At most one
          is open at a time. */}
      {openMenu === 'audio' ? (
        <DpadMenu
          title="Audio"
          rows={audioTracks.map((t) => ({ id: t.id, label: t.label, selected: !!t.selected }))}
          onPick={(id) => {
            pickAudio(id);
            closeMenu('audio');
            noteInteraction();
          }}
        />
      ) : null}

      {openMenu === 'subtitles' ? (
        <DpadMenu
          title="Subtitles"
          rows={[
            { id: '__off__', label: 'Off', selected: listedSubId == null },
            ...listedTracks(subtitles).map((t) => ({
              id: t.id,
              label: t.label,
              selected: t.id === listedSubId,
            })),
          ]}
          onPick={(id) => {
            pickSubtitle(id === '__off__' ? null : id);
            closeMenu('subtitles');
            noteInteraction();
          }}
        />
      ) : null}

      {openMenu === 'quality' ? (
        <DpadMenu
          title="Quality"
          rows={qualities.map((q) => ({
            id: q.id,
            label: q.label,
            selected: q.id === currentQuality?.id,
          }))}
          onPick={(id) => {
            // The entry already playing reloads nothing (a packaged title
            // asked with "high" is on Auto).
            if (id !== currentQuality?.id) changeQuality(id);
            closeMenu('quality');
            noteInteraction();
          }}
        />
      ) : null}
    </div>
  );
}

/* ─────────────────────────────  sub-views  ─────────────────────────────── */

/** A focusable transport / menu button in the control bar. Inverts on focus;
 *  tinted accent when its menu is the open one (or captions are on). */
function ControlButton({
  label,
  onEnter,
  active,
  autoFocus,
  focusKey,
  children,
}: {
  label: string;
  onEnter: () => void;
  active?: boolean;
  autoFocus?: boolean;
  /** For focusKey(): focus comes back here when a menu closes. */
  focusKey?: string;
  children: JSX.Element;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus, focusKey });
  return (
    <div
      ref={ref}
      data-focused={focused}
      title={label}
      aria-label={label}
      className={[
        'flex h-14 w-14 cursor-default select-none items-center justify-center rounded-full',
        focused
          ? 'bg-white text-black'
          : active
            ? 'bg-accent/25 text-accent'
            : 'bg-white/10 text-white',
      ].join(' ')}
    >
      {children}
    </div>
  );
}

/**
 * Scrub / progress bar. Renders the buffered/played fill, the segment stripes
 * (intro/credits/recap tick bands), the time labels, and — when trickplay cues
 * are present — a sprite-cropped thumbnail above the playhead. There's no mouse
 * on a TV, so the preview tracks the live playhead (the user scrubs with the
 * remote's seek keys, which move `current`); on a 404 the cue list is empty and
 * no preview renders, degrading to a plain bar.
 */
function ScrubBar({
  current,
  duration,
  segments,
  trickplayCues,
  trickplayBase,
  streamToken,
}: {
  current: number;
  duration: number;
  segments: Segment[];
  trickplayCues: TrickplayCue[];
  trickplayBase: string;
  streamToken: string;
}): JSX.Element {
  const pct = duration > 0 ? Math.min(100, (current / duration) * 100) : 0;
  const cue = trickplayCues.length > 0 ? findTrickplayCue(trickplayCues, current) : null;

  // Sprite URL with the stream token appended (the trickplay route is in the
  // stream-token group). The cue's sprite filename hangs off the trickplay base.
  const spriteUrl =
    cue && streamToken
      ? `${trickplayBase}/${cue.sprite}?stream=${encodeURIComponent(streamToken)}`
      : '';

  return (
    <div className="flex flex-col space-y-2">
      {/* Trickplay preview — sprite-cropped tile pinned above the playhead. */}
      {cue && spriteUrl ? (
        <div
          className="relative mb-1 h-[var(--tph)] w-[var(--tpw)] -translate-x-1/2 overflow-hidden rounded-md ring-1 ring-border-2"
          style={
            {
              left: `${pct}%`,
              '--tpw': `${cue.w}px`,
              '--tph': `${cue.h}px`,
              backgroundImage: `url("${spriteUrl}")`,
              backgroundPosition: `-${cue.x}px -${cue.y}px`,
              backgroundRepeat: 'no-repeat',
            } as React.CSSProperties
          }
        />
      ) : null}

      {/* The bar itself. */}
      <div className="relative h-2 w-full rounded-full bg-white/20">
        {/* Segment stripes — coloured bands at intro/credits/recap ranges. */}
        {duration > 0
          ? segments.map((s) => {
              const left = Math.max(0, Math.min(100, (s.start_ms / 1000 / duration) * 100));
              const width = Math.max(
                0,
                Math.min(100 - left, ((s.end_ms - s.start_ms) / 1000 / duration) * 100),
              );
              const k = s.kind.toLowerCase();
              const color =
                k === 'credits' ? 'bg-signal-amber/70' : k === 'recap' ? 'bg-accent/50' : 'bg-accent/70';
              return (
                <div
                  key={`${s.kind}:${s.start_ms}`}
                  className={`absolute top-0 h-full ${color}`}
                  style={{ left: `${left}%`, width: `${width}%` }}
                />
              );
            })
          : null}
        {/* Played fill. */}
        <div className="absolute left-0 top-0 h-full rounded-full bg-accent" style={{ width: `${pct}%` }} />
        {/* Playhead knob. */}
        <div
          className="absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
          style={{ left: `${pct}%` }}
        />
      </div>

      {/* Time labels. */}
      <div className="flex items-center justify-between text-base text-muted">
        <span>{formatTime(current)}</span>
        <span>{formatTime(duration)}</span>
      </div>
    </div>
  );
}

/** A focusable Skip-Intro / Skip-Credits / Skip-Recap button, bottom-right. */
function SkipButton({
  segment,
  onSkip,
}: {
  segment: Segment;
  onSkip: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onSkip });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={[
        'absolute bottom-40 right-14 z-30 inline-flex cursor-default select-none items-center rounded-full px-6 py-3 text-lg font-semibold',
        focused ? 'bg-white text-black' : 'bg-white/15 text-white',
      ].join(' ')}
    >
      <SkipForward className="mr-2 h-5 w-5" />
      Skip {kindLabel(segment.kind)}
    </div>
  );
}

/** A floating D-pad menu (Audio / Subtitles / Quality). Rows are focusable; the
 *  selected row carries a check + accent text. The first row auto-focuses so
 *  the D-pad lands somewhere sensible; ENTER picks; BACK closes, and focus goes
 *  back to the menu's button (both at call site). Mirrors chino-androidtv's
 *  MenuPopover / chino-web's menu cards. */
function DpadMenu({
  title,
  rows,
  onPick,
}: {
  title: string;
  rows: { id: string; label: string; selected: boolean }[];
  onPick: (id: string) => void;
}): JSX.Element {
  return (
    <div className="absolute bottom-32 right-14 z-40 w-80 overflow-hidden rounded-xl bg-surface/98 shadow-2xl ring-1 ring-border-2">
      <div className="border-b border-border px-5 py-3 text-sm font-medium uppercase tracking-wide text-muted">
        {title}
      </div>
      <div className="max-h-96 overflow-y-auto py-1">
        {rows.length === 0 ? (
          <div className="px-5 py-3 text-base text-muted">No tracks</div>
        ) : (
          rows.map((row, i) => (
            <MenuRow
              key={row.id}
              label={row.label}
              selected={row.selected}
              autoFocus={i === 0}
              onEnter={() => onPick(row.id)}
            />
          ))
        )}
      </div>
    </div>
  );
}

function MenuRow({
  label,
  selected,
  autoFocus,
  onEnter,
}: {
  label: string;
  selected: boolean;
  autoFocus?: boolean;
  onEnter: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={[
        'flex cursor-default select-none items-center justify-between space-x-3 px-5 py-3 text-lg',
        focused ? 'bg-white text-black' : selected ? 'text-accent' : 'text-white',
      ].join(' ')}
    >
      <span className="truncate">{label}</span>
      {selected ? <Check className="h-5 w-5 shrink-0" /> : null}
    </div>
  );
}

/** Terminal-error surface: what went wrong, and a focusable Back. Also Try
 *  again, where it can help, and for an extra the title's trailer online where
 *  it has one — handed to the platform as the detail screen does. */
function ErrorScreen({
  title,
  message,
  online,
  onBack,
  onRetry,
}: {
  title: string;
  message: string;
  online?: Trailer | null;
  onBack: () => void;
  onRetry?: () => void;
}): JSX.Element {
  useRemoteKey(TVKey.BACK, (e) => {
    e.preventDefault();
    onBack();
  });
  const youtube = (online?.site ?? '').toLowerCase().includes('youtube');
  return (
    <div className="flex h-screen w-full flex-col items-center justify-center space-y-6 bg-black px-16 text-center">
      <Loader2 className="h-10 w-10 text-red" aria-hidden />
      <p className="text-2xl font-semibold text-white">{title}</p>
      <p className="max-w-2xl text-lg text-muted">{message}</p>
      <div className="flex items-center space-x-4">
        <ErrorAction label="Back" icon={<ArrowLeft className="h-5 w-5" />} onEnter={onBack} autoFocus />
        {onRetry ? (
          <ErrorAction label="Try again" icon={<RotateCw className="h-5 w-5" />} onEnter={onRetry} />
        ) : null}
        {online?.url ? (
          <ErrorAction
            label={youtube ? 'Watch on YouTube' : 'Watch online'}
            icon={<Youtube className="h-5 w-5" />}
            onEnter={() => {
              // No in-app browser on Tizen: hand the URL to the platform.
              try {
                window.open(online.url, '_blank');
              } catch {
                /* sandboxed — ignore */
              }
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

function ErrorAction({
  label,
  icon,
  onEnter,
  autoFocus,
}: {
  label: string;
  icon: JSX.Element;
  onEnter: () => void;
  autoFocus?: boolean;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, autoFocus });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={[
        'inline-flex cursor-default select-none items-center rounded-full px-6 py-3 text-xl font-semibold',
        focused ? 'bg-white text-black' : 'bg-white/15 text-white',
      ].join(' ')}
    >
      {icon ? cloneElement(icon, { className: `${icon.props.className ?? ''} mr-2` }) : null}
      {label}
    </div>
  );
}
