// A TV's player, for the screen tests of the player: the page says it is a
// Tizen TV and has webapis.avplay, a stand-in that does what AVPlay does for
// the app (open, prepare, play, pause, seek, tracks, the listener) and lets the
// test say what the stream does: it is ready, it plays to a second, it
// buffers, it fails. What the app asked of it is in the log: the streams
// opened, the seeks, the tracks picked.
import type { Page } from '@playwright/test';

export interface AvplayLog {
  opened: string[];
  /** Every seekTo, in milliseconds. */
  seeks: number[];
  /** Every setSelectTrack: its type and index. */
  selected: [string, number][];
}

declare global {
  interface Window {
    __avplay?: {
      log: AvplayLog;
      /** The stream is ready and plays: buffering is over. */
      ready(): void;
      /** The stream plays to `ms`. */
      time(ms: number): void;
      /** The stream waits for data. */
      buffering(): void;
      /** The stream fails: AVPlay's onerror, which says no status. */
      fail(): void;
      /** The stream reached its end. */
      end(): void;
      /** From now on a stream opened is not prepared: neither answer comes. */
      hold(): void;
      /** What AVPlay still says of the `n`th stream opened (from 0), however
       *  many came after it: its prepare's answer and its listener's. */
      late(n: number, what: 'ready' | 'fail'): void;
    };
  }
}

/** Installs the stand-in before the app's first script: the page is a Tizen TV with an AVPlay that has two audio tracks. */
export async function installAvplay(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', {
      get: () => 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/76.0.3809.146 TV Safari/537.36',
    });
    const log: AvplayLog = { opened: [], seeks: [], selected: [] };
    type Listener = {
      onbufferingstart?: () => void;
      onbufferingcomplete?: () => void;
      oncurrentplaytime?: (ms: number) => void;
      onerror?: (err: string) => void;
      onstreamcompleted?: () => void;
    };
    let listener: Listener | null = null;
    // Each stream opened, with what it was given to answer by.
    const streams: { listener?: Listener; ready?: () => void; failed?: (err: string) => void }[] = [];
    let holding = false;
    let state = 'NONE';
    let position = 0;
    let audio = 1;
    const tracks = [
      { index: 0, type: 'VIDEO' },
      { index: 1, type: 'AUDIO', extra_info: JSON.stringify({ language: 'eng', channels: 2 }) },
      { index: 2, type: 'AUDIO', extra_info: JSON.stringify({ language: 'deu', channels: 2 }) },
    ];
    (window as unknown as { webapis: unknown }).webapis = {
      avplay: {
        open: (url: string) => {
          log.opened.push(url);
          streams.push({});
          state = 'IDLE';
          // A stream opened plays its default audio until a track is picked.
          audio = 1;
        },
        close: () => {
          state = 'NONE';
        },
        stop: () => {
          state = 'IDLE';
        },
        prepareAsync: (ok: () => void, failed: (err: string) => void) => {
          const stream = streams[streams.length - 1];
          stream.ready = ok;
          stream.failed = failed;
          if (holding) return;
          state = 'READY';
          ok();
        },
        prepare: () => {
          state = 'READY';
        },
        play: () => {
          state = 'PLAYING';
        },
        pause: () => {
          state = 'PAUSED';
        },
        seekTo: (ms: number) => {
          log.seeks.push(ms);
          position = ms;
        },
        getDuration: () => 888000,
        getCurrentTime: () => position,
        getState: () => state,
        setDisplayRect: () => undefined,
        setListener: (l: Listener) => {
          listener = l;
          if (streams.length) streams[streams.length - 1].listener = l;
        },
        getTotalTrackInfo: () => tracks,
        getCurrentStreamInfo: () => [{ index: audio, type: 'AUDIO' }],
        setSelectTrack: (type: string, index: number) => {
          log.selected.push([type, index]);
          if (type === 'AUDIO') audio = index;
        },
      },
    };
    window.__avplay = {
      log,
      ready: () => listener?.onbufferingcomplete?.(),
      time: (ms) => {
        position = ms;
        listener?.oncurrentplaytime?.(ms);
      },
      buffering: () => listener?.onbufferingstart?.(),
      fail: () => listener?.onerror?.('PLAYER_ERROR_CONNECTION_FAILED'),
      end: () => listener?.onstreamcompleted?.(),
      hold: () => {
        holding = true;
      },
      late: (n, what) => {
        const stream = streams[n];
        if (what === 'ready') {
          stream.ready?.();
          stream.listener?.onbufferingcomplete?.();
        } else {
          stream.failed?.('PLAYER_ERROR_CONNECTION_FAILED');
          stream.listener?.onerror?.('PLAYER_ERROR_CONNECTION_FAILED');
        }
      },
    };
  });
}

/** What the app asked of the stand-in so far. */
export const avplayLog = (page: Page): Promise<AvplayLog> => page.evaluate(() => JSON.parse(JSON.stringify(window.__avplay!.log)) as AvplayLog);
