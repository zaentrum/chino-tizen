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
      /** The TV's player plays on by itself, with no key of the remote. */
      resume(): void;
      /** The stream fails: AVPlay's onerror, which says no status. */
      fail(): void;
      /** The stream reached its end. */
      end(): void;
      /** Seeks stay under way from now on, until seeked() answers. */
      holdSeeks(): void;
      /** The seek under way is done. */
      seeked(): void;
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
      onevent?: (type: string) => void;
    };
    let listener: Listener | null = null;
    let state = 'NONE';
    let position = 0;
    let audio = 1;
    let seeking: (() => void) | null = null;
    let held = false;
    const tracks = [
      { index: 0, type: 'VIDEO' },
      { index: 1, type: 'AUDIO', extra_info: JSON.stringify({ language: 'eng', channels: 2 }) },
      { index: 2, type: 'AUDIO', extra_info: JSON.stringify({ language: 'deu', channels: 2 }) },
    ];
    (window as unknown as { webapis: unknown }).webapis = {
      avplay: {
        open: (url: string) => {
          log.opened.push(url);
          state = 'IDLE';
          seeking = null;
          // A stream opened plays its default audio until a track is picked.
          audio = 1;
        },
        close: () => {
          state = 'NONE';
        },
        stop: () => {
          state = 'IDLE';
        },
        prepareAsync: (ok: () => void) => {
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
        // As the TV's: the seek is under way until its callback, and while it
        // is, another is refused (and not logged).
        seekTo: (ms: number, done?: () => void) => {
          if (seeking) throw new Error('InvalidAccessError');
          log.seeks.push(ms);
          position = ms;
          seeking = () => {
            seeking = null;
            done?.();
          };
          if (!held) void Promise.resolve().then(() => seeking?.());
        },
        getDuration: () => 888000,
        getCurrentTime: () => position,
        getState: () => state,
        setDisplayRect: () => undefined,
        setListener: (l: Listener) => {
          listener = l;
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
      resume: () => {
        state = 'PLAYING';
        listener?.onevent?.('PLAYER_MSG_RESUME_DONE');
      },
      fail: () => listener?.onerror?.('PLAYER_ERROR_CONNECTION_FAILED'),
      end: () => listener?.onstreamcompleted?.(),
      holdSeeks: () => {
        held = true;
      },
      seeked: () => seeking?.(),
    };
  });
}

/** What the app asked of the stand-in so far. */
export const avplayLog = (page: Page): Promise<AvplayLog> => page.evaluate(() => JSON.parse(JSON.stringify(window.__avplay!.log)) as AvplayLog);
