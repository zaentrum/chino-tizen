// While the network is lost: one fact, network → not connected. On a screen
// with the top bar it is a field of the bar (TopBar draws it between the
// search field and the bell); otherwise it floats at the top right over
// whatever screen is open. Exactly one of the two is drawn. It takes no focus
// and no key and catches no click; it goes by itself when the network is back.

import { NETWORK_WORDS } from '@/lib/networkWords';
import { useNoticePlace, useNoticeWanted } from '@/state/network';

/** The fact, as a field. */
function Field(): JSX.Element {
  return (
    <div className="flex items-center space-x-4 bg-surface px-6 py-1 text-xl leading-none ring-1 ring-border-2">
      <span className="text-muted">{NETWORK_WORDS.name}</span>
      <span className="font-semibold text-white">{NETWORK_WORDS.lost}</span>
    </div>
  );
}

/** The notice's form in the top bar: the bar's layout makes the room for it. */
export function NetworkNoticeInBar(): JSX.Element | null {
  const wanted = useNoticeWanted();
  const place = useNoticePlace();
  if (!wanted || place !== 'bar') return null;
  return (
    <div role="status" data-network-notice="bar" className="pointer-events-none mx-4 shrink-0">
      <Field />
    </div>
  );
}

/** The notice's floating form: no top bar on the screen, or a layer over it. */
export function NetworkNotice(): JSX.Element | null {
  const wanted = useNoticeWanted();
  const place = useNoticePlace();
  if (!wanted || place !== 'float') return null;
  return (
    <div
      role="status"
      data-network-notice="float"
      className="pointer-events-none fixed right-24 top-14 z-[100]"
    >
      <Field />
    </div>
  );
}

export default NetworkNotice;
