// node --test (type stripping, Node >= 22.18): the network's state, from the
// TV's network API against a stub of it, and from the browser's events. Excluded
// from the app's tsc program.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createNetwork,
  GATEWAY_CONNECTED,
  GATEWAY_DISCONNECTED,
  INTERNET_CONNECTED,
  INTERNET_DISCONNECTED,
  type TvNetwork,
} from './network.ts';

/** webapis.network as the TV has it: connected or not, and a way to send a state. */
function stubTv(connected: boolean) {
  const calls = { added: 0, removed: [] as number[] };
  let listener: ((state: number) => void) | null = null;
  const tv = {
    connected,
    isConnectedToGateway: () => tv.connected,
    addNetworkStateChangeListener(l: (state: number) => void) {
      calls.added += 1;
      listener = l;
      return 7;
    },
    removeNetworkStateChangeListener(id: number) {
      calls.removed.push(id);
    },
  };
  return { tv: tv as TvNetwork & { connected: boolean }, calls, send: (state: number) => listener?.(state) };
}

/** The window's events, sent by hand. */
function stubEvents() {
  const on = new Map<string, Set<() => void>>();
  return {
    events: {
      addEventListener(type: string, l: () => void) {
        on.set(type, (on.get(type) ?? new Set()).add(l));
      },
      removeEventListener(type: string, l: () => void) {
        on.get(type)?.delete(l);
      },
    },
    fire: (type: 'online' | 'offline') => on.get(type)?.forEach((l) => l()),
    count: (type: string) => on.get(type)?.size ?? 0,
  };
}

test('the TV connected: the state is the TV\'s, lost and back as it says', () => {
  const { tv, send } = stubTv(true);
  const net = createNetwork({ tv });
  const seen: boolean[] = [];
  net.subscribe((c) => seen.push(c));
  assert.equal(net.connected(), true);
  send(GATEWAY_DISCONNECTED);
  assert.equal(net.connected(), false);
  send(INTERNET_CONNECTED);
  assert.equal(net.connected(), true);
  send(INTERNET_DISCONNECTED);
  send(GATEWAY_CONNECTED);
  assert.deepEqual(seen, [false, true]);
});

// Home network up or down × internet up or down, on a TV: lost is the gateway
// not reached, and the same at the start and as a change.
const SITUATIONS: { name: string; gateway: boolean; state: number }[] = [
  { name: 'home network up, internet up', gateway: true, state: INTERNET_CONNECTED },
  { name: 'home network up, internet down', gateway: true, state: INTERNET_DISCONNECTED },
  { name: 'home network down, internet up', gateway: false, state: GATEWAY_DISCONNECTED },
  { name: 'home network down, internet down', gateway: false, state: INTERNET_DISCONNECTED },
];

for (const { name, gateway, state } of SITUATIONS) {
  test(`${name}: at the start the TV is ${gateway ? 'connected' : 'lost'}`, () => {
    const { tv } = stubTv(gateway);
    assert.equal(createNetwork({ tv }).connected(), gateway);
  });

  test(`${name}: as a change the TV is ${gateway ? 'connected' : 'lost'}, as at the start`, () => {
    const { tv, send } = stubTv(!gateway);
    const net = createNetwork({ tv });
    assert.equal(net.connected(), !gateway);
    tv.connected = gateway;
    send(state);
    assert.equal(net.connected(), gateway);
  });
}

test('the internet gone with the gateway up is not lost, and the gateway gone after it is', () => {
  const { tv, send } = stubTv(true);
  const net = createNetwork({ tv });
  const seen: boolean[] = [];
  net.subscribe((c) => seen.push(c));
  send(INTERNET_DISCONNECTED);
  assert.equal(net.connected(), true);
  tv.connected = false;
  send(GATEWAY_DISCONNECTED);
  assert.equal(net.connected(), false);
  tv.connected = true;
  send(INTERNET_DISCONNECTED);
  assert.equal(net.connected(), true);
  assert.deepEqual(seen, [false, true]);
});

test('the browser fall-back: online and offline, at the start and as a change', () => {
  for (const onLine of [true, false]) {
    const e = stubEvents();
    const net = createNetwork({ events: e.events, navigator: { onLine } });
    assert.equal(net.connected(), onLine);
    e.fire(onLine ? 'offline' : 'online');
    assert.equal(net.connected(), !onLine);
  }
});

