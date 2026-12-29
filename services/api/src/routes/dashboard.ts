import { Hono } from "hono";
import { type AppContext, chainNow } from "../context";
import { getEventRow, toEvent } from "../db/queries";
import { HttpError } from "../http";
import { addressParam, idParam } from "./params";

/** Live organizer figures from the read model (FR-027). Every number is reproducible from chain logs. */
export function dashboardRoutes(ctx: AppContext) {
  return new Hono().get("/organizer/:address/events/:id/dashboard", async (c) => {
    const org = addressParam(c.req.param("address"));
    const id = idParam(c.req.param("id"));
    const row = getEventRow(ctx.db, id);
    if (!row) throw new HttpError(404, "not_found", "Event not found.");
    if (row.organizer !== org)
      throw new HttpError(403, "forbidden", "Only the organizer can open this dashboard.");
    const ev = toEvent(ctx.db, row, await chainNow(ctx), ctx.settlement);
    const resales = ctx.db
      .query("SELECT price, fee FROM sales WHERE event_id = ? AND kind = 'resale'")
      .all(id) as { price: string; fee: string }[];
    const open = ctx.db
      .query("SELECT COUNT(*) AS n FROM listings WHERE event_id = ? AND status = 'open'")
      .get(id) as { n: number };
    const admissions = ctx.db.query("SELECT COUNT(*) AS n FROM admissions WHERE event_id = ?").get(id) as {
      n: number;
    };
    const duplicates = ctx.db
      .query("SELECT token_id, scanner, time, kept_time FROM duplicates WHERE event_id = ? ORDER BY time")
      .all(id) as { token_id: string; scanner: string; time: number; kept_time: number }[];
    const scanners = ctx.db
      .query("SELECT scanner FROM scanners WHERE event_id = ? AND allowed = 1 ORDER BY scanner")
      .all(id) as { scanner: string }[];
    return c.json({
      event: ev,
      sold: ev.sold,
      remaining: ev.remaining,
      refunded: ev.refunded,
      proceedsHeld: ev.proceedsHeld,
      resaleCount: resales.length,
      resaleVolume: resales.reduce((a, r) => a + BigInt(r.price), 0n).toString(),
      feesEarned: resales.reduce((a, r) => a + BigInt(r.fee), 0n).toString(),
      openListings: open.n,
      admissions: admissions.n,
      duplicates: duplicates.map((d) => ({
        tokenId: d.token_id,
        scanner: d.scanner,
        time: d.time,
        keptTime: d.kept_time,
      })),
      scanners: scanners.map((s) => ({ address: s.scanner })),
    });
  });
}
