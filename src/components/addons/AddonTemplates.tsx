// The five templates the TV draws an addon's content with (docs/chino, addons
// in the apps, 19.5 and 19.6), at the TV's size and in its focus style:
// cards, facts, rows, list and detail, as chino-web draws them and Android
// TV sizes them. Each draws what its content holds and nothing it wasn't
// given a field for; every text an addon wrote is shown as it wrote it, as
// text. Where a card or a row leads, and what an action does, are the
// slot's: the templates hand them on.
//
// The focus: every card of a line takes it, so a line is moved through card
// by card; a list's row takes it as a whole; facts take none. Where it
// starts is the slot's to say (`focusFirst`): the first card of the first
// row of a page, the first row of a list, the first action of a page for one
// thing, else its first card.
//
// The space between things is margins, and a poster's shape a padding or a
// height: the engines of older TVs know neither `gap` in a flex box nor
// `aspect-ratio`.
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Check, Circle, CircleX, Info, TriangleAlert } from 'lucide-react';
import { focusKey as giveFocus, focusedElement, useFocusable } from '@/tv/focus';
import { OWN_PLACES, cardFace, cardPlaces, type CardPlaces } from '@/lib/addonCards';
import { CARD_LINE, CARD_TITLE, ROW_TITLE } from '@/components/cardFaces';
import {
  agoText,
  dayText,
  followRows,
  type Badge,
  type Card,
  type CardRow,
  type ContentAction,
  type ContentOpen,
  type Detail,
  type Fact,
  type ListItem,
  type State,
  type Status,
  type Tone,
} from '@/lib/contributionContent';
import { factSpoken, focusOnRead, moreFact, spokenValue } from '@/lib/contributionProgress';
import { AddonFact, AddonProgress, ProgressControl, personsLocale, reportedAgo } from './AddonProgress';

/** Where a card or a row leads, for the slot to say. */
export type OnOpen = (open: ContentOpen) => void;
/** An action pressed, for the slot to run (19.7). */
export type OnAction = (action: ContentAction) => void;
/** A list's row whose actions are asked for, for the slot to open: the row,
 *  and the focusKey of its row, for the focus to come back to. */
export type OnActions = (item: ListItem, row: string) => void;

/** The dot between the addon's name and the title, and between facts. */
export const DOT = ' · ';

/** The heading's words: "requests · not in the library". */
export function headingText(addonTitle: string, title: string): string {
  return `${addonTitle}${DOT}${title}`;
}

/** The heading an addon's content stands under: the addon's name, quieter,
 *  a dot, then the contribution's title. */
export function AddonHeading({ addonTitle, title, page = false }: { addonTitle: string; title: string; page?: boolean }) {
  const Tag = page ? 'h1' : 'h2';
  return (
    <Tag className={page ? 'mb-6 text-4xl font-bold' : 'mb-2 text-2xl font-semibold'} aria-label={headingText(addonTitle, title)}>
      <span className="text-muted">{addonTitle}</span>
      <span className="text-dim">{DOT}</span>
      <span className="text-fg">{title}</span>
    </Tag>
  );
}

const TONE: Record<Tone, string> = {
  neutral: 'border-border-2 bg-surface-2 text-text',
  blue: 'border-accent bg-accent/20 text-accent',
  green: 'border-signal-green bg-signal-green/20 text-signal-green',
  amber: 'border-signal-amber bg-signal-amber/20 text-signal-amber',
};

/** A badge, in the design system's tones: square, in the mono face. */
export function AddonBadge({ badge }: { badge: Badge }) {
  return (
    <span data-tone={badge.tone} className={`inline-block border px-2 font-mono text-sm leading-6 ${TONE[badge.tone]}`}>
      {badge.text}
    </span>
  );
}

const STATE: Record<State, string> = {
  neutral: 'border-border-2 bg-surface-2 text-text',
  information: 'border-accent bg-accent/20 text-accent',
  success: 'border-signal-green bg-signal-green/20 text-signal-green',
  warning: 'border-signal-amber bg-signal-amber/20 text-signal-amber',
  error: 'border-red bg-red/20 text-red',
};

const GLYPH: Record<State, (p: { className: string }) => JSX.Element> = {
  neutral: (p) => <Circle {...p} />,
  information: (p) => <Info {...p} />,
  success: (p) => <Check {...p} />,
  warning: (p) => <TriangleAlert {...p} />,
  error: (p) => <CircleX {...p} />,
};

/** What a screen reader hears of a status: its text, and the state first
 *  for a warning or an error - "warning: waiting". */