test('the TV not connected at the start: the state is lost', () => {
  const { tv } = stubTv(false);
  assert.equal(createNetwork({ tv }).connected(), false);
});

test('a state that is told twice is one change', () => {
  const { tv, send } = stubTv(true);
  const net = createNetwork({ tv });
  const seen: boolean[] = [];
  net.subscribe((c) => seen.push(c));
  tv.connected = false;
  send(GATEWAY_DISCONNECTED);
  send(INTERNET_DISCONNECTED);
  assert.deepEqual(seen, [false]);
});

test('a cable or wifi state that says nothing of the connection asks the gateway', () => {
  const { tv, send } = stubTv(true);
  const net = createNetwork({ tv });
  tv.connected = false;
  send(2); // LAN_CABLE_DETACHED
  assert.equal(net.connected(), false);
  tv.connected = true;
  send(1); // LAN_CABLE_ATTACHED
  assert.equal(net.connected(), true);
});

test('the TV\'s browser events are not the state while the TV answers', () => {
  const { tv } = stubTv(true);
  const e = stubEvents();
  const net = createNetwork({ tv, events: e.events, navigator: { onLine: false } });
  assert.equal(net.connected(), true);
  assert.equal(e.count('offline'), 0);
  e.fire('offline');
  assert.equal(net.connected(), true);
});

test('the API missing: the browser\'s events and navigator.onLine are the state', () => {
  for (const tv of [undefined, null, {}, { isConnectedToGateway: () => true }]) {
    const e = stubEvents();
    const nav = { onLine: true };
    const net = createNetwork({ tv, events: e.events, navigator: nav });
    const seen: boolean[] = [];
    net.subscribe((c) => seen.push(c));
    assert.equal(net.connected(), true);
    e.fire('offline');
    assert.equal(net.connected(), false);
    e.fire('online');
    assert.equal(net.connected(), true);
    assert.deepEqual(seen, [false, true]);
  }
});

test('the browser offline at the start: the state is lost', () => {
  const e = stubEvents();
  assert.equal(createNetwork({ events: e.events, navigator: { onLine: false } }).connected(), false);
});

test('nothing to read the state from: connected, and no throw', () => {
  assert.equal(createNetwork({}).connected(), true);
  assert.equal(createNetwork({ events: null, navigator: null, tv: null }).connected(), true);
});

test('a call that throws: the browser\'s events are the state', () => {
  const e = stubEvents();
  const throwing: TvNetwork = {
    isConnectedToGateway: () => {
      throw new Error('refused');
    },
    addNetworkStateChangeListener: () => 1,
  };
  const net = createNetwork({ tv: throwing, events: e.events, navigator: { onLine: true } });
  assert.equal(net.connected(), true);
  e.fire('offline');
  assert.equal(net.connected(), false);
});

test('a listener that cannot be added: the browser\'s events are the state', () => {
  const e = stubEvents();
  const refusing: TvNetwork = {
    isConnectedToGateway: () => true,
    addNetworkStateChangeListener: () => {
      throw new Error('refused');
    },
  };
  const net = createNetwork({ tv: refusing, events: e.events, navigator: { onLine: false } });
  assert.equal(net.connected(), false);
  e.fire('online');
  assert.equal(net.connected(), true);
});

test('the gateway call that throws after a cable state: the state stands', () => {
  const { tv, send } = stubTv(true);
  const net = createNetwork({ tv });
  tv.isConnectedToGateway = () => {
    throw new Error('refused');
  };
  send(3);
  assert.equal(net.connected(), true);
});

test('stop lets go of the TV\'s listener and of the events, and a listener unsubscribed hears nothing', () => {
  const { tv, calls, send } = stubTv(true);
  const net = createNetwork({ tv });
  const seen: boolean[] = [];
  const off = net.subscribe((c) => seen.push(c));
  off();
  send(GATEWAY_DISCONNECTED);
  assert.deepEqual(seen, []);
  net.stop();
  assert.deepEqual(calls.removed, [7]);

  const e = stubEvents();
  const browser = createNetwork({ events: e.events, navigator: { onLine: true } });
  assert.equal(e.count('online'), 1);
  browser.stop();
  assert.equal(e.count('online'), 0);
  assert.equal(e.count('offline'), 0);
});
