// What this TV says it is when it opens a play session (spec/portal/people.md,
// A play session): the app's installation id - 16 random bytes in hex, made at
// the first use and kept with the app's data, through a sign-out and a change
// of server -, the TV's name and the kind "tv". Pure: device.test.ts runs it
// under node --test.

/** localStorage: the app's own, no account's and no server's. */
export const INSTALLATION_ID_KEY = 'chino.installationId';

/** A TV that tells neither its name nor its model. */
export const UNNAMED_TV = 'Samsung TV';

const ID = /^[0-9a-f]{32}$/;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** Where nothing is kept: the id lasts as long as the app. */
let unkept: string | null = null;

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let id = '';
  for (let i = 0; i < bytes.length; i++) id += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
  return id;
}

/** This installation's id: the one kept in `store`, else a new one, kept. */
export function installationId(store: Store | null): string {
  try {
    const kept = store?.getItem(INSTALLATION_ID_KEY);
    if (kept && ID.test(kept)) return kept;
    if (store) {
      const made = unkept ?? newId();
      store.setItem(INSTALLATION_ID_KEY, made);
      return made;
    }
  } catch {
    /* storage off, or full */
  }
  return (unkept ??= newId());
}

/** The calls of the TV that name it, each of which may be missing or throw. */
export interface TvNames {
  webapis?: {
    network?: { getTVName?: () => string } | null;
    productinfo?: { getRealModel?: () => string; getModel?: () => string } | null;
  } | null;
  tizen?: { systeminfo?: { getCapability?: (key: string) => unknown } | null } | null;
}

function said(ask: () => unknown): string {
  try {
    const v = ask();
    return typeof v === 'string' ? v.trim() : '';
  } catch {
    return '';
  }
}

/** The name its owner gave the TV, else its model. */
export function tvName(tv: TvNames): string {
  const network = tv.webapis?.network;
  const product = tv.webapis?.productinfo;
  const system = tv.tizen?.systeminfo;
  return (
    said(() => network?.getTVName?.()) ||
    said(() => product?.getRealModel?.()) ||
    said(() => product?.getModel?.()) ||
    said(() => system?.getCapability?.('http://tizen.org/system/model_name')) ||
    UNNAMED_TV
  );
}
