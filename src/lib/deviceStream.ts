// What comes down the connection a device of the person's keeps to the server
// (spec/portal/people.md, A person's own devices): a text/event-stream, what
// is asked of this device in it, and how long an ask holds. chino-web's
// lib/devices.ts, as much of it as a player that only obeys reads. Pure:
// deviceStream.test.ts runs it under node --test.

export type Said = { event: string; data: string } | { comment: string };

/** Reads a `text/event-stream` in whatever pieces it comes. An event is said
 *  at the blank line that ends it: one the connection was cut in is never
 *  said. */
export function eventStream(say: (said: Said) => void): (text: string) => void {
  let rest = '';
  let name = '';
  let data: string[] = [];
  const line = (l: string) => {
    if (l === '') {
      if (data.length) say({ event: name || 'message', data: data.join('\n') });
      name = '';
      data = [];
      return;
    }
    if (l.charAt(0) === ':') {
      say({ comment: l.slice(1).trim() });
      return;
    }
    const colon = l.indexOf(':');
    const field = colon < 0 ? l : l.slice(0, colon);
    const value = colon < 0 ? '' : l.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') name = value;
    else if (field === 'data') data.push(value);
  };
  return (text) => {
    rest += text;
    for (let at = rest.indexOf('\n'); at >= 0; at = rest.indexOf('\n')) {
      const next = rest.slice(0, at).replace(/\r$/, '');
      rest = rest.slice(at + 1);
      line(next);
    }
  };
}

/** A JSON object, null for anything else. */
export function parsed(data: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(data);
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** One thing another device asks of this one. */
export interface Ask {
  id: string;
  /** The asker's name; null where the server names nobody. */
  from: string | null;
  /** The server's time after which it no longer holds; null where unsaid. */
  until: number | null;
  do: string;
  positionSec?: number;
  part?: string;
  /** null is no subtitles. */
  track?: string | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** null for what has no id or says nothing to do: it can't be answered. */
export function askOf(v: Record<string, unknown> | null): Ask | null {
  if (!v || typeof v.id !== 'string' || !v.id || typeof v.do !== 'string') return null;
  const position = num(v.positionSec);
  return {
    id: v.id,
    from: typeof v.from === 'string' ? v.from : null,
    until: num(v.until),
    do: v.do,
    ...(position !== null ? { positionSec: position } : {}),
    ...(typeof v.part === 'string' ? { part: v.part } : {}),
    ...(typeof v.track === 'string' || v.track === null ? { track: v.track } : {}),
  };
}

// ---- never late ------------------------------------------------------------

/** Two clocks, read together: the wall clock, which may be set, and one that
 *  only goes on. */
export interface Clocks {
  wall: number;
  steady: number;
}

/** A difference between the two this large means the wall clock was set. */
export const CLOCK_SET_MS = 1_000;

/** Whether the wall clock was set between `then` and `now`. */
export function clockSet(then: Clocks, now: Clocks): boolean {
  return Math.abs(now.wall - then.wall - (now.steady - then.steady)) > CLOCK_SET_MS;
}

/** This TV's time until which an ask holds: `sent` is what the clocks said as
 *  the connect request went, `arrived` the server's time as it arrived. The
 *  server's clock counts as further ahead than it is, by the request's way, so
 *  an ask is older than it is, never younger. null where either is unsaid:
 *  such an ask holds for nothing. */
export function holdsUntil(until: number | null, arrived: number | null, sent: Clocks): number | null {
  return until === null || arrived === null ? null : until - (arrived - sent.wall);
}
