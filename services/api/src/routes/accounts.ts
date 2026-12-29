import { Hono } from "hono";
import { type AppContext, chainNow } from "../context";
import { type EventRow, phaseAt } from "../db/queries";
import { addressParam } from "./params";

type Row = {
  token_id: string;
  event_id: number;
  state: string;
  attended: number;
  admitted_at: number | null;
  price: string | null;
};

/**
 * A ticket's state for its holder: listed | held | used (admitted) | collectible (event over) | refunded.
 */
export function accountRoutes(ctx: AppContext) {
  return new Hono().get("/accounts/:address/tickets", async (c) => {
    const holder = addressParam(c.req.param("address"));
    const now = await chainNow(ctx);
    const rows = ctx.db
      .query(
        `SELECT t.token_id, t.event_id, t.state, t.attended, t.admitted_at, l.price
         FROM tickets t LEFT JOIN listings l ON l.token_id = t.token_id AND l.status = 'open'
         WHERE t.holder = ? ORDER BY t.event_id, CAST(t.token_id AS INTEGER)`,
      )
      .all(holder) as Row[];
    const events = new Map<number, EventRow>();
    for (const e of ctx.db.query("SELECT * FROM events").all() as EventRow[]) events.set(e.id, e);
    const out = rows.map((r) => {
      const e = events.get(r.event_id);
      const phase = e ? phaseAt(e, now, ctx.settlement) : "Draft";
      let state = r.state;
      if (state === "held" && (phase === "Ended" || phase === "Settled")) state = "collectible";
      else if (state === "held" && r.attended) state = "used";
      return {
        tokenId: r.token_id,
        eventId: String(r.event_id),
        eventName: e?.name ?? "",
        venue: e?.venue ?? "",
        start: e?.start ?? 0,
        phase,
        state,
        listedPrice: r.state === "listed" ? r.price : null,
        attended: !!r.attended,
        admittedAt: r.admitted_at,
      };
    });
    // Sort numerically by token id (SQLite CAST is 64-bit; ids exceed it).
    out.sort((a, b) => (BigInt(a.tokenId) < BigInt(b.tokenId) ? -1 : 1));
    return c.json(out);
  });
}
