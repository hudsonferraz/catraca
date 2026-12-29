import type { Database } from "bun:sqlite";
import type { Phase } from "@catraca/shared/actions";
import { maxResalePrice } from "@catraca/shared/money";

export type EventRow = {
  id: number;
  organizer: string;
  name: string;
  venue: string;
  sale_start: number;
  doors_open: number;
  start: number;
  end: number;
  supply: number;
  face: string;
  cap_bps: number;
  fee_bps: number;
  limit_per_account: number;
  cancelled: number;
  withdrawn: number;
};

/** Default settlement period; the real one is read from `CatracaEvents.SETTLEMENT()` at start. */
export const SETTLEMENT = 86_400;

/** Same rule as CatracaEvents.phase(). */
export function phaseAt(e: EventRow, now: number, settlement = SETTLEMENT): Phase {
  if (e.cancelled) return "Cancelled";
  if (now < e.sale_start) return "Draft";
  if (now < e.doors_open) return "OnSale";
  if (now < e.end) return "DoorsOpen";
  if (now < e.end + settlement) return "Ended";
  return "Settled";
}

export function counts(db: Database, eventId: number) {
  const sold = (
    db.query("SELECT COUNT(*) AS n FROM sales WHERE event_id = ? AND kind = 'primary'").get(eventId) as {
      n: number;
    }
  ).n;
  const refunded = (
    db.query("SELECT COUNT(*) AS n FROM refunds WHERE event_id = ?").get(eventId) as { n: number }
  ).n;
  return { sold, refunded };
}

/** Public view of an event (no personal data beyond the organizer's public account address). */
export function toEvent(db: Database, e: EventRow, now: number, settlement = SETTLEMENT) {
  const { sold, refunded } = counts(db, e.id);
  const face = BigInt(e.face);
  return {
    id: String(e.id),
    organizer: e.organizer,
    name: e.name,
    venue: e.venue,
    saleStart: e.sale_start,
    doorsOpen: e.doors_open,
    start: e.start,
    end: e.end,
    supply: e.supply,
    sold,
    remaining: e.supply - sold,
    refunded,
    faceValue: e.face,
    markupCapBps: e.cap_bps,
    resaleFeeBps: e.fee_bps,
    limitPerAccount: e.limit_per_account,
    maxResalePrice: maxResalePrice(face, e.cap_bps).toString(),
    phase: phaseAt(e, now, settlement),
    cancelled: !!e.cancelled,
    withdrawn: !!e.withdrawn,
    proceedsHeld: e.withdrawn ? "0" : (face * BigInt(sold - refunded)).toString(),
  };
}

export function getEventRow(db: Database, id: number): EventRow | null {
  return db.query("SELECT * FROM events WHERE id = ?").get(id) as EventRow | null;
}
