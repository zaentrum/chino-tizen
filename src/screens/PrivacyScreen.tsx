// Privacy — the app's privacy policy, with its whole text, drawn from the copy
// the app carries (src/content/privacy.md) by the small reader of
// @/lib/markdown, at chino-androidtv's sizes. Opened from settings' about and
// from a control on each sign-in screen; it lies over the screen it was opened from, which stays
// as it was (a sign-in code that was showing is still the same code), and
// BACK takes it away and gives the focus back to the control that opened it.
//
// Nothing here takes OK: the focus rests on the page, and UP and DOWN scroll
// it. The title and the address stay at the top while the text scrolls.

import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import text from '@/content/privacy.md?raw';
import { blocks, type Block, type Inline } from '@/lib/markdown';
import { PRIVACY, PRIVACY_ADDRESS, PRIVACY_ADDRESS_NAME } from '@/lib/privacyWords';
import { backOrHome } from '@/router';
import { useCoversTopBar } from '@/state/network';
import { focusKey, focusedKey, useFocusable, useRemoteKey } from '@/tv/focus';
import { TVKey } from '@/tv/keys';

/** How much of what is on the screen one press of UP or DOWN moves. */
const STEP = 0.6;

/** The page's blocks, read once. */
const PAGE: Block[] = blocks(text);

export default function PrivacyScreen(): JSX.Element {
  const page = useRef<HTMLDivElement | null>(null);
  useCoversTopBar();
  // The control that opened this screen, by its key: the focus goes back to it.
  const [from] = useState(() => focusedKey());
  const { ref } = useFocusable({ autoFocus: true, autoFocusScroll: false });
  const setPage = useCallback(
    (el: HTMLDivElement | null) => {
      page.current = el;
      ref(el);
    },
    [ref],
  );

  useRemoteKey(TVKey.BACK, () => backOrHome());

  useRemoteKey([TVKey.UP, TVKey.DOWN], (e) => {
    const el = page.current;
    if (!el) return;
    e.preventDefault();
    const by = Math.round(el.clientHeight * STEP);
    el.scrollTop += (e.keyCode || e.which) === TVKey.UP ? -by : by;
  });

  useEffect(
    () => () => {
      if (from === null) return;
      // The screen is gone from the page by then: the control may take the focus.
      void Promise.resolve().then(() => focusKey(from));
    },
    [from],
  );

  return (
    <main
      data-focus-layer=""
      aria-labelledby="privacy-title"
      className="fixed left-0 top-0 z-50 flex h-full w-full flex-col bg-bg px-[72px] py-[43px] text-text"
    >
      <div className="flex w-full max-w-[1140px] flex-col">
        <h1 id="privacy-title" className="text-[36px] font-bold leading-[44px] text-fg">
          {PRIVACY}
        </h1>
        <p className="mt-[12px] text-[24px] leading-[32px]">
          <span className="text-muted">{PRIVACY_ADDRESS_NAME}</span>
          <span className="ml-[26px] text-accent">{PRIVACY_ADDRESS}</span>
        </p>
      </div>
      <div
        ref={setPage}
        style={{ outline: 'none' }}
        className="mt-[30px] w-full max-w-[1140px] flex-1 overflow-y-auto pb-24"
      >
        {PAGE.map((block, i) => (
          <BlockView key={i} block={block} />
        ))}
      </div>
    </main>
  );
}

function BlockView({ block }: { block: Block }): JSX.Element {
  switch (block.kind) {
    case 'heading':
      return block.level === 1 ? (
        <h2 className="mb-[6px] text-[30px] font-bold leading-[44px] text-fg">
          <Pieces of={block.inlines} />
        </h2>
      ) : (
        <h3 className={`mb-[6px] mt-[24px] font-semibold leading-[40px] text-fg ${block.level === 2 ? 'text-[27px]' : 'text-[24px]'}`}>
          <Pieces of={block.inlines} />
        </h3>
      );
    case 'paragraph':
      return (
        <p className="mb-[6px] text-[22.5px] leading-[36px]">
          <Pieces of={block.inlines} />
        </p>
      );
    case 'list':
      return (
        <ul className="mb-[6px] flex flex-col space-y-[5px] text-[22.5px] leading-[36px]">
          {block.items.map((item, i) => (
            <li key={i} className="flex items-start">
              <span aria-hidden="true" className="mr-[18px] mt-[15px] h-[8px] w-[8px] shrink-0 bg-muted" />
              <span className="min-w-0 flex-1">
                <Pieces of={item} />
              </span>
            </li>
          ))}
        </ul>
      );
    case 'table':
      return (
        <table className="mb-4 w-full border-collapse text-left text-[21px] leading-relaxed">
          <thead>
            <tr>
              {block.head.map((cell, i) => (
                <th key={i} className="border-b border-border-2 px-3 py-3 font-semibold text-fg">
                  <Pieces of={cell} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, r) => (
              <tr key={r}>
                {row.map((cell, i) => (
                  <td key={i} className="border-b border-border px-3 py-3 align-top">
                    <Pieces of={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      );
  }
}

/** A line's pieces: bold stronger, an address in the accent colour. */
function Pieces({ of }: { of: Inline[] }): JSX.Element {
  return (
    <>
      {of.map((piece, i) => (
        <Fragment key={i}>
          {piece.kind === 'bold' ? (
            <strong className="font-semibold text-fg">{piece.text}</strong>
          ) : piece.kind === 'address' ? (
            <span className="break-words text-accent">{piece.text}</span>
          ) : (
            piece.text
          )}
        </Fragment>
      ))}
    </>
  );
}
