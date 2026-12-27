// Full-screen channel-surf ("Zap") — TV only. A single reused player streams a
// random scene of each card WITH SOUND (channel-surf, not a silent teaser);
// DPAD-DOWN or CH+ flips to the next channel (and hides the info overlay), CH-
// goes back a channel (history-backed, same scene), DPAD-UP brings the info
// overlay back, DPAD-LEFT toggles mute, ENTER/CENTER expands into the real
// player at the current scene, DPAD-RIGHT saves the channel to the watchlist,
// BACK goes one step back. The info overlay auto-fades after ~60 s.
//
// Faithful port of chino-androidtv ui/zap/ZapScreen.kt (the reused single
// player, channel history + cursor, cold-start backdrop until first frame,
// bounded dead-channel auto-skip, info-overlay linger) and chino-web's
// ZapCard/useZapMidpoint (client-side mid-scene seek — never a server `?t=`,
// which packaged CMAF items silently ignore).
//
// Surfing must NOT touch progress / watched / continue-watching — only an OK
// "Watch from here" expand promotes a channel into the real player at the
// playhead the teaser reached.
//
// A channel that does not play is skipped, at most six in a row; after those,
// or with nowhere to skip to, the screen says what the player would say of the
// title, which one it is and the keys that lead on.
// AVPlay says no status, so the channel's master is asked: on 401 the stream
// token was refused, and a new one is got, once, for the same channel. With the
// network lost, or the app hidden, nothing is skipped: the channel is loaded
// again as the network is back, or the app is seen again.

import { useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, Volume2, VolumeX } from 'lucide-react';
import { api } from '@/api/instance';
import type { Item } from '@/api/types';
import { authStore } from '@/auth/session';
import { EmptyState } from '@/components/EmptyState';
import { mayRenewPass, playPass, SignInRefusedError } from '@/lib/playPass';
import { answerWithin, boundedFetch, CANT_REACH_SERVER } from '@/lib/requests';
import { channelWords, MAX_DEAD_CHANNELS_IN_A_ROW, zapPassSource, zapSentence } from '@/lib/zapChannel';
import { ZAP_WORDS } from '@/lib/zapWords';
import { createPlayer, detectCaps, HlsEngine, type ChinoPlayer } from '@/player';
import { useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { back, navigate } from '@/router';
import { appNetwork, useOnReturn, useReloadOnReturn } from '@/state/network';

/* ─────────────────────────────  Tunables  ──────────────────────────────── */

/** How long the channel-info overlay lingers before fading (old-TV info-bar
 *  feel). Mirrors androidtv OVERLAY_LINGER_MS. */
const OVERLAY_LINGER_MS = 60_000;

/** How long the check of a failed channel's master waits for its answer. */
const MASTER_CHECK_MS = 5_000;

/** Caps we advertise to the preview pipeline. We probe real device caps via
 *  detectCaps() (canPlayType on web, conservative on-device), but the server
 *  still gates real codec selection on the source codecs. */
const TEASER_QUALITY = 'medium';

/* ───────────────────  Mid-scene midpoint (pure, ported)  ─────────────────── */
// Faithful port of chino-web useZapMidpoint.pickZapMidpoint / androidtv
// ZapMidpoint.kt. The seek is applied CLIENT-SIDE (player.load startSec), never
// via a server `?t=` — packaged items would ignore it and start at source-time
// 0 (the opening logo).

const MIN_SEEK_SEC = 60;
const TAIL_BUFFER_SEC = 90;
const DEFAULT_RATIO = 0.4;
const RAND_LOW = 0.1;
const RAND_HIGH = 0.8;

type MidpointSource = 'segments' | 'percent' | 'fallback';

/** Squeeze a [0,1] roll into [0.10,0.80] so zaps stay out of the opening minute
 *  and the closing-credits zone. undefined → the deterministic 0.40 fallback. */
function ratioFromRandom(r: number | undefined): number {
  if (r === undefined) return DEFAULT_RATIO;
  const c = Math.min(1, Math.max(0, r));
  return RAND_LOW + c * (RAND_HIGH - RAND_LOW);
}

/** Pick a mid-content seek point from the item duration. We don't fetch
 *  analyzer segments here (the androidtv Zap path also seeds from duration +
 *  percent only — segment-aware refinement is a non-gating upgrade that didn't
 *  move the seek for the packaged items that make up most of the pool), so this
 *  is the percent/fallback branch of the shared heuristic. FALLBACK means "too
 *  short to land mid-scene — start at 0 / skip". */
function pickZapMidpoint(
  durationMs: number | undefined,
  randomRatio: number | undefined,
): { seekSec: number; source: MidpointSource } {
  const ratio = ratioFromRandom(randomRatio);
  const durationSec = Math.floor((durationMs ?? 0) / 1000);

  if (durationSec <= MIN_SEEK_SEC + TAIL_BUFFER_SEC) {
    const s = Math.max(0, Math.min(Math.floor(durationSec / 2), MIN_SEEK_SEC));
    return { seekSec: s, source: 'fallback' };
  }

  const lower = MIN_SEEK_SEC;
  const upper = durationSec - TAIL_BUFFER_SEC;
  const clamp = (v: number): number => Math.min(Math.max(v, lower), upper);
  return { seekSec: clamp(Math.round(durationSec * ratio)), source: 'percent' };
}

/* ───────────────────────────  Channel history  ──────────────────────────── */

/** One card in the channel-surf history. `randomRatio` is rolled once per card
 *  so revisiting (CH-) keeps the same scene. */
interface ZapEntry {
  item: Item;
  randomRatio: number;
  seekSec: number;
}

/** Mute helper. The ChinoPlayer surface is intentionally transport-only (no
 *  volume control), so we toggle mute at the layer each engine actually owns:
 *  the <video> the hls engine renders into our container (off-device + the
 *  on-device hls fallback), and the system audio control on a Tizen panel
 *  (AVPlay plays through system audio, with no per-stream volume in the API we
 *  bind). Both guarded so an absent surface is a silent no-op. */
function applyMute(container: HTMLElement | null, muted: boolean): void {
  const video = container?.querySelector('video');
  if (video) {
    (video as HTMLVideoElement).muted = muted;
    (video as HTMLVideoElement).volume = muted ? 0 : 1;
  }
  // Tizen system audio (AVPlay path). Typed loosely — the global is ambient.
  const audio = (window.tizen as unknown as {
    tvaudiocontrol?: { setMute?: (m: boolean) => void };
  })?.tvaudiocontrol;
  try {
    audio?.setMute?.(muted);
  } catch {
    /* not supported on this model — ignore */
  }
}

/** What the screen says over a channel. `retry` is what try again does: a new
 *  token is asked for, or the channel loaded once more (from which the person
 *  may also move on). `again`: the network's return does it too. `back`: trying
 *  again cannot help, so the button is back. `gone`: nothing is there. */
interface Failure {
  words: string;
  sentence: string | null;
  retry: 'token' | 'channel';
  again: boolean;
  back?: boolean;
  gone?: boolean;
}

/** A failure to get a stream token, in Zap's couldn't-load (figure 10.10). */
const tokenFailure = (sentence: string, again: boolean): Failure => ({
  words: ZAP_WORDS.couldntLoad,
  sentence,
  retry: 'token',
  again,
});

/** Whether the app is hidden: nothing is skipped or started then. */
const appHidden = (): boolean => document.visibilityState === 'hidden';

/* ──────────────────────────────  Screen  ───────────────────────────────── */

export default function ZapScreen(): JSX.Element {
  // The full-screen container the reused player renders into.
  const stageRef = useRef<HTMLDivElement | null>(null);
  // One long-lived player reused across every channel — swapping the source
  // (load(), NOT recreate) avoids decoder churn while surfing.
  const playerRef = useRef<ChinoPlayer | null>(null);

  // Channel history + cursor. CH- replays a visited card (same scene); DOWN/CH+
  // advances within history, then pops the next feed item when at the head.
  const feedRef = useRef<Item[]>([]); // remaining (not-yet-shown) candidates
  const historyRef = useRef<ZapEntry[]>([]);
  const cursorRef = useRef(-1);
  // Bounded dead-channel guard so a run of unplayable items can't loop forever.
  const deadCountRef = useRef(0);
  // Stream token used in every master/artwork URL, asked for anew where the
  // server refuses it.
  const tokenRef = useRef('');
  const capsRef = useRef('');
  // The account this visit is for: a new token is asked for it and no other.
  const [account] = useState(() => authStore.getActiveAccount()?.sub);
  const leftRef = useRef(false);
  // The channel on screen and the second a new start of it goes on from.
  const atRef = useRef<{ entry: ZapEntry; sec: number } | null>(null);
  // The loads so far, and the address of the last while its failure has not
  // been looked into.
  const loadsRef = useRef(0);
  const urlRef = useRef('');
  // The source loaded waits for data: true from a load to its first picture.
  const stalledRef = useRef(false);
  // A channel did not play while the network was lost: loaded again on return.
  const lostRef = useRef(false);
  // The entry whose source the player holds: not the one on screen while a
  // token is on its way, or the app is hidden.
  const heldRef = useRef<ZapEntry | null>(null);
  const renewingRef = useRef(false);
  // A renewal failed with the network lost: the new token is still to be got.
  const owedRef = useRef(false);
  // When a refused token was last got anew (performance.now).
  const renewedAtRef = useRef<number | null>(null);

  const [phase, setPhase] = useState<'loading' | 'empty' | 'active'>('loading');
  // The feed was asked for and did not come: "empty" is then not known.
  const [feedFailed, setFeedFailed] = useState(false);
  const [active, setActive] = useState<ZapEntry | null>(null);
  const [overlayVisible, setOverlayVisible] = useState(true);
  const [muted, setMuted] = useState(false);
  // For a load made outside a render: the latest choice.
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  // The token the artwork on screen is asked with.
  const [artToken, setArtToken] = useState('');
  const [failure, setFailure] = useState<Failure | null>(null);
  // For what comes back outside a render.
  const failureRef = useRef(failure);
  failureRef.current = failure;
  // Cold-start artwork gate: the item's backdrop fills the screen UNDER the
  // player until the decoder renders its first frame. Reset on every channel
  // change so the next channel shows its own backdrop while it spins up.
  const [firstFrame, setFirstFrame] = useState(false);
  const [saved, setSaved] = useState(false);

  // ── Build the master URL for an item at its rolled mid-scene seek. ──
  const masterUrlFor = (item: Item): string =>
    api.masterUrl(item.id, {
      streamToken: tokenRef.current,
      quality: TEASER_QUALITY,
      caps: capsRef.current,
    });

  const keepToken = (token: string): void => {
    tokenRef.current = token;
    setArtToken(token);
  };

  // ── Swap the player source to a channel (reuse, never recreate), from `sec`
  // of its title. ──
  const load = (entry: ZapEntry, sec: number = entry.seekSec): void => {
    atRef.current = { entry, sec };
    loadsRef.current += 1;
    urlRef.current = '';
    stalledRef.current = true;
    lostRef.current = false;
    setFailure(null);
    setFirstFrame(false);
    const player = playerRef.current;
    // With a token on its way, what it brings loads the channel then on screen;
    // in a hidden app nothing starts until it is seen again.
    if (!player || renewingRef.current || appHidden()) return;
    // No address goes out with an empty token.
    if (!tokenRef.current) {
      void renew();
      return;
    }
    const url = masterUrlFor(entry.item);
    urlRef.current = url;
    heldRef.current = entry;
    const nth = loadsRef.current;
    // load() seeks to startSec once the engine is ready — the client-side seek
    // that makes packaged items land mid-scene (server `?t=` is ignored there).
    void player.load(url, { startSec: sec > 0 ? sec : undefined }).then(() => {
      // AVPlay plays once it is prepared, the hls.js engine when told.
      if (player instanceof HlsEngine && loadsRef.current === nth && !leftRef.current) player.play();
    });
    applyMute(stageRef.current, mutedRef.current);
  };

  // ── Words over the channel, which pauses under them. ──
  const say = (what: Failure): void => {
    playerRef.current?.pause();
    setFailure(what);
  };

  // ── Promote a history entry to the active channel and emit the cold-start
  // artwork. ──
  const showEntry = (entry: ZapEntry): void => {
    setActive(entry);
    setPhase('active');
    void refreshSaved(entry.item.id);
    load(entry);
  };

  // ── A new stream token, the sign-in renewed first where the server holds it
  // run out; then the channel on screen starts with it. ──
  const renew = async (): Promise<void> => {
    if (renewingRef.current) return;
    renewingRef.current = true;
    owedRef.current = false;
    setFailure(null);
    setFirstFrame(false);
    playerRef.current?.pause();
    const source = zapPassSource(account, {
      active: () => authStore.getActiveAccount()?.sub,
      renew: (sub) => authStore.renew(sub),
      mint: () => api.streamToken(false),
      left: () => leftRef.current,
    });
    let token: string;
    try {
      token = await playPass(source);
    } catch (e) {
      renewingRef.current = false;
      if (leftRef.current) return;
      if (!appNetwork().connected()) owedRef.current = true;
      else say(tokenFailure(zapSentence(e), !(e instanceof SignInRefusedError)));
      return;
    }
    renewingRef.current = false;
    if (leftRef.current) return;
    // In the place of a refused one it is a renewal; a visit's first is not.
    if (tokenRef.current) renewedAtRef.current = performance.now();
    keepToken(token);
    const at = atRef.current;
    if (at) load(at.entry, at.sec);
  };

  // ── Advance to the next not-yet-shown candidate (DOWN / CH+ at the head). ──
  const advanceToNext = (): void => {
    const next = feedRef.current.shift();
    if (!next) {
      if (historyRef.current.length === 0) setPhase('empty');
      return;
    }
    const ratio = Math.random();
    const mid = pickZapMidpoint(next.duration_ms, ratio);
    const entry: ZapEntry = { item: next, randomRatio: ratio, seekSec: mid.seekSec };
    historyRef.current.push(entry);
    cursorRef.current = historyRef.current.length - 1;
    showEntry(entry);
  };

  const forward = (): void => {
    setOverlayVisible(false);
    const history = historyRef.current;
    if (cursorRef.current < history.length - 1) {
      cursorRef.current += 1;
      showEntry(history[cursorRef.current]);
    } else {
      advanceToNext();
    }
  };

  const zapNext = (): void => {
    if (phase !== 'active') return;
    forward();
  };

  // ── The server refused the token in use (401): a new one, once; refused
  // again right after one, it takes none. ──
  const tokenRefused = (token: string): void => {
    if (leftRef.current || appHidden() || renewingRef.current) return;
    // Of a token no longer in use, or said already.
    if (token !== tokenRef.current || failureRef.current?.retry === 'token') return;
    if (mayRenewPass(renewedAtRef.current, performance.now())) void renew();
    else say(tokenFailure(ZAP_WORDS.signInRefused, false));
  };
  const tokenRefusedRef = useRef(tokenRefused);
  tokenRefusedRef.current = tokenRefused;

  const canGoOn = (): boolean => cursorRef.current < historyRef.current.length - 1 || feedRef.current.length > 0;

  // ── A channel that does not play: skipped, at most so many in a row. With
  // nowhere to go, or at the end of a run, the screen says why. ──
  const skip = (status: number | null): void => {
    if (deadCountRef.current >= MAX_DEAD_CHANNELS_IN_A_ROW || !canGoOn()) {
      const { words, sentence, final, gone } = channelWords(status);
      say({ words, sentence, retry: 'channel', again: !final, back: final, gone });
      return;
    }
    deadCountRef.current += 1;
    forward();
  };

  // ── A channel that did not play: its master says why. ──
  const channelFailed = async (): Promise<void> => {
    const url = urlRef.current;
    if (!url) return; // looked into already
    urlRef.current = '';
    const nth = loadsRef.current;
    if (!appNetwork().connected()) {
      lostRef.current = true;
      return;
    }
    const token = tokenRef.current;
    const answer = boundedFetch(url).then((r) => r.status);
    const status = await answerWithin(MASTER_CHECK_MS, () => answer);
    // A refusal that comes late still refuses the token in use.
    if (status === null) {
      void answer.then(
        (late) => {
          if (late === 401) tokenRefusedRef.current(token);
        },
        () => undefined,
      );
    }
    // Left, or loaded anew meanwhile: the answer is about what is gone.
    if (leftRef.current || loadsRef.current !== nth) return;
    if (!appNetwork().connected()) {
      lostRef.current = true;
      return;
    }
    if (appHidden()) return;
    if (status === 401) tokenRefused(token);
    else skip(status);
  };
  // The player's listeners register once: they call the latest of this.
  const channelFailedRef = useRef(channelFailed);
  channelFailedRef.current = channelFailed;

  const retry = (what: Failure['retry']): void => {
    const at = atRef.current;
    if (what === 'token') void renew();
    else if (at) load(at.entry, at.sec);
  };

  /** The person's. With the network lost it says so, and is done as the
   *  network is back. */
  const tryAgain = (): void => {
    if (!failure) return;
    if (!appNetwork().connected()) setFailure({ ...failure, sentence: CANT_REACH_SERVER, again: true });
    else retry(failure.retry);
  };

  // The network, or the sign-in, is back: what did not play for lack of it is
  // loaded again, and so is a channel that still waits for data.
  useOnReturn(() => {
    const at = atRef.current;
    if (!at) return;
    if (failure) {
      if (failure.again) retry(failure.retry);
    } else if (owedRef.current) void renew();
    else if (lostRef.current || stalledRef.current) load(at.entry, at.sec);
  });

  // Seen again after the app was hidden: the channel on screen starts anew.
  const seenRef = useRef<() => void>(() => undefined);
  seenRef.current = () => {
    const at = atRef.current;
    if (!at || failure) return;
    if (owedRef.current) void renew();
    else load(at.entry, at.sec);
  };
  useEffect(() => {
    const changed = (): void => {
      if (!appHidden()) seenRef.current();
    };
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);

  const zapPrev = (): void => {
    if (phase !== 'active' || cursorRef.current <= 0) return;
    setOverlayVisible(false);
    cursorRef.current -= 1;
    showEntry(historyRef.current[cursorRef.current]);
  };

  // ── OK / CENTER → hand off to the full player at the current playhead (the
  // scene the teaser reached, or the rolled seek if it never advanced). ──
  const expand = (): void => {
    const entry = active;
    if (!entry) return;
    // The player's time only where it holds the channel on screen.
    const pos = heldRef.current === entry ? Math.floor(playerRef.current?.currentTime() ?? 0) : 0;
    const resumeSec = pos > 0 ? pos : atRef.current?.sec ?? entry.seekSec;
    navigate(`/player/${encodeURIComponent(entry.item.id)}?resume=${resumeSec}`);
  };

  // ── Save / unsave the current channel to the default watchlist (web + mobile
  // parity). Optimistic; reconciled by the server. ──
  const refreshSaved = async (itemId: string): Promise<void> => {
    try {
      const lists = await api.listWatchlists();
      const def = lists.find((l) => l.is_default) ?? lists[0];
      if (!def) {
        setSaved(false);
        return;
      }
      const { items } = await api.getWatchlist(def.id);
      setSaved(items.some((it) => it.id === itemId));
    } catch {
      setSaved(false);
    }
  };

  const toggleSave = (): void => {
    const entry = active;
    if (!entry) return;
    setOverlayVisible(true);
    const next = !saved;
    setSaved(next); // optimistic
    void (async () => {
      try {
        const lists = await api.listWatchlists();
        const def = lists.find((l) => l.is_default) ?? lists[0];
        if (!def) return;
        if (next) await api.addToWatchlist(def.id, entry.item.id);
        else await api.removeFromWatchlist(def.id, entry.item.id);
      } catch {
        setSaved(!next); // revert on failure
      }
    })();
  };

  /* ── Boot: create the single player, mint the stream token, load the feed. ─ */
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    capsRef.current = detectCaps();
    const player = createPlayer(stage);
    playerRef.current = player;
    leftRef.current = false;

    // First decoded frame → drop the cold-start backdrop so live video shows
    // through. Reset the dead-channel guard on any successful first frame.
    const offFrame = player.on('firstframe', () => {
      setFirstFrame(true);
      stalledRef.current = false;
      deadCountRef.current = 0;
    });
    const offPlaying = player.on('playing', () => {
      stalledRef.current = false;
      deadCountRef.current = 0;
    });
    const offBuffering = player.on('buffering', () => {
      stalledRef.current = true;
    });
    // How far the scene got, for a new start of it. Never back: an engine
    // says 0 as it lets a source go.
    const offTime = player.on('timeupdate', () => {
      const at = atRef.current;
      // Of the channel on screen only, and not while a token is on its way.
      if (!at || renewingRef.current || heldRef.current !== at.entry) return;
      const sec = Math.floor(player.currentTime());
      if (sec > at.sec) at.sec = sec;
    });
    // A channel that can't play, or whose stream token was refused.
    const offError = player.on('error', () => void channelFailedRef.current());

    return () => {
      leftRef.current = true;
      offFrame();
      offPlaying();
      offBuffering();
      offTime();
      offError();
      player.destroy();
      playerRef.current = null;
    };
    // Run once on mount — the player is reused across channel changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ── The feed: asked for on mount, and once more when the network comes
     back while the channels have not come (the feed failed, or is still on
     its way). Its answer is the newest ask's only. ── */
  const reloads = useReloadOnReturn(phase === 'loading' || feedFailed);
  useEffect(() => {
    let cancelled = false;
    setFeedFailed(false);
    setPhase('loading');
    void (async () => {
      try {
        // Stream token first (media URLs carry `?stream=`, not the bearer).
        const token = await api.streamToken().catch(() => '');
        const pool = await api.zapFeed(30);
        if (cancelled) return;
        keepToken(token);
        feedRef.current = pool;
        if (pool.length === 0) {
          setPhase('empty');
          return;
        }
        advanceToNext();
      } catch {
        if (!cancelled) {
          setFeedFailed(true);
          setPhase('empty');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // The player and the channel history are refs: the feed needs nothing else.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reloads]);

  /* ── Info overlay: shown on land + on UP, hidden on channel-change, and
     auto-faded after OVERLAY_LINGER_MS while visible. ── */
  useEffect(() => {
    if (!overlayVisible) return undefined;
    const t = window.setTimeout(() => setOverlayVisible(false), OVERLAY_LINGER_MS);
    return () => window.clearTimeout(t);
  }, [overlayVisible, active]);

  /* ── Apply mute toggles live (LEFT) without restarting the channel. ── */
  useEffect(() => {
    applyMute(stageRef.current, muted);
  }, [muted]);

  /* ── Remote keys. Registered via useRemoteKey so they fire before the focus
     engine's arrow navigation; preventDefault() stops the engine also acting on
     the arrows (there are no focusables on this surface anyway). ── */
  useRemoteKey(
    [
      TVKey.DOWN,
      TVKey.CHANNEL_UP,
      TVKey.CHANNEL_DOWN,
      TVKey.UP,
      TVKey.LEFT,
      TVKey.RIGHT,
      TVKey.ENTER,
    ],
    (e) => {
      // The words over the channel have the remote: OK is their button's. From
      // a channel that does not play the person may still move on.
      if (failure) {
        const key = e.keyCode || e.which;
        if (failure.retry !== 'channel') return;
        if ((key === TVKey.DOWN || key === TVKey.CHANNEL_UP) && canGoOn()) zapNext();
        else if (key === TVKey.CHANNEL_DOWN) zapPrev();
        else return;
        e.preventDefault();
        return;
      }
      switch (e.keyCode || e.which) {
        // Next channel — DPAD-down (doom-scroll) or CH+.
        case TVKey.DOWN:
        case TVKey.CHANNEL_UP:
          zapNext();
          break;
        // Previous channel — CH- (history-backed, same scene).
        case TVKey.CHANNEL_DOWN:
          zapPrev();
          break;
        // Bring the info overlay back.
        case TVKey.UP:
          setOverlayVisible(true);
          break;
        // Toggle sound — surf plays with audio by default.
        case TVKey.LEFT:
          setMuted((m) => !m);
          break;
        // Save the current channel (RIGHT is otherwise unused on this surface).
        case TVKey.RIGHT:
          toggleSave();
          break;
        // OK / CENTER — expand into the real player at the current scene.
        case TVKey.ENTER:
          expand();
          break;
        default:
          return;
      }
      e.preventDefault();
    },
  );

  // BACK → one step back (consume so the focus engine / history pop doesn't fire too).
  useRemoteKey(TVKey.BACK, (e) => {
    e.preventDefault();
    back();
  });

  /* ── Render ── */
  const item = active?.item;
  // Cold-start artwork: backdrop preferred, poster fallback (portrait items).
  const artwork =
    item && (item.backdrop_url || item.poster_url)
      ? api.posterUrl(item, artToken || undefined)
      : '';

  return (
    <div className="relative h-screen w-full overflow-hidden bg-black text-text">
      {/* The reused player renders into this stage (a <video> for hls, a native
          <object> for AVPlay). */}
      <div ref={stageRef} className="absolute inset-0 h-full w-full bg-black" />

      {phase === 'loading' ? <ZapMessage text="Tuning in…" /> : null}
      {phase === 'empty' ? (
        <ZapMessage text={feedFailed ? 'Couldn’t load Zap' : 'Nothing left to zap. Come back later.'} />
      ) : null}

      {phase === 'active' && item ? (
        <>
          {/* Cold-start backdrop: full-screen artwork layered OVER the player
              (hiding the not-yet-rendered black surface) until the first frame
              fires. Crossfades out so the cut to live video isn't jarring. */}
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-br from-surface via-bg to-black transition-opacity duration-500"
            style={{ opacity: firstFrame ? 0 : 1 }}
          >
            {artwork ? (
              <img
                // One picture each: a picture hidden for failing does not
                // hide the next one.
                key={artwork}
                src={artwork}
                alt=""
                className="h-full w-full object-cover"
                onError={(ev) => {
                  // Backdrop 404 → fall back to the gradient (poster already
                  // tried via posterUrl). Hide the broken image.
                  (ev.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            ) : null}
          </div>

          {/* Cold-start hint so the user knows tuning is happening. */}
          {!firstFrame && !failure ? (
            <div className="pointer-events-none absolute left-1/2 top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 animate-pulse text-sm tracking-widest text-muted">
              TUNING…
            </div>
          ) : null}

          {/* Channel-info overlay — bottom gradient bar, auto-fades. */}
          <div
            className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black via-black/80 to-transparent px-14 pb-14 pt-24 transition-opacity duration-300"
            style={{ opacity: overlayVisible ? 1 : 0 }}
          >
            <ChannelInfo item={item} muted={muted} saved={saved} />
          </div>
        </>
      ) : null}

      {failure ? (
        <div
          className={`absolute inset-0 z-30 flex flex-col items-center justify-center bg-bg ${
            failure.retry === 'channel' ? 'pb-32' : ''
          }`}
        >
          <EmptyState
            error={!failure.gone}
            words={failure.words}
            line={failure.sentence}
            action={
              failure.back
                ? { label: ZAP_WORDS.back, onEnter: () => back(), autoFocus: true }
                : { label: ZAP_WORDS.tryAgain, onEnter: tryAgain, autoFocus: true }
            }
          />
          {failure.retry === 'channel' && item ? (
            <ChannelFoot item={item} next={canGoOn()} previous={cursorRef.current > 0} />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ─────────────────────────  Overlay sub-views  ──────────────────────────── */

/** An episode's code, "S01E03"; null for a film. */
const episodeCode = (item: Item): string | null =>
  item.season_number != null && item.episode_number != null
    ? `S${String(item.season_number).padStart(2, '0')}E${String(item.episode_number).padStart(2, '0')}`
    : null;

/** Under the words of a title that does not play: which one it is, and the
 *  keys that move on from it, those that lead somewhere. */
function ChannelFoot({ item, next, previous }: { item: Item; next: boolean; previous: boolean }): JSX.Element {
  const code = episodeCode(item);
  return (
    <div data-channel-foot className="absolute inset-x-0 bottom-0 px-14 pb-14">
      {/* In the face of the info's title, which is a heading. */}
      <p className="truncate font-mono text-5xl font-bold text-white">{item.title}</p>
      <div className="mt-3 flex items-center text-xl">
        {code ? <span className="mr-3 font-medium tracking-wide text-accent">{code}</span> : null}
        {item.year != null ? <span className="text-text">{item.year}</span> : null}
      </div>
      {next || previous ? (
        <div className="mt-4 flex items-center text-base text-muted">
          {next ? <span className="mr-6">{ZAP_WORDS.keyNext}</span> : null}
          {previous ? <span>{ZAP_WORDS.keyPrevious}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

function ChannelInfo({
  item,
  muted,
  saved,
}: {
  item: Item;
  muted: boolean;
  saved: boolean;
}): JSX.Element {
  const episodeBadge = episodeCode(item);

  return (
    <div className="flex flex-col space-y-3">
      <div className="flex items-center space-x-4">
        <h1 className="truncate text-5xl font-bold text-white">{item.title}</h1>
        <SaveChip saved={saved} />
      </div>
      <div className="flex flex-wrap items-center !-mb-3 !-mr-3 [&>*]:mb-3 [&>*]:mr-3 text-xl">
        {episodeBadge ? (
          <span className="font-medium tracking-wide text-accent">{episodeBadge}</span>
        ) : null}
        {item.year != null ? <span className="text-text">{item.year}</span> : null}
        {item.rating != null ? (
          <span className="text-accent">{`★ ${Number(item.rating).toFixed(1)}`}</span>
        ) : null}
        {item.genres && item.genres.length > 0 ? (
          <span className="text-muted">{item.genres.slice(0, 3).join(' · ')}</span>
        ) : null}
      </div>
      {item.description ? (
        <p className="line-clamp-3 max-w-3xl text-lg text-text">{item.description}</p>
      ) : null}
      <div className="!mt-4 flex items-center space-x-2 text-base text-muted">
        {muted ? (
          <VolumeX className="h-5 w-5" aria-hidden />
        ) : (
          <Volume2 className="h-5 w-5" aria-hidden />
        )}
        <span>
          {'OK Watch from here     ▼ / CH+ Next     CH- Back     ▲ Info     ◀ '}
          {muted ? 'Unmute' : 'Mute'}
          {'     ▶ '}
          {saved ? 'Saved' : 'Save'}
        </span>
      </div>
    </div>
  );
}

/** Save-state pill — Bookmark when unsaved, BookmarkCheck (emerald) when in the
 *  watchlist. RIGHT toggles it (see the root key handler); this just reflects
 *  the current membership. Mirrors web/mobile's Zap save affordance. */
function SaveChip({ saved }: { saved: boolean }): JSX.Element {
  return (
    <span
      className={[
        'inline-flex items-center rounded-full px-4 py-2 text-base font-medium',
        saved ? 'bg-signal-green/20 text-signal-green' : 'bg-white/10 text-white',
      ].join(' ')}
    >
      {saved ? (
        <BookmarkCheck className="mr-2 h-5 w-5" aria-hidden />
      ) : (
        <Bookmark className="mr-2 h-5 w-5" aria-hidden />
      )}
      {saved ? 'Saved' : 'Save'}
    </span>
  );
}

function ZapMessage({ text }: { text: string }): JSX.Element {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-black">
      <p className="text-2xl font-semibold text-white">{text}</p>
    </div>
  );
}
