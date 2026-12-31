// The menu button at the end of a title's row and of an episode's row, and its
// menu of one item: **wrong movie**, **wrong show** or **wrong episode**
// (6.C31; docs/chino, title actions, 6.5.5 and figure 6.18). The menu hangs
// under its button, its item a row of the app's menus (@/components/
// dialogFaces), over the page without dimming it. It is a layer of the focus
// engine: the focus opens on the item and stays in it, OK presses it and the
// menu stays, BACK closes the menu alone and the focus is on its button. It
// stands over the page's own boxes (a portal), so that a season's card doesn't
// cut it off.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Flag } from 'lucide-react';
import { MENU_LABEL, MENU_ROW, MENU_ROW_FOCUSED } from '@/components/dialogFaces';
import { itemText, menuPlace, moreFor, type Kind, type WrongShown } from '@/lib/wrongTitle';
import { useWrong, wrongTitles } from '@/state/wrongTitle';
import { focusKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';

const ITEM_KEY = 'wrong-title/item';

/** Three small squares, the menu button's sign. */
function Squares(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="currentColor" aria-hidden="true">
      <rect x="3" y="10.25" width="3.5" height="3.5" />
      <rect x="10.25" y="10.25" width="3.5" height="3.5" />
      <rect x="17.5" y="10.25" width="3.5" height="3.5" />
    </svg>
  );
}

/** The title's menu button, `small` in an episode's row. `name` is what a
 *  screen reader calls the title or the episode. */
export function WrongTitleMore({
  id,
  kind,
  name,
  focusKey: key,
  small,
}: {
  id: string;
  kind: Kind;
  name: string;
  focusKey: string;
  small?: boolean;
}): JSX.Element {
  const [open, setOpen] = useState(false);
  // Once a press: a held OK opens the menu and presses nothing in it.
  const { ref, focused } = useFocusable({ onEnter: () => setOpen(true), once: true, focusKey: key });
  const button = useRef<HTMLDivElement | null>(null);
  const attach = useCallback(
    (el: HTMLDivElement | null) => {
      button.current = el;
      ref(el);
    },
    [ref],
  );
  // Closed, the focus is on the button again.
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (wasOpen.current && !open) focusKey(key);
    wasOpen.current = open;
  }, [open, key]);
  const face = focused ? 'bg-white text-black' : small ? 'text-muted' : 'text-white';
  return (
    <>
      <div
        ref={attach}
        data-focused={focused}
        role="button"
        aria-label={moreFor(name)}
        aria-haspopup="menu"
        aria-expanded={open}
        className={`flex shrink-0 cursor-default select-none items-center justify-center rounded-full ${small ? 'h-10 w-10' : 'h-12 w-12'} ${face}`}
      >
        <Squares />
      </div>
      {open ? <Menu id={id} kind={kind} label={moreFor(name)} button={button} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function Menu({
  id,
  kind,
  label,
  button,
  onClose,
}: {
  id: string;
  kind: Kind;
  label: string;
  button: { readonly current: HTMLElement | null };
  onClose: () => void;
}): JSX.Element {
  const shown = useWrong(id);
  const text = itemText(kind, shown);
  useRemoteKey(TVKey.BACK, onClose);
  const card = useRef<HTMLDivElement>(null);
  const place = useCallback(() => {
    const el = card.current;
    if (!el || !button.current) return;
    // Measured at the screen's left, where its words have the room they need.
    el.style.left = '0px';
    const at = menuPlace(
      button.current.getBoundingClientRect(),
      el.getBoundingClientRect(),
      { width: document.documentElement.clientWidth, height: window.innerHeight },
    );
    el.style.left = `${at.left}px`;
    el.style.top = `${at.top}px`;
  }, [button]);
  // Placed anew with each draw, and where the page scrolls under it.
  useLayoutEffect(place);
  useEffect(() => {
    window.addEventListener('scroll', place, true);
    return () => window.removeEventListener('scroll', place, true);
  }, [place]);
  useLayoutEffect(() => {
    focusKey(ITEM_KEY);
  }, []);
  // A screen reader hears the item's words as they change.
  const [heard, setHeard] = useState('');
  const last = useRef(text);
  useEffect(() => {
    if (last.current === text) return;
    last.current = text;
    setHeard(text);
  }, [text]);
  return createPortal(
    <div
      ref={card}
      data-focus-layer=""
      data-wrong-menu=""
      className="fixed left-0 top-0 z-50 border border-border-2 bg-surface py-2 shadow-2xl"
      style={{ maxWidth: '34rem' }}
    >
      <div role="menu" aria-label={label}>
        <Item text={text} shown={shown} onPress={() => wrongTitles.press(id)} />
      </div>
      <p role="status" aria-live="polite" className="sr-only" data-said="wrong">
        {heard}
      </p>
    </div>,
    document.body,
  );
}

function Item({ text, shown, onPress }: { text: string; shown: WrongShown; onPress: () => void }): JSX.Element {
  // Once a press: a held OK reports once.
  const { ref, focused } = useFocusable({ onEnter: onPress, once: true, focusKey: ITEM_KEY });
  const Sign = shown.said === 'reported' ? Check : Flag;
  return (
    <div
      ref={ref}
      data-focused={focused}
      role="menuitem"
      aria-label={text}
      className={`${MENU_ROW} !flex-row items-center ${focused ? MENU_ROW_FOCUSED : ''}`}
    >
      <Sign className="mr-3 h-5 w-5 shrink-0 text-text" aria-hidden="true" />
      <span className={MENU_LABEL}>{text}</span>
    </div>
  );
}
