// A stand-in for the two routes of a person's own devices that this TV calls
// (spec/portal/people.md, A person's own devices), in the form the server
// writes them: POST /api/v1/me/devices/connect answers 200 and a
// text/event-stream that stays open - ": connected", then "event: …" and
// "data: …" with a blank line after each, ": hb" now and then, ": replaced"
// where another connection took the place - and POST
// /api/v1/me/devices/asks/{id} takes the answer to an ask with 204.
//
// It does what a test tells it: a connection is greeted, asked, cut in the
// middle of a letter, or refused. It has a server of its own for the unit and
// screen tests (listen), and takes a request of another server's for the old
// engine's check (handle). Node's own modules only: that check runs without
// the project's packages.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

export const CONNECT_PATH = '/api/v1/me/devices/connect';
export const ASKS_PATH = '/api/v1/me/devices/asks/';
/** An ask holds this long from the arrival of the asker's request. */
export const ASK_HOLDS_MS = 3000;

/** One event as the server writes it. */
export const framed = (name: string, data: unknown): string => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
/** A comment as the server writes it. */
export const comment = (word: string): string => `: ${word}\n\n`;

export interface AskFields {
  do: string;
  id?: string;
  from?: string | null;
  until?: number | null;
  positionSec?: number;
  part?: string;
  track?: string | null;
}

export interface Refusal {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** One request to connect, and the stream it was answered with. */
export interface Connection {
  authorization: string;
  body: { device: { id: string; name: string; kind: string }; client: string; shown: boolean; can: string[] };
  /** The server's clock as the request arrived. */
  arrived: number;
  /** Set where it was answered with a refusal. */
  refused?: Refusal;
  /** The stream is gone: the app let it go, or the test ended it. */
  closed: boolean;
  /** Answers one the server left without an answer (`mute`). */
  answer(): void;
  write(raw: string | Uint8Array): void;
  hello(over?: { arrived?: number | undefined }): void;
  /** Sends an ask; its id. */
  ask(fields: AskFields): string;
  comment(word: string): void;
  event(name: string, data: unknown): void;
  /** The stream ends as a server that stops ends it. */
  end(): void;
  /** The connection is cut: no end of the stream. */
  cut(): void;
}

export interface Answered {
  id: string;
  authorization: string;
  body: { done: boolean; state?: string; positionSec?: number; reason?: string };
}

export interface DeviceServer {
  connections: Connection[];
  answers: Answered[];
  /** Answered to the next requests to connect, in turn, instead of a stream. */
  refusals: Refusal[];
  /** A connection says hello by itself. */
  greets: boolean;
  /** Requests to connect get no answer at all, until `answer`. */
  mute: boolean;
  /** Answered to the next answers to asks, in turn, instead of 204. */
  answerRefusals: number[];
  /** What else its own server was asked, by path: a beat (204) and a
   *  playlist (200) are answered, so a test sees that they get through. */
  rest: string[];
  /** How far the server's clock is ahead of this machine's, in ms. */
  ahead: number;
  now(): number;
  /** Takes a request of the two routes; false for any other. */
  handle(req: IncomingMessage, res: ServerResponse): boolean;
  /** Its own server, on a free port: the address its routes are under. */
  listen(): Promise<string>;
  close(): Promise<void>;
}

/** The request's body, whole. */
function bodyOf(req: IncomingMessage): Promise<string> {
  return new Promise((done) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (part: string) => (text += part));
    req.on('end', () => done(text));
  });
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Expose-Headers': 'Retry-After, Content-Type',
};

export function deviceServer(): DeviceServer {
  let asked = 0;
  let own: ReturnType<typeof createServer> | null = null;

  const s: DeviceServer = {
    connections: [],
    answers: [],
    refusals: [],
    greets: true,
    mute: false,
    answerRefusals: [],
    rest: [],
    ahead: 0,
    now: () => Date.now() + s.ahead,
    handle(req, res) {
      const path = (req.url ?? '/').split('?')[0];
      const connect = path.endsWith(CONNECT_PATH);
      const at = path.indexOf(ASKS_PATH);
      if (!connect && at < 0) return false;
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS);
        res.end();
        return true;
      }
      const authorization = req.headers.authorization ?? '';
      if (!connect) {
        void bodyOf(req).then((text) => {
          s.answers.push({ id: decodeURIComponent(path.slice(at + ASKS_PATH.length)), authorization, body: JSON.parse(text) });
          res.writeHead(s.answerRefusals.shift() ?? 204, CORS);
          res.end();
        });
        return true;
      }
      const arrived = s.now();
      void bodyOf(req).then((text) => {
        const connection = open(res, authorization, JSON.parse(text), arrived);
        const refused = s.refusals.shift();
        if (refused) {
          connection.refused = refused;
          res.writeHead(refused.status, { ...CORS, 'Content-Type': 'application/json', ...refused.headers });
          res.end(refused.body === undefined ? '' : JSON.stringify(refused.body));
          s.connections.push(connection);
          return;
        }
        connection.answer = () => {
          res.writeHead(200, {
            ...CORS,
            'Cache-Control': 'no-store',
            'Content-Type': 'text/event-stream',
            'X-Accel-Buffering': 'no',
            Connection: 'close',
          });
          res.write(comment('connected'));
          if (s.greets) connection.hello();
        };
        s.connections.push(connection);
        if (!s.mute) connection.answer();
      });
      return true;
    },
    listen() {
      own = createServer((req, res) => {
        if (s.handle(req, res)) return;
        const path = (req.url ?? '/').split('?')[0];
        const beat = path.endsWith('/beat');
        if (beat || path.endsWith('.m3u8')) {
          s.rest.push(path);
          res.writeHead(beat ? 204 : 200, { ...CORS, 'Content-Type': 'application/vnd.apple.mpegurl' });
          res.end(beat ? '' : '#EXTM3U\n');
          return;
        }
        res.writeHead(404, CORS);
        res.end();
      });
      return new Promise((done) => {
        own!.listen(0, '127.0.0.1', () => {
          const address = own!.address();
          done(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
        });
      });
    },
    close() {
      s.connections.forEach((c) => c.cut());
      return new Promise((done) => {
        if (!own) {
          done();
          return;
        }
        own.closeAllConnections();
        own.close(() => done());
      });
    },
  };

  function open(res: ServerResponse, authorization: string, body: Connection['body'], arrived: number): Connection {
    const c: Connection = {
      authorization,
      body,
      arrived,
      closed: false,
      answer: () => undefined,
      write(raw) {
        if (!res.writableEnded && !res.destroyed) res.write(raw);
      },
      hello(over) {
        const at = over && 'arrived' in over ? over.arrived : arrived;
        c.write(framed('hello', { ...(at === undefined ? {} : { arrived: at }), ref: 'd_thisTV', devices: [] }));
      },
      ask(fields) {
        const id = fields.id ?? `ask-${++asked}`;
        const { from = "Alex's phone", until = s.now() + ASK_HOLDS_MS, do: what, positionSec, part, track } = fields;
        c.write(
          framed('ask', {
            id,
            from,
            ...(until === null ? {} : { until }),
            do: what,
            ...(positionSec === undefined ? {} : { positionSec }),
            ...(part === undefined ? {} : { part }),
            ...(track === undefined ? {} : { track }),
          }),
        );
        return id;
      },
      comment: (word) => c.write(comment(word)),
      event: (name, data) => c.write(framed(name, data)),
      end() {
        res.end();
      },
      cut() {
        res.destroy();
      },
    };
    res.on('close', () => {
      c.closed = true;
    });
    return c;
  }

  return s;
}
