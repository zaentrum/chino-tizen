// hls.js's loader, holding a request the server could not check: 503
// session_unchecked says nothing was played and the play session has not
// ended, so the same request is sent again after its Retry-After. hls.js hears
// nothing of it: told, it would step down to a lower rung, and at last give
// the play up. All else is hls.js's own loader.
//
// It reaches into the loader hls.js ships (its xhr, its timers and
// loadInternal, hls.js 1.6); tests/screens/playSession.spec.ts plays through
// it.

import type { HlsConfig } from 'hls.js';
import { refusalCode, retryAfterMs } from '@/lib/playSession';

/** How often one request is waited for before hls.js is told. */
const MAX_WAITS = 10;

interface Inner {
  loader: XMLHttpRequest | null;
  stats: { aborted: boolean; loading: { start: number; first: number } };
  requestTimeout?: number;
  retryTimeout?: number;
  loadInternal(): void;
  readystatechange(): void;
}

export function uncheckedWaits(base: HlsConfig['loader']): HlsConfig['loader'] {
  const Base = base as unknown as new (config: HlsConfig) => Inner;
  class Patient extends Base {
    private waits = 0;

    readystatechange(): void {
      const xhr = this.loader;
      if (
        xhr &&
        xhr.readyState === 4 &&
        xhr.status === 503 &&
        !this.stats.aborted &&
        this.waits < MAX_WAITS &&
        refusalCode(xhr) === 'session_unchecked'
      ) {
        this.waits++;
        window.clearTimeout(this.requestTimeout);
        xhr.onreadystatechange = null;
        xhr.onprogress = null;
        const wait = retryAfterMs(xhr.getResponseHeader('Retry-After')) ?? 1_000;
        // The wait is none of the network's: hls.js measures the network from
        // loading.start, and would step down a rung over it.
        this.stats.loading.start = performance.now() + wait;
        this.stats.loading.first = 0;
        this.retryTimeout = window.setTimeout(() => this.loadInternal(), wait);
        return;
      }
      super.readystatechange();
    }
  }
  return Patient as unknown as HlsConfig['loader'];
}
