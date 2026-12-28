// The report dialog (docs/chino, 16.4.5): where the report goes, then what
// can be wrong, the first row focused; a remote types nothing, so OK on a row
// sends the report with that as its title. A report that couldn't be sent says
// why over the rows, which stay. As chino-androidtv's ReportProblemDialog.

import { useEffect, useRef, useState } from 'react';
import { useFocusable } from '@/tv/focus';
import { Over } from '@/components/settings/lists';
import { bugReporter, REPORT_CATEGORIES } from '@/feedback/bugReporter';
import type { FeedbackResult } from '@/api/types';
import { causeOf } from '@/lib/watchlistStates';
import {
  REPORTING_OFF,
  REPORT_A_BUG,
  REPORT_ASK,
  REPORT_GOES_TO,
  REPORT_NOT_SENT,
  REPORT_SENDING,
} from '@/lib/settingsWords';

/** From when a row takes an OK, counted from the dialog's opening: a double
 *  OK on report a bug would otherwise file a report nobody read. */
export const CATEGORY_AFTER_MS = 400;

/** What a report that couldn't be sent says: a server that stopped taking
 *  reports (503), else that it couldn't, and why. */
function whyNot(error: unknown): string {
  if (error instanceof Error && error.message === 'chino-api 503') return REPORTING_OFF;
  const cause = causeOf(error).sentence;
  return cause ? `${REPORT_NOT_SENT} ${cause}` : REPORT_NOT_SENT;
}

export function ReportDialog({ onSent }: { onSent: (result: FeedbackResult) => void }): JSX.Element {
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const armed = useRef(false);
  // The dialog closed meanwhile: a report on its way says nothing.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    const timer = window.setTimeout(() => {
      armed.current = true;
    }, CATEGORY_AFTER_MS);
    return () => {
      open.current = false;
      window.clearTimeout(timer);
    };
  }, []);

  const send = (category: string): void => {
    if (!armed.current || sending) return;
    setSending(true);
    setFailed(null);
    bugReporter.reportManual({ category }).then(
      (result) => {
        if (open.current) onSent(result);
      },
      (error) => {
        if (!open.current) return;
        setSending(false);
        setFailed(whyNot(error));
      },
    );
  };

  return (
    <Over label={REPORT_A_BUG} className="tv-report">
      <div aria-hidden className="tv-report-head">
        {REPORT_A_BUG}
      </div>
      <p className="tv-report-to">{REPORT_GOES_TO}</p>
      <p
        role={failed ? 'alert' : 'status'}
        className={failed ? 'tv-report-line tv-report-failed' : 'tv-report-line'}
      >
        {failed ?? (sending ? REPORT_SENDING : REPORT_ASK)}
      </p>
      {REPORT_CATEGORIES.map((category, i) => (
        <CategoryRow key={category} name={category} first={i === 0} busy={sending} onPick={() => send(category)} />
      ))}
    </Over>
  );
}

function CategoryRow({
  name,
  first,
  busy,
  onPick,
}: {
  name: string;
  first: boolean;
  busy: boolean;
  onPick: () => void;
}): JSX.Element {
  // Once a press, so that a press begun before the dialog is spent.
  const { ref, focused } = useFocusable({ onEnter: onPick, autoFocus: first, once: true });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      aria-disabled={busy ? true : undefined}
      className="tv-report-row"
    >
      {name}
    </div>
  );
}
