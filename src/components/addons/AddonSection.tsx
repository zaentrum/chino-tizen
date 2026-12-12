// A contribution among a screen's own rows (docs/chino, addons in the apps,
// 19.5.1 and 19.5.2): a group in search, or a section on a title's screen -
// its heading, and its cards as a row of the screen or its facts. It shows
// when it is answered and holds something, and is left out with its heading
// else. It never takes the focus by itself: the person moves into it.
//
// A row comes into view whole, with its heading. Facts take no focus: they
// come into view with the row after them (@/tv/focus).
import { useLayoutEffect, useMemo } from 'react';
import type { Contribution } from '@/lib/contributions';
import { cardsShown } from '@/lib/contributionContent';
import { opensOf, reachableOpens } from '@/lib/addonPages';
import { useContributions } from '@/state/contributions';
import { openFrom } from '@/tv/returning';
import { AddonContent, useContentPlace } from './AddonPlace';
import { AddonHeading } from './AddonTemplates';

/** What the focusKey of a card of `c` among a screen's rows starts with. */
export function sectionKeyPrefix(place: 'group' | 'section', c: Pick<Contribution, 'addon' | 'key'>): string {
  return `${place}/${c.addon}/${c.key}`;
}

export function AddonSection({
  c,
  place,
  values,
  onCards,
  className = '',
}: {
  c: Contribution;
  place: 'group' | 'section';
  values: Readonly<Record<string, string>>;
  /** Told how many cards show, before they are painted: 0 while none do, and
   *  as it goes. */
  onCards: (count: number) => void;
  className?: string;
}): JSX.Element | null {
  const { shown } = useContentPlace(c, place, values);
  // A card opens a library title's screen, or a page for one thing of the
  // same addon where the person's list names it.
  const { contributions } = useContributions();
  const opens = useMemo(() => opensOf(c.addon, contributions), [c.addon, contributions]);
  const drawn = useMemo(
    () => (shown.shows === 'content' ? { content: reachableOpens(shown.content, opens), now: Date.now() } : null),
    [shown, opens],
  );
  const cards = cardsShown(shown);
  useLayoutEffect(() => {
    onCards(cards);
  }, [onCards, cards]);
  useLayoutEffect(() => () => onCards(0), [onCards]);
  if (!drawn) return null;
  const row = drawn.content.template === 'cards';
  return (
    <section
      data-place={place}
      data-view-whole={row ? '' : undefined}
      data-view-with-next={row ? undefined : ''}
      className={className}
    >
      <AddonHeading addonTitle={c.addonTitle} title={c.title} />
      <AddonContent
        content={drawn.content}
        addonTitle={c.addonTitle}
        keyPrefix={sectionKeyPrefix(place, c)}
        now={drawn.now}
        onOpen={(open) => {
          const path = opens(open);
          if (path) openFrom(path);
        }}
      />
    </section>
  );
}

export default AddonSection;
