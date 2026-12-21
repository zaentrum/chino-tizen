// The question before a manual mark as watched (change 16.C30): "When did you
// watch it?", answered with **Today**, a chosen day, or **cancel**. It looks
// as the app's own question does (@/components/dialogFaces) and stands over
// the whole screen as a layer, as the addons' question does: the focus starts
// on **Today** and stays in it, and BACK is cancel (from the day control, a
// step back to the question).
//
// The day control is three fields, day, month and year, each stepped with UP
// and DOWN and moved between with LEFT and RIGHT, then **mark as watched**
// and **cancel** at the row's end. It starts on today and can't go past it;
// a day the server still refuses is told below it.

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { useCoversTopBar } from '@/state/network';
import {
  DIALOG_SCRIM,
  QUESTION_BUTTON,
  QUESTION_BUTTON_LOOK,
  QUESTION_CARD,
  QUESTION_TITLE,
} from '@/components/dialogFaces';
import { focusKey, focusedKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';
import { isoDay, stepDay, todayOf, type Day, type DayPart } from '@/lib/watchedDay';

/** How the question ends: **Today**, a day (`YYYY-MM-DD`), or nothing. */
export interface WatchedDayAnswer {
  today: () => void;
  /** Sends the day; resolves `refused` where the server says it is later
   *  than today, `done` otherwise (the question then closes). */
  day: (iso: string) => Promise<'done' | 'refused'>;
  cancel: () => void;
}

const TODAY_KEY = 'watched-day/today';
const FIELD_KEYS: Record<DayPart, string> = { d: 'watched-day/d', m: 'watched-day/m', y: 'watched-day/y' };

function QuestionButton({
  label,
  look,
  focusKey: key,
  onEnter,
  full,
}: {
  label: string;
  look: keyof typeof QUESTION_BUTTON_LOOK;
  focusKey: string;
  onEnter: () => void;
  full?: boolean;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter, once: true, focusKey: key });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      aria-label={label}
      className={`cursor-default select-none whitespace-nowrap ${QUESTION_BUTTON} ${QUESTION_BUTTON_LOOK[look]} ${full ? 'w-full' : ''}`}
    >
      {label}
    </div>
  );
}

function Field({ part, value, width }: { part: DayPart; value: string; width: string }): JSX.Element {
  const { ref, focused } = useFocusable({ focusKey: FIELD_KEYS[part] });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="spinbutton"
      aria-valuenow={Number(value)}
      aria-valuetext={value}
      className={`flex cursor-default select-none flex-col items-center rounded-lg border px-2 py-1 ${width} ${
        focused ? 'border-accent bg-accent/20' : 'border-border-2 bg-surface-2'
      }`}
    >
      <ChevronUp className="h-5 w-5 text-muted" />
      <span className="text-xl font-semibold text-text">{value}</span>
      <ChevronDown className="h-5 w-5 text-muted" />
    </div>
  );
}

const two = (n: number): string => (n < 10 ? `0${n}` : String(n));

export function WatchedDayQuestion({ answer }: { answer: WatchedDayAnswer }): JSX.Element {
  useCoversTopBar();
  const [step, setStep] = useState<'ask' | 'day'>('ask');
  const [today] = useState<Day>(() => todayOf(new Date()));
  const [day, setDay] = useState<Day>(today);
  const [refused, setRefused] = useState(false);
  const sending = useRef(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  useRemoteKey(TVKey.BACK, () => {
    if (step === 'day') setStep('ask');
    else answer.cancel();
  });

  // UP and DOWN step the field that has the focus; elsewhere they move it.
  useRemoteKey([TVKey.UP, TVKey.DOWN], (e) => {
    if (step !== 'day') return;
    const key = focusedKey();
    const part = (Object.keys(FIELD_KEYS) as DayPart[]).filter((p) => FIELD_KEYS[p] === key)[0];
    if (!part) return;
    e.preventDefault();
    setRefused(false);
    setDay((d) => stepDay(d, part, e.keyCode === TVKey.UP ? 1 : -1, today));
  });

  useLayoutEffect(() => {
    focusKey(step === 'ask' ? TODAY_KEY : FIELD_KEYS.d);
  }, [step]);

  const send = (): void => {
    if (sending.current) return;
    sending.current = true;
    void answer.day(isoDay(day)).then((result) => {
      sending.current = false;
      if (result === 'refused' && mounted.current) setRefused(true);
    });
  };

  return (
    <div
      data-focus-layer=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="watched-day-title"
      className={`fixed left-0 top-0 flex h-full w-full items-center justify-center ${DIALOG_SCRIM}`}
    >
      <div className={`flex flex-col items-center ${QUESTION_CARD} ${step === 'day' ? '!w-[44rem]' : ''}`}>
        <h2 id="watched-day-title" className={QUESTION_TITLE}>
          When did you watch it?
        </h2>
        {step === 'ask' ? (
          <div className="mt-6 flex w-full flex-col">
            <QuestionButton label="Today" look="emphasized" focusKey={TODAY_KEY} onEnter={answer.today} full />
            <div className="mt-3 w-full">
              <QuestionButton label="choose a day" look="default" focusKey="watched-day/choose" onEnter={() => setStep('day')} full />
            </div>
            <div className="mt-3 w-full">
              <QuestionButton label="cancel" look="default" focusKey="watched-day/cancel" onEnter={answer.cancel} full />
            </div>
          </div>
        ) : (
          <div className="mt-6 flex flex-col items-center">
            <div className="flex items-center">
              <Field part="d" value={two(day.d)} width="w-20" />
              <div className="ml-3">
                <Field part="m" value={two(day.m)} width="w-20" />
              </div>
              <div className="ml-3">
                <Field part="y" value={String(day.y)} width="w-28" />
              </div>
              <div className="ml-6">
                <QuestionButton label="mark as watched" look="emphasized" focusKey="watched-day/send" onEnter={send} />
              </div>
              <div className="ml-3">
                <QuestionButton label="cancel" look="default" focusKey="watched-day/cancel" onEnter={answer.cancel} />
              </div>
            </div>
            {refused ? (
              <p role="alert" className="mt-4 text-center text-sm text-red">
                A day can&apos;t be later than today.
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
