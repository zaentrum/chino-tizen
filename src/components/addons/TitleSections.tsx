// The sections of the server's addons on a title's screen (docs/chino,
// addons in the apps, 19.5.2, figure 19.6; @/lib/titleSections): after "more
// like this", or last on the screen. Mounted once the screen's own parts
// show, and asked then.
import { useMemo } from 'react';
import { useContributions } from '@/state/contributions';
import { sectionValues, titleSectionsOf } from '@/lib/titleSections';
import { AddonSection } from './AddonSection';

export function TitleSections({
  titleId,
  onCards,
}: {
  /** The catalog id they are asked for (@/lib/titleSections sectionTitleId). */
  titleId: string;
  /** Told as a section's cards show, or go. */
  onCards: () => void;
}): JSX.Element {
  const { contributions } = useContributions();
  const sections = useMemo(() => titleSectionsOf(contributions), [contributions]);
  return (
    <div>
      {sections.map((c) => (
        <AddonSection
          // With the title: a section of the title before never shows for the
          // next. Today the key changes nothing - the screen is reused for
          // another title (App.tsx), but draws no sections while that loads -
          // and it keeps so if that changes.
          key={`${c.addon}/${c.key} ${titleId}`}
          c={c}
          place="section"
          values={sectionValues(titleId)}
          onCards={onCards}
          className="mt-12"
        />
      ))}
    </div>
  );
}

export default TitleSections;
