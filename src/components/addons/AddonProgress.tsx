// A progress in what an addon adds (docs/chino, addons in the apps, 19.6 and
// figure 19.21; 19.C21), on a list's row and on a page for one thing: the
// design system's progress bar - square, blue while it is on its way, grey
// while it waits, red where it failed - with the value line under it, and the
// failed count and the last report as facts of their own. Where the share
// isn't known there is no bar: the small loader stands before the value line
// while it is on its way. Nothing of it takes the focus. A screen reader
// hears the platform's own progress control; what is drawn says nothing
// again. Laid out with margins for the engines of older TVs.
import {
  drawsSomething,
  progressFacts,
  progressLook,
  spokenValue,
  valueLine,
  type Ago,
  type Progress,
  type ProgressState,
} from '@/lib/contributionProgress';
import { agoText } from '@/lib/contributionContent';

const TONE: Record<ProgressState, string> = {
  active: 'bg-accent',
  waiting: 'bg-muted',
  failed: 'bg-red',
};

/** The time since a report, as a list's row says how long ago. */
export const reportedAgo =
  (now: number): Ago =>
  (time) =>
    agoText(time, now);

/** The TV's language, for the numbers of a value. */
export function personsLocale(): string | undefined {
  return typeof navigator === 'undefined' ? undefined : (navigator.languages && navigator.languages[0]) || navigator.language;
}

/** A fact of a row or a progress: its label, quieter, then its value. */
export function AddonFact({ label, value, time }: { label: string; value: string; time?: string }) {
  return (
    <span className="inline-flex items-baseline whitespace-nowrap font-mono text-base" data-progress-fact={label}>
      <span className="mr-2 text-dim">{label}</span>
      {time ? (
        <time dateTime={time} className="text-fg">
          {value}
        </time>
      ) : (
        <span className="text-fg">{value}</span>
      )}
    </span>
  );
}

/** The progress as it is drawn; nothing where there is nothing to draw. */
export function AddonProgress({ progress, now, className = '' }: { progress: Progress; now: number; className?: string }) {
  const locale = personsLocale();
  if (!drawsSomething(progress, locale)) return null;
  const look = progressLook(progress);
  const line = valueLine(progress, locale);
  const facts = progressFacts(progress, locale, reportedAgo(now));
  const loader = !look.bar && look.loader;
  return (
    <div aria-hidden="true" data-progress={progress.state} className={className}>
      {look.bar ? (
        <div className="relative h-[8px] overflow-hidden bg-border-2" data-progress-bar="">
          <div
            className={`absolute left-0 top-0 h-full transition-[width] duration-200 ease-out ${TONE[look.state]}`}
            style={{ width: `${look.share}%` }}
          />
        </div>
      ) : null}
      {line || loader ? (
        <div className={`flex items-center ${look.bar ? 'mt-2' : ''}`}>
          {loader ? (
            <span data-progress-loader="" className="mr-3 inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-accent border-t-transparent" />
          ) : null}
          <span className="min-w-0 break-words font-mono text-base text-fg" data-progress-line="">
            {line}
          </span>
        </div>
      ) : null}
      {facts.length > 0 ? (
        <div className="-mr-6 mt-1 flex flex-wrap">
          {facts.map((f) => (
            <span key={f.label} className="mr-6">
              <AddonFact label={f.label} value={f.value} time={f.time} />
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** The platform's own progress control, for a screen reader alone, named by
 *  `labelledBy` - the row's or the page's title - with its value in words,
 *  "62%, 1.4 of 2.2 GB". Without a share it has no value. */
export function ProgressControl({ progress, labelledBy, now }: { progress: Progress; labelledBy: string | undefined; now: number }) {
  const text = spokenValue(progress, personsLocale(), reportedAgo(now));
  return (
    <progress
      className="sr-only"
      max={100}
      {...(progress.share !== null ? { value: progress.share } : {})}
      aria-labelledby={labelledBy}
      aria-valuetext={text}
    />
  );
}
