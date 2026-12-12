// The groups of the server's addons in search (docs/chino, addons in the
// apps, 19.5.1, figure 19.3; @/lib/searchGroups): after the library's own
// results, or under its message where it has none to show, asked with the
// same words and never holding them back.
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useContributions } from '@/state/contributions';
import { TV_TIMERS } from '@/lib/contributionContent';
import type { Contribution } from '@/lib/contributions';
import { counted, groupKey, groupWords, libraryDoneFor, saidFor, searchGroupsOf, wordsPause, type GroupCounts } from '@/lib/searchGroups';
import { AddonSection } from './AddonSection';

/** One group, asked with `words`. */
function Group({ c, words, onCount }: { c: Contribution; words: string; onCount: (key: string, count: number) => void }): JSX.Element {
  const key = groupKey(c, words);
  const onCards = useCallback((count: number) => onCount(key, count), [onCount, key]);
  return <AddonSection c={c} place="group" values={{ words }} onCards={onCards} className="mt-8" />;
}

export function SearchGroups({
  query,
  searchedFor,
  onShown,
}: {
  query: string;
  /** The words the library's search is done for, whatever it found; null
   *  while it is under way. A screen reader hears the groups after it. */
  searchedFor: string | null;
  /** Told how many groups show, as it changes. */
  onShown: (groups: number) => void;
}): JSX.Element {
  const { contributions } = useContributions();
  const groups = useMemo(() => searchGroupsOf(contributions), [contributions]);

  const [words, setWords] = useState<string | null>(null);
  const pause = useMemo(() => wordsPause(setWords, TV_TIMERS), []);
  useEffect(() => pause.typed(query), [pause, query]);
  useEffect(() => () => pause.stop(), [pause]);

  const [counts, setCounts] = useState<GroupCounts>({});
  const onCount = useCallback((key: string, count: number) => setCounts((was) => counted(was, key, count)), []);
  const showing = Object.keys(counts).length;
  useLayoutEffect(() => {
    onShown(showing);
  }, [onShown, showing]);

  const [doneFor, setDoneFor] = useState<string | null>(null);
  const done = searchedFor !== null && groupWords(searchedFor) === words;
  const nowDoneFor = libraryDoneFor(doneFor, words, done);
  useEffect(() => {
    setDoneFor(nowDoneFor);
  }, [nowDoneFor]);

  return (
    <>
      {words === null ? null : groups.map((c) => <Group key={groupKey(c, words)} c={c} words={words} onCount={onCount} />)}
      <p role="status" aria-live="polite" className="sr-only" data-said="groups">
        {saidFor(groups, words, counts, nowDoneFor !== null)}
      </p>
    </>
  );
}

export default SearchGroups;
