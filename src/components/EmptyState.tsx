// The design system's empty state (docs/chino, notifications, figure 15.8,
// and the watchlist, figures 8.12 and 8.13): a line-drawn terminal window - a
// grey frame and three small dashes in its title bar - over one line of words,
// centred. Its nothing-yet kind draws a blue chevron and a short grey line;
// its couldn't-load kind (with `error`) a line that doesn't connect. Under the
// words, where given, a sentence, a button and the details. Inline SVG: no
// image to load, no dependency.
//
// Three sizes: large for a page, the usual one in a list's place, small in a
// row's.
import { useFocusable } from '@/tv/focus';

const SIZES = {
  large: { box: 'mt-24', width: 308, height: 232, drawing: 'mb-16', title: 'text-4xl', line: 'mt-4 text-xl', button: 'h-[84px] px-14 text-2xl' },
  usual: { box: 'mt-16', width: 222, height: 167, drawing: 'mb-10', title: 'text-2xl', line: 'mt-3 text-xl', button: 'h-[84px] px-14 text-2xl' },
  small: { box: 'py-4', width: 123, height: 93, drawing: 'mb-4', title: 'text-xl', line: 'mt-2 text-lg', button: 'h-16 px-8 text-xl' },
};

export interface EmptyStateProps {
  words: string;
  size?: keyof typeof SIZES;
  error?: boolean;
  line?: string | null;
  details?: string | null;
  action?: { label: string; onEnter: () => void; focusKey?: string; autoFocus?: boolean; once?: boolean; onFocus?: () => void };
}

export function EmptyState({ words, size = 'large', error = false, line, details, action }: EmptyStateProps): JSX.Element {
  const s = SIZES[size];
  return (
    <div className={`${s.box} flex flex-col items-center text-center`} data-empty={error ? 'error' : ''}>
      <svg
        width={s.width}
        height={s.height}
        viewBox="0 0 308 232"
        fill="none"
        aria-hidden
        focusable="false"
        className={`shrink-0 ${s.drawing}`}
      >
        <rect x="2" y="2" width="304" height="228" stroke="#6E7787" strokeWidth="4" />
        <line x1="2" y1="36" x2="306" y2="36" stroke="#6E7787" strokeWidth="4" />
        <path d="M16 19h12M36 19h12M56 19h12" stroke="#2A3142" strokeWidth="4" />
        {error ? (
          <>
            <path d="M144 88l10 14 10-14" stroke="#2A3142" strokeWidth="4" />
            <path d="M30 132h80M198 132h80" stroke="#6E7787" strokeWidth="4" />
            <path d="M112 117h30v30h-30zM166 117h30v30h-30z" stroke="#F85149" strokeWidth="4" />
          </>
        ) : (
          <>
            <path d="M48 90l34 32-34 32" stroke="#58A6FF" strokeWidth="5" strokeLinecap="square" />
            <path d="M94 142h42" stroke="#2A3142" strokeWidth="4" />
          </>
        )}
      </svg>
      <p className={`font-mono font-semibold text-fg ${s.title}`}>{words}</p>
      {line ? <p className={`max-w-2xl text-muted ${s.line}`}>{line}</p> : null}
      {action ? <StateButton {...action} className={s.button} /> : null}
      {details ? <p className="mt-4 font-mono text-base text-dim">{details}</p> : null}
    </div>
  );
}

/** The design system's standard button, with its TV focus. */
function StateButton({
  label,
  onEnter,
  focusKey,
  autoFocus,
  once,
  onFocus,
  className,
}: NonNullable<EmptyStateProps['action']> & { className: string }): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, focusKey, autoFocus, once, onFocus });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      aria-label={label}
      className={`tv-focus-lift mt-6 inline-flex cursor-default select-none items-center border border-border-2 bg-surface-2 font-mono font-semibold text-fg ${className}`}
    >
      {label}
    </div>
  );
}
