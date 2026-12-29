/** "45 s", "12 min" (rounded up), "1 h 5 min". */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.max(0, Math.ceil(seconds))} s`;
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

type Timed = { phase: string; saleStart: number; doorsOpen: number; end: number };

/** How long until the event's next phase change (FR-007), or `null` when there is none. */
export function nextPhaseChange(e: Timed, now: number, settlementSeconds: number): string | null {
  const next: Record<string, [string, number]> = {
    Draft: ["Sales open", e.saleStart],
    OnSale: ["Doors open", e.doorsOpen],
    DoorsOpen: ["Ends", e.end],
    Ended: ["Revenue withdrawable", e.end + settlementSeconds],
  };
  const n = next[e.phase];
  if (!n) return null;
  const left = n[1] - now;
  return left > 0 ? `${n[0]} in ${formatDuration(left)}` : `${n[0]} any moment`;
}

const LIST_ORDER: Record<string, number> = { OnSale: 0, Draft: 1, DoorsOpen: 2, Ended: 3 };

/** Demo events list (FR-007a): no settled or cancelled events; on sale, announced, doors open, ended. */
export function demoEventOrder<T extends { phase: string; saleStart: number }>(events: T[]): T[] {
  return events
    .filter((e) => e.phase in LIST_ORDER)
    .sort((a, b) => (LIST_ORDER[a.phase] ?? 9) - (LIST_ORDER[b.phase] ?? 9) || a.saleStart - b.saleStart);
}
