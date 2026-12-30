// Home — the landing surface after auth. Mirrors chino-androidtv's
// ui/library/LibraryScreen (LibraryContent) and chino-web's HomeSection:
//
//   ┌──────┬───────────────────────────────────────────────┐
//   │ Side │ TopBar (search · notices · account)            │
//   │ Rail ├───────────────────────────────────────────────┤
//   │      │ Hero banner (auto-rotating, pauses on focus)   │
//   │      │ continue watching · next up                    │
//   │      │ recently added movies / shows                  │
//   │      │ top rated                                      │
//   │      │ By genre rails…                                │
//   └──────┴───────────────────────────────────────────────┘
//
// Data parity with both reference clients:
//   - hero pool = top-rated movies (rating>=7), fall back to recent movies;
//   - the slim /items list omits the description, so we fan out getItem(id)
//     detail fetches to fill each hero entry's overview (mirror androidtv);
//   - continue-watching is split into "continue watching" (in-progress) and
//     "next up" (server-substituted, up_next:true) shelves;
//   - "Recently added" rails request unwatched=true so finished titles drop
//     off the Home surface (Browse/Search leave it off for re-watch).
//
// D-pad interactivity is entirely the @/tv/focus engine — SideRail/TopBar and
// every card register their own focusables; the engine moves focus by geometry
// and scrolls the focused element into view, so the page just lays the rails
// out in a vertical stack. The hero's Play / More Info are focusables that pause
// the rotation while focused (a swap would destroy the focused node). BACK on
// Home exits the app (Home is the root destination, matching androidtv).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Info, Image as ImageIcon } from 'lucide-react';
import type { ContinueWatchingItem, Item } from '@/api/types';
import { api } from '@/api/instance';
import { resolveSeriesPlay } from '@/api/seriesPlay';
import { focusFirst, focusKey, focusedElement, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { openCard, openFrom } from '@/tv/returning';
import { useReturnToCard } from '@/tv/useReturnToCard';
import { navigate } from '@/router';
import { Frame } from '@/components/Frame';
import { FocusHold } from '@/components/FocusHold';
import { MediaRow } from '@/components/MediaRow';
import { Spinner } from '@/components/Spinner';
import { HOME_ROWS, hiddenInUse, rowShown } from '@/lib/homeRows';
import { homeRows, useHomeRows } from '@/state/homeRows';
import { drawInPlace, useLostParts } from '@/state/lostParts';
import { useReloadOnReturn } from '@/state/network';
import { leaveApp } from '@/tv/tizen';

// Home rails are capped at 20 (web/androidtv #150 parity) — no inline paging on
// Home; the full overview lives on the Browse screen.
const HOME_RAIL_SIZE = 20;
// Small hero pool so the pagination dots read cleanly; rotates every 12s like
// the androidtv tablet (web uses 20s; 12s matches the TV client).
const HERO_POOL_SIZE = 8;
const HERO_ROTATE_MS = 12_000;
// Number of genre rails to surface on Home. Kept small so the page doesn't
// become an endless scroll; each rail is a single unwatched=false query.
const GENRE_RAIL_COUNT = 3;
const GENRE_RAIL_SIZE = 20;
// The banner's two buttons, by their focus keys.
const HERO_PLAY = 'home/hero/play';
const HERO_MORE = 'home/hero/more';

/** One labelled rail of catalogue items (used for the genre shelves). */
interface GenreRail {
  genre: string;
  items: Item[];
}

interface HomeData {
  /** One of the main asks failed: a shelf that stands empty may be that. */
  failed: boolean;
  /** Of what "your library is empty" is made of, what the server has not
   *  answered: lost, or refused. */
  unsaid: LibraryPart[];
  /** The hero stood there as home was first drawn: only that one takes the
   *  focus by itself. */
  heroAtFirst: boolean;
  streamToken: string;
  heroPool: Item[];
  /** Random start index so a refresh doesn't always foreground the same hero. */
  heroStart: number;
  continueWatching: ContinueWatchingItem[];
  recentMovies: Item[];
  recentSeries: Item[];
  topRated: Item[];
  genreRails: GenreRail[];
}

/** The asks "your library is empty" is made of: the recent rows, and
 *  continue watching (with next up). */
type LibraryPart = 'movies' | 'shows' | 'continue';
const LIBRARY_PARTS: LibraryPart[] = ['movies', 'shows', 'continue'];

/** A row's name as 4.9 words it: the one settings' switch has. */
function rowName(id: string): string {
  return HOME_ROWS.find((r) => r.id === id)?.name ?? id;
}

/**
 * The hero <img> URL: the backdrop, else the poster. chino-api hands both back
 * origin-relative ("/api/v1/items/{id}/backdrop"); the client resolves them on
 * the configured server and adds the stream token.
 */
function heroImageUrl(item: Item, streamToken: string): string {
  return item.backdrop_url ? api.backdropUrl(item, streamToken) : api.posterUrl(item, streamToken);
}

/** Whether home has anything to show on its shelves. */
function hasShelves(d: HomeData): boolean {
  return (
    d.heroPool.length +
      d.continueWatching.length +
      d.recentMovies.length +
      d.recentSeries.length +
      d.topRated.length +
      d.genreRails.length >
    0
  );
}

export default function HomeScreen(): JSX.Element {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Hero rotation index — independent of the data fetch so the carousel keeps
  // ticking without re-querying. Seeded from data.heroStart when data arrives.
  const [heroIndex, setHeroIndex] = useState(0);
  // Pause the carousel while the hero's Play / More Info holds focus, so a swap
  // never destroys the focused node (which would dump focus onto the rail).
  // Mirrors androidtv's heroRotationPaused + web pausing on hover/focus.
  const heroPausedRef = useRef(false);

  // The rows the account switched off in settings (4.C26): the last known
  // choice draws home at once, and the server's is read as home opens.
  const hidden = hiddenInUse(useHomeRows());

  // Asks for everything again, once, when the network comes back while home
  // has nothing to show: it is not there, or what it asked for did not come.
  // With something on it, only the parts that did not come are asked again.
  const whole = !data || error !== null || (data.failed && !hasShelves(data));
  const reloads = useReloadOnReturn(whole);
  const parts = useLostParts(whole);

  useEffect(() => {
    void homeRows.read();
  }, [reloads]);

  // BACK on Home = exit the app. Home is the root destination (androidtv pops
  // the whole back stack here); there's nowhere to go back to. Guarded so it's
  // a no-op off-device (browser dev). It says so: from an open rail the app
  // is never left.
  useRemoteKey(TVKey.BACK, leaveApp, { leavesApp: true });

  useEffect(() => {
    let cancelled = false;

    // A part that came later, put where it stands.
    const draw = (patch: (d: HomeData) => Partial<HomeData>): void =>
      drawInPlace(() => setData((d) => d && { ...d, ...patch(d) }));

    // The genres of the rails, in the order the rails stand.
    const chosenGenres: string[] = [];
    const railOf = (genre: string) => (): Promise<GenreRail> =>
      api.listItems({ genre, sort: 'rating', limit: GENRE_RAIL_SIZE }).then((r) => ({ genre, items: r.items }));
    const takeRail = (rail: GenreRail): void => {
      if (rail.items.length === 0) return;
      draw((d) => ({
        genreRails: [...d.genreRails, rail].sort(
          (a, b) => chosenGenres.indexOf(a.genre) - chosenGenres.indexOf(b.genre),
        ),
      }));
    };
    const choose = (genres: Iterable<string>): string[] => {
      const added: string[] = [];
      for (const genre of Array.from(genres)) {
        if (chosenGenres.length >= GENRE_RAIL_COUNT) break;
        if (chosenGenres.indexOf(genre) >= 0) continue;
        chosenGenres.push(genre);
        added.push(genre);
      }
      return added;
    };
    const takeGenres = (genres: string[]): void => {
      for (const genre of choose(genres)) parts.want(`genre:${genre}`, railOf(genre), takeRail);
    };

    // The slim list endpoint omits the description (and the genres), so the
    // hero overview would render blank. Fan out parallel getItem(id) detail
    // fetches and copy each item's description and genres back onto the hero
    // entry (mirror androidtv). One that got no answer is asked again, and
    // put on its entry as it comes.
    const details = new Map<string, Item>();
    const detailed = (it: Item): Item => {
      const detail = details.get(it.id);
      if (!detail) return it;
      return { ...it, description: detail.description ?? it.description, genres: detail.genres ?? it.genres };
    };
    const takeDetail = (id: string) => (detail: Item | null): void => {
      if (!detail) return;
      details.set(id, detail);
      draw((d) => ({ heroPool: d.heroPool.map(detailed) }));
    };
    const withDetails = (pool: Item[]): Promise<Item[]> =>
      Promise.all(
        pool.map((it) =>
          parts
            .first<Item | null>(`detail:${it.id}`, () => api.getItem(it.id), null, takeDetail(it.id))
            .then((detail) => {
              if (detail) details.set(it.id, detail);
            }),
        ),
      ).then(() => pool.map(detailed));
    const takeHero = (pool: Item[]): void => {
      void withDetails(pool).then((heroPool) => {
        if (!cancelled) draw((d) => (d.heroPool.length > 0 ? {} : { heroPool: heroPool.map(detailed) }));
      });
    };

    // Where the pool is answered empty, a recent title stands in for it, as
    // at the load: one of a row that comes later too.
    let poolEmpty = false;
    let recent: Item[] = [];
    const standIn = (): void => {
      if (poolEmpty && recent.length > 0) takeHero(recent.slice(0, 1));
    };
    const takeRecent = (items: Item[]): void => {
      if (items.length > 0) recent = items;
      standIn();
    };

    async function load(): Promise<void> {
      setError(null);
      // A load that failed is asked again from the loading state, not from its failure.
      setData((d) => (d?.failed ? null : d));
      // Whether any of the asks below failed (the shelf then stands empty).
      let failed = false;
      const unanswered = new Set<string>();
      // One of the library's parts has come after all.
      const said = (part: LibraryPart, d: HomeData): LibraryPart[] => d.unsaid.filter((p) => p !== part);
      // One of home's asks: `fallback` where it fails, and where it got no
      // answer `take` has it once the network is back.
      const soft = <T,>(key: string, ask: () => Promise<T>, fallback: T, take: (value: T) => void): Promise<T> =>
        parts.first(
          key,
          () =>
            ask().catch((e: unknown) => {
              failed = true;
              unanswered.add(key);
              throw e;
            }),
          fallback,
          take,
        );
      const list = (p: Parameters<typeof api.listItems>[0]) => () => api.listItems(p).then((r) => r.items);
      try {
        // Fan out every Home query in parallel so the slowest single call gates
        // first paint, not the sum. Each rail is best-effort: a failed shelf
        // resolves to [] rather than blanking the whole page (chino-api can
        // return an empty body for an empty table).
        const [
          streamToken,
          recentMovies,
          recentSeries,
          topRated,
          continueWatching,
          heroPoolRaw,
          catalogueGenres,
        ] = await Promise.all([
          soft('token', () => api.streamToken(), '', (token) => draw(() => ({ streamToken: token }))),
          soft(
            'movies',
            list({ type: 'movie', sort: 'newest', unwatched: true, limit: HOME_RAIL_SIZE }),
            [] as Item[],
            (items) => {
              draw((d) => ({ recentMovies: items, unsaid: said('movies', d) }));
              takeRecent(items);
            },
          ),
          soft(
            'shows',
            list({ type: 'series', sort: 'newest', unwatched: true, limit: HOME_RAIL_SIZE }),
            [] as Item[],
            (items) => {
              draw((d) => ({ recentSeries: items, unsaid: said('shows', d) }));
              takeRecent(items);
            },
          ),
          soft(
            'top',
            list({ type: 'movie', sort: 'rating', rating_min: 8, unwatched: true, limit: HOME_RAIL_SIZE }),
            [] as Item[],
            (items) => draw(() => ({ topRated: items })),
          ),
          soft(
            'continue',
            () => api.continueWatching(),
            [] as ContinueWatchingItem[],
            (items) => draw((d) => ({ continueWatching: items, unsaid: said('continue', d) })),
          ),
          // Hero pool: top-rated movies (rating>=7) so the carousel always
          // foregrounds something good. Fall back below to recent items.
          soft(
            'hero',
            () =>
              list({ type: 'movie', sort: 'rating', rating_min: 7, unwatched: true, limit: HERO_POOL_SIZE })().then(
                (items) => {
                  poolEmpty = items.length === 0;
                  return items;
                },
              ),
            [] as Item[],
            (pool) => (pool.length > 0 ? takeHero(pool) : standIn()),
          ),
          soft('genres', () => api.genres(), [] as string[], takeGenres),
        ]);
        if (cancelled) return;

        // Hero pool falls back to the recent movies/series when the rating
        // query came back empty (small or freshly-scanned library).
        const rawPool =
          heroPoolRaw.length > 0
            ? heroPoolRaw
            : [...recentMovies, ...recentSeries].slice(0, 1);
        // With a hero to show, a lost pool is not asked for again.
        if (rawPool.length > 0) parts.drop('hero');

        const heroPool = await withDetails(rawPool);
        if (cancelled) return;

        // A few genre rails — some breadth without an endless scroll. List
        // rows carry no genres (only an item's detail does), so they come from
        // the hero titles' details, then the catalogue's genre list; each rail
        // is a single best-effort query.
        const genrePool = new Set<string>();
        for (const it of heroPool) {
          for (const g of it.genres ?? []) genrePool.add(g);
        }
        for (const g of catalogueGenres) genrePool.add(g);
        const genreRails = (
          await Promise.all(
            choose(genrePool).map((genre) =>
              parts.first(`genre:${genre}`, railOf(genre), { genre, items: [] as Item[] }, takeRail),
            ),
          )
        ).filter((rail) => rail.items.length > 0);
        if (cancelled) return;

        const heroStart =
          heroPool.length >= 2 ? Math.floor(Math.random() * heroPool.length) : 0;

        setData({
          failed,
          unsaid: LIBRARY_PARTS.filter((p) => unanswered.has(p)),
          heroAtFirst: heroPool.length > 0,
          streamToken,
          heroPool,
          heroStart,
          continueWatching,
          recentMovies,
          recentSeries,
          topRated,
          genreRails,
        });
        setHeroIndex(heroStart);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Failed to load library');
      }
    }

    void load();
    return () => {
      cancelled = true;
      parts.clear();
    };
  }, [reloads]);

  // Hero rotation ticker — advances heroIndex every HERO_ROTATE_MS unless the
  // hero buttons hold focus (heroPausedRef). Kept independent of the data fetch.
  const poolSize = data?.heroPool.length ?? 0;
  useEffect(() => {
    if (poolSize < 2) return;
    const id = window.setInterval(() => {
      if (heroPausedRef.current) return;
      setHeroIndex((i) => (i + 1) % poolSize);
    }, HERO_ROTATE_MS);
    return () => window.clearInterval(id);
  }, [poolSize]);

  // The hero's Play: a movie plays itself; a series plays its episode in
  // progress, else the next one (the series root has nothing to play). The
  // hero pool falls back to recent shows on a small library.
  const resolvingPlayRef = useRef(false);
  const playHero = useCallback((it: Item) => {
    if (it.type !== 'series') {
      navigate(`/player/${encodeURIComponent(it.id)}`);
      return;
    }
    if (resolvingPlayRef.current) return;
    resolvingPlayRef.current = true;
    const toDetail = `/detail/${encodeURIComponent(it.id)}`;
    void resolveSeriesPlay(it.id)
      .then((t) =>
        navigate(t ? `/player/${encodeURIComponent(t.episodeId)}${t.fromStart ? '?startover=1' : ''}` : toDetail),
      )
      .catch(() => navigate(toDetail))
      .finally(() => {
        resolvingPlayRef.current = false;
      });
  }, []);

  // Split the continue-watching feed into in-progress (Continue Watching) and
  // server-substituted (Next Up) shelves — mirrors web/androidtv.
  const { cwRows, nextUpRows } = useMemo(() => {
    const cw = data?.continueWatching ?? [];
    return {
      cwRows: cw.filter((it) => !it.up_next),
      nextUpRows: cw.filter((it) => it.up_next),
    };
  }, [data?.continueWatching]);

  // With rows and no hero, the first item takes the focus where nothing has it.
  const contentRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (data?.heroPool.length === 0 && focusedElement() === null && contentRef.current) focusFirst(contentRef.current);
  }, [data]);

  // The rows of cards as they are drawn, in their order. A row switched off in
  // settings, or with nothing in it, is not one of them.
  const shelves = !data
    ? []
    : [
        ...(
          [
            ['continue-watching', cwRows],
            ['next-up', nextUpRows],
            ['recently-added-movies', data.recentMovies],
            ['recently-added-shows', data.recentSeries],
            ['top-rated', data.topRated],
          ] as [string, Item[]][]
        ).map(([id, items]) => ({ id, title: rowName(id), mono: true, items: rowShown(hidden, id) ? items : [] })),
        ...data.genreRails.map((r) => ({ id: `genre:${r.genre}`, title: r.genre, mono: false, items: r.items })),
      ].filter((shelf) => shelf.items.length > 0);

  // BACK from a title's page opened here: the focus goes back to its card, or
  // to the banner's button.
  useReturnToCard(
    !!data && !(data.failed && !hasShelves(data)),
    (row) => {
      const ids = shelves.find((shelf) => shelf.id === row)?.items.map((item) => item.id) ?? [];
      // A row that didn't come is asked again; a genre's may come after the rest.
      return { ids, coming: ids.length === 0 && (!!data?.failed || row.indexOf('genre:') === 0) };
    },
    () => focusKey(HERO_PLAY) || (!!contentRef.current && focusFirst(contentRef.current)),
  );

  if (!data && !error) {
    return (
      <Frame current="home" grows>
        <FocusHold>
          <Spinner label="Loading library…" />
        </FocusHold>
      </Frame>
    );
  }

  // What was asked for did not come: that is not an empty library.
  if (!data || (data.failed && !hasShelves(data))) {
    return (
      <Frame current="home" grows>
        <FocusHold className="flex flex-1 flex-col">
          <div className="flex flex-1 items-center justify-center p-12 text-center text-muted">
            Couldn’t load the library
          </div>
        </FocusHold>
      </Frame>
    );
  }

  const hero = data.heroPool[heroIndex] ?? data.heroPool[0];

  // Titles in the library, no hero, and every row that has titles switched
  // off (4.C26): nothing to show, so the page says why and where to change it.
  const populated = [
    ['continue-watching', cwRows.length],
    ['next-up', nextUpRows.length],
    ['recently-added-movies', data.recentMovies.length],
    ['recently-added-shows', data.recentSeries.length],
    ['top-rated', data.topRated.length],
  ].filter(([, n]) => (n as number) > 0);
  if (
    !hero &&
    data.genreRails.length === 0 &&
    populated.length > 0 &&
    populated.every(([id]) => !rowShown(hidden, id as string))
  ) {
    return (
      <Frame current="home" grows>
        <NothingOnHome />
      </Frame>
    );
  }

  return (
    <Frame current="home" grows>
      {/* The page scrolls as a whole, the rail and the TopBar with it: the
          focus engine's scrollIntoView walks DOWN past the visible region. */}
      <div ref={contentRef} className="min-h-0 flex-1 overflow-y-auto px-8 pb-12 pt-6" data-page-content="">
        {hero ? (
          <Hero
            item={hero}
            autoFocus={data.heroAtFirst}
            streamToken={data.streamToken}
            index={heroIndex}
            count={data.heroPool.length}
            onPlay={() => playHero(hero)}
            onMoreInfo={() => openFrom(`/detail/${hero.id}`)}
            onFocusWithin={(focused) => {
              heroPausedRef.current = focused;
            }}
          />
        ) : null}

        {shelves.map((shelf) => (
          <MediaRow
            key={shelf.id}
            row={shelf.id}
            title={shelf.title}
            mono={shelf.mono}
            items={shelf.items}
            streamToken={data.streamToken}
            onSelect={(item, at) => openCard(`/detail/${item.id}`, shelf.id, item.id, at)}
          />
        ))}

        {/* Library-empty fallback — the core rails were answered, and empty. */}
        {data.unsaid.length === 0 &&
        data.recentMovies.length === 0 &&
        data.recentSeries.length === 0 &&
        cwRows.length === 0 &&
        nextUpRows.length === 0 ? (
          // With no shelf at all there is nothing else to give the focus to.
          hasShelves(data) ? (
            <NothingThere />
          ) : (
            <FocusHold>
              <NothingThere />
            </FocusHold>
          )
        ) : null}
      </div>
    </Frame>
  );
}

