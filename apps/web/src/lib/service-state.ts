/** What the visitor is told about the API: fine, waking up (free hosts sleep), paused, or out of budget. */
export type ServiceState = "ok" | "waking" | "paused" | "budget";

export type ApiSnapshot = {
  /** Start of the oldest request still in flight. */
  pendingSince: number | null;
  /** When requests started failing (cleared by any success). */
  failingSince: number | null;
};

export const SLOW_MS = 4_000;
export const PAUSED_MS = 60_000;

export function serviceState(s: ApiSnapshot, now: number, budgetUsedUp: boolean): ServiceState {
  if (budgetUsedUp) return "budget";
  if (s.failingSince !== null && now - s.failingSince >= PAUSED_MS) return "paused";
  if (s.failingSince !== null) return "waking";
  if (s.pendingSince !== null && now - s.pendingSince >= SLOW_MS) return "waking";
  return "ok";
}

/** Records the outcome of every API request so banners can react to a slow or sleeping API. */
export function createApiTracker(clock: () => number = Date.now) {
  const pending = new Map<number, number>();
  let failingSince: number | null = null;
  let nextId = 0;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const l of listeners) l();
  };
  let cached: ApiSnapshot = { pendingSince: null, failingSince: null };
  const refresh = () => {
    const starts = [...pending.values()];
    cached = { pendingSince: starts.length ? Math.min(...starts) : null, failingSince };
  };

  return {
    start() {
      const id = nextId++;
      pending.set(id, clock());
      refresh();
      notify();
      const finish = (ok: boolean) => {
        if (!pending.delete(id)) return;
        if (ok) failingSince = null;
        else failingSince ??= clock();
        refresh();
        notify();
      };
      return { ok: () => finish(true), fail: () => finish(false) };
    },
    snapshot: (): ApiSnapshot => cached,
    subscribe(l: () => void) {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
  };
}

export const apiTracker = createApiTracker();
