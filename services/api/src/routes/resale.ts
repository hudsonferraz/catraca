import { maxResalePrice } from "@catraca/shared/money";
import { Hono } from "hono";
import type { AppContext } from "../context";
import { getEventRow } from "../db/queries";
import { HttpError } from "../http";
import { idParam } from "./params";

/** Public resale data. Addresses are deliberately left out (FR-028). */
export function resaleRoutes(ctx: AppContext) {
  return new Hono()
    .get("/events/:id/listings", (c) => {
      const id = idParam(c.req.param("id"));
      if (!getEventRow(ctx.db, id)) throw new HttpError(404, "not_found", "Event not found.");
      const rows = ctx.db
        .query(
          "SELECT token_id, price, listed_at FROM listings WHERE event_id = ? AND status = 'open' ORDER BY listed_at",
        )
        .all(id) as { token_id: string; price: string; listed_at: number }[];
      return c.json(rows.map((r) => ({ tokenId: r.token_id, price: r.price, listedAt: r.listed_at })));
    })
    .get("/events/:id/resales", (c) => {
      const id = idParam(c.req.param("id"));
      const e = getEventRow(ctx.db, id);
      if (!e) throw new HttpError(404, "not_found", "Event not found.");
      const max = maxResalePrice(BigInt(e.face), e.cap_bps);
      const rows = ctx.db
        .query(
          "SELECT token_id, price, fee, time FROM sales WHERE event_id = ? AND kind = 'resale' ORDER BY time, log_index",
        )
        .all(id) as { token_id: string; price: string; fee: string; time: number }[];
      return c.json(
        rows.map((r) => ({
          tokenId: r.token_id,
          price: r.price,
          fee: r.fee,
          maxAllowed: max.toString(),
          withinCap: BigInt(r.price) <= max,
          time: r.time,
        })),
      );
    });
}
