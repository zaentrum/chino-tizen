// The design system's empty state of the nothing-yet kind, at its large size
// (docs/chino, notifications, figure 15.8): a line-drawn terminal window —
// a grey frame, three small dashes in its title bar, a blue chevron and a
// short grey line — above one line of words, centred, and nothing under it.
// Inline SVG: no image to load, no dependency.

export function EmptyState({ words }: { words: string }): JSX.Element {
  return (
    <div className="mt-24 flex flex-col items-center" data-empty="">
      <svg
        width="308"
        height="232"
        viewBox="0 0 308 232"
        fill="none"
        aria-hidden
        focusable="false"
        className="mb-16"
      >
        <rect x="2" y="2" width="304" height="228" stroke="#6E7787" strokeWidth="4" />
        <line x1="2" y1="36" x2="306" y2="36" stroke="#6E7787" strokeWidth="4" />
        <path d="M16 19h12M36 19h12M56 19h12" stroke="#2A3142" strokeWidth="4" />
        <path d="M48 90l34 32-34 32" stroke="#58A6FF" strokeWidth="5" strokeLinecap="square" />
        <path d="M94 142h42" stroke="#2A3142" strokeWidth="4" />
      </svg>
      <p className="font-mono text-4xl font-semibold text-fg">{words}</p>
    </div>
  );
}
