// What a player shows where it may not play (spec/chino/errors.md, When an
// account's limits refuse, change 17.C16): the dialog **playing elsewhere**,
// and in the player's place **this stream was stopped** or **this title isn't
// in the library anymore**. None of them is a failure: nothing is reported and
// nothing is tried again.
//
// The dialog is the app's own (@/components/dialogFaces); the two screens are
// the design system's empty state with its error drawing.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useCoversTopBar } from '@/state/network';
import { QUESTION_BUTTON, QUESTION_BUTTON_LOOK, QUESTION_CARD } from '@/components/dialogFaces';
import {
  couldntStop,
  elsewhereSentence,
  PLAY_SESSION_WORDS,
  sinceWords,
  stopLabel,
} from '@/lib/playSessionWords';
import type { PlayingSession } from '@/lib/playSession';
import { focusKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';

const CANCEL_KEY = 'play-elsewhere/cancel';

export type StopResult = { ok: true } | { ok: false; status: number | null };

function DialogButton({
  label,
  name,
  focusKey: key,
  onEnter,
  busy,
}: {
  label: string;
  /** What it is called where it is read out, where that is more. */
  name?: string;
  focusKey: string;
  onEnter: () => void;
  busy?: boolean;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, once: true, focusKey: key });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      aria-label={name ?? label}
      aria-busy={busy || undefined}
      className={`shrink-0 cursor-default select-none whitespace-nowrap ${QUESTION_BUTTON} ${QUESTION_BUTTON_LOOK.default}`}
    >
      {busy ? <Loader2 className="mr-2 h-5 w-5 animate-spin" aria-hidden /> : null}
      {label}
    </div>
  );
}

/** The dialog before a title the account may not start yet: the streams that
 *  play, each with **stop**, and **cancel**, where the focus starts. */
export function PlayingElsewhere({
  maxStreams,
  sessions,
  onStop,
  onCancel,
}: {
  maxStreams: number;
  sessions: PlayingSession[];
  /** Stops that stream; the session is opened again where it went. */
  onStop: (id: string) => Promise<StopResult>;
  onCancel: () => void;
}): JSX.Element {
  useCoversTopBar();
  const [stopping, setStopping] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useRemoteKey(TVKey.BACK, (e) => {
    e.preventDefault();
    onCancel();
  });

  // Where the focus starts, and where it goes when the row that had it is gone.
  const rows = sessions.map((s) => s.id).join(' ');
  useLayoutEffect(() => {
    focusKey(CANCEL_KEY);
  }, [rows]);

  const stop = (id: string): void => {
    // One at a time.
    if (stopping) return;
    setStopping(id);
    setFailure(null);
    void onStop(id).then((result) => {
      if (!mounted.current) return;
      setStopping(null);
      if (!result.ok) setFailure(couldntStop(result.status));
    });
  };

  return (
    <div
      data-focus-layer=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="play-elsewhere-title"
      className="fixed left-0 top-0 flex h-full w-full items-center justify-center bg-black"
    >
      {/* Laid out as Android TV's: from the left, **cancel** under the rows. */}
      <div className={`flex flex-col ${QUESTION_CARD} !w-[52rem]`}>
        <h2 id="play-elsewhere-title" className="font-mono text-3xl font-semibold text-fg">
          {PLAY_SESSION_WORDS.elsewhere}
        </h2>
        <p className="mt-4 text-lg text-text">{elsewhereSentence(maxStreams)}</p>
        <ul className="mt-2 max-h-[30rem] overflow-y-auto p-1">
          {sessions.map((s) => {
            const device = s.device?.name ?? '';
            const title = s.title ?? '';
            const since = sinceWords(s.startedAt, s.state);
            return (
              <li key={s.id} className="flex items-center py-2">
                <div className="mr-4 min-w-0 flex-1">
                  <p className="truncate font-mono text-lg text-fg">{device}</p>
                  {title ? <p className="truncate text-base text-text">{title}</p> : null}
                  {since ? <p className="text-sm text-muted">{since}</p> : null}
                </div>
                <DialogButton
                  label={PLAY_SESSION_WORDS.stop}
                  name={stopLabel(device, title)}
                  focusKey={`play-elsewhere/stop/${s.id}`}
                  busy={stopping === s.id}
                  onEnter={() => stop(s.id)}
                />
              </li>
            );
          })}
        </ul>
        {failure ? (
          <p role="alert" className="mt-4 rounded-lg border border-red px-4 py-3 text-base text-red">
            {failure}
          </p>
        ) : null}
        <div className="mt-4 flex px-1">
          <DialogButton label={PLAY_SESSION_WORDS.cancel} focusKey={CANCEL_KEY} onEnter={onCancel} />
        </div>
      </div>
    </div>
  );
}

/** The player's place where there is nothing to play: the design system's
 *  empty state with its error drawing, what happened, and **back**. */
export function PlayEnded({
  title,
  line,
  onBack,
}: {
  title: string;
  line?: string;
  onBack: () => void;
}): JSX.Element {
  useRemoteKey(TVKey.BACK, (e) => {
    e.preventDefault();
    onBack();
  });
  const { ref, focused } = useFocusable({ onEnter: onBack, autoFocus: true, once: true });
  return (
    <div className="flex h-screen w-full flex-col items-center justify-center bg-black px-16 text-center">
      <svg width="308" height="232" viewBox="0 0 308 232" fill="none" aria-hidden focusable="false" className="mb-16">
        <rect x="2" y="2" width="304" height="228" stroke="#6E7787" strokeWidth="4" />
        <line x1="2" y1="36" x2="306" y2="36" stroke="#6E7787" strokeWidth="4" />
        <path d="M16 19h12M36 19h12M56 19h12" stroke="#2A3142" strokeWidth="4" />
        <path d="M144 88l10 14 10-14" stroke="#2A3142" strokeWidth="4" />
        <path d="M30 132h80M198 132h80" stroke="#6E7787" strokeWidth="4" />
        <path d="M112 117h30v30h-30zM166 117h30v30h-30z" stroke="#F85149" strokeWidth="4" />
      </svg>
      <h1 className="font-mono text-4xl font-semibold text-fg">{title}</h1>
      {line ? <p className="mt-4 max-w-2xl text-xl text-muted">{line}</p> : null}
      <div
        ref={ref}
        data-focused={focused}
        role="button"
        className={`tv-focus-lift mt-6 inline-flex h-[84px] cursor-default select-none items-center border px-14 font-mono text-2xl font-semibold ${QUESTION_BUTTON_LOOK.emphasized}`}
      >
        {PLAY_SESSION_WORDS.back}
      </div>
    </div>
  );
}
