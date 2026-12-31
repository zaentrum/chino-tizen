// Movie / show detail surface for the Tizen TV shell.
//
// Layout authority: chino-androidtv ui/detail/DetailScreen.kt (the 10-foot
// composition — backdrop hero, poster + metadata overlapping it, an action row
// of Play/Resume + Start-over + Trailer + watchlist/watched circles, the credits
// (Starring in billing order with characters, the crew by role — chino-web's),
// a seasons accordion of episode rows for series, and a
// "More like this" rail). Data authority: chino-web's DetailPage + its
// useItem / useSeriesEpisodes / useSimilarItems hooks and chino-api's router.
//
// Content order matches both references: title → tagline → meta → genres →
// actions → description → footer (subtitles / analyzed) → cast → episodes →
// similar → the sections of the server's addons (@/components/addons/
// TitleSections; docs/chino, addons in the apps, 19.5.2), asked once the rest
// shows. Everything interactive is a @/tv/focus focusable so the D-pad walks
// the whole page, line by line; BACK pops the route, and BACK from what a
// card opened - a person, another title - gives it the focus back
// (@/tv/returning).
//
// "Play" on a series starts the episode in progress, else the next one
// (@/api/seriesPlay) — never simply the first; the button names it.

import { cloneElement, useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Eye,
  Image as ImageIcon,
  Play,
  Plus,
  RotateCw,
  Star,
  Youtube,
} from 'lucide-react';
import type { CastEntry, Item, Season } from '@/api/types';
import { api } from '@/api/instance';
import { resolveSeriesPlay, type SeriesPlayTarget } from '@/api/seriesPlay';
import { focusKey, focusedElement, useFocusable, useRemoteKey } from '@/tv/focus';
import { heldFocus } from '@/tv/heldFocus';
import { TVKey } from '@/tv/keys';
import { RETURN_WITHIN_MS, giveBack, leftHere, openFrom } from '@/tv/returning';
import { navigate, back } from '@/router';
import { Spinner } from '@/components/Spinner';
import { FocusHold } from '@/components/FocusHold';
import { PersonAvatar } from '@/components/PersonAvatar';
import { TitleSections } from '@/components/addons/TitleSections';
import { WatchedDayQuestion } from '@/components/WatchedDayQuestion';
import { WrongTitleMore } from '@/components/WrongTitleMenu';
import { CARD_LINE, CARD_TITLE } from '@/components/cardFaces';
import { groupCredits } from '@/lib/credits';
import { aborter, failedLine } from '@/lib/requests';
import { opensExpanded, seasonTitle, seasonsInOrder } from '@/lib/seasons';
import { subtitleLanguageNames } from '@/lib/subtitles';
import { isLost } from '@/lib/lostParts';
import { sectionTitleId } from '@/lib/titleSections';
import { trailerChoice, trailerPath } from '@/lib/trailers';
import { zoneName } from '@/lib/watchedDay';
import { episodeCode as fileCode } from '@/lib/watchHistory';
import { kindOf } from '@/lib/wrongTitle';
import { drawInPlace, useLostParts } from '@/state/lostParts';
import { useReloadOnReturn } from '@/state/network';
import { useWrongOffered, wrongTitles } from '@/state/wrongTitle';

/** How long a press on a series' Play waits for what got no answer before it
 *  starts what the button names. */
const EPISODE_WAIT_MS = 2000;

/* ──────────────────────────────  helpers  ──────────────────────────────────*/

/** "Resume 1:23:45" / "Resume 4:05" — h:mm:ss when over an hour, else m:ss. */
function formatHM(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
  return `${m}:${String(ss).padStart(2, '0')}`;
}

/** "S01E05" for an episode with coordinates, else null. */
function episodeCode(ep: Item | undefined): string | null {
  if (!ep || ep.season_number == null || ep.episode_number == null) return null;
  return `S${String(ep.season_number).padStart(2, '0')}E${String(ep.episode_number).padStart(2, '0')}`;
}

/** Every episode of the series, season by season. */
function allEpisodes(seasons: readonly Season[]): Item[] {
  return seasons.reduce<Item[]>((all, s) => all.concat(s.episodes), []);
}

/** What a screen reader calls an episode's menu button: its code, a file of
 *  several episodes all of them ("S03E18–19"), else its title. */
function episodeName(ep: Item): string {
  return ep.episode_number != null ? fileCode(ep.season_number ?? 0, ep.episode_number, ep.episodeEnd) : ep.title;
}

/** The episode whose file holds this one, else null. Such an episode has no
 *  viewer's word of its own: the file's is its holder's. */
function holderOf(ep: Item): string | null {
  return ep.coveredBy && ep.coveredBy !== ep.id ? ep.coveredBy : null;
}

/** A read of a title, or of a series' episodes, that takes what it says of
 *  the viewer's word (6.C31) for the account that asked. */
const readTitle = (id: string, include?: string): Promise<Item> =>
  wrongTitles.read(() => api.getItem(id, include), (item) => [item]);
const readSeasons = (id: string): Promise<Season[]> => wrongTitles.read(() => api.seriesEpisodes(id), allEpisodes);

