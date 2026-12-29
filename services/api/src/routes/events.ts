import { Hono } from "hono";
import { type AppContext, chainNow } from "../context";
import { type EventRow, getEventRow, toEvent } from "../db/queries";
import { HttpError } from "../http";
import { idParam } from "./params";

export function eventRoutes(ctx: AppContext) {
  return new Hono()
    .get("/events", async (c) => {
      const now = await chainNow(ctx);
      const rows = ctx.db.query("SELECT * FROM events ORDER BY id").all() as EventRow[];
      return c.json(rows.map((e) => toEvent(ctx.db, e, now, ctx.settlement)));
    })
    .get("/events/:id", async (c) => {
      const row = getEventRow(ctx.db, idParam(c.req.param("id")));
      if (!row) throw new HttpError(404, "not_found", "Event not found.");
      return c.json(toEvent(ctx.db, row, await chainNow(ctx), ctx.settlement));
    })
    .get("/organizer/:address/events", async (c) => {
      const org = c.req.param("address").toLowerCase();
      const now = await chainNow(ctx);
      const rows = ctx.db
        .query("SELECT * FROM events WHERE organizer = ? ORDER BY id")
        .all(org) as EventRow[];
      return c.json(rows.map((e) => toEvent(ctx.db, e, now, ctx.settlement)));
    });
}
