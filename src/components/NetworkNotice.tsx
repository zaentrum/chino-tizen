// While the network is lost: one fact, network → not connected, over whatever
// screen is open. It takes no focus and no key and catches no click; it goes
// by itself when the network is back.

import { NETWORK_WORDS } from '@/lib/networkWords';
import { useNetworkConnected, useNetworkSaidAtAll } from '@/state/network';

export function NetworkNotice(): JSX.Element | null {
  const connected = useNetworkConnected();
  // A screen that says it itself (the player's failure screen) is not said twice.
  const said = useNetworkSaidAtAll();
  if (connected || said) return null;
  return (
    <div
      role="status"
      data-network-notice=""
      className="pointer-events-none fixed inset-x-0 top-6 z-[100] flex justify-center"
    >
      <div className="flex items-center space-x-4 bg-surface px-6 py-3 text-xl ring-1 ring-border-2">
        <span className="text-muted">{NETWORK_WORDS.name}</span>
        <span className="font-semibold text-white">{NETWORK_WORDS.lost}</span>
      </div>
    </div>
  );
}

export default NetworkNotice;