export function statusSaid(status: Status): string {
  return status.state === 'warning' || status.state === 'error' ? `${status.state}: ${status.text}` : status.text;
}

/** A status, the design system's chip: its state's colours and glyph. */
export function AddonStatus({ status }: { status: Status }) {
  return (
    <span
      data-state={status.state}
      aria-label={statusSaid(status)}
      className={`inline-flex shrink-0 items-center border px-2 font-mono text-sm leading-6 ${STATE[status.state]}`}
    >
      {GLYPH[status.state]({ className: 'mr-2 h-4 w-4' })}
      {status.text}
    </span>
  );
}

/** A fact's value: its text, or its time as a day ("28 Oct"). */
export function factValue(fact: Fact, now: number): string {
  return fact.text || dayText(fact.time, now);
}

/** What a screen reader hears of a card: its title, then its line and its
 *  badge. */
export function cardSaid(card: Card): string {
  return [card.title, card.line, card.badge ? card.badge.text : ''].filter((s) => s).join(', ');
}

/**
 * A card: chino's own, at the size of the library's posters - the picture,
 * the title on one line and the line under it, with the badge on a line of
 * its own. It takes the focus as every card of a line does; OK opens what it
 * leads to, where it leads anywhere. A card that leads nowhere takes the
 * focus and does nothing on OK. Scrolled into view, it comes with the room
 * its ring takes around it.
 *
 * The cards of one content are one size (19.C20): a card keeps its line's
 * place when it has no line, and a badge's place where another card of the
 * content has a badge (`places`). Without badges a card is as high as the
 * library's. The places are fixed heights: older engines lay out no `gap`.
 */
export function AddonCard({
  card,
  onOpen,
  autoFocus,
  focusKey,
  picture,
  places = OWN_PLACES,
}: {
  card: Card;
  onOpen?: OnOpen;
  autoFocus?: boolean;
  focusKey?: string;
  picture: (path: string) => ReactNode;
  places?: CardPlaces;
}) {
  const open = card.open;
  const face = cardFace(card, places);
  const { ref, focused } = useFocusable({
    onEnter: open && onOpen ? () => onOpen(open) : undefined,
    autoFocus,
    focusKey,
  });
  return (
    <div
      ref={ref}
      data-focused={focused}
      data-card=""
      role={open ? 'link' : 'group'}
      aria-label={cardSaid(card)}
      className={`mr-4 w-44 shrink-0 cursor-default select-none scroll-mx-3 scroll-my-4 bg-surface transition-transform last:mr-0 ${focused ? 'scale-105' : ''}`}
    >
      {picture(card.picture)}
      <div className="p-3">
        {/* In the faces of the library's cards (19.6), their classes. */}
        <h3 className={CARD_TITLE}>{card.title}</h3>
        <div className={`mt-1 h-5 truncate ${CARD_LINE}`} data-card-line="">
          {face.line}
        </div>
        {face.badge === 'none' ? null : (
          <div className="mt-2 h-[35px]" data-card-badge={face.badge}>
            {card.badge ? <AddonBadge badge={card.badge} /> : null}
          </div>
        )}
      </div>
    </div>
  );
}

/** One line of cards, as the library's shelves hold them: up to 20, moved
 *  through card by card, scrolled by the focus. */
export function CardLine({
  items,
  onOpen,
  focusFirst,
  keyPrefix,
  picture,
  places,
}: {
  items: Card[];
  onOpen?: OnOpen;
  focusFirst?: boolean;
  keyPrefix: string;
  picture: (path: string) => ReactNode;
  /** What every card of the content keeps a place for (19.C20). */
  places: CardPlaces;
}) {
  // The room around the cards is the focused one's, which grows and has its
  // ring around it: more above and below, where a card is longer. At the sides
  // it is taken back: the cards start where their heading does.
  return (
    <div className="-mx-3 flex overflow-x-hidden px-3 py-4">
      {items.map((card, i) => (
        <AddonCard
          key={`${i}:${card.title}`}
          card={card}
          onOpen={onOpen}
          autoFocus={focusFirst && i === 0}
          focusKey={`${keyPrefix}:${i}`}
          picture={picture}
          places={places}
        />
      ))}
    </div>
  );
}

/** `cards`: one line of up to 20 cards under the heading that names the
 *  addon - a group in search, a section on a title's screen. */
export function CardsTemplate(props: {
  items: Card[];
  onOpen?: OnOpen;
  focusFirst?: boolean;
  keyPrefix: string;
  picture: (path: string) => ReactNode;
}) {
  return <CardLine {...props} places={cardPlaces([props.items])} />;
}

