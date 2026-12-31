// Settings → devices → Show on my other devices: on at first, kept on this TV
// for everyone on it. The connection says it as it is opened (state/devices.ts)
// and is opened anew where it changes.

const KEY = 'chino.devices';

function load(): boolean {
  try {
    const raw = window.localStorage.getItem(KEY);
    const kept = raw ? (JSON.parse(raw) as { shown?: unknown } | null) : null;
    return kept?.shown !== false;
  } catch {
    return true;
  }
}

let shown: boolean | null = null;
const listeners = new Set<() => void>();

export const deviceSetting = {
  shown(): boolean {
    if (shown === null) shown = load();
    return shown;
  },
  set(on: boolean): void {
    shown = on;
    try {
      window.localStorage.setItem(KEY, JSON.stringify({ shown: on }));
    } catch {
      /* storage disabled: kept while the app runs */
    }
    listeners.forEach((l) => l());
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};
