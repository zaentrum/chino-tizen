// What settings are drawn from: the column, a group under its heading, and the
// rows and controls of a group (docs/chino, 16.3 and 16.3.4, change 16.C36),
// as chino-androidtv's ui/settings/SettingRows.kt draws them. A setting is a
// name and its value or status, with no text explaining it. Sizes are CSS px
// on the 1920 the app draws (index.css, "settings"); 16.C35 puts a switch
// after its name, and the whole line takes the press.
//
// Every control acts once a press: a held OK neither flips a switch again and
// again nor picks in a list it has just opened.

import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Frame } from '@/components/Frame';
import { RAIL_SETTINGS_KEY } from '@/components/SideRail';
import { focusFirst, focusKey, focusedElement, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';

/** LEFT and RIGHT on a page of settings, in reading order as
 *  chino-androidtv's: RIGHT to the next control and LEFT to the one before,
 *  never to whatever lies nearest; nothing past the last; LEFT from the first
 *  goes to the rail's Settings, and the rail's RIGHT onto the first. */
export function useReadingOrder(): void {
  useRemoteKey([TVKey.LEFT, TVKey.RIGHT], (e) => {
    const at = focusedElement();
    const column = document.querySelector('[data-settings-column]');
    if (!at || !column) return;
    const left = (e.keyCode || e.which) === TVKey.LEFT;
    const controls = column.querySelectorAll<HTMLElement>('[data-focusable]');
    let to: HTMLElement | undefined;
    if (column.contains(at)) {
      const i = Array.prototype.indexOf.call(controls, at) as number;
      to = controls[left ? i - 1 : i + 1];
      e.preventDefault();
      if (left && i === 0) focusKey(RAIL_SETTINGS_KEY);
    } else if (!left && at.closest('[data-focus-own-column]')) {
      to = controls[0];
      if (to) e.preventDefault();
    }
    if (to) focusFirst(to);
  });
}

/** A page of settings in the frame: the rail and the top bar stay, and the
 *  page scrolls under them. It is read line by line (UP and DOWN go to the
 *  next line of controls), and what is `over` it lies over the whole screen. */
export function SettingsPage({
  children,
  over,
  wide,
}: {
  children: ReactNode;
  over?: ReactNode;
  /** The history's column is wider than settings' rows. */
  wide?: boolean;
}): JSX.Element {
  return (
    <Frame current="settings" layer={over}>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={`tv-settings${wide ? ' tv-settings-wide' : ''}`} data-focus-lines="" data-settings-column="">
          {children}
        </div>
      </div>
    </Frame>
  );
}

/** A group: its name as the heading, its rows under it. A focused row brings
 *  the whole group into view where it fits. */
export function Group({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  return (
    <section className="tv-group" data-view-whole="">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

/** A row that opens something: its name and a chevron after it. */
export function LinkRow({
  name,
  focusKey,
  onOpen,
  children,
  account,
}: {
  /** The row's name; with `children` drawn in its place, what it is heard as. */
  name: string;
  focusKey: string;
  onOpen: () => void;
  /** Drawn in place of the name: the account's avatar, name and address. */
  children?: ReactNode;
  account?: boolean;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onOpen, focusKey, once: true });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      aria-label={children ? name : undefined}
      className={`tv-row${account ? ' tv-row-account' : ''}`}
    >
      {children ?? <span className="tv-row-name">{name}</span>}
      <ChevronRight aria-hidden className="tv-row-chevron" />
    </div>
  );
}

/** A switch after its name (16.C35): the whole row takes the focus and the
 *  press. While the value is read or saved (`busy`) it shows what is known
 *  and takes no press. */
export function SwitchRow({
  name,
  on,
  busy,
  focusKey,
  onChange,
}: {
  name: string;
  on: boolean;
  busy?: boolean;
  focusKey?: string;
  onChange: (on: boolean) => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({
    onEnter: () => (busy ? undefined : onChange(!on)),
    focusKey,
    once: true,
  });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="switch"
      aria-label={name}
      aria-checked={on}
      aria-busy={busy ? true : undefined}
      className="tv-row"
    >
      <span className="tv-row-name">{name}</span>
      <span aria-hidden className="tv-switch" data-on={on ? '' : undefined}>
        <span />
      </span>
    </div>
  );
}

/** A select: its name, and under it a box with the value it is set to. OK
 *  opens the list of values. */
export function SelectRow({
  name,
  value,
  focusKey,
  short,
  onOpen,
}: {
  name: string;
  value: string;
  focusKey: string;
  /** A box as wide as a short value needs, not the column's width. */
  short?: boolean;
  onOpen: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onOpen, focusKey, once: true });
  return (
    <div className="tv-select-block">
      <div aria-hidden className="tv-select-name">
        {name}
      </div>
      <div
        ref={ref}
        data-focused={focused}
        role="button"
        aria-haspopup="listbox"
        aria-label={`${name}, ${value}`}
        className={`tv-select${short ? ' tv-select-short' : ''}`}
      >
        <span className="tv-select-value">{value}</span>
        <ChevronDown aria-hidden className="tv-select-chevron" />
      </div>
    </div>
  );
}

/** A name and its value, with nothing to press. `focusable` where the row is
 *  one of a group that can be taller than the screen: it takes the focus so
 *  that DOWN walks the rows into view, and OK does nothing on it. */
export function ValueRow({ name, value, focusable }: { name: string; value: string; focusable?: boolean }): JSX.Element {
  if (focusable) return <FocusableValueRow name={name} value={value} />;
  return (
    <div className="tv-row tv-row-value">
      <span className="tv-row-name">{name}</span>
      <span className="tv-value">{value}</span>
    </div>
  );
}

function FocusableValueRow({ name, value }: { name: string; value: string }): JSX.Element {
  const { ref, focused } = useFocusable({});
  return (
    <div ref={ref} data-focused={focused} role="group" aria-label={`${name}, ${value}`} className="tv-row tv-row-value">
      {/* A name from a server is plain text, shown as text. */}
      <span className="tv-row-name">{name}</span>
      <span className="tv-value">{value}</span>
    </div>
  );
}

/** What couldn't be saved, under the setting it is of (16.8). */
export function Banner({ text }: { text: string }): JSX.Element {
  return (
    <p role="alert" data-banner="" className="tv-banner">
      {text}
    </p>
  );
}

/** A group's buttons, side by side. */
export function Buttons({ children }: { children: ReactNode }): JSX.Element {
  return <div className="tv-buttons">{children}</div>;
}

export function Button({
  label,
  icon,
  focusKey,
  autoFocus,
  warning,
  onPress,
}: {
  label: string;
  icon?: ReactNode;
  focusKey?: string;
  autoFocus?: boolean;
  /** Drawn in the warning colour: what can't be taken back. */
  warning?: boolean;
  onPress: () => void;
}): JSX.Element {
  const { ref, focused } = useFocusable({ onEnter: onPress, focusKey, autoFocus, once: true });
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="button"
      className={`tv-button${warning ? ' tv-button-warning' : ''}`}
    >
      {icon ? (
        <span aria-hidden className="tv-button-icon">
          {icon}
        </span>
      ) : null}
      {label}
    </div>
  );
}