/* ──────────────────────────────  Hero banner  ──────────────────────────── */

interface HeroProps {
  item: Item;
  /** Play takes the focus as the banner appears. */
  autoFocus: boolean;
  streamToken: string;
  index: number;
  count: number;
  onPlay: () => void;
  onMoreInfo: () => void;
  /** Fired true while either hero button holds focus (pauses rotation). */
  onFocusWithin: (focused: boolean) => void;
}

/**
 * Hero banner — backdrop anchored right with a left-to-transparent gradient over
 * the image (the chino-web / androidtv HeroSection layout), title + meta + a
 * 3-line overview top-left, and the Play / More Info buttons bottom-left. Both
 * buttons are focus engine focusables; while either holds focus the carousel is
 * paused via onFocusWithin so a rotation never swaps the focused node away.
 */
function Hero({
  item,
  autoFocus,
  streamToken,
  index,
  count,
  onPlay,
  onMoreInfo,
  onFocusWithin,
}: HeroProps): JSX.Element {
  // Each button reports focus; the banner is "focused-within" if either is.
  const play = useFocusable({
    onEnter: onPlay,
    // Not from where the person put it while home loaded.
    autoFocus: autoFocus ? 'if-free' : false,
    onFocus: () => onFocusWithin(true),
    focusKey: HERO_PLAY,
  });
  const moreInfo = useFocusable({
    onEnter: onMoreInfo,
    onFocus: () => onFocusWithin(true),
    focusKey: HERO_MORE,
  });

  // The focus engine only fires onFocus on gain; this clears the pause when
  // neither button is focused (i.e. focus stepped down to a shelf). It says
  // what is so, not only that it ended: a button given the focus as the banner
  // is first drawn (the way back to More Info) keeps the banner paused.
  useEffect(() => {
    onFocusWithin(play.focused || moreInfo.focused);
  }, [play.focused, moreInfo.focused, onFocusWithin]);

  const image = heroImageUrl(item, streamToken);
  const ratingLabel = item.rating != null ? item.rating.toFixed(1) : undefined;

  return (
    <div className="relative mb-8 h-[28rem] w-full overflow-hidden rounded-xl bg-black">
      {/* Backdrop — anchored to the right 60%, cropped; gradient masks the left. */}
      {image ? (
        <img
          src={image}
          alt=""
          aria-hidden
          className="absolute right-0 top-0 h-full w-[60%] object-cover"
        />
      ) : (
        <div className="absolute right-0 top-0 flex h-full w-[60%] items-center justify-center text-border-2">
          <ImageIcon className="h-12 w-12" />
        </div>
      )}
      {/* Left black-to-transparent mask: opaque for the text inset, fading by
          ~64% (matches web's mask-image: linear-gradient(to left, …)). */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'linear-gradient(to right, #000 0%, #000 40%, rgba(0,0,0,0) 64%, rgba(0,0,0,0) 100%)',
        }}
      />

      {/* Title + meta + overview — top-left. */}
      <div className="absolute left-12 top-12 max-w-[30rem]">
        <h1 className="text-5xl font-extrabold leading-tight text-white line-clamp-2">
          {item.title}
        </h1>
        <div className="mt-3 flex items-center space-x-3 text-lg text-white">
          {item.year ? <span>{item.year}</span> : null}
          {ratingLabel ? (
            <span className="rounded bg-accent px-2 py-0.5 text-sm font-semibold text-white">
              {ratingLabel}
            </span>
          ) : null}
        </div>
        {item.description ? (
          <p className="mt-4 text-lg leading-relaxed text-text line-clamp-3">
            {item.description}
          </p>
        ) : null}
      </div>

      {/* Play + More Info — bottom-left, above the pagination dots. */}
      <div className="absolute bottom-16 left-12 flex items-center space-x-4">
        <button
          ref={play.ref}
          type="button"
          data-focused={play.focused}
          className={`flex items-center rounded-lg px-6 py-3 text-lg font-semibold text-white outline-none transition-colors ${
            play.focused ? 'bg-accent' : 'bg-accent'
          }`}
        >
          <Play className="mr-2 h-5 w-5" />
          Play
        </button>
        <button
          ref={moreInfo.ref}
          type="button"
          data-focused={moreInfo.focused}
          className={`flex items-center rounded-lg px-6 py-3 text-lg font-semibold text-white outline-none transition-colors ${
            moreInfo.focused ? 'bg-white/30' : 'bg-white/20'
          }`}
        >
          <Info className="mr-2 h-5 w-5" />
          More Info
        </button>
      </div>

      {/* Pagination dots — bottom-left, below the buttons. Non-interactive. */}
      {count > 1 ? (
        <div className="absolute bottom-6 left-12 flex items-center space-x-1.5">
          {Array.from({ length: count }).map((_, i) => (
            <span
              key={i}
              className={`h-2 w-2 rounded-full ${
                i === index ? 'bg-white' : 'bg-white/30'
              }`}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* ────────────────────────────  Nothing there  ───────────────────────────── */

function NothingThere(): JSX.Element {
  return (
    <div className="flex items-center justify-center p-16 text-center text-muted">
      Your library is empty. Add titles on your server to see them here.
    </div>
  );
}

/* ───────────────────────  Every row switched off  ──────────────────────── */

/** The design system's nothing-yet empty state (4.C26, 4.8): the button has
 *  the focus, as home has no Play button or card to take it. */
function NothingOnHome(): JSX.Element {
  const { ref, focused } = useFocusable({
    onEnter: () => navigate('/settings?group=home'),
    autoFocus: true,
  });
  return (
    <div className="flex flex-1 flex-col items-center justify-center p-12 text-center">
      <h2 className="text-3xl font-semibold">nothing on home</h2>
      <p className="mt-3 text-lg text-muted">Every row is switched off in settings.</p>
      <button
        ref={ref}
        type="button"
        data-focused={focused}
        className={`mt-8 rounded-lg px-6 py-3 text-lg font-semibold outline-none ${
          focused ? 'bg-accent text-bg ring-2 ring-accent' : 'bg-surface-2 text-text'
        }`}
      >
        manage home
      </button>
    </div>
  );
}