/** `facts`: a label and its value under it, fact beside fact, on to the next
 *  line where they don't fit. Facts take no focus; a screen reader hears
 *  each as "label: value". */
export function FactsTemplate({ facts, now }: { facts: Fact[]; now: number }) {
  return (
    <dl className="-mb-4 -mr-12 flex flex-wrap py-2">
      {facts.map((fact, i) => (
        <div key={`${i}:${fact.label}`} aria-label={`${fact.label}: ${factValue(fact, now)}`} className="mb-4 mr-12" data-fact="">
          <dt className="text-sm text-muted">{fact.label}</dt>
          <dd className="mt-1 text-xl text-fg">{factValue(fact, now)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A titled row of cards: a page's row, or a section of a page for one thing. */
export function TitledRow({
  row,
  onOpen,
  focusFirst,
  keyPrefix,
  picture,
  places,
}: {
  row: CardRow;
  onOpen?: OnOpen;
  focusFirst?: boolean;
  keyPrefix: string;
  picture: (path: string) => ReactNode;
  /** The places of the whole page's cards, all its rows together (19.C20). */
  places: CardPlaces;
}) {
  return (
    // Chino's own row (MediaRow): its title's face, and the same room from the
    // title to the cards and from the cards to the next row's title.
    <section className="mb-[1.75rem]">
      {row.title ? <h3 className={`mb-3 ${ROW_TITLE}`}>{row.title}</h3> : null}
      <CardLine items={row.items} onOpen={onOpen} focusFirst={focusFirst} keyPrefix={keyPrefix} picture={picture} places={places} />
    </section>
  );
}

/** `rows`: up to six rows of up to 20 cards each, each with its title; the
 *  focus starts on the first card of the first row. */
export function RowsTemplate({
  rows,
  onOpen,
  focusFirst,
  picture,
}: {
  rows: CardRow[];
  onOpen?: OnOpen;
  focusFirst?: boolean;
  picture: (path: string) => ReactNode;
}) {
  // A page counts as one content: all its rows together.
  const places = cardPlaces(rows.map((row) => row.items));
  return (
    <div>
      {rows.map((row, i) => (
        <TitledRow
          key={`${i}:${row.title}`}
          row={row}
          onOpen={onOpen}
          focusFirst={focusFirst && i === 0}
          keyPrefix={`row/${i}`}
          picture={picture}
          places={places}
        />
      ))}
    </div>
  );
}

/** What a screen reader hears of a list's row: its title, then the rest -
 *  its line, its note, how many more asked, its status, how long ago and the
 *  value of its progress. */
export function rowSaid(item: ListItem, ago: string, now: number): string {
  const locale = personsLocale();
  const more = moreFact(item.more, locale);
  const progress = item.progress ? spokenValue(item.progress, locale, reportedAgo(now)) : '';
  const status = item.status ? statusSaid(item.status) : '';
  return [item.title, item.line, item.note, more ? factSpoken(more) : '', status, ago, progress].filter((s) => s).join(', ');
}

/**
 * A list's row, which takes the focus as a whole: its picture, its title,
 * its line and a note under them; its status and how long ago at its end.
 * OK opens what it leads to; held, OK opens its actions (the slot's,
 * `onActions`), as it opens a card's menu (19.5.3). A row with actions that
 * leads nowhere opens them on a short OK too: the person who doesn't know
 * the held OK still reaches them. A row with actions acts on OK once the key
 * is let go, as only then a press is told from a hold.
 */
export function ListRow({
  item,
  now,
  onOpen,
  onActions,
  autoFocus,
  focusKey,
  onFocus,
  picture,
}: {
  item: ListItem;
  now: number;
  onOpen?: OnOpen;
  onActions?: OnActions;
  autoFocus?: boolean;
  focusKey?: string;
  onFocus?: () => void;
  picture: (path: string) => ReactNode;
}) {
  const open = item.open;
  const row = focusKey ?? '';
  const onHold = item.actions.length > 0 && onActions ? () => onActions(item, row) : undefined;
  const onEnter = open && onOpen ? () => onOpen(open) : onHold;
  const { ref, focused } = useFocusable({ onEnter, onHold, autoFocus, focusKey, onFocus });
  const titleId = useId();
  const more = moreFact(item.more, personsLocale());
  const ago = item.time ? agoText(item.time, now) : '';
  return (
    <div
      ref={ref}
      data-focused={focused}
      data-row=""
      role={open ? 'link' : 'group'}
      aria-label={rowSaid(item, ago, now)}
      className={`mb-[16px] flex cursor-default select-none items-center px-4 py-3 last:mb-0 ${focused ? 'bg-surface-2' : 'bg-surface'}`}
    >
      <div className="mr-6 w-[80px] shrink-0">{picture(item.picture)}</div>
      <div className="min-w-0 flex-1">
        <div id={titleId} className="truncate text-xl font-medium text-fg">
          {item.title}
        </div>
        {item.line ? <div className="truncate text-base text-muted">{item.line}</div> : null}
        {more ? (
          <div className="mt-1 flex items-baseline">
            {item.note ? <div className="mr-6 line-clamp-2 min-w-0 text-base text-text">{item.note}</div> : null}
            <span className="shrink-0">
              <AddonFact label={more.label} value={more.value} />
            </span>
          </div>
        ) : item.note ? (
          <div className="mt-1 line-clamp-2 text-base text-text">{item.note}</div>
        ) : null}
        {item.progress ? (
          <>
            <AddonProgress progress={item.progress} now={now} className="mt-3" />
            <ProgressControl progress={item.progress} labelledBy={titleId} now={now} />
          </>
        ) : null}
      </div>
      {item.status || ago ? (
        <div className="ml-2 flex shrink-0 items-center">
          {item.status ? (
            <div className="ml-4">
              <AddonStatus status={item.status} />
            </div>
          ) : null}
          {ago ? <span className="ml-4 font-mono text-sm text-dim">{ago}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/** `list`: rows of one thing each, up to 50; the focus starts on the first.
 *  A row keeps its key, and with it the focus, while rows before it come and
 *  go; where the row that had the focus left the list, the row that took its
 *  place takes it, else the last (19.8). */
export function ListTemplate({
  items,
  now,
  onOpen,
  onActions,
  focusFirst,
  picture,
  keys: followed,
}: {
  items: ListItem[];
  /** The rows' keys, followed from read to read; by default as first read. */
  keys?: readonly string[];
  now: number;
  onOpen?: OnOpen;
  onActions?: OnActions;
  focusFirst?: boolean;
  picture: (path: string) => ReactNode;
}) {
  const keys = followed ?? followRows(null, items).keys;
  // The row that last had the focus, and where it stood.
  const focused = useRef<{ key: string; at: number } | null>(null);
  useLayoutEffect(() => {
    const had = focused.current;
    if (!had) return;
    const at = keys.indexOf(had.key);
    if (at >= 0) {
      had.at = at;
      return;
    }
    focused.current = null;
    // The focus moved elsewhere meanwhile: it stays there.
    if (focusedElement() !== null) return;
    const to = focusOnRead(had.key, had.at, keys);
    if (to.to === 'row') giveFocus(rowFocusKey(keys[to.index]));
  }, [keys.join('\n')]);
  return (
    <div className="flex flex-col">
      {items.map((item, i) => (
        <ListRow
          key={keys[i]}
          item={item}
          now={now}
          onOpen={onOpen}
          onActions={onActions}
          autoFocus={focusFirst && i === 0}
          focusKey={rowFocusKey(keys[i])}
          onFocus={() => {
            focused.current = { key: keys[i], at: i };
          }}
          picture={picture}
        />
      ))}
    </div>
  );
}

/** The focusKey of the list's row with the key `key` (followRows). */
export const ROW_FOCUS = 'list/';
export const rowFocusKey = (key: string): string => ROW_FOCUS + key;

/** An action's look: the design system's danger button for one the addon
 *  marks so, its emphasized one for the first, its default one else. */
export type ButtonLook = 'danger' | 'emphasized' | 'default';

export function buttonLook(action: ContentAction, first: boolean): ButtonLook {
  if (action.danger) return 'danger';
  return first ? 'emphasized' : 'default';
}

const LOOK: Record<ButtonLook, string> = {
  danger: 'border-red bg-red/20 text-red data-[focused=true]:bg-red data-[focused=true]:text-bg',
  emphasized: 'border-accent bg-accent text-bg',
  default: 'border-border-2 bg-surface-2 text-text data-[focused=true]:bg-border-2',
};

/**
 * An action as a button on a page for one thing, in the mono face. While it
 * is sent it rests, as the design system's busy button: the spinner before
 * the label, and a press sends nothing (19.7). It keeps the focus while it
 * rests. It acts on a fresh press of OK: a held OK sends its action once.
 */
export function AddonActionButton({
  action,
  look,
  onAction,
  busy = false,
  autoFocus,
  focusKey,
}: {
  action: ContentAction;
  look: ButtonLook;
  onAction?: OnAction;
  busy?: boolean;
  autoFocus?: boolean;
  focusKey?: string;
}) {
  const { ref, focused } = useFocusable({
    onEnter: onAction && !busy ? () => onAction(action) : undefined,
    once: true,
    autoFocus,
    focusKey,
  });
  return (
    <div
      ref={ref}
      data-focused={focused}
      data-look={look}
      role="button"
      aria-label={action.label}
      aria-busy={busy}
      className={`inline-flex cursor-default select-none items-center border px-6 py-3 font-mono text-xl ${LOOK[look]} ${busy ? 'opacity-60' : ''}`}
    >
      {busy ? (
        <span className="mr-3 inline-block h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />
      ) : null}
      {action.label}
    </div>
  );
}

/** A page for one thing's facts as they are drawn: the values in one line,
 *  with dots between them - "2023 · 4 min · animation". */
export function factsLine(facts: Fact[], now: number): string {
  return facts.map((f) => factValue(f, now)).filter((v) => v).join(DOT);
}

/** What a screen reader hears of a page for one thing's facts: each as
 *  "label: value". */
export function factsSaid(facts: Fact[], now: number): string {
  return facts.map((f) => `${f.label}: ${factValue(f, now)}`).join(', ');
}

/**
 * `detail`: a page for one thing - the addon's name small over it, a picture
 * at a poster's size, the title, the facts in one line with dots between
 * them, the text, the status and up to three actions; then up to four
 * sections of cards. What the addon doesn't give is left out. The focus
 * starts on the first action, else on the first card.
 */
export function DetailTemplate({
  detail,
  addonTitle,
  now,
  onOpen,
  onAction,
  busy,
  focusFirst,
  notice,
  picture,
}: {
  detail: Detail;
  addonTitle: string;
  now: number;
  onOpen?: OnOpen;
  onAction?: OnAction;
  /** Whether an action is sent now: its button rests. */
  busy?: (action: ContentAction) => boolean;
  focusFirst?: boolean;
  /** Under the addon's name: the banner of an action that failed. */
  notice?: ReactNode;
  picture: (path: string) => ReactNode;
}) {
  const titleId = useId();
  const bylineId = useId();
  const facts = factsLine(detail.facts, now);
  // The sections of a page for one thing count as one content (19.C20).
  const sectionPlaces = cardPlaces(detail.sections.map((row) => row.items));
  return (
    <div>
      <div id={bylineId} className="mb-2 font-mono text-base text-muted">
        {addonTitle}
      </div>
      {notice}
      <div className="flex">
        <div className="mr-10 w-[240px] shrink-0">{picture(detail.picture)}</div>
        <div className="min-w-0 max-w-4xl flex-1">
          {detail.title ? (
            <h1 id={titleId} className="text-4xl font-bold text-fg">
              {detail.title}
            </h1>
          ) : null}
          {facts ? (
            <div className="mt-3 font-mono text-lg text-muted" aria-label={factsSaid(detail.facts, now)} data-facts="">
              {facts}
            </div>
          ) : null}
          {detail.text ? <p className="mt-5 text-lg leading-relaxed text-text">{detail.text}</p> : null}
          {detail.status ? (
            <div className="mt-5">
              <AddonStatus status={detail.status} />
            </div>
          ) : null}
          {detail.progress ? (
            <div className="mt-5">
              <AddonProgress progress={detail.progress} now={now} />
              <ProgressControl progress={detail.progress} labelledBy={detail.title ? titleId : bylineId} now={now} />
            </div>
          ) : null}
          {detail.actions.length > 0 ? (
            <div className="-mb-4 -mr-4 mt-6 flex flex-wrap">
              {detail.actions.map((action, i) => (
                <div key={action.key} className="mb-4 mr-4">
                  <AddonActionButton
                    action={action}
                    look={buttonLook(action, i === 0)}
                    onAction={onAction}
                    busy={busy ? busy(action) : false}
                    autoFocus={focusFirst && i === 0}
                    focusKey={`action/${action.key}`}
                  />
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      {detail.sections.length > 0 ? (
        <div className="mt-8">
          {detail.sections.map((row, i) => (
            <TitledRow
              key={`${i}:${row.title}`}
              row={row}
              onOpen={onOpen}
              focusFirst={focusFirst && detail.actions.length === 0 && i === 0}
              keyPrefix={`section/${i}`}
              picture={picture}
              places={sectionPlaces}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
