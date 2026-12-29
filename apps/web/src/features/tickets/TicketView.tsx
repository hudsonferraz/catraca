import { actions, ticketLabel } from "@catraca/shared/actions";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { useConfig } from "../../lib/api";
import { useEvent, useMyTickets } from "../../lib/data";
import { PhaseCountdown } from "../../lib/demo";
import { useSession } from "../../lib/session";
import { formatTime, Notice, Page, usd, useAction } from "../../lib/ui";
import { GatePass } from "../gate-pass/GatePass";
import { SellTicket } from "../resale/SellTicket";
import { StateBadge } from "./MyTickets";
import { SendTicket } from "./SendTicket";

export function TicketView() {
  const { tokenId } = useParams();
  const tickets = useMyTickets();
  const ticket = tickets.data?.find((t) => t.tokenId === tokenId);
  const event = useEvent(ticket?.eventId);
  const { client, address } = useSession();
  const config = useConfig();
  const qc = useQueryClient();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const cancel = useAction(async () => {
    if (!client || !config.data || !ticket) throw new Error("Please try again.");
    await client.send(actions.cancelListing(config.data.contracts, BigInt(ticket.tokenId)));
    await qc.invalidateQueries();
  });

  // Checked first: once sent, the ticket is no longer in this account's list.
  if (sentTo) {
    return (
      <Page title="Ticket sent">
        <Notice kind="success">
          Sent. The ticket is now in account <span className="break-all font-mono">{sentTo}</span>.
        </Notice>
        <Link to="/tickets" className="btn-secondary">
          Back to My tickets
        </Link>
      </Page>
    );
  }
  if (tickets.isLoading) return <Page title="Ticket">Loading...</Page>;
  if (!ticket) return <Page title="Ticket">This ticket is not in your account.</Page>;
  const e = event.data ?? null;
  const gateOpen = ticket.state === "held" && (ticket.phase === "OnSale" || ticket.phase === "DoorsOpen");

  return (
    <Page title={`${ticket.eventName} · ${ticketLabel(ticket.tokenId)}`} actions={<StateBadge t={ticket} />}>
      <p className="muted">
        {ticket.venue} · {formatTime(ticket.start)} ·{" "}
        <Link to={`/events/${ticket.eventId}`} className="underline">
          Event details
        </Link>
      </p>
      {e && <PhaseCountdown e={e} />}

      {ticket.state === "listed" && (
        <div className="card space-y-3">
          <Notice kind="info">
            Listed for resale at {usd(ticket.listedPrice ?? 0)}. A listed ticket has no gate pass.
          </Notice>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => cancel.run()}
            disabled={cancel.busy || !client}
          >
            {cancel.busy ? "Cancelling..." : "Cancel listing"}
          </button>
          {cancel.error && <Notice kind="error">{cancel.error}</Notice>}
        </div>
      )}

      {ticket.state === "refunded" && (
        <Notice kind="info">This event was cancelled. The face value was refunded to your balance.</Notice>
      )}

      {ticket.state === "used" && (
        <Notice kind="success">
          Attended{ticket.admittedAt ? ` · admitted ${formatTime(ticket.admittedAt)}` : ""}.
        </Notice>
      )}

      {gateOpen && (
        <div className="card">
          <GatePass ticket={ticket} event={e} />
        </div>
      )}

      {ticket.state === "held" && ticket.phase === "OnSale" && e && (
        <div className="card">
          <SellTicket ticket={ticket} event={e} />
        </div>
      )}

      {ticket.state === "collectible" && (
        <div className="card space-y-3">
          <p>
            {ticket.attended ? "You attended this event." : "Not attended."} This ticket is now a keepsake you
            can keep or send.
          </p>
          <SendTicket ticket={ticket} onSent={setSentTo} />
        </div>
      )}
      {address && (
        <p className="muted">
          Your account: <span className="font-mono">{address}</span>
        </p>
      )}
    </Page>
  );
}