/** Total-runtime label — "1h 48m" / "42m" / null when unknown. */
function runtimeLabel(durationMs?: number): string | null {
  const min = durationMs ? Math.round(durationMs / 60_000) : 0;
  if (min <= 0) return null;
  return min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`;
}

// The first action's focusKey: the screen lands on it.
const PLAY_KEY = 'play';

/* ──────────────────────────────  screen  ───────────────────────────────────*/

interface DetailScreenProps {
  /** Catalogue id from the route (/detail/:id). */
  id: string;
}

/**
 * Detail screen. Fetches the item, its saved resume position, similar titles
 * and (for series) its episodes in parallel, then renders the hero + actions +
 * shelves. Re-runs cleanly when `id` changes (the integrator reuses the screen
 * across navigations between detail pages, e.g. cast → person → back, or a
 * "More like this" selection).
 */
/** Focus keys of the watched actions, where the question's end puts the focus back. */
const TITLE_WATCHED_KEY = 'detail/watched';
const episodeWatchedKey = (id: string): string => `detail/watched/${id}`;
/** ... and of **mark again**, shown beside them once marked (16.C30). */
const TITLE_AGAIN_KEY = 'detail/again';
const episodeAgainKey = (id: string): string => `detail/again/${id}`;
/** ... and of the menu buttons, the last of the title's row and of each
 *  episode's (6.C31). */
const TITLE_MORE_KEY = 'detail/more';
const episodeMoreKey = (id: string): string => `detail/more/${id}`;

export default function DetailScreen({ id }: DetailScreenProps): JSX.Element {
  const [item, setItem] = useState<Item | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resumeSec, setResumeSec] = useState(0);
  const [seasons, setSeasons] = useState<Season[]>([]);
  // The episode list has been asked for (loaded or failed) — "Play" on a
  // series resolves its episode only then, so it does not fetch it twice.
  const [seasonsLoaded, setSeasonsLoaded] = useState(false);
  // "Play" on a series: the episode in progress, else the next one. Resolved
  // ahead of the press so the button can name it.
  const [seriesTarget, setSeriesTarget] = useState<SeriesPlayTarget | null>(null);
  const [similar, setSimilar] = useState<Item[]>([]);
  const [streamToken, setStreamToken] = useState<string>('');

  // Watchlist + watched state, seeded from the loaded data / lists and flipped
  // optimistically on action (web + androidtv both swallow the network result
  // and let the next load reconcile).
  const [inWatchlist, setInWatchlist] = useState(false);
  const inWatchlistRef = useRef(false);
  const [watched, setWatched] = useState(false);
  // Default-list id, resolved once so the "+" fast-path knows where to add.
  const defaultListIdRef = useRef<string | null>(null);
  // The lists have been read: until then "no default list" is not known, and
  // "+" writes nothing (it would make a second list for a viewer who has one).
  const listsKnownRef = useRef(false);
  // This title's ask of the lists, for a "+" pressed before they are known.
  const savedRef = useRef<{ ask: () => void; first: Promise<void>; pressed: boolean } | null>(null);
  // Guards re-entrant Play while the series episode lookup is in flight.
  const [resolvingPlay, setResolvingPlay] = useState(false);
  // Counts the titles left, so that a Play that waits opens nothing on another.
  const titleLeft = useRef(0);
  // seriesTarget, as a Play that waited reads it.
  const targetRef = useRef<SeriesPlayTarget | null>(null);
  // Counts the marks that changed what is watched, and what that count was as
  // the standing choice was asked.
  const marksRef = useRef(0);
  const targetMarks = useRef(0);

  // BACK pops the route (matches every other screen).
  useRemoteKey(TVKey.BACK, () => back());

  // Once the title shows, the focus goes back to the card that opened what
  // BACK returned from - a section's once it is answered again, within a time
  // - else to the first action. While a section's card may still come, Play
  // has the focus (zaentrum/zaentrum#724), and the card takes it from there
  // where the person hasn't moved it meanwhile.
  const [sectionCards, setSectionCards] = useState(0);
  const onSectionCards = useCallback(() => setSectionCards((n) => n + 1), []);
  const [sectionsOver, setSectionsOver] = useState(false);
  const held = useRef(heldFocus());
  useEffect(() => {
    // Their time starts as the title shows, and anew with each title.
    setSectionsOver(false);
    if (loading) return undefined;
    const timer = window.setTimeout(() => setSectionsOver(true), RETURN_WITHIN_MS);
    return () => window.clearTimeout(timer);
  }, [id, loading]);
  useEffect(() => {
    // Not while the title before still shows: what this entry keeps is for
    // this title's cards.
    if (loading || !item || item.id !== id) return;
    const mayCome = !!leftHere().focus?.startsWith('section/') && !sectionsOver;
    const toCard = giveBack(mayCome, held.current.mayGive);
    if (toCard === 'waiting') held.current.put(() => focusKey(PLAY_KEY));
    else if (toCard === 'none' && focusedElement() === null) focusKey(PLAY_KEY);
  }, [id, loading, item, sectionCards, sectionsOver]);

  // Loads again once when the network comes back, if the title is not there.
  // With the title there, only the parts that did not come are asked again.
  const whole = loading || error !== null || !item;
  const reloads = useReloadOnReturn(whole);
  const parts = useLostParts(whole);
  // The server takes a viewer's word on a title: the menu buttons show.
  const wrongOffered = useWrongOffered(id);
  // On the page of an episode another's file holds, the button is that one's,
  // with its id, its state and its name: read for it, and none until it came.
  const [holder, setHolder] = useState<Item | null>(null);
  const holderId = wrongOffered && item ? holderOf(item) : null;
  useEffect(() => {
    if (holderId) parts.want('holder', () => readTitle(holderId), (got) => drawInPlace(() => setHolder(got)));
  }, [holderId, parts]);

  // Primary load. AbortController so a fast id change doesn't race a stale
  // response into state. Resets all derived state up front.
  useEffect(() => {
    const ctrl = aborter();
    setLoading(true);
    setError(null);
    setItem(null);
    setResumeSec(0);
    setSeasons([]);
    setSeasonsLoaded(false);
    setSeriesTarget(null);
    targetRef.current = null;
    setResolvingPlay(false);
    setSimilar([]);

    // Stream token authorises poster + backdrop URLs; failure just yields
    // un-tokenised URLs (the artwork proxy may still 401 — non-fatal to layout).
    void parts
      .first('token', () => api.streamToken(), '', (t) => drawInPlace(() => setStreamToken(t)))
      .then((t) => {
        if (!ctrl.signal.aborted) setStreamToken(t);
      });

    // Item + progress + similar in parallel; episodes only once we know it's a
    // series (don't burn the request on a movie).
    void (async () => {
      try {
        const [loaded, resume, sim] = await Promise.all([
          readTitle(id, 'cast,similar,segments,trailers,extras,subtitles'),
          // Unread → no Resume; the player reads it again.
          parts.first('position', () => api.getProgress(id), 0, (sec) => drawInPlace(() => setResumeSec(sec))),
          parts.first('similar', () => api.similar(id, 12), [] as Item[], (s) => drawInPlace(() => setSimilar(s))),
        ]);
        if (ctrl.signal.aborted) return;
        setItem(loaded);
        setResumeSec(resume);
        setSimilar(sim);
        setWatched(loaded.watched_at != null || !!loaded.watched);
        if (loaded.type === 'series') {
          const s = await parts.first('episodes', () => readSeasons(id), [] as Season[], (got) =>
            drawInPlace(() => setSeasons(got)),
          );
          if (!ctrl.signal.aborted) {
            setSeasons(s);
            setSeasonsLoaded(true);
          }
        }
      } catch (e) {
        if (!ctrl.signal.aborted) {
          setError(e instanceof Error ? e.message : 'Could not load item');
        }
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    })();

    return () => {
      ctrl.abort();
      parts.clear();
      titleLeft.current += 1;
    };
  }, [id, reloads]);

  // Resolve the saved-state of the watchlist "+" — is this item in any of the
  // user's lists — and cache the default list id for the add fast-path. One
  // memberships request (chino-web's), not a read of every list, which
  // fetched each of its items. Best-effort: a failure leaves the icon empty,
  // and an ask that got no answer is made again like the other parts.
  useEffect(() => {
    listsKnownRef.current = false;
    defaultListIdRef.current = null;
    inWatchlistRef.current = false;
    setInWatchlist(false);
    const ask = () =>
      Promise.all([
        api.listWatchlists(),
        // A refusal leaves that unsaid; no answer at all is asked again.
        api.watchlistMemberships([id]).catch((e: unknown) => {
          if (isLost(e)) throw e;
          return null;
        }),
      ]);
    let gone = false;
    const take = (got: Awaited<ReturnType<typeof ask>> | null): void => {
      if (!got || gone) return;
      const [lists, memberships] = got;
      const def = lists.find((l) => l.is_default) ?? lists[0] ?? null;
      defaultListIdRef.current = def?.id ?? null;
      listsKnownRef.current = true;
      if (memberships) {
        inWatchlistRef.current = (memberships[id] ?? []).length > 0;
        setInWatchlist(inWatchlistRef.current);
      }
    };
    savedRef.current = {
      ask: () => parts.want('saved', ask, take),
      first: parts.first<Awaited<ReturnType<typeof ask>> | null>('saved', ask, null, take).then(take),
      pressed: false,
    };
    return () => {
      gone = true;
      savedRef.current = null;
      parts.drop('saved');
    };
  }, [id, reloads]);

  // The series' episode as the button names it and Play opens it. A choice made
  // of less than the standing one does not replace it, nor does none at all.
  // One asked before a mark is out of date, and any asked after it replaces it.
  const takeTarget = useCallback((t: SeriesPlayTarget | null, marks: number) => {
    const standing = targetRef.current;
    const outOfDate = marks > targetMarks.current;
    if (standing && (!t || (!outOfDate && t.misses > standing.misses))) return;
    targetRef.current = t;
    targetMarks.current = marks;
    drawInPlace(() => setSeriesTarget(t));
  }, []);

  // Resolve the series' episode once its list is in, and again when an
  // episode's watched state is flipped below (seasons change).
  useEffect(() => {
    if (!item || item.id !== id || item.type !== 'series' || !seasonsLoaded) return undefined;
    let cancelled = false;
    // A choice made without an answer is a guess: named, and asked again.
    const choose = () => {
      const marks = marksRef.current;
      return resolveSeriesPlay(item.id, allEpisodes(seasons)).then((t) => {
        if (!cancelled) takeTarget(t, marks);
        if (t && t.lost !== undefined) throw t.lost;
        return t;
      });
    };
    parts.drop('target');
    // With the episode list still to come, its arrival chooses anew: a choice
    // of its own to ask again would fetch the list a second time.
    if (seasons.length === 0 && parts.has('episodes')) void choose().catch(() => undefined);
    else void parts.first('target', choose, null, () => undefined);
    return () => {
      cancelled = true;
      parts.drop('target');
    };
  }, [id, item, seasons, seasonsLoaded]);

  // Open the player on the right id: movies play themselves; a series plays
  // its episode in progress, else the next one — the series root has no
  // master.m3u8, and episode 1 is only right for a series never started.
  const goPlay = useCallback(
    (resume: boolean) => {
      if (resolvingPlay || !item) return;
      const open = (targetId: string, savedSec: number, fromStart = false) => {
        // The player auto-resumes by default; force a clean start with
        // ?startover=1, matching chino-web's goPlayer. resume=true keeps the
        // saved position.
        const qp = fromStart || (!resume && savedSec > 30) ? '?startover=1' : '';
        navigate(`/player/${encodeURIComponent(targetId)}${qp}`);
      };
      const series = item.type === 'series';
      const left = titleLeft.current;
      const here = (): boolean => titleLeft.current === left;
      const start = (): void => {
        if (!series) {
          open(item.id, resumeSec);
          return;
        }
        const target = targetRef.current;
        if (target) {
          open(target.episodeId, target.resumeSec, target.fromStart);
          return;
        }
        // Pressed before the episode was resolved: resolve it now.
        setResolvingPlay(true);
        void resolveSeriesPlay(item.id, allEpisodes(seasons))
          .then((t) => {
            if (t && here()) open(t.episodeId, t.resumeSec, t.fromStart);
          })
          .catch(() => undefined)
          .finally(() => setResolvingPlay(false));
      };
      // A series' episode may rest on an ask that got no answer: asked again
      // now, and waited for, but not for long. Without the list it is chosen
      // anew, the list asked with it. (A movie's player reads its position
      // itself.)
      const unlisted = series && parts.has('episodes');
      if (!resume || !series || !(unlisted || parts.has('target'))) {
        start();
        return;
      }
      setResolvingPlay(true);
      const long = new Promise<void>((done) => window.setTimeout(done, EPISODE_WAIT_MS));
      const marks = marksRef.current;
      const asked = unlisted
        ? resolveSeriesPlay(item.id)
            .then((t) => {
              if (here()) takeTarget(t, marks);
            })
            .catch(() => undefined)
        : parts.soon('target');
      void Promise.race([asked, long]).then(() => {
        if (!here()) return;
        setResolvingPlay(false);
        start();
      });
    },
    [resolvingPlay, item, resumeSec, seasons],
  );

  const saveToWatchlist = useCallback(
    (next: boolean) => {
      if (!item) return;
      inWatchlistRef.current = next;
      setInWatchlist(next); // optimistic
      const listId = defaultListIdRef.current;
      void (async () => {
        try {
          // No default list yet (first-ever save) → create one, then add.
          let target = listId;
          if (next && !target) {
            const created = await api.createWatchlist('Watchlist');
            target = created.id;
            defaultListIdRef.current = created.id;
          }
          if (!target) return;
          if (next) await api.addToWatchlist(target, item.id);
          else await api.removeFromWatchlist(target, item.id);
        } catch {
          /* swallow — next load reconciles, web does the same */
        }
      })();
    },
    [item],
  );

  const toggleWatchlist = useCallback(() => {
    if (listsKnownRef.current) {
      saveToWatchlist(!inWatchlistRef.current);
      return;
    }
    // Nothing is known of the lists: they are asked first, and the press then
    // saves the title once. It takes nothing off a list, and where they don't
    // answer it writes nothing.
    const saved = savedRef.current;
    if (!saved || saved.pressed) return;
    saved.pressed = true;
    void (async () => {
      await saved.first;
      if (savedRef.current !== saved) return;
      if (!listsKnownRef.current) {
        if (!parts.has('saved')) saved.ask();
        await parts.soon('saved');
      }
      saved.pressed = false;
      if (savedRef.current === saved && listsKnownRef.current && !inWatchlistRef.current) {
        saveToWatchlist(true);
      }
    })();
  }, [saveToWatchlist, parts]);

  // The title, or an episode, a mark as watched is being asked a day for
  // (16.C30), and where the focus goes back to when the question ends.
  const [asking, setAsking] = useState<{ id: string; episode: boolean; back: string } | null>(null);

  const flipWatched = useCallback((id: string, episode: boolean, makeWatched: boolean) => {
    if (!episode) {
      setWatched(makeWatched);
      return;
    }
    marksRef.current += 1;
    // Optimistically flip the loaded episode's watched_at so the row's green
    // check updates instantly (web/androidtv parity).
    setSeasons((prev) =>
      prev.map((s) =>
        s.episodes.some((e) => e.id === id)
          ? {
              ...s,
              episodes: s.episodes.map((e) =>
                e.id === id ? { ...e, watched_at: makeWatched ? 'now' : null } : e,
              ),
            }
          : s,
      ),
    );
  }, []);

  // A show's mark marks its episodes, and taking it off unmarks them (6.C28,
  // chino-api does both): once the server has it, the episodes are read again,
  // for their checks and what Play names. A mark that didn't go wrote nothing
  // and isn't drawn. Answers for a title left meanwhile are dropped.
  const shownId = useRef(id);
  shownId.current = id;
  // A part like the first read of them: one that gets no answer is asked again
  // when the network returns, and only the latest ask's answer is drawn.
  const readEpisodes = useCallback(
    (showId: string) => {
      if (shownId.current !== showId) return;
      marksRef.current += 1;
      parts.want('episodes', () => readSeasons(showId), (got) => drawInPlace(() => setSeasons(got)));
    },
    [parts],
  );
  const markShowToday = useCallback(
    async (showId: string) => {
      try {
        await api.setWatched(showId);
      } catch {
        return;
      }
      if (shownId.current !== showId) return;
      setWatched(true);
      readEpisodes(showId);
    },
    [readEpisodes],
  );

  const toggleWatched = useCallback(() => {
    if (!item) return;
    if (watched) {
      setWatched(false); // optimistic
      void api.unsetWatched(item.id).then(
        () => (item.type === 'series' ? readEpisodes(item.id) : undefined),
        () => {
          if (item.type === 'series' && shownId.current === item.id) setWatched(true);
        },
      );
    } else {
      setAsking({ id: item.id, episode: false, back: TITLE_WATCHED_KEY });
    }
  }, [item, watched, readEpisodes]);

  // A title already marked is asked the same question again: the mark stays.
  const markAgain = useCallback(() => {
    if (!item) return;
    setAsking({ id: item.id, episode: false, back: TITLE_AGAIN_KEY });
  }, [item]);

  const onEpisodeAgain = useCallback((episodeId: string) => {
    setAsking({ id: episodeId, episode: true, back: episodeAgainKey(episodeId) });
  }, []);

  const onEpisodeWatched = useCallback(
    (episodeId: string, makeWatched: boolean) => {
      if (makeWatched) {
        setAsking({ id: episodeId, episode: true, back: episodeWatchedKey(episodeId) });
        return;
      }
      flipWatched(episodeId, true, false);
      void api.unsetWatched(episodeId).catch(() => undefined);
    },
    [flipWatched],
  );

  // After the question the focus goes back to the action it was asked from.
  const askedFrom = useRef('');
  useEffect(() => {
    if (asking) {
      askedFrom.current = asking.back;
      return;
    }
    if (askedFrom.current) {
      focusKey(askedFrom.current);
      askedFrom.current = '';
    }
  }, [asking]);

  // A series resumes (or plays) its episode: the saved position of what Play
  // names.
  const playResumeSec = item?.type === 'series' ? seriesTarget?.resumeSec ?? 0 : resumeSec;
  const canResume = playResumeSec > 30;
  // "Start over" goes again where a later answer has no saved position: with
  // the focus on it, Play takes the focus then.
  useEffect(() => {
    if (!canResume && item && focusedElement() === null) focusKey(PLAY_KEY);
  }, [canResume]);

  // While the title is read, and where it can't be, the screen itself holds
  // the focus: it has nothing else to give it to.
  if (loading || error || !item) {
    return (
      <FocusHold>
        {loading ? (
          <Spinner label="Loading…" />
        ) : (
          <div className="flex min-h-screen w-full items-center justify-center bg-bg p-16 text-center text-red">
            {failedLine('Could not load this title', error)}
          </div>
        )}
      </FocusHold>
    );
  }

  const isSeries = item.type === 'series';
  // The button names a series' episode.
  const targetCode = isSeries ? episodeCode(seriesTarget?.episode) : null;
  const playLabel = resolvingPlay
    ? 'Loading…'
    : isSeries
      ? `${canResume ? 'Resume' : 'Play'}${targetCode ? ` ${targetCode}` : ''}`
      : canResume
        ? `Resume ${formatHM(resumeSec)}`
        : 'Play';
  // The trailer this server plays, in the player; else the link to
  // one online (@/lib/trailers). A movie's or a series'.
  const trailer = trailerChoice(item);
  const backdrop = api.backdropUrl(item, streamToken || undefined);
  const poster = api.posterUrl(item, streamToken || undefined);
  const runtime = runtimeLabel(item.duration_ms);
  // The addons' sections stand last, and are asked now: what stands above them
  // is loaded, a series' episodes too.
  const sectionsFor = sectionTitleId(item);
  const wrongKind = wrongOffered ? kindOf(item.type) : null;
  const heldBy = holderOf(item);
  const wrongOn = !heldBy ? item : holder?.id === heldBy ? holder : null;

  return (
    <div className="relative min-h-screen w-full overflow-y-auto bg-bg text-text">
      {/* Hero backdrop — top band of the page; a vertical gradient fades it into
          the page background so the title + CTAs sit on top of it. Mirrors
          chino-web's aspect-[21/9] hero + androidtv's 560dp backdrop. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-[60vh] w-full">
        {backdrop ? (
          <img src={backdrop} alt="" className="h-full w-full object-cover opacity-70" />
        ) : (
          <div className="h-full w-full bg-surface" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-bg via-bg/60 to-transparent" />
      </div>

      {/* Content overlaps the lower part of the backdrop. */}
      <div className="relative z-10 px-12 pb-16 pt-[34vh]" data-focus-lines="" data-page-content="">
        <div className="flex space-x-10">
          {/* Poster. */}
          <div className="h-[21rem] w-56 shrink-0 overflow-hidden rounded-lg bg-surface shadow-2xl">
            {poster ? (
              <img src={poster} alt={item.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-border-2">
                <ImageIcon className="h-10 w-10" />
              </div>
            )}
          </div>

          {/* Title + meta + actions + description. */}
          <div className="flex max-w-4xl flex-1 flex-col space-y-3">
            <h1 className="text-5xl font-bold text-white">{item.title}</h1>
            {item.tagline ? (
              <p className="italic text-muted">{item.tagline}</p>
            ) : null}

            <MetaRow
              year={item.year}
              runtime={runtime}
              rating={item.rating}
              kind={item.type}
            />

            {item.genres && item.genres.length > 0 ? (
              <div className="flex flex-wrap !-mb-2 !-mr-2 [&>*]:mb-2 [&>*]:mr-2">
                {item.genres.map((g) => (
                  <span
                    key={g}
                    className="rounded-full border border-border-2 bg-surface-2 px-3 py-1 text-sm text-text"
                  >
                    {g}
                  </span>
                ))}
              </div>
            ) : null}

            {/* Action row. The screen lands on its first, Play/Resume. Its own
                0.5rem above, beside the column's 0.75rem. */}
            <div className="!mt-5 flex flex-wrap items-center !-mb-3 !-mr-3 [&>*]:mb-3 [&>*]:mr-3">
              <PrimaryAction
                label={playLabel}
                // Never ?startover=1: what the button names may not be in yet.
                onEnter={() => goPlay(true)}
              />
              {canResume ? (
                <SecondaryAction label="Start over" onEnter={() => goPlay(false)} />
              ) : null}
              {trailer ? (
                <SecondaryAction
                  label="Trailer"
                  icon={
                    trailer.local ? <Clapperboard className="h-5 w-5" /> : <Youtube className="h-5 w-5" />
                  }
                  onEnter={() => {
                    if (trailer.local) {
                      navigate(trailerPath(item.id, trailer.extra.id));
                      return;
                    }
                    // No in-app browser on Tizen; hand the URL to the platform
                    // launcher if available, else open in a new context.
                    try {
                      window.open(trailer.link.url, '_blank');
                    } catch {
                      /* sandboxed — ignore */
                    }
                  }}
                />
              ) : null}
              <ActionCircle
                icon={inWatchlist ? <Check className="h-5 w-5 stroke-[3]" /> : <Plus className="h-5 w-5" />}
                active={inWatchlist}
                label={inWatchlist ? 'Remove from watchlist' : 'Add to watchlist'}
                onEnter={toggleWatchlist}
              />
              <ActionCircle
                icon={watched ? <Check className="h-5 w-5 stroke-[3]" /> : <Eye className="h-5 w-5" />}
                active={watched}
                label={watched ? 'Mark as unwatched' : 'Mark as watched'}
                onEnter={toggleWatched}
                focusKey={TITLE_WATCHED_KEY}
              />
              {watched ? (
                <ActionCircle
                  icon={<RotateCw className="h-5 w-5" />}
                  active={false}
                  label="mark again"
                  onEnter={markAgain}
                  focusKey={TITLE_AGAIN_KEY}
                />
              ) : null}
              {wrongKind && wrongOn ? (
                <WrongTitleMore
                  id={wrongOn.id}
                  kind={wrongKind}
                  name={wrongKind === 'episode' ? episodeName(wrongOn) : wrongOn.title}
                  focusKey={TITLE_MORE_KEY}
                />
              ) : null}
            </div>

            {item.description ? (
              <p className="!mt-5 max-w-3xl whitespace-pre-line leading-relaxed text-text">
                {item.description}
              </p>
            ) : (
              <p className="!mt-5 italic text-muted">No description available.</p>
            )}

            <FooterGrid item={item} />
          </div>
        </div>

        <CreditsSection cast={item.cast ?? []} streamToken={streamToken} />

        {isSeries && seasons.length > 0 ? (
          <EpisodesBlock
            seasons={seasons}
            streamToken={streamToken}
            onPlayEpisode={(epId) => navigate(`/player/${encodeURIComponent(epId)}`)}
            onToggleEpisodeWatched={onEpisodeWatched}
            onEpisodeAgain={onEpisodeAgain}
            wrongOffered={wrongOffered}
          />
        ) : null}

        {similar.length > 0 ? (
          <SimilarSection items={similar} streamToken={streamToken} />
        ) : null}

        {sectionsFor ? <TitleSections titleId={sectionsFor} onCards={onSectionCards} /> : null}
        {asking ? (
          <WatchedDayQuestion
            answer={{
              today: () => {
                setAsking(null);
                if (isSeries && !asking.episode) {
                  void markShowToday(asking.id);
                  return;
                }
                flipWatched(asking.id, asking.episode, true);
                void api.setWatched(asking.id).catch(() => undefined);
              },
              day: async (iso) => {
                try {
                  await api.setWatched(asking.id, { day: iso, tz: zoneName() });
                } catch (e) {
                  if ((e as { refusal?: string }).refusal === 'watched_on_in_future') return 'refused';
                  setAsking(null); // not marked: the title stays as it was
                  return 'done';
                }
                flipWatched(asking.id, asking.episode, true);
                setAsking(null);
                if (isSeries && !asking.episode) readEpisodes(asking.id);
                return 'done';
              },
              cancel: () => setAsking(null),
            }}
          />
        ) : null}
      </div>
    </div>
  );
}

/* ─────────────────────────────  action row  ────────────────────────────────*/

function PrimaryAction({
  label,
  onEnter,
}: {
  label: string;
  onEnter: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, focusKey: PLAY_KEY });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className="inline-flex cursor-default select-none items-center rounded-full bg-accent px-6 py-3 text-xl font-semibold text-bg data-[focused=true]:bg-accent"
    >
      <Play className="mr-2 h-5 w-5 fill-current" />
      {label}
    </div>
  );
}

function SecondaryAction({
  label,
  icon,
  onEnter,
}: {
  label: string;
  icon?: JSX.Element;
  onEnter: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter });
  return (
    <div
      ref={ref}
      data-focused={focused}
      className="inline-flex cursor-default select-none items-center rounded-full bg-white/10 px-5 py-3 text-xl font-medium text-white data-[focused=true]:bg-white data-[focused=true]:text-black"
    >
      {icon ? cloneElement(icon, { className: `${icon.props.className ?? ''} mr-2` }) : null}
      {label}
    </div>
  );
}

/** Circular icon toggle (watchlist "+"/✓, watched eye/✓). Tinted green when
 *  active; inverts on focus. Mirrors androidtv's DetailActionCircle. */
function ActionCircle({
  icon,
  active,
  label,
  onEnter,
  focusKey: key,
}: {
  icon: JSX.Element;
  active: boolean;
  label: string;
  onEnter: () => void;
  focusKey?: string;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, focusKey: key });
  return (
    <div
      ref={ref}
      data-focused={focused}
      title={label}
      aria-label={label}
      aria-pressed={active}
      className={[
        'flex h-12 w-12 cursor-default select-none items-center justify-center rounded-full',
        focused
          ? 'bg-white text-black'
          : active
            ? 'bg-signal-green text-white'
            : 'bg-white/10 text-white',
      ].join(' ')}
    >
      {icon}
    </div>
  );
}

/* ───────────────────────────────  meta row  ────────────────────────────────*/

function MetaRow({
  year,
  runtime,
  rating,
  kind,
}: {
  year?: number;
  runtime: string | null;
  rating?: number;
  kind?: string;
}): JSX.Element {
  const parts: JSX.Element[] = [];
  if (year != null) parts.push(<span key="y">{year}</span>);
  if (runtime) parts.push(<span key="r">{runtime}</span>);
  if (rating != null) {
    parts.push(
      <span key="rt" className="inline-flex items-center">
        <Star className="mr-1 h-4 w-4 fill-accent text-accent" />
        {rating.toFixed(1)}
      </span>,
    );
  }
  return (
    <div className="flex flex-wrap items-center !-mb-3 !-mr-3 [&>*]:mb-3 [&>*]:mr-3 text-base text-text">
      {parts.map((p, i) => (
        <span key={p.key} className="inline-flex items-center space-x-3">
          {i > 0 ? <span className="text-muted">•</span> : null}
          {p}
        </span>
      ))}
      {kind ? (
        <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs uppercase tracking-wide">
          {kind}
        </span>
      ) : null}
    </div>
  );
}

/* ─────────────────────────  footer (subs / analyzed)  ───────────────────────*/

function FooterGrid({ item }: { item: Item }): JSX.Element | null {
  // The languages by name, as the player's menu labels them; none the title
  // has the foreign-language parts alone in.
  const subtitleLabel = subtitleLanguageNames(item.subtitles ?? []).join(', ');
  const seg = item.segments;
  const analyzedLabel =
    seg && seg.count > 0
      ? [seg.has_intro && 'Intro', seg.has_credits && 'Credits', seg.has_recap && 'Recap']
          .filter(Boolean)
          .join(' · ') || 'Segments available'
      : '';
  if (!subtitleLabel && !analyzedLabel) return null;
  return (
    <div className="!mt-7 flex flex-wrap !-mb-10 !-mr-10 [&>*]:mb-10 [&>*]:mr-10 text-base">
      {subtitleLabel ? <FooterColumn header="Subtitles" value={subtitleLabel} /> : null}
      {analyzedLabel ? <FooterColumn header="Analyzed" value={analyzedLabel} /> : null}
    </div>
  );
}

function FooterColumn({ header, value }: { header: string; value: string }): JSX.Element {
  return (
    <div className="flex flex-col space-y-0.5">
      <span className="text-muted">{header}</span>
      <span className="text-text">{value}</span>
    </div>
  );
}

/* ───────────────────────────────  credits  ──────────────────────────────────
 * chino-web's credits (@/lib/credits): "Starring" — the actors in billing
 * order, each with the part they play — then the rest of the credits grouped
 * by role under a label ("Created by", "Directors", "Music", …), known roles
 * first. Every credited name is a D-pad focusable; one with a person_id opens
 * that person's page. */

function CreditsSection({
  cast,
  streamToken,
}: {
  cast: CastEntry[];
  streamToken: string;
}): JSX.Element | null {
  const { actors, crew } = groupCredits(cast);
  if (actors.length === 0 && crew.length === 0) return null;
  return (
    <section className="mt-12 flex flex-col space-y-8">
      {actors.length > 0 ? (
        <div>
          <h2 className="mb-4 text-2xl font-semibold text-white">Starring</h2>
          {/* One rail in billing order; the focus engine scrolls it. */}
          <div className="flex space-x-4 overflow-x-hidden py-2">
            {actors.map((actor, i) => (
              <ActorCard
                key={`${actor.person_id ?? actor.name}:${i}`}
                actor={actor}
                streamToken={streamToken}
                focusKey={`starring/${i}`}
              />
            ))}
          </div>
        </div>
      ) : null}
      {crew.length > 0 ? (
        // Each role's names wrap in its column: UP and DOWN keep to it.
        <div
          className="flex max-w-6xl flex-wrap [&>*:nth-child(3n+2)]:ml-10 [&>*:nth-child(3n+3)]:ml-10 [&>*:nth-child(n+4)]:mt-6"
          data-focus-columns=""
        >
          {crew.map((group) => (
            <div key={group.role} className="w-[calc((100%-5rem)/3)] min-w-0">
              <div className="mb-2 text-base text-muted">{group.label}</div>
              <div className="flex flex-wrap !-mb-2 !-mr-2 [&>*]:mb-2 [&>*]:mr-2">
                {group.people.map((person, i) => (
                  <CreditName
                    key={`${person.person_id ?? person.name}:${i}`}
                    person={person}
                    focusKey={`crew/${group.role}/${i}`}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** Open a credited person's page, when the credit names one. */
function personEnter(credit: CastEntry): (() => void) | undefined {
  const personId = credit.person_id;
  return personId ? () => openFrom(`/person/${encodeURIComponent(personId)}`) : undefined;
}

/** An actor in the Starring rail: the photo (initials where the catalog has
 *  none), name, and the character beneath ("Old Thom / Narrator" when they
 *  play two). */
function ActorCard({
  actor,
  streamToken,
  focusKey,
}: {
  actor: CastEntry;
  streamToken: string;
  focusKey: string;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: personEnter(actor), focusKey });
  // A cast entry doesn't say whether there is a portrait: the route answers
  // 404 without one, and the initials stay. Asked for once the token that
  // authorises it is there.
  const portrait =
    actor.person_id && streamToken
      ? api.assetUrl(`/api/v1/people/${encodeURIComponent(actor.person_id)}/profile`, streamToken)
      : undefined;
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`flex w-40 shrink-0 cursor-default select-none flex-col items-center space-y-2 p-2 ${
        focused ? 'bg-surface-2' : ''
      }`}
    >
      <PersonAvatar name={actor.name} src={portrait} size={80} />
      <span className="line-clamp-2 text-center text-base font-medium text-white">{actor.name}</span>
      {actor.character ? (
        <span className="line-clamp-2 text-center text-sm text-muted">{actor.character}</span>
      ) : null}
    </div>
  );
}

/** One name under a crew label, focusable like the actors. */
function CreditName({ person, focusKey }: { person: CastEntry; focusKey: string }): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: personEnter(person), focusKey });
  return (
    <span
      ref={ref}
      data-focused={focused}
      className={`cursor-default select-none px-3 py-1 text-lg ${
        focused ? 'bg-white text-black' : 'bg-white/10 text-text'
      }`}
    >
      {person.name}
    </span>
  );
}

/* ─────────────────────────  episodes (series only)  ─────────────────────────
 * Vertical accordion: an "Episodes" heading, one collapsible season card per
 * season (header focusable, ENTER toggles), expanding into full-width episode
 * rows (16:9 thumb + SxxExx label + title + runtime + 2-line synopsis + a
 * trailing per-episode watched toggle). The numbered seasons in order, the
 * first open; the specials (season 0, first in chino-api's list) last and
 * closed (@/lib/seasons). Mirrors chino-web EpisodesList + androidtv
 * EpisodesBlock. */

function EpisodesBlock({
  seasons,
  streamToken,
  onPlayEpisode,
  onToggleEpisodeWatched,
  onEpisodeAgain,
  wrongOffered,
}: {
  seasons: Season[];
  streamToken: string;
  onPlayEpisode: (episodeId: string) => void;
  onToggleEpisodeWatched: (episodeId: string, watched: boolean) => void;
  onEpisodeAgain: (episodeId: string) => void;
  wrongOffered: boolean;
}): JSX.Element {
  return (
    <section className="mt-12 flex flex-col space-y-4">
      <h2 className="text-2xl font-semibold text-white">Episodes</h2>
      {seasonsInOrder(seasons).map((season, i) => (
        <SeasonSection
          key={season.season}
          season={season}
          streamToken={streamToken}
          initiallyExpanded={opensExpanded(i)}
          onPlayEpisode={onPlayEpisode}
          onToggleEpisodeWatched={onToggleEpisodeWatched}
          onEpisodeAgain={onEpisodeAgain}
          wrongOffered={wrongOffered}
        />
      ))}
    </section>
  );
}

function SeasonSection({
  season,
  streamToken,
  initiallyExpanded,
  onPlayEpisode,
  onToggleEpisodeWatched,
  onEpisodeAgain,
  wrongOffered,
}: {
  season: Season;
  streamToken: string;
  initiallyExpanded: boolean;
  onPlayEpisode: (episodeId: string) => void;
  onToggleEpisodeWatched: (episodeId: string, watched: boolean) => void;
  onEpisodeAgain: (episodeId: string) => void;
  wrongOffered: boolean;
}): JSX.Element {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const { ref, focused } = useFocusable({ onEnter: () => setExpanded((v) => !v) });
  return (
    <div className="overflow-hidden rounded-xl bg-surface">
      <div
        ref={ref}
        data-focused={focused}
        className={`flex cursor-default select-none items-center space-x-4 px-5 py-4 ${
          focused ? 'bg-border' : ''
        }`}
      >
        <span className="font-semibold text-white">{seasonTitle(season.season)}</span>
        <span className="flex-1 text-base text-muted">{season.episodes.length} episodes</span>
        {expanded ? (
          <ChevronDown className="h-5 w-5 text-muted" />
        ) : (
          <ChevronRight className="h-5 w-5 text-muted" />
        )}
      </div>
      {expanded
        ? season.episodes.map((ep, i) => (
            <div key={ep.id}>
              {i > 0 ? <div className="h-px w-full bg-border" /> : null}
              <EpisodeRow
                episode={ep}
                streamToken={streamToken}
                onPlay={() => onPlayEpisode(ep.id)}
                onToggleWatched={() => onToggleEpisodeWatched(ep.id, ep.watched_at == null)}
                onAgain={() => onEpisodeAgain(ep.id)}
                // One menu for a file of several episodes, on its holder's row.
                wrongColumn={!wrongOffered ? null : holderOf(ep) ? 'empty' : 'menu'}
              />
            </div>
          ))
        : null}
    </div>
  );
}

function EpisodeRow({
  episode,
  streamToken,
  onPlay,
  onToggleWatched,
  onAgain,
  wrongColumn,
}: {
  episode: Item;
  streamToken: string;
  onPlay: () => void;
  onToggleWatched: () => void;
  onAgain: () => void;
  /** How the row ends where the server takes a viewer's word (6.C31): the
   *  menu button, or its place left empty, so that the other rows' controls
   *  stay under one another. */
  wrongColumn: 'menu' | 'empty' | null;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onPlay });
  const watched = episode.watched_at != null;
  // The still, once the stream token that authorises it is there.
  const thumb = streamToken ? api.backdropUrl(episode, streamToken) : '';
  const label =
    episode.episode_number != null
      ? `S${String(episode.season_number ?? 0).padStart(2, '0')}E${String(episode.episode_number).padStart(2, '0')}`
      : null;
  const mins = episode.duration_ms ? Math.round(episode.duration_ms / 60_000) : 0;
  return (
    <div className="flex items-center space-x-4 px-4 py-3">
      <div
        ref={ref}
        data-focused={focused}
        className={`flex flex-1 cursor-default select-none items-center space-x-4 rounded-lg p-1 ${
          focused ? 'bg-border' : ''
        }`}
      >
        <div className="h-[5.625rem] w-40 shrink-0 overflow-hidden rounded-md bg-bg">
          {thumb ? <img src={thumb} alt="" className="h-full w-full object-cover" /> : null}
        </div>
        <div className="flex min-w-0 flex-1 flex-col space-y-1">
          <div className="flex items-center space-x-2">
            {label ? <span className="shrink-0 text-sm font-semibold text-accent">{label}</span> : null}
            <span className="truncate font-medium text-white">{episode.title}</span>
            {mins > 0 ? <span className="shrink-0 text-sm text-muted">{mins}m</span> : null}
          </div>
          {episode.description ? (
            <p className="line-clamp-2 text-sm text-text">{episode.description}</p>
          ) : null}
        </div>
      </div>
      <EpisodeWatchedToggle watched={watched} onToggle={onToggleWatched} focusKey={episodeWatchedKey(episode.id)} />
      {watched ? <EpisodeAgain onEnter={onAgain} focusKey={episodeAgainKey(episode.id)} /> : null}
      {wrongColumn === 'menu' ? (
        <WrongTitleMore id={episode.id} kind="episode" name={episodeName(episode)} focusKey={episodeMoreKey(episode.id)} small />
      ) : null}
      {wrongColumn === 'empty' ? <div className="h-10 w-10 shrink-0" aria-hidden="true" /> : null}
    </div>
  );
}

function EpisodeAgain({ onEnter, focusKey: key }: { onEnter: () => void; focusKey: string }): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, focusKey: key });
  return (
    <div
      ref={ref}
      data-focused={focused}
      title="mark again"
      aria-label="mark again"
      className={[
        'flex h-10 w-10 shrink-0 cursor-default select-none items-center justify-center rounded-full',
        focused ? 'bg-white text-black' : 'bg-white/10 text-muted',
      ].join(' ')}
    >
      <RotateCw className="h-5 w-5" />
    </div>
  );
}

function EpisodeWatchedToggle({
  watched,
  onToggle,
  focusKey: key,
}: {
  watched: boolean;
  onToggle: () => void;
  focusKey: string;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onToggle, focusKey: key });
  return (
    <div
      ref={ref}
      data-focused={focused}
      title={watched ? 'Mark episode as unwatched' : 'Mark episode as watched'}
      aria-label={watched ? 'Mark episode as unwatched' : 'Mark episode as watched'}
      aria-pressed={watched}
      className={[
        'flex h-10 w-10 shrink-0 cursor-default select-none items-center justify-center rounded-full',
        focused ? 'bg-white text-black' : watched ? 'bg-signal-green text-white' : 'bg-white/10 text-muted',
      ].join(' ')}
    >
      {watched ? <Check className="h-5 w-5 stroke-[3]" /> : <Eye className="h-5 w-5" />}
    </div>
  );
}

/* ───────────────────────────  more like this  ──────────────────────────────*/

function SimilarSection({
  items,
  streamToken,
}: {
  items: Item[];
  streamToken: string;
}): JSX.Element {
  return (
    <section className="mt-12" data-view-whole="">
      <h2 className="mb-4 text-2xl font-semibold text-white">More like this</h2>
      <div className="flex space-x-4 overflow-x-hidden py-3">
        {items.map((it) => (
          <SimilarCard key={it.id} item={it} streamToken={streamToken} />
        ))}
      </div>
    </section>
  );
}

function SimilarCard({ item, streamToken }: { item: Item; streamToken: string }): JSX.Element {
  const { ref, focused } = useFocusable({
    onEnter: () => openFrom(`/detail/${encodeURIComponent(item.id)}`),
    focusKey: `similar/${item.id}`,
  });
  const poster = api.posterUrl(item, streamToken || undefined);
  return (
    <div
      ref={ref}
      data-focused={focused}
      className={`w-44 shrink-0 cursor-default select-none rounded-lg bg-surface transition-transform ${
        focused ? 'scale-105' : ''
      }`}
    >
      <div className="relative h-[16.5rem] overflow-hidden rounded-lg bg-surface-2">
        {poster ? (
          <img src={poster} alt={item.title} className="h-full w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-border-2">
            <ImageIcon className="h-8 w-8" />
          </div>
        )}
      </div>
      <div className="p-3">
        <h3 className={CARD_TITLE}>{item.title}</h3>
        <div className={`mt-1 flex items-center space-x-2 ${CARD_LINE}`}>
          {item.year ? <span>{item.year}</span> : null}
          {item.rating != null ? (
            <>
              {item.year ? <span>•</span> : null}
              <span className="text-accent">{item.rating.toFixed(1)}</span>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
