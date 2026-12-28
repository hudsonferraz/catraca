import { ticketLabel } from "@catraca/shared/actions";
import { Link } from "react-router";
import { type ApiTicket, useMyTickets } from "../../lib/data";
import { formatTime, Notice, Page, usd } from "../../lib/ui";

export const STATE_LABEL: Record<ApiTicket["state"], string> = {
  held: "Ready",
  listed: "Listed for resale",
  used: "Attended",
  collectible: "Collectible",
  refunded: "Refunded",
};

export function StateBadge({ t }: { t: ApiTicket }) {
  const label =
    t.state === "collectible"
      ? t.attended
        ? "Attended · collectible"
        : "Not attended · collectible"
      : STATE_LABEL[t.state];
  const color =
    t.state === "refunded"
      ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
      : t.state === "listed"
        ? "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200"
        : "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200";
  return (
    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${color}`} data-testid="ticket-state">
      {label}
    </span>
  );
}

export function MyTickets() {
  const tickets = useMyTickets();
  return (
    <Page title="My tickets">
      {tickets.isLoading && <p className="muted">Loading...</p>}
      {tickets.error && <Notice kind="error">The service is unavailable right now. Please try again.</Notice>}
      {tickets.data?.length === 0 && (
        <p className="muted">
          No tickets yet.{" "}
          <Link to="/" className="text-indigo-600 underline dark:text-indigo-400">
            Find an event
          </Link>
        </p>
      )}
      <ul className="space-y-2">
        {tickets.data?.map((t) => (
          <li key={t.tokenId}>
            <Link
              to={`/tickets/${t.tokenId}`}
              className="card flex items-center justify-between gap-2 hover:border-indigo-400"
              data-testid="ticket"
            >
              <div>
                <p className="font-semibold">
                  {t.eventName} · Ticket {ticketLabel(t.tokenId)}
                </p>
                <p className="muted">
                  {t.venue} · {formatTime(t.start)}
                  {t.listedPrice && ` · listed at ${usd(t.listedPrice)}`}
                </p>
              </div>
              <StateBadge t={t} />
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}
