export interface SkyClock {
  read(): number;
  subscribe(listener: () => void): () => void;
}

export interface SkyReading {
  hour: number;
  daylight: number;
}

function localHour(now = new Date()) {
  return now.getHours() + now.getMinutes() / 60;
}

let hour = localHour();
let timer: ReturnType<typeof setTimeout>;
const listeners = new Set<() => void>();

function tick() {
  const next = localHour();
  if (hour !== next) {
    hour = next;
    for (const listener of listeners) listener();
  }
  if (listeners.size) timer = setTimeout(tick, 60000 - Date.now() % 60000);
}

export const skyClock: SkyClock = {
  read: () => listeners.size ? hour : localHour(),
  subscribe(listener) {
    if (!listeners.size) {
      hour = localHour();
      timer = setTimeout(tick, 60000 - Date.now() % 60000);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) clearTimeout(timer);
    };
  },
};
