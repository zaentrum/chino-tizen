// "Play" on a series: fetch what the choice needs and pick the episode
// (@/lib/seriesPlay) — the one in progress, else the next. Shared by the
// detail page and the Home hero; the series root itself has nothing to play.

import type { Item } from './types';
import { api } from './instance';
import { isLost } from '@/lib/lostParts';
import { pickSeriesEpisode } from '@/lib/seriesPlay';
import { RESUME_FLOOR_SEC, resumeStartSec } from '@/lib/progress';

export interface SeriesPlayTarget {
  episodeId: string;
  /** The episode, when known: its SxxEyy goes on the button. */
  episode?: Item;
  /** Where the player will resume it, by its own rules; 0 = from the head. */
  resumeSec: number;
  /** A finished episode: the player is told to start over, or it would
   *  resume the position still saved for it. */
  fromStart?: boolean;
  /** Something the choice is made of got no answer (@/lib/lostParts), so it
   *  may be another once asked again: what the first such ask threw. */
  lost?: unknown;
  /** How many of its asks brought nothing, lost or refused. */
  misses: number;
}

/**
 * Resolve the episode "Play" starts for a series. `knownEpisodes` saves the
 * episode-list round trip when the caller already has it (the detail page).
 * Null when the series has nothing to play; throws what an ask threw where
 * nothing could be chosen because it got no answer.
 */
export async function resolveSeriesPlay(
  seriesId: string,
  knownEpisodes?: readonly Item[],
): Promise<SeriesPlayTarget | null> {
  let lost: unknown;
  let misses = 0;
  const or =
    <T,>(otherwise: T) =>
    (error: unknown): T => {
      misses += 1;
      if (lost === undefined && isLost(error)) lost = error;
      return otherwise;
    };
  const [episodes, continueWatching, next] = await Promise.all([
    knownEpisodes && knownEpisodes.length > 0
      ? Promise.resolve(knownEpisodes)
      : api
          .seriesEpisodes(seriesId)
          .then((seasons) => seasons.reduce<Item[]>((all, s) => all.concat(s.episodes), []))
          .catch(or([] as Item[])),
    api.continueWatching().catch(or([] as never[])),
    api.nextEpisode(seriesId).catch(or(null)),
  ]);
  let pick = pickSeriesEpisode({ seriesId, episodes, continueWatching, next });
  if (!pick) {
    if (lost !== undefined) throw lost;
    return null;
  }
  // Without the list, the next episode the server names may pass over the one
  // the viewer is in the middle of: that one's saved position says so. A
  // watched one keeps its position too (a show's mark leaves them), so it goes
  // on only where the server says it isn't watched.
  if (episodes.length === 0 && pick.resumeSec === 0 && next?.anchor && next.anchor !== pick.episodeId) {
    const [at, anchor] = await Promise.all([
      api.getProgress(next.anchor).catch(or(0)),
      api.getItem(next.anchor).catch(or(null)),
    ]);
    if (at > RESUME_FLOOR_SEC && anchor && !anchor.watched) pick = { episodeId: next.anchor, resumeSec: at };
  }
  const episode =
    episodes.find((e) => e.id === pick.episodeId) ??
    continueWatching.find((r) => r.id === pick.episodeId) ??
    (next?.next && next.next.id === pick.episodeId ? next.next : undefined);
  // A watched episode that isn't being watched again (no row in progress)
  // starts from the head, whatever position is saved for it (6.C28: a show's
  // mark leaves them).
  const listed = episodes.find((e) => e.id === pick.episodeId);
  if (pick.resumeSec === 0 && listed?.watched_at != null) {
    return { episodeId: pick.episodeId, episode, resumeSec: 0, fromStart: true, misses, ...(lost === undefined ? {} : { lost }) };
  }
  // "Resume" only when the player will resume: the episode's own saved
  // position, by the player's floor and finished rules.
  const savedSec =
    pick.resumeSec > 0 ? pick.resumeSec : await api.getProgress(pick.episodeId).catch(or(0));
  const resumeSec = resumeStartSec({ savedSec, durationSec: (episode?.duration_ms ?? 0) / 1000 });
  return { episodeId: pick.episodeId, episode, resumeSec, misses, ...(lost === undefined ? {} : { lost }) };
}
