import { actions, ticketLabel } from "@catraca/shared/actions";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useConfig } from "../../lib/api";
import { useEvent, useListings, useMyTickets } from "../../lib/data";
import { PhaseCountdown, useDemoBudget } from "../../lib/demo";
import { useSession } from "../../lib/session";
import { Notice, Page, usd, useAction } from "../../lib/ui";
import { PhaseBadge, Rules } from "./Rules";

export function EventDetail() {
  const { id } = useParams();
  const event = useEvent(id);
  const listings = useListings(id);
  const tickets = useMyTickets();
  const { client, passkey } = useSession();
  const config = useConfig();
  const qc = useQueryClient();
  const [qty, setQty] = useState(1);
  const budget = useDemoBudget();
  const paused = !!budget?.usedUp;
  const refresh = () => qc.invalidateQueries();

  const buy = useAction(async () => {
    const e = event.data;
    if (!client || !config.data || !e)
      throw new Error("The service is unavailable right now. Please try again.");
    await client.send(actions.buyTickets(config.data.contracts, BigInt(e.id), qty, BigInt(e.faceValue)));
    await refresh();
  });
  const buyResale = useAction(async (tokenId: string, price: string) => {
    if (!client || !config.data) throw new Error("The service is unavailable right now. Please try again.");
    await client.send(actions.buyListing(config.data.contracts, BigInt(tokenId), BigInt(price)));
    await refresh();
  });

  if (event.isLoading) return <Page title="Event">Loading...</Page>;
  const e = event.data;
  if (!e) return <Page title="Event">Event not found.</Page>;
  const mine = (tickets.data ?? []).filter((t) => t.eventId === e.id && t.state !== "refunded");
  const mineIds = new Set(mine.map((t) => t.tokenId));
  const left = Math.max(0, Math.min(e.limitPerAccount - mine.length, e.remaining));

  return (
    <Page title={e.name} actions={<PhaseBadge phase={e.phase} />}>
      <p className="muted">{e.venue}</p>
      <PhaseCountdown e={e} />
      <div className="card">
        <Rules e={e} />
        <p className="mt-3 text-sm">
          <Link className="text-indigo-600 underline dark:text-indigo-400" to={`/e/${e.id}`}>
            Public page and resale history
          </Link>
        </p>
      </div>

      {e.phase === "OnSale" && (
        <div className="card space-y-3">
          <h2 className="text-lg font-semibold">Buy tickets</h2>
          {!passkey ? (
            <Link className="btn-primary" to="/signin" state={{ next: `/events/${e.id}` }}>
              Sign in to buy
            </Link>
          ) : (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(ev) => {
                ev.preventDefault();
                void buy.run();
              }}
            >
              <div>
                <label className="label" htmlFor="qty">
                  Quantity
                </label>
                <input
                  id="qty"
                  type="number"
                  min={1}
                  max={10}
                  className="input w-24"
                  value={qty}
                  onChange={(x) => setQty(Math.max(1, Number(x.target.value) || 1))}
                />
              </div>
              <button type="submit" className="btn-primary" disabled={buy.busy || !client || paused}>
                {buy.busy ? "Buying..." : `Buy for ${usd(BigInt(e.faceValue) * BigInt(qty))}`}
              </button>
              <p className="muted w-full">
                You hold {mine.length} of {e.limitPerAccount} allowed. You can buy {left} more.
              </p>
            </form>
          )}
          {buy.done && <Notice kind="success">Done! Your tickets are in My tickets.</Notice>}
          {buy.error && <Notice kind="error">{buy.error}</Notice>}
        </div>
      )}

      <div className="card space-y-3">
        <h2 className="text-lg font-semibold">Resale</h2>
        <p className="muted">
          Fans resell here at most {usd(e.maxResalePrice)}. If the event is cancelled, refunds are the face
          value ({usd(e.faceValue)}), not the resale price you paid.
        </p>
        {e.phase !== "OnSale" && <p className="muted">Resale is closed.</p>}
        {e.phase === "OnSale" && (listings.data?.length ?? 0) === 0 && (
          <p className="muted">No tickets listed.</p>
        )}
        {e.phase === "OnSale" && (
          <ul className="divide-y divide-slate-200 dark:divide-slate-800">
            {listings.data?.map((l) => (
              <li key={l.tokenId} className="flex items-center justify-between gap-2 py-2">
                <span>
                  Ticket {ticketLabel(l.tokenId)} · <strong>{usd(l.price)}</strong>
                </span>
                {mineIds.has(l.tokenId) ? (
                  <span className="muted">Your listing</span>
                ) : passkey ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={buyResale.busy || !client || paused}
                    onClick={() => buyResale.run(l.tokenId, l.price)}
                  >
                    Buy resale
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {buyResale.done && <Notice kind="success">Bought! The ticket is in My tickets.</Notice>}
        {buyResale.error && <Notice kind="error">{buyResale.error}</Notice>}
      </div>
    </Page>
  );
}
